/**
 * Single sign-on enforcement (PLT-18 step 7) without PostgreSQL: `decide()` with the membership and domain queries
 * answered from memory (member, contractor, owner break-glass, tokens, the kill switch), `deniedError`, the
 * authorizer passing `breakGlass` to its caller, and `recordBreakGlass` writing once per session.
 * test/sso-enforcement.integration.ts runs the same rules on PostgreSQL through the routes and the gateway.
 */
import { describe, expect, test } from 'bun:test'
import type { Db, OrgTx } from '@nexgile/db'
import type { OrgRole } from '@nexgile/platform-client'
import { fakeFileReader } from '../../../../test/helpers/fake-db.ts'
import type { AuditSink } from '../../../audit/sink.ts'
import { dbAuthorizer, decide, deniedError, ssoSignInUrl, type BreakGlass } from '../../../authz/authorize.ts'
import type { Principal } from '../../../http/context.ts'
import type { Notifier } from '../../../notifications/notify.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { MetricsRegistry } from '../../../observability/metrics.ts'
import { recordBreakGlass } from '../break-glass.ts'
import { createSsoMetrics } from '../metrics.ts'

const ORG = '0190f0a0-0000-7000-8000-000000000001'
const PROVIDER = '0190f0a0-0000-7000-8000-0000000000a1'
const OTHER_PROVIDER = '0190f0a0-0000-7000-8000-0000000000b2'
const MEMBER = '0190f0a0-0000-7000-8000-00000000000a'
const CONTRACTOR = '0190f0a0-0000-7000-8000-00000000000c'
const OWNER = '0190f0a0-0000-7000-8000-00000000000d'
const OWNER2 = '0190f0a0-0000-7000-8000-00000000000e'

interface World {
  roles: Record<string, OrgRole>
  /** Members whose primary email is in a verified domain of the organisation. */
  inDomain: Set<string>
  /** The enforced active provider (null: none, or not enforced). */
  enforced: string | null
  suspended?: boolean
}

/** A transaction answering the membership query (with the enforced provider) and the domain query from `w`. */
function memTx(w: World, queries: string[]): OrgTx {
  const named = (name: string) =>
    ((strings: TemplateStringsArray, ...values: unknown[]) => {
      queries.push(name)
      const text = strings.join('?')
      if (name === 'authz.membership') {
        expect(text).toContain('org_identity_providers p where p.org_id = o.id and p.state = \'active\' and p.enforced')
        // the first value says whether the organisation has roles of its own (CTL-3)
        const [, org, userId] = values as [boolean, string, string]
        const role = org === ORG ? w.roles[userId] : undefined
        return Promise.resolve(role ? [{ role, suspended: w.suspended === true, slug: 'acme', sso_provider_id: w.enforced }] : [])
      }
      if (name === 'authz.sso_domain') {
        expect(text).toContain("d.state = 'verified'")
        const [org, userId] = values as [string, string]
        return Promise.resolve([{ found: org === ORG && w.inDomain.has(userId) }])
      }
      throw new Error(`unexpected query ${name}`)
    }) as unknown as OrgTx['sql']
  return { orgId: ORG, sql: named('tx'), named, fragment: (() => { throw new Error('no fragments') }) as unknown as OrgTx['fragment'], ...fakeFileReader }
}

const world = (over: Partial<World> = {}): World => ({
  roles: { [MEMBER]: 'editor', [CONTRACTOR]: 'editor', [OWNER]: 'owner', [OWNER2]: 'owner' },
  inDomain: new Set([MEMBER, OWNER, OWNER2]),
  enforced: PROVIDER,
  ...over,
})

const session = (userId: string, identityProviderId: string | null, sessionId = 's1'): Principal => ({ kind: 'user', userId, sessionId, identityProviderId })
const token = (userId: string, tokenKind: 'personal' | 'service', role: 'admin' | 'editor' | 'viewer' | null = null): Principal => ({
  kind: 'api_token',
  tokenId: 't1',
  orgId: ORG,
  tokenKind,
  userId,
  scopes: ['org:read', 'workspaces:write'],
  serviceRole: role,
})

async function decideIn(w: World, principal: Principal, opts: { off?: boolean; action?: 'org.read' | 'org.update' | 'workspace.create' } = {}) {
  const queries: string[] = []
  const d = await decide(memTx(w, queries), principal, opts.action ?? 'org.read', { orgId: ORG }, undefined, { ssoEnforcementOff: opts.off === true })
  return { d, queries }
}

