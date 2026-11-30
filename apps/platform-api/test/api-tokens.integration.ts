/**
 * API tokens against PostgreSQL (PLT-14 M1, steps 1 to 6 and 9 to 11): bearer authentication on `session_or_token`
 * routes, the intersection of role and scopes, the token's organisation, the identical 401 for every bad token (no
 * query for a broken checksum), ambiguous credentials, session-only routes, service tokens, the rate limits per
 * token, per organisation and per address, last use, idempotency keyed by the token, the audit actor, no token value
 * in logs or rows, and the added latency. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { Db } from '@nexgile/db'
import { generateApiToken } from '../src/auth/api-token-format.ts'
import { createAuditSink } from '../src/audit/sink.ts'
import { createApiTokenAuth, createApiTokenMetrics, ORG_TOKEN_LIMIT_PER_MINUTE, TOKEN_LIMIT_PER_MINUTE } from '../src/modules/api-tokens/auth.ts'
import { insertToken, type ServiceRole } from '../src/modules/api-tokens/store.ts'
import { testConfig } from '../src/config.ts'
import { PostgresIdempotencyStore } from '../src/http/middleware/idempotency.ts'
import { MemoryRateLimitStore } from '../src/http/middleware/rate-limit.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { createHttpMetrics, MetricsRegistry } from '../src/observability/metrics.ts'
import { createRunnerServices } from '../src/modules/runners/index.ts'
import { FakeRunnerProvider } from '../src/modules/runners/providers/fake.ts'
import { addMember, createOrg, orgsWorld, uniqueEmail, type OrgRef, type OrgsWorld, type Person, type WorldApp } from './helpers/two-orgs.ts'

let w: OrgsWorld
let app: WorldApp
let fake: FakeRunnerProvider
const minted: string[] = []
const apps: WorldApp[] = []

beforeAll(async () => {
  w = await orgsWorld()
  fake = new FakeRunnerProvider()
  const base = testConfig()
  const runners = createRunnerServices({ config: base, db: w.t.db, logger: createCapturingLogger({ level: 'warn' }).logger, metrics: createHttpMetrics(), auditSink: createAuditSink({ db: w.t.db, env: 'test' }), keys: w.deps.keys, now: () => w.clock.now, provider: fake, inProcess: false })
  app = w.app({ deps: { runners } })
  apps.push(app)
})
afterAll(async () => {
  fake?.close()
  await w?.close()
})

interface Org {
  org: OrgRef
  owner: Person
  admin: Person
  editor: Person
  viewer: Person
}
let k = 0
async function org(): Promise<Org> {
  const tag = `t${++k}-${Date.now().toString(36)}`
  const [owner, admin, editor, viewer] = await Promise.all(['owner', 'admin', 'editor', 'viewer'].map((r) => w.signIn(uniqueEmail(`${r}-${tag}`))))
  const o = await createOrg(w, owner!, `Tokens ${tag}`, tag)
  await addMember(w, o.id, admin!, 'admin')
  await addMember(w, o.id, editor!, 'editor')
  await addMember(w, o.id, viewer!, 'viewer')
  return { org: o, owner: owner!, admin: admin!, editor: editor!, viewer: viewer! }
}

/** A token row as the M2 routes will create it (the secret is shown here once). */
async function mint(o: Org, who: Person, scopes: string[], opts: { service?: ServiceRole; expiresInMs?: number } = {}): Promise<{ token: string; id: string }> {
  const at = new Date(w.clock.now)
  const { row, token } = await w.t.db.withOrg(o.org.id, (tx) =>
    insertToken(tx, {
      kind: opts.service ? 'service' : 'personal',
      userId: opts.service ? null : who.userId,
      name: `token ${minted.length + 1}`,
      scopes,
      serviceRole: opts.service ?? null,
      createdBy: who.userId,
      createdAt: at,
      expiresAt: new Date(at.getTime() + (opts.expiresInMs ?? 30 * 86_400_000)),
    }),
  )
  minted.push(token)
  return { token, id: row.id }
}