const SIGN_IN_URL = '/api/v1/auth/sso/acme?returnTo=%2Fo%2Facme%2Fagents'

describe('decide() with an enforced provider', () => {
  test('a member of a verified domain signed in through the default provider gets 403 sso_required with where to sign in', async () => {
    const { d, queries } = await decideIn(world(), session(MEMBER, null))
    expect(d).toEqual({ allow: false, reason: 'sso_required', status: 403, signInUrl: SIGN_IN_URL })
    expect(queries).toEqual(['authz.membership', 'authz.sso_domain'])
  })

  test("it is refused before the role check, for every action, and a session of another organisation's provider too", async () => {
    expect((await decideIn(world(), session(MEMBER, null), { action: 'org.update' })).d).toMatchObject({ reason: 'sso_required' })
    expect((await decideIn(world(), session(MEMBER, OTHER_PROVIDER))).d).toMatchObject({ reason: 'sso_required' })
  })

  test("the same member signed in through the organisation's provider is allowed, without a domain lookup", async () => {
    const { d, queries } = await decideIn(world(), session(MEMBER, PROVIDER))
    expect(d).toEqual({ allow: true, role: 'editor', standing: { role: 'editor' } })
    expect(queries).toEqual(['authz.membership'])
  })

  test('a contractor (an email outside the verified domains) keeps the default provider', async () => {
    const { d } = await decideIn(world(), session(CONTRACTOR, null), { action: 'workspace.create' })
    expect(d).toEqual({ allow: true, role: 'editor', standing: { role: 'editor' } })
  })

  test('an owner gets in through the default provider, marked break-glass for this session', async () => {
    const { d } = await decideIn(world(), session(OWNER, null, 'sess-owner'))
    expect(d).toEqual({ allow: true, role: 'owner', standing: { role: 'owner' }, breakGlass: { providerId: PROVIDER, principalKey: 'session:sess-owner' } })
    // through the provider: no break-glass
    expect((await decideIn(world(), session(OWNER, PROVIDER))).d).toEqual({ allow: true, role: 'owner', standing: { role: 'owner' } })
  })

  test('a personal API token acts for its person: refused for a member of the domain, break-glass for an owner', async () => {
    expect((await decideIn(world(), token(MEMBER, 'personal'))).d).toEqual({ allow: false, reason: 'sso_required', status: 403, signInUrl: SIGN_IN_URL })
    expect((await decideIn(world(), token(OWNER, 'personal'))).d).toEqual({ allow: true, role: 'owner', standing: { role: 'owner' }, breakGlass: { providerId: PROVIDER, principalKey: 'token:t1' } })
    expect((await decideIn(world(), token(CONTRACTOR, 'personal'))).d).toEqual({ allow: true, role: 'editor', standing: { role: 'editor' } })
  })

  test("a service token acts with its own role and is not subject; nor is a principal a service makes (the notifier's)", async () => {
    const queries: string[] = []
    const tx = {
      ...memTx(world(), queries),
      named: ((name: string) =>
        ((..._args: unknown[]) => {
          queries.push(name)
          return Promise.resolve([{ id: ORG, suspended: false }])
        }) as unknown as OrgTx['sql']) as unknown as OrgTx['named'],
    } as OrgTx
    expect(await decide(tx, token(MEMBER, 'service', 'editor'), 'org.read', { orgId: ORG })).toEqual({ allow: true, role: 'editor', standing: { role: 'editor' } })
    expect(queries).toEqual(['authz.service_token_org'])
    const notifier: Principal = { kind: 'user', userId: MEMBER, sessionId: 'notifier' }
    const r = await decideIn(world(), notifier)
    expect(r.d).toEqual({ allow: true, role: 'editor', standing: { role: 'editor' } })
    expect(r.queries).toEqual(['authz.membership'])
  })

  test('the kill switch lets everyone in as without enforcement, with no domain lookup and no break-glass', async () => {
    for (const p of [session(MEMBER, null), session(OWNER, null), token(MEMBER, 'personal')]) {
      const { d, queries } = await decideIn(world(), p, { off: true })
      expect(d.allow).toBe(true)
      expect('breakGlass' in d).toBe(false)
      expect(queries).toEqual(['authz.membership'])
    }
  })

  test('nothing is enforced without an enforced active provider, or once the domain lapsed (it is no longer verified)', async () => {
    expect(await decideIn(world({ enforced: null }), session(MEMBER, null))).toEqual({ d: { allow: true, role: 'editor', standing: { role: 'editor' } }, queries: ['authz.membership'] })
    expect((await decideIn(world({ inDomain: new Set() }), session(MEMBER, null))).d).toEqual({ allow: true, role: 'editor', standing: { role: 'editor' } })
  })

  test('a suspended organisation answers org_suspended first; someone outside it, not_member', async () => {
    expect((await decideIn(world({ suspended: true }), session(MEMBER, null))).d).toMatchObject({ reason: 'suspended' })
    expect((await decideIn(world({ roles: {} }), session(MEMBER, null))).d).toMatchObject({ reason: 'not_member', status: 404 })
  })
})