const bearer = (token: string, headers: Record<string, string> = {}) => ({ authorization: `Bearer ${token}`, ...headers })
const get = (token: string, path: string, headers: Record<string, string> = {}) => app.call(null, 'GET', path, undefined, bearer(token, headers))
const post = (token: string, path: string, body: unknown, headers: Record<string, string> = {}) => app.call(null, 'POST', path, body, bearer(token, headers))

let repoN = 0
async function repository(orgId: string): Promise<string> {
  const inst = Bun.randomUUIDv7()
  const id = Bun.randomUUIDv7()
  const now = new Date(w.clock.now)
  const n = ++repoN + Math.floor(Math.random() * 1_000_000)
  await w.t.admin`insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, created_at, updated_at)
    values (${inst}, ${orgId}, 'github', ${`tok${n}`}, ${`tok-${n}`}, 'organization', 'selected', ${now}, ${now})`
  await w.t.admin`insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${id}, ${orgId}, ${inst}, 'github', ${`tokr${n}`}, ${`tok-${n}/repo`}, 'main', true, ${`https://github.com/tok-${n}/repo`}, ${`https://github.com/tok-${n}/repo.git`}, ${now})`
  return id
}

describe('bearer authentication and scopes', () => {
  test('a personal token with only org:read: 200 on its organisation, the list holds only it; 403 with requiredScopes on invitations', async () => {
    const o = await org()
    const other = await createOrg(w, o.owner, `Other ${k}`, `other-${k}-${Date.now().toString(36)}`)
    const { token } = await mint(o, o.owner, ['org:read'])
    expect(token).toMatch(/^ngp_[A-Za-z0-9_-]{49}$/)
    const one = await get(token, `/api/v1/orgs/${o.org.id}`)
    expect([one.status, one.body.org?.id, one.body.myRole]).toEqual([200, o.org.id, 'owner'])
    const list = await get(token, '/api/v1/orgs')
    expect([list.status, list.body.items.map((i: { id: string }) => i.id)]).toEqual([200, [o.org.id]])
    // the same person's cookie sees both organisations
    expect((await w.call(o.owner, 'GET', '/api/v1/orgs')).body.items.map((i: { id: string }) => i.id).sort()).toEqual([o.org.id, other.id].sort())
    const invite = await post(token, `/api/v1/orgs/${o.org.id}/invitations`, { email: uniqueEmail('x', 'example.com'), role: 'viewer' })
    expect([invite.status, invite.body.error?.code, invite.body.error?.details]).toEqual([403, 'forbidden', { requiredScopes: ['members:write'] }])
    expect(invite.headers.get('www-authenticate')).toBe('Bearer error="insufficient_scope", scope="members:write"')
    // the token's organisation only: another organisation of the same owner is a non-member's 404
    const elsewhere = await get(token, `/api/v1/orgs/${other.id}`)
    expect(elsewhere.status).toBe(404)
    expect(elsewhere.text).not.toContain(other.id)
  })

  test('role and scope are intersected: an editor’s members:write token gets 403; an admin’s invites, audited with actor_type api_token', async () => {
    const o = await org()
    const editors = await mint(o, o.editor, ['members:write'])
    const r = await post(editors.token, `/api/v1/orgs/${o.org.id}/invitations`, { email: uniqueEmail('e', 'example.com'), role: 'viewer' })
    expect([r.status, r.body.error?.code]).toEqual([403, 'forbidden'])
    const admins = await mint(o, o.admin, ['members:write'])
    const ok = await post(admins.token, `/api/v1/orgs/${o.org.id}/invitations`, { email: uniqueEmail('a', 'example.com'), role: 'viewer' })
    expect(ok.status).toBe(201)
    const rows = (await w.t.admin`select actor_type, actor_id from audit_events where org_id = ${o.org.id} and action = 'invitation.created'`) as Array<{ actor_type: string; actor_id: string }>
    expect(rows).toEqual([{ actor_type: 'api_token', actor_id: admins.id }])
    // a demoted admin's token loses the right at the next request
    await w.t.admin`update memberships set role = 'viewer' where org_id = ${o.org.id} and user_id = ${o.admin.userId}`
    expect((await post(admins.token, `/api/v1/orgs/${o.org.id}/invitations`, { email: uniqueEmail('b', 'example.com'), role: 'viewer' })).status).toBe(403)
  })

  test('unknown, expired, revoked, broken-checksum, malformed and garbage tokens: the same 401 apart from requestId; known ones audited once an hour', async () => {
    const o = await org()
    const expired = await mint(o, o.owner, ['org:read'], { expiresInMs: 1000 })
    const revoked = await mint(o, o.owner, ['org:read'])
    await w.t.admin`update api_tokens set revoked_at = now(), revoked_reason = 'revoked' where id = ${revoked.id}`
    w.clock.now += 2000
    const valid = await mint(o, o.owner, ['org:read'])
    const broken = `${valid.token.slice(0, -1)}${valid.token.endsWith('A') ? 'B' : 'A'}`
    const cases = { unknown: generateApiToken('personal').token, expired: expired.token, revoked: revoked.token, broken, malformed: 'ngp_wrong', garbage: 'abc.def' }
    const bodies: string[] = []
    for (const [name, token] of Object.entries(cases)) {
      const r = await get(token, `/api/v1/orgs/${o.org.id}`)
      expect([name, r.status, r.headers.get('www-authenticate')]).toEqual([name, 401, 'Bearer error="invalid_token"'])
      const { requestId: _drop, ...rest } = r.body.error
      bodies.push(JSON.stringify(rest))
    }
    expect(new Set(bodies).size).toBe(1)
    expect(JSON.parse(bodies[0]!)).toEqual({ code: 'unauthenticated', message: expect.any(String) })
    // again: still one row per known token
    await get(expired.token, `/api/v1/orgs/${o.org.id}`)
    const audited = (await w.t.admin`select target_id, details from audit_events where org_id = ${o.org.id} and action = 'auth.api_token_rejected' order by target_id`) as Array<{ target_id: string; details: Record<string, unknown> }>
    expect(audited.map((a) => [a.target_id, a.details.reason]).sort()).toEqual([[expired.id, 'expired'], [revoked.id, 'revoked']].sort())
    // the reasons are in the log, with the id of known tokens
    const lines = app.logs().filter((e) => e.event === 'api_token_auth_failed')
    expect(lines.map((l) => l.reason)).toEqual(expect.arrayContaining(['unknown', 'expired', 'revoked', 'malformed']))
    expect(lines.find((l) => l.reason === 'expired')).toMatchObject({ actor_type: 'api_token', actor_id: expired.id })
    expect(app.deps.metrics.registry.render()).toMatch(/api_token_auth_failures_total\{reason="(unknown|malformed)"\} [1-9]/)
  })

  test('a broken checksum costs no query; an unknown well-formed token exactly one lookup', async () => {
    let calls = 0
    const counting = new Proxy(w.t.db, {
      get(target, prop, receiver) {
        const v = Reflect.get(target, prop, receiver)
        if (typeof v === 'function' && ['system', 'withOrg', 'withUser', 'tx'].includes(String(prop))) {
          return (...args: unknown[]) => {
            calls += 1
            return (v as (...a: unknown[]) => unknown).apply(target, args)
          }
        }
        return v
      },
    }) as Db
    const auth = createApiTokenAuth({ db: counting, now: () => w.clock.now, log: createCapturingLogger({ level: 'warn' }).logger, metrics: createApiTokenMetrics(new MetricsRegistry()), rateLimitStore: new MemoryRateLimitStore({ cleanupIntervalMs: 0 }), auditSink: createAuditSink({ db: w.t.db, env: 'test' }), sessionCookie: 'nexgile_session' })
    const t = generateApiToken('service').token
    const broken = `${t.slice(0, -1)}${t.endsWith('A') ? 'B' : 'A'}`
    expect(await auth.authenticateApiToken(broken, { ip: '10.0.0.1' })).toEqual({ ok: false, reason: 'malformed' })
    expect(await auth.authenticateApiToken('ngs_short', { ip: '10.0.0.1' })).toEqual({ ok: false, reason: 'malformed' })
    expect(calls).toBe(0)
    expect(await auth.authenticateApiToken(t, { ip: '10.0.0.1' })).toEqual({ ok: false, reason: 'unknown' })
    expect(calls).toBe(1)
  })

  test('a session cookie and a bearer token together: 400; a bearer token on a session-only route: 401 without a lookup', async () => {
    const o = await org()
    const { token } = await mint(o, o.owner, ['org:read'])
    const both = await app.call(o.owner, 'GET', `/api/v1/orgs/${o.org.id}`, undefined, bearer(token))
    expect([both.status, both.body.error?.code, both.body.error?.details]).toEqual([400, 'bad_request', { reason: 'ambiguous_credentials' }])
    for (const [method, path] of [['GET', '/api/v1/me'], ['POST', '/api/v1/orgs'], ['GET', `/api/v1/orgs/${o.org.id}/secrets`], ['DELETE', `/api/v1/orgs/${o.org.id}`]] as const) {
      const r = await app.call(null, method, path, method === 'POST' ? { name: 'x', slug: `x-${k}-${Date.now().toString(36)}` } : undefined, bearer(token))
      expect([method, path, r.status]).toEqual([method, path, 401])
    }
    // the organisation is still there
    expect((await w.call(o.owner, 'GET', `/api/v1/orgs/${o.org.id}`)).status).toBe(200)
  })

  test('a service token acts with its role, not its creator’s, and keeps working when the creator leaves', async () => {
    const o = await org()
    const repo = await repository(o.org.id)
    const viewerToken = await mint(o, o.owner, ['workspaces:write', 'workspaces:read'], { service: 'viewer' })
    const create = (token: string, name: string, key?: string) =>
      post(token, `/api/v1/orgs/${o.org.id}/workspaces`, { name, repositoryIds: [repo] }, key ? { 'idempotency-key': key } : {})
    expect((await create(viewerToken.token, 'by-viewer-token')).status).toBe(403)
    expect((await get(viewerToken.token, `/api/v1/orgs/${o.org.id}/workspaces`)).status).toBe(200)
    const editorToken = await mint(o, o.admin, ['workspaces:write'], { service: 'editor' })
    const made = await create(editorToken.token, 'by-editor-token')
    expect(made.status).toBe(201)
    expect(made.body.workspace.owner.userId).toBe(o.admin.userId)
    // the creator leaves the organisation: the service token still works with its own role, but a workspace it would
    // create is owned by its creator, who is no member any more: 409 token_creator_left, nothing created
    await w.t.admin`delete from memberships where org_id = ${o.org.id} and user_id = ${o.admin.userId}`
    expect((await get(viewerToken.token, `/api/v1/orgs/${o.org.id}/workspaces`)).status).toBe(200)
    expect((await get(editorToken.token, `/api/v1/orgs/${o.org.id}/workspaces`)).status).toBe(403)
    const editorReads = await mint(o, o.owner, ['workspaces:read', 'workspaces:write'], { service: 'editor' })
    expect((await get(editorReads.token, `/api/v1/orgs/${o.org.id}/workspaces`)).status).toBe(200)
    const orphan = await mint(o, o.editor, ['workspaces:write'], { service: 'editor' })
    await w.t.admin`delete from memberships where org_id = ${o.org.id} and user_id = ${o.editor.userId}`
    const refused = await create(orphan.token, 'after-the-creator-left')
    expect([refused.status, refused.body.error?.details?.reason]).toEqual([409, 'token_creator_left'])
    expect((await w.t.admin`select count(*)::int as n from workspaces where org_id = ${o.org.id} and name = 'after-the-creator-left'`)[0].n).toBe(0)
    const audit = (await w.t.admin`select actor_type, actor_id from audit_events where org_id = ${o.org.id} and action = 'workspace.created' order by occurred_at`) as Array<{ actor_type: string; actor_id: string }>
    expect(audit.map((a) => [a.actor_type, a.actor_id])).toEqual([['api_token', editorToken.id]])
  })

  test('the same Idempotency-Key and body with a service token create one workspace; the stored answer is keyed token:<id>', async () => {
    const o = await org()
    const repo = await repository(o.org.id)
    const svc = await mint(o, o.owner, ['workspaces:write'], { service: 'admin' })
    // the stored answers in PostgreSQL, as main.ts keeps them
    const pg = w.app({ deps: { runners: app.deps.runners, idempotency: new PostgresIdempotencyStore(w.t.db) } })
    apps.push(pg)
    const post = (token: string, path: string, body: unknown, headers: Record<string, string> = {}) => pg.call(null, 'POST', path, body, bearer(token, headers))
    const key = `idem-${Bun.randomUUIDv7()}`
    const body = { name: 'idempotent', repositoryIds: [repo] }
    const first = await post(svc.token, `/api/v1/orgs/${o.org.id}/workspaces`, body, { 'idempotency-key': key })
    const again = await post(svc.token, `/api/v1/orgs/${o.org.id}/workspaces`, body, { 'idempotency-key': key })
    expect([first.status, again.status]).toEqual([201, 201])
    expect(again.body.workspace.id).toBe(first.body.workspace.id)
    expect((await w.t.admin`select count(*)::int as n from workspaces where org_id = ${o.org.id} and name = 'idempotent'`)[0].n).toBe(1)
    const keys = (await w.t.admin`select principal_key from idempotency_keys where principal_key like ${`token:%`}`) as Array<{ principal_key: string }>
    expect(keys.map((r) => r.principal_key)).toContain(`token:${svc.id}`)
  })
})

describe('rate limits and last use', () => {
  test('the 601st request of one token in a minute: 429 with Retry-After; the organisation’s tokens together after 3000', async () => {
    const o = await org()
    const a = await mint(o, o.owner, ['org:read'])
    const b = await mint(o, o.owner, ['org:read'])
    w.clock.now = Math.floor(w.clock.now / 60_000) * 60_000 + 1000
    // 599 counted straight in the store, then the 600th through a request, then the 601st
    const store = app.deps.rateLimitStore
    for (let i = 0; i < TOKEN_LIMIT_PER_MINUTE - 1; i += 1) await store.hit(`api_token|token:${a.id}`, TOKEN_LIMIT_PER_MINUTE, 60)
    expect((await get(a.token, `/api/v1/orgs/${o.org.id}`)).status).toBe(200)
    const refused = await get(a.token, `/api/v1/orgs/${o.org.id}`)
    expect([refused.status, refused.body.error?.code, Number(refused.headers.get('retry-after')) > 0]).toEqual([429, 'rate_limited', true])
    // another token of the organisation is not limited by a's count, until the organisation's 3000 are used
    expect((await get(b.token, `/api/v1/orgs/${o.org.id}`)).status).toBe(200)
    for (let i = 0; i < ORG_TOKEN_LIMIT_PER_MINUTE; i += 1) await store.hit(`api_token|org:${o.org.id}`, ORG_TOKEN_LIMIT_PER_MINUTE, 60)
    expect((await get(b.token, `/api/v1/orgs/${o.org.id}`)).status).toBe(429)
    // a cookie of the same organisation is not counted against its tokens
    expect((await w.call(o.owner, 'GET', `/api/v1/orgs/${o.org.id}`)).status).toBe(200)
    w.clock.now += 3 * 60_000
    expect((await get(b.token, `/api/v1/orgs/${o.org.id}`)).status).toBe(200)
  })

  test('the 31st failed bearer authentication from one address in a minute: 429, even for a valid token; another address is not affected', async () => {
    const o = await org()
    const { token } = await mint(o, o.owner, ['org:read'])
    w.clock.now = Math.floor(w.clock.now / 60_000) * 60_000 + 1000
    const ip = { 'x-test-ip': '198.51.100.77' }
    for (let i = 0; i < 30; i += 1) expect((await get(generateApiToken('personal').token, `/api/v1/orgs/${o.org.id}`, ip)).status).toBe(401)
    const valid = await get(token, `/api/v1/orgs/${o.org.id}`, ip)
    expect([valid.status, Number(valid.headers.get('retry-after')) > 0]).toEqual([429, true])
    expect((await get(token, `/api/v1/orgs/${o.org.id}`, { 'x-test-ip': '198.51.100.78' })).status).toBe(200)
    w.clock.now += 3 * 60_000
    expect((await get(token, `/api/v1/orgs/${o.org.id}`, ip)).status).toBe(200)
  })

  test('last_used_at and last_used_ip: written on first use, not again within 5 minutes, then again', async () => {
    const o = await org()
    const { token, id } = await mint(o, o.owner, ['org:read'])
    const used = async () => ((await w.t.admin`select last_used_at, host(last_used_ip) as ip from api_tokens where id = ${id}`) as Array<{ last_used_at: Date | null; ip: string | null }>)[0]!
    expect((await used()).last_used_at).toBeNull()
    await get(token, `/api/v1/orgs/${o.org.id}`, { 'x-test-ip': '203.0.113.5' })
    const first = await used()
    expect([first.last_used_at?.getTime(), first.ip]).toEqual([w.clock.now, '203.0.113.5'])
    w.clock.now += 4 * 60_000
    await get(token, `/api/v1/orgs/${o.org.id}`, { 'x-test-ip': '203.0.113.6' })
    expect((await used()).ip).toBe('203.0.113.5')
    w.clock.now += 2 * 60_000
    await get(token, `/api/v1/orgs/${o.org.id}`, { 'x-test-ip': '203.0.113.6' })
    expect((await used()).ip).toBe('203.0.113.6')
  })
})