describe('the answer', () => {
  test('sso_required is 403 with details.signInUrl, a path of this service that starts the sign-in', () => {
    const err = deniedError({ allow: false, reason: 'sso_required', status: 403, signInUrl: SIGN_IN_URL })
    expect(err.code).toBe('sso_required')
    expect(err.status).toBe(403)
    expect(err.details).toEqual({ signInUrl: SIGN_IN_URL })
  })

  test('the sign-in URL encodes the slug and returns to the organisation', () => {
    expect(ssoSignInUrl('acme-dev')).toBe('/api/v1/auth/sso/acme-dev?returnTo=%2Fo%2Facme-dev%2Fagents')
  })
})

describe('dbAuthorizer()', () => {
  const db = (w: World) =>
    ({
      async withOrg<T>(_orgId: string, fn: (tx: OrgTx) => Promise<T>) {
        return fn(memTx(w, []))
      },
    }) as unknown as Db

  test("passes an owner's break-glass to its caller, and the kill switch option turns enforcement off", async () => {
    const seen: Array<BreakGlass | undefined> = []
    const out = await dbAuthorizer(db(world())).inOrg(session(OWNER, null), 'org.read', { orgId: ORG }, async (scope) => seen.push(scope.breakGlass))
    expect(out.allowed).toBe(true)
    expect(seen).toEqual([{ providerId: PROVIDER, principalKey: 'session:s1' }])
    const refused = await dbAuthorizer(db(world())).inOrg(session(MEMBER, null), 'org.read', { orgId: ORG }, async () => 1)
    expect(refused).toEqual({ allowed: false, decision: { allow: false, reason: 'sso_required', status: 403, signInUrl: SIGN_IN_URL } })
    const off = await dbAuthorizer(db(world()), { ssoEnforcementOff: true }).inOrg(session(MEMBER, null), 'org.read', { orgId: ORG }, async () => 1)
    expect(off).toEqual({ allowed: true, value: 1 })
  })
})

describe('recordBreakGlass()', () => {
  function setup() {
    const rows = new Set<string>()
    const queries: string[] = []
    const tx = {
      orgId: ORG,
      named: (name: string) =>
        ((_s: TemplateStringsArray, ...values: unknown[]) => {
          queries.push(name)
          if (name === 'sso.break_glass_use') {
            const key = `${values[1]}|${values[2]}`
            if (rows.has(key)) return Promise.resolve([])
            rows.add(key)
            return Promise.resolve([{ used_at: values[4] }])
          }
          if (name === 'sso.owners') return Promise.resolve([{ user_id: OWNER }, { user_id: OWNER2 }])
          if (name === 'sso.break_glass_names') return Promise.resolve([{ provider_name: 'Acme Okta', owner_name: 'Dana' }])
          // the rows of the organisation within 24 hours (all of this fake's)
          if (name === 'sso.break_glass_day') return Promise.resolve([{ uses: rows.size }])
          throw new Error(`unexpected query ${name}`)
        }) as unknown as OrgTx['sql'],
    } as unknown as OrgTx
    const audits: unknown[] = []
    const notices: unknown[] = []
    const auditSink = { record: async (e: unknown) => void audits.push(e) } as unknown as AuditSink
    const notifier = { notify: async (_tx: OrgTx, n: unknown) => (notices.push(n), { created: 1, queuedEmails: 1 }) } as unknown as Notifier
    const registry = new MetricsRegistry()
    const metrics = createSsoMetrics(registry)
    const log = createCapturingLogger({ env: 'test', version: 'test' })
    const deps = { auditSink, notifier, sso: { metrics }, now: () => Date.parse('2026-12-01T10:00:00Z') }
    const req = { requestId: 'r1', ip: '10.0.0.1', userAgent: 'test', log: log.logger }
    return { tx, deps, req, audits, notices, metrics, log, queries }
  }

  test('the first request of a session writes the audit row, tells the other owners and counts it; the next does nothing', async () => {
    const s = setup()
    const use = { providerId: PROVIDER, principalKey: 'session:s1' }
    expect(await recordBreakGlass(s.deps, s.tx, session(OWNER, null), use, s.req)).toBe(true)
    expect(await recordBreakGlass(s.deps, s.tx, session(OWNER, null), use, s.req)).toBe(false)
    expect(s.audits).toEqual([
      {
        action: 'sso.break_glass_used',
        orgId: ORG,
        actor: { type: 'user', id: OWNER },
        target: { type: 'org_identity_provider', id: PROVIDER },
        outcome: 'success',
        details: { via: 'session' },
        requestId: 'r1',
        ip: '10.0.0.1',
        userAgent: 'test',
      },
    ])
    expect(s.notices).toEqual([
      {
        type: 'sso.break_glass_used',
        orgId: ORG,
        recipients: [OWNER, OWNER2],
        actorId: OWNER,
        payload: { providerId: PROVIDER, providerName: 'Acme Okta', ownerId: OWNER, ownerName: 'Dana', via: 'session', usedAt: '2026-12-01T10:00:00.000Z' },
        dedupeKey: `sso-break-glass:${PROVIDER}:session:s1`,
      },
    ])
    expect(s.metrics.breakGlass.get({ via: 'session' })).toBe(1)
    expect(s.log.entries().filter((e) => e.event === 'sso_break_glass')).toEqual([
      expect.objectContaining({ level: 'warn', org_id: ORG, provider_id: PROVIDER, user_id: OWNER, via: 'session' }),
    ])
    // a new session of the same owner is recorded again
    expect(await recordBreakGlass(s.deps, s.tx, session(OWNER, null, 's2'), { providerId: PROVIDER, principalKey: 'session:s2' }, s.req)).toBe(true)
    expect(s.audits).toHaveLength(2)
  })

  test('beyond the 3rd use of an organisation within 24 hours, each one counts sso_break_glass_excess_total and logs sso_break_glass_frequent', async () => {
    const s = setup()
    for (const n of [1, 2, 3]) await recordBreakGlass(s.deps, s.tx, session(OWNER, null, `s${n}`), { providerId: PROVIDER, principalKey: `session:s${n}` }, s.req)
    expect(s.metrics.breakGlassExcess.get({})).toBe(0)
    expect(s.log.entries().filter((e) => e.event === 'sso_break_glass_frequent')).toEqual([])
    for (const n of [4, 5]) await recordBreakGlass(s.deps, s.tx, session(OWNER, null, `s${n}`), { providerId: PROVIDER, principalKey: `session:s${n}` }, s.req)
    expect(s.metrics.breakGlassExcess.get({})).toBe(2)
    expect(s.log.entries().filter((e) => e.event === 'sso_break_glass_frequent')).toEqual([
      expect.objectContaining({ level: 'warn', org_id: ORG, provider_id: PROVIDER, uses_24h: 4 }),
      expect.objectContaining({ level: 'warn', org_id: ORG, provider_id: PROVIDER, uses_24h: 5 }),
    ])
    // a request of a session already recorded counts nothing more
    await recordBreakGlass(s.deps, s.tx, session(OWNER, null, 's5'), { providerId: PROVIDER, principalKey: 'session:s5' }, s.req)
    expect(s.metrics.breakGlassExcess.get({})).toBe(2)
  })

  test('a personal token is recorded as api_token, with the token as the actor', async () => {
    const s = setup()
    expect(await recordBreakGlass(s.deps, s.tx, token(OWNER, 'personal'), { providerId: PROVIDER, principalKey: 'token:t1' }, s.req)).toBe(true)
    expect(s.audits).toEqual([expect.objectContaining({ actor: { type: 'api_token', id: 't1' }, details: { via: 'api_token' } })])
    expect(s.notices).toEqual([expect.objectContaining({ payload: expect.objectContaining({ via: 'api_token', ownerId: OWNER }) })])
    expect(s.metrics.breakGlass.get({ via: 'api_token' })).toBe(1)
  })
})