describe('non-functional', () => {
  test('bearer authentication adds at most 2 ms at p95 (1,000 requests each, against the same route by cookie)', async () => {
    const o = await org()
    const { token } = await mint(o, o.owner, ['org:read'])
    const path = `/api/v1/orgs/${o.org.id}`
    const run = async (call: () => Promise<{ status: number }>) => {
      const times: number[] = []
      for (let i = 0; i < 1000; i += 1) {
        const t0 = performance.now()
        const r = await call()
        times.push(performance.now() - t0)
        if (r.status !== 200) throw new Error(`answered ${r.status}`)
        // stay below the per-route and per-token limits (sliding windows): two minutes on every 200 requests
        if (i % 200 === 199) w.clock.now += 121_000
      }
      times.sort((a, b) => a - b)
      return { p50: times[499]!, p95: times[949]! }
    }
    // warm up both paths
    for (let i = 0; i < 20; i += 1) {
      await get(token, path)
      await w.call(o.owner, 'GET', path)
    }
    w.clock.now += 61_000
    const cookie = await run(() => app.call(o.owner, 'GET', path))
    const bearerTimes = await run(() => get(token, path))
    console.log(`GET /api/v1/orgs/:orgId, 1,000 each: cookie p50 ${cookie.p50.toFixed(2)} ms p95 ${cookie.p95.toFixed(2)} ms; bearer p50 ${bearerTimes.p50.toFixed(2)} ms p95 ${bearerTimes.p95.toFixed(2)} ms`)
    expect(bearerTimes.p95 - cookie.p95).toBeLessThanOrEqual(2)
  }, 120_000)

  test('no token value in any log line, audit row, job payload or stored idempotent answer', async () => {
    expect(minted.length).toBeGreaterThan(10)
    const texts = [
      ...apps.flatMap((a) => a.logs().map((e) => JSON.stringify(e))),
      ...((await w.t.admin`select details::text as t from audit_events`) as Array<{ t: string }>).map((r) => r.t),
      ...((await w.t.admin`select payload::text as t from jobs`) as Array<{ t: string }>).map((r) => r.t),
      ...((await w.t.admin`select coalesce(response_body::text, '') || principal_key as t from idempotency_keys`) as Array<{ t: string }>).map((r) => r.t),
    ]
    const found = texts.filter((t) => minted.some((m) => t.includes(m)) || /\bng[ps]_[A-Za-z0-9_-]{49}\b/.test(t))
    expect(found).toEqual([])
  })
})
