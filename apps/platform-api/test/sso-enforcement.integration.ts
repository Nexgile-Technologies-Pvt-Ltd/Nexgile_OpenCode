/**
 * Single sign-on enforcement against PostgreSQL (PLT-18 M4, step 7): Acme verifies its domain, activates its own
 * OpenID Connect provider (a second fake OIDC server of server-core) and turns enforcement on with
 * `PATCH /api/v1/orgs/:orgId/sso/settings`. Then a member of the domain who signed in through the default provider
 * gets 403 `sso_required` (with `signInUrl`) on Acme's routes, with a personal API token and on a gateway upgrade, and
 * gets in once signed in through Acme's provider; a contractor of another domain is not affected; an owner gets in
 * through the default provider and `sso.break_glass_used` is written once per session, with one notice to the other
 * owner; the kill switch `PLATFORM_SSO_ENFORCEMENT_OFF=1` lets the member in while `enforced` stays true; a lapsed
 * domain and a disabled provider end enforcement. An app a member allowed in a session of Acme's provider gets in until that
 * session ends, one allowed in another session does not, and the specs agent works for every member. The settings route's own refusals are here too, and who may call the
 * provider and settings routes (acceptance criterion 7; the domain routes' are in sso-domains.integration.ts). Run by
 * `bun run test:platform` with TEST_DATABASE_URL.
 *
 * A single sign-on session older than `session_max_hours` (401) and disabling a provider revoking its sessions are in
 * test/sso-oidc.integration.ts.
 */
import { createHash, randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { SsoProvider } from '@nexgile/platform-client'
import { startFakeOidcServer, type FakeOidcServer } from '../../../packages/server-core/src/account/__tests__/fake-oidc-server.ts'
import { createAuditSink } from '../src/audit/sink.ts'
import { dbAuthorizer, ResourceGrantRegistry } from '../src/authz/authorize.ts'
import { Lifecycle } from '../src/lifecycle.ts'
import { createGateway, type Gateway } from '../src/modules/gateway/index.ts'
import { workspaceGrantResolver } from '../src/modules/runners/access.ts'
import type { DomainTxtResolver } from '../src/modules/sso/dns.ts'
import { issueInternalAgentToken } from '../src/modules/oauth/internal-agent.ts'
import { createSsoMetrics } from '../src/modules/sso/metrics.ts'
import { PlansFile } from '../src/modules/usage/limits.ts'
import { assignPlan, upsertPlans } from '../src/modules/usage/plans.ts'
import { MetricsRegistry } from '../src/observability/metrics.ts'
import { startServers, WebSocketRouteRegistry, type RunningServers } from '../src/server.ts'
import { specsCoreResolvers } from '../src/specs/authz.ts'
import { isRefused, RawWs } from '../scripts/lib/raw-ws.ts'
import devPlans from './fixtures/plans/dev-plans.json'
import { guardedValue } from './helpers/secret-guard.ts'
import { authorize, callback, me, setCookies, startSignIn } from './helpers/sign-in.ts'
import { addMember, BASE, createOrg, orgsWorld, uniqueEmail, type Answer, type OrgRef, type OrgsWorld, type Person, type WorldApp } from './helpers/two-orgs.ts'

setDefaultTimeout(30_000)

let w: OrgsWorld
let idp: FakeOidcServer
const IDP_SECRET = guardedValue()
const zone = new Map<string, string[][]>()
const dns: DomainTxtResolver = { resolveTxt: async (name) => zone.get(name) ?? [] }
const ssoMetrics = createSsoMetrics(new MetricsRegistry())
let app: WorldApp
let auditSink: ReturnType<typeof createAuditSink>

beforeAll(async () => {
  w = await orgsWorld()
  auditSink = createAuditSink({ db: w.t.db, env: 'test' })
  await upsertPlans(w.t.db, PlansFile.parse(devPlans))
  idp = await startFakeOidcServer({ clientId: 'acme-enforce', clientSecret: IDP_SECRET, users: [], license: null, now: () => w.clock.now })
  app = w.app({ deps: { sso: { dns, metrics: ssoMetrics, providers: new Map() } } })
})
afterAll(async () => {
  await idp?.close()
  await w?.close()
})

interface Acme {
  org: OrgRef
  domain: string
  owner: Person
  /** A second session of the owner, through the default provider too. */
  ownerAgain: Person
  owner2: Person
  member: Person
  contractor: Person
  provider: SsoProvider
}

const error = (a: Answer) => [a.status, a.body.error?.code, a.body.error?.details?.reason]
const settings = (o: { org: OrgRef }) => `/api/v1/orgs/${o.org.id}/sso/settings`
const providersOf = (o: { org: OrgRef }) => `/api/v1/orgs/${o.org.id}/sso/providers`
const orgAudit = async (orgId: string, action: string) =>
  (await w.t.admin`select actor_type, actor_id, target_type, target_id, details from audit_events where org_id = ${orgId} and action = ${action} order by occurred_at, id`) as Array<Record<string, any>>
const notices = async (userId: string, type: string) => (await w.t.admin`select org_id, payload from notifications where user_id = ${userId} and type = ${type}`) as Array<Record<string, any>>

let k = 0
/**
 * Acme: everyone signs in through the default provider first (owner twice, a second owner, a member of the domain, a
 * contractor of another), then the domain is verified and the provider created, tested and activated. Enforcement
 * is still off.
 */
async function acme(): Promise<Acme> {
  const tag = `enf${++k}-${Date.now().toString(36)}`
  const domain = `${tag}.test`
  const owner = await app.signIn(`owner@${domain}`)
  const ownerAgain = await app.signIn(`owner@${domain}`)
  const owner2 = await app.signIn(`owner2@${domain}`)
  const member = await app.signIn(`member@${domain}`)
  const contractor = await app.signIn(uniqueEmail(`contractor-${tag}`, 'elsewhere.test'))
  const org = await createOrg(app, owner, `Acme ${tag}`, tag)
  await addMember(w, org.id, owner2, 'owner')
  await addMember(w, org.id, member, 'editor')
  await addMember(w, org.id, contractor, 'editor')
  await assignPlan({ db: w.t.db, auditSink }, { org: org.id, planId: 'sso-test', overrides: {}, operator: 'sso-test' })
  const added = await app.call(owner, 'POST', `/api/v1/orgs/${org.id}/domains`, { domain })
  expect([added.status, added.text]).toEqual([201, added.text])
  zone.set(added.body.record.name, [[added.body.record.value]])
  expect((await app.call(owner, 'POST', `/api/v1/orgs/${org.id}/domains/${added.body.id}/verify`, undefined)).body.domain?.state).toBe('verified')
  const made = await app.call(owner, 'POST', providersOf({ org }), {
    kind: 'oidc',
    displayName: 'Acme sign-in',
    oidcIssuer: idp.issuer,
    oidcClientId: idp.clientId,
    oidcClientSecret: IDP_SECRET,
    attributeMap: { email: 'email', name: 'name' },
  })
  expect([made.status, made.text]).toEqual([201, made.text])
  const test = await app.call(owner, 'POST', `${providersOf({ org })}/${made.body.id}/test`, undefined)
  const binding = Object.fromEntries(Object.entries(setCookies({ headers: test.headers } as Response)).filter(([n]) => n.endsWith('nexgile_signin')))
  const back = await callback(await authorize(test.body.url, BASE), binding, { fetch: app.fetch })
  expect(back.headers.get('location')).toBe(`/o/${org.slug}/settings/sso?test=succeeded`)
  const active = await app.call(owner, 'POST', `${providersOf({ org })}/${made.body.id}/activate`, undefined)
  expect([active.status, active.body.state]).toEqual([200, 'active'])
  return { org, domain, owner, ownerAgain, owner2, member, contractor, provider: SsoProvider.parse(active.body) }
}

/** A sign-in through Acme's provider (the email's domain routes it there), as a person. */
async function ssoSignIn(email: string): Promise<Person> {
  const started = await startSignIn(BASE, { loginHint: email, returnTo: '/' }, { fetch: app.fetch })
  expect(started.authorizeUrl.startsWith(`${idp.issuer}/authorize?`)).toBe(true)
  const res = await callback(await authorize(started.authorizeUrl, BASE), started.binding, { fetch: app.fetch })
  const session = Object.entries(setCookies(res)).find(([name, value]) => name.endsWith('nexgile_session') && value !== '')
  if (!session) throw new Error(`no session: ${res.status} ${res.headers.get('location')}`)
  const cookie = `${session[0]}=${session[1]}`
  const who = await me(BASE, cookie, { fetch: app.fetch })
  return { cookie, token: session[1], csrfToken: who.body.csrfToken, userId: who.body.user.id, sessionId: who.body.session.id, email }
}

/** A coding agent `person` connects in their session: registered (or `client` again), allowed, its code exchanged. */
async function connectApp(person: Person, name: string, client?: string): Promise<{ client: string; token: string }> {
  const redirect = 'http://127.0.0.1:7123/callback'
  const json = { 'content-type': 'application/json' }
  const id = client ?? ((await (await app.fetch(`${BASE}/api/v1/oauth/register`, { method: 'POST', headers: json, body: JSON.stringify({ client_name: name, redirect_uris: [redirect] }) })).json()) as { client_id: string }).client_id
  const verifier = guardedValue().padEnd(43, 'x')
  const challenge = createHash('sha256').update(verifier).digest('base64url')
  const query = new URLSearchParams({ response_type: 'code', client_id: id, redirect_uri: redirect, code_challenge: challenge, code_challenge_method: 'S256', resource: `${BASE}/mcp` })
  const asked = await app.fetch(`${BASE}/api/v1/oauth/authorize?${query}`, { redirect: 'manual' })
  const request = new URL(asked.headers.get('location')!, BASE).searchParams.get('request')
  expect((await app.call(person, 'GET', `/api/v1/oauth/requests/${request}`)).status).toBe(200)
  const allowed = await app.call(person, 'POST', `/api/v1/oauth/requests/${request}/decision`, { allow: true })
  const code = new URL(allowed.body.redirectTo).searchParams.get('code')!
  const answer = await app.fetch(`${BASE}/api/v1/oauth/token`, { method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code', client_id: id, code, redirect_uri: redirect, code_verifier: verifier }) })
  expect(answer.status).toBe(200)
  return { client: id, token: ((await answer.json()) as { access_token: string }).access_token }
}

/** One tool call of the Specs MCP endpoint, as a client sends it. */
async function mcpCall(token: string, tool: string, args: Record<string, unknown>): Promise<any> {
  const res = await app.fetch(`${BASE}/mcp`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args } }),
  })
  const text = await res.text()
  return (JSON.parse(/^data: (.*)$/m.exec(text)?.[1] ?? text) as { result: unknown }).result
}

const signInUrl = (o: Acme) => `/api/v1/auth/sso/${o.org.slug}?returnTo=${encodeURIComponent(`/o/${o.org.slug}/agents`)}`

describe('turning enforcement on (step 8 settings)', () => {
  test('PATCH …/sso/settings changes the active provider: audited with the field names; 409 without an active provider or a verified domain', async () => {
    const o = await acme()
    const on = await app.call(o.owner, 'PATCH', settings(o), { enforced: true, jitEnabled: true, defaultRole: 'editor', sessionMaxHours: 12 })
    expect([on.status, on.body]).toEqual([200, { providerId: o.provider.id, enforced: true, jitEnabled: true, defaultRole: 'editor', groupRoles: [], groupsAttribute: null, sessionMaxHours: 12 }])
    expect(on.headers.get('cache-control')).toBe('no-store')
    expect((await app.call(o.owner, 'GET', `${providersOf(o)}/${o.provider.id}`)).body).toMatchObject({ enforced: true, jitEnabled: true, defaultRole: 'editor', sessionMaxHours: 12 })
    // the same values again change nothing and write nothing
    expect((await app.call(o.owner, 'PATCH', settings(o), { enforced: true })).status).toBe(200)
    expect((await orgAudit(o.org.id, 'sso.settings.changed')).map((r) => [r.actor_id, r.target_id, r.details])).toEqual([
      [o.owner.userId, o.provider.id, { fields: ['enforced', 'jit_enabled', 'default_role', 'session_max_hours'], enforced: true }],
    ])
    // a member who is not an owner may not (org.sso.manage); an empty body is refused
    expect((await app.call(o.contractor, 'PATCH', settings(o), { enforced: false })).status).toBe(403)
    expect(error(await app.call(o.owner, 'PATCH', settings(o), {}))[0]).toBe(400)

    // disabling the provider turns enforcement off; then there is no active provider
    const off = await app.call(o.owner, 'POST', `${providersOf(o)}/${o.provider.id}/disable`, undefined)
    expect([off.status, off.body.enforced]).toEqual([200, false])
    expect(error(await app.call(o.owner, 'PATCH', settings(o), { enforced: true }))).toEqual([409, 'conflict', 'no_active_provider'])
  })

  test('enforced: true needs a verified domain', async () => {
    const o = await acme()
    const domains = await app.call(o.owner, 'GET', `/api/v1/orgs/${o.org.id}/domains`)
    for (const d of domains.body.items) expect((await app.call(o.owner, 'DELETE', `/api/v1/orgs/${o.org.id}/domains/${d.id}`, undefined)).status).toBe(204)
    expect(error(await app.call(o.owner, 'PATCH', settings(o), { enforced: true }))).toEqual([409, 'conflict', 'no_verified_domain'])
    // the other settings need none
    expect((await app.call(o.owner, 'PATCH', settings(o), { jitEnabled: true })).body.jitEnabled).toBe(true)
  })
})

describe('who may (acceptance criterion 7, provider and settings routes)', () => {
  /** Every provider and settings route, as [method, path, body]; the domain routes are in sso-domains.integration.ts. */
  const routes = (o: Acme): Array<[string, string, unknown]> => {
    const one = `${providersOf(o)}/${o.provider.id}`
    return [
      ['GET', providersOf(o), undefined],
      ['POST', providersOf(o), { kind: 'oidc', displayName: 'Another', oidcIssuer: idp.issuer, oidcClientId: idp.clientId, oidcClientSecret: IDP_SECRET }],
      ['GET', one, undefined],
      ['PATCH', one, { displayName: 'Renamed' }],
      ['POST', `${one}/test`, undefined],
      ['POST', `${one}/activate`, undefined],
      ['POST', `${one}/disable`, undefined],
      ['DELETE', one, undefined],
      ['PATCH', settings(o), { enforced: true }],
    ]
  }
  const writes = (o: Acme) => routes(o).filter(([method]) => method !== 'GET')
  const unchanged = async (o: Acme) => {
    const now = await app.call(o.owner, 'GET', `${providersOf(o)}/${o.provider.id}`)
    expect([now.status, now.body.state, now.body.displayName, now.body.enforced]).toEqual([200, 'active', 'Acme sign-in', false])
    expect((await app.call(o.owner, 'GET', providersOf(o))).body.items).toHaveLength(1)
  }

  test('owners only: admins, editors and viewers get 403 on every route; an owner of another organisation 404; the reads without a sign-in 401', async () => {
    const o = await acme()
    const admin = await app.signIn(uniqueEmail('admin', o.domain))
    const viewer = await app.signIn(uniqueEmail('viewer', o.domain))
    await addMember(w, o.org.id, admin, 'admin')
    await addMember(w, o.org.id, viewer, 'viewer')
    const stranger = await app.signIn(uniqueEmail('stranger', 'elsewhere.test'))
    await createOrg(app, stranger, `Elsewhere ${o.org.slug}`, `else-${o.org.slug}`)
    for (const [method, path, body] of routes(o)) {
      // the contractor is an editor of another domain, so enforcement (off here anyway) is not what refuses them
      for (const who of [admin, o.contractor, viewer]) expect([method, path, ...error(await app.call(who, method, path, body))]).toEqual([method, path, 403, 'forbidden', undefined])
      expect([method, path, ...error(await app.call(stranger, method, path, body))]).toEqual([method, path, 404, 'not_found', undefined])
      if (method === 'GET') expect([method, path, ...error(await app.call(null, method, path, body))]).toEqual([method, path, 401, 'unauthenticated', undefined])
    }
    await unchanged(o)
  })

  test('every write needs a sign-in within 5 minutes (401 reauth_required with a signInUrl); the reads do not', async () => {
    const o = await acme()
    w.clock.now += 301_000
    for (const [method, path, body] of writes(o)) {
      const res = await app.call(o.owner, method, path, body)
      expect([method, path, ...error(res)]).toEqual([method, path, 401, 'reauth_required', undefined])
      expect(res.body.error.details.signInUrl).toMatch(/^\/api\/v1\/auth\/sign-in\?prompt=login&returnTo=/)
    }
    await unchanged(o)
  })

  test('a person of the provider signs in again there, not at the account server, where they have no account; and then the write works', async () => {
    const o = await acme()
    const sso = await ssoSignIn(o.owner.email)
    w.clock.now += 301_000
    const refused = await app.call(sso, 'POST', `/api/v1/orgs/${o.org.id}/domains`, { domain: `more-${o.domain}` })
    expect([...error(refused), refused.body.error.details]).toEqual([401, 'reauth_required', undefined, { signInUrl: `/api/v1/auth/sso/${o.org.slug}?prompt=login&returnTo=%2F` }])
    const again = await app.fetch(`${BASE}${refused.body.error.details.signInUrl}`, { redirect: 'manual', headers: { cookie: sso.cookie } })
    const target = new URL(again.headers.get('location')!)
    expect([target.origin, target.searchParams.get('prompt')]).toEqual([new URL(idp.issuer).origin, 'login'])
    // the provider is switched off meanwhile: nobody signs in there any more, and its sessions are over
    await app.call(o.owner2 && (await app.signIn(o.owner2.email)), 'POST', `${providersOf(o)}/${o.provider.id}/disable`, undefined)
    expect((await app.call(sso, 'GET', `/api/v1/orgs/${o.org.id}`)).status).toBe(401)
  })

  test('a plan without features.sso: 402 quota_exceeded with limitKey features.sso on every route, also for a provider left from before', async () => {
    const o = await acme()
    await assignPlan({ db: w.t.db, auditSink }, { org: o.org.id, planId: 'team-test', overrides: {}, operator: 'sso-test' })
    for (const [method, path, body] of routes(o)) {
      const res = await app.call(o.owner, method, path, body)
      expect([method, path, ...error(res), res.body.error?.details?.limitKey]).toEqual([method, path, 402, 'quota_exceeded', undefined, 'features.sso'])
    }
    await assignPlan({ db: w.t.db, auditSink }, { org: o.org.id, planId: 'sso-test', overrides: {}, operator: 'sso-test' })
    await unchanged(o)
  })
})

describe('with enforcement on (acceptance criterion 4)', () => {
  let o: Acme
  beforeAll(async () => {
    o = await acme()
    expect((await app.call(o.owner, 'PATCH', settings(o), { enforced: true })).status).toBe(200)
  })

  test("a member of the domain who signed in through the default provider gets 403 sso_required with signInUrl on Acme's routes", async () => {
    const before = ssoMetrics.enforcementRefusals.get()
    for (const path of [`/api/v1/orgs/${o.org.id}`, `/api/v1/orgs/${o.org.id}/members`, `/api/v1/orgs/${o.org.id}/workspaces`]) {
      const res = await app.call(o.member, 'GET', path)
      expect([res.status, res.body.error?.code, res.body.error?.details]).toEqual([403, 'sso_required', { signInUrl: signInUrl(o) }])
    }
    // a write too, before anything else is looked at
    expect(error(await app.call(o.member, 'PATCH', `/api/v1/orgs/${o.org.id}`, { name: 'Taken over' }))[1]).toBe('sso_required')
    expect(ssoMetrics.enforcementRefusals.get()).toBe(before + 4)
    const denied = (await w.t.admin`select details from audit_events where action = 'authz.denied' and actor_id = ${o.member.userId}`) as Array<{ details: Record<string, unknown> }>
    expect(denied.map((d) => d.details.reason)).toEqual(['sso_required', 'sso_required', 'sso_required', 'sso_required'])
    // the URL starts a sign-in through Acme's provider
    const start = await app.fetch(`${BASE}${signInUrl(o)}`, { redirect: 'manual' })
    expect([start.status, start.headers.get('location')?.startsWith(`${idp.issuer}/authorize?`)]).toEqual([302, true])
    // the person's own routes still answer: they can see their organisations and sign out
    expect((await app.call(o.member, 'GET', '/api/v1/me')).status).toBe(200)
  })

  test("after signing in through Acme's provider the same member gets in", async () => {
    const again = await ssoSignIn(o.member.email)
    expect(again.userId).toBe(o.member.userId)
    expect((await app.call(again, 'GET', `/api/v1/orgs/${o.org.id}`)).status).toBe(200)
  })

  test('a contractor with an address of another domain keeps the default provider', async () => {
    expect((await app.call(o.contractor, 'GET', `/api/v1/orgs/${o.org.id}`)).status).toBe(200)
    expect((await app.call(o.contractor, 'GET', `/api/v1/orgs/${o.org.id}/members`)).status).toBe(200)
  })

  test('an owner gets in through the default provider; sso.break_glass_used is written once per session and the other owner is told once', async () => {
    const before = ssoMetrics.breakGlass.get({ via: 'session' })
    for (let i = 0; i < 3; i++) expect((await app.call(o.owner, 'GET', `/api/v1/orgs/${o.org.id}`)).status).toBe(200)
    expect((await app.call(o.owner, 'GET', `/api/v1/orgs/${o.org.id}/members`)).status).toBe(200)
    let uses = await orgAudit(o.org.id, 'sso.break_glass_used')
    expect(uses.map((r) => [r.actor_type, r.actor_id, r.target_type, r.target_id, r.details])).toEqual([['user', o.owner.userId, 'org_identity_provider', o.provider.id, { via: 'session' }]])
    expect(ssoMetrics.breakGlass.get({ via: 'session' })).toBe(before + 1)
    // PLT-10's audit list shows it (manual check step 9)
    const listed = await app.call(o.owner, 'GET', `/api/v1/orgs/${o.org.id}/audit-events?action=sso.break_glass_used`)
    expect([listed.status, listed.body.items.length]).toEqual([200, 1])
    // the other owner got one notice naming who; the owner who used it got none
    const told = await notices(o.owner2.userId, 'sso.break_glass_used')
    expect(told.map((n) => n.payload)).toEqual([
      { providerId: o.provider.id, providerName: 'Acme sign-in', ownerId: o.owner.userId, ownerName: expect.any(String), via: 'session', usedAt: expect.any(String) },
    ])
    expect(await notices(o.owner.userId, 'sso.break_glass_used')).toEqual([])
    // the owner's second session is recorded on its own
    expect((await app.call(o.ownerAgain, 'GET', `/api/v1/orgs/${o.org.id}`)).status).toBe(200)
    uses = await orgAudit(o.org.id, 'sso.break_glass_used')
    expect(uses).toHaveLength(2)
    expect(await notices(o.owner2.userId, 'sso.break_glass_used')).toHaveLength(2)
    expect((await w.t.admin`select principal_key from sso_break_glass_uses where org_id = ${o.org.id} order by used_at, principal_key`) as unknown).toEqual([
      { principal_key: `session:${o.owner.sessionId}` },
      { principal_key: `session:${o.ownerAgain.sessionId}` },
    ])
    // an owner signed in through the provider uses no break-glass
    const viaProvider = await ssoSignIn(o.owner2.email)
    expect((await app.call(viaProvider, 'GET', `/api/v1/orgs/${o.org.id}`)).status).toBe(200)
    expect(await orgAudit(o.org.id, 'sso.break_glass_used')).toHaveLength(2)
  })

  test("a member's personal API token is refused too (it does not come from the provider)", async () => {
    const p = await acme()
    const made = await app.call(p.member, 'POST', `/api/v1/orgs/${p.org.id}/me/api-tokens`, { name: 'cli', scopes: ['org:read'] })
    expect([made.status, made.text]).toEqual([201, made.text])
    const ownerToken = await app.call(p.owner, 'POST', `/api/v1/orgs/${p.org.id}/me/api-tokens`, { name: 'cli', scopes: ['org:read'] })
    expect(ownerToken.status).toBe(201)
    expect((await app.call(p.owner, 'PATCH', settings(p), { enforced: true })).status).toBe(200)
    const bearer = (token: string) => ({ authorization: `Bearer ${token}` })
    const refused = await app.call(null, 'GET', `/api/v1/orgs/${p.org.id}/members`, undefined, bearer(made.body.token))
    expect([refused.status, refused.body.error?.code]).toEqual([403, 'sso_required'])
    // an owner's token gets in, recorded once as break-glass through a token
    for (let i = 0; i < 2; i++) expect((await app.call(null, 'GET', `/api/v1/orgs/${p.org.id}/members`, undefined, bearer(ownerToken.body.token))).status).toBe(200)
    expect((await orgAudit(p.org.id, 'sso.break_glass_used')).map((r) => [r.actor_type, r.details])).toEqual([['api_token', { via: 'api_token' }]])
    // and a member who came through the provider is told so instead of getting a token that nothing accepts
    const viaProvider = await ssoSignIn(p.member.email)
    const create = (who: Person) => app.call(who, 'POST', `/api/v1/orgs/${p.org.id}/me/api-tokens`, { name: 'after', scopes: ['org:read'] })
    const none = await create(viaProvider)
    expect([none.status, none.body.error?.code, none.body.error?.details]).toEqual([409, 'conflict', { reason: 'sso_enforced' }])
    // an owner's works, and so does that of a contractor, whom enforcement does not concern
    expect([(await create(p.owner)).status, (await create(p.contractor)).status]).toEqual([201, 201])
  })

  test('an app a member connects counts as the sign-in it was allowed in, until that sign-in ends', async () => {
    // allowed in a session of the default provider: refused, and told what to do
    const app1 = await connectApp(o.member, 'A coding agent')
    expect(await mcpCall(app1.token, 'list_projects', { organisation: o.org.slug })).toMatchObject({ isError: true, structuredContent: { code: 'forbidden', details: { reason: 'sso_required', organisation: o.org.slug } } })
    // asked for all of theirs, the answer names the organisation it leaves out
    expect((await mcpCall(app1.token, 'list_projects', {})).content[0].text).toBe(`You can view no spec projects here.\n\nLeft out:\n- ${o.org.slug} requires signing in through its single sign-on provider: sign this app in again through it.`)
    // signed in again through Acme's provider: the same grant gets in
    const throughAcme = await ssoSignIn(o.member.email)
    const app2 = await connectApp(throughAcme, 'A coding agent', app1.client)
    expect((await w.t.admin`select count(*)::int as n from oauth_grants where user_id = ${o.member.userId}`)[0]).toEqual({ n: 1 })
    expect(await mcpCall(app2.token, 'list_projects', { organisation: o.org.slug })).toMatchObject({ structuredContent: { projects: [] } })
    // a consent in another session later takes nothing away
    const app3 = await connectApp(o.member, 'A coding agent', app1.client)
    expect((await mcpCall(app3.token, 'list_projects', { organisation: o.org.slug })).isError).toBeUndefined()
    // when the sign-in ends (24 hours by default), so does the app's way in; the app itself stays connected
    await w.t.admin`update oauth_tokens set expires_at = expires_at + interval '2 days' where kind = 'access' and grant_id = (select id from oauth_grants where user_id = ${o.member.userId})`
    const at = w.clock.now
    w.clock.now = at + 24 * 3_600_000 + 1_000
    try {
      expect(await mcpCall(app3.token, 'list_projects', { organisation: o.org.slug })).toMatchObject({ isError: true, structuredContent: { details: { reason: 'sso_required' } } })
      expect((await mcpCall(app3.token, 'whoami', {})).isError).toBeUndefined()
    } finally {
      w.clock.now = at
    }
  })

  test('the specs agent works for a member who did not sign in through the provider, and an owner whose agent works is no break-glass', async () => {
    const uses = async () => ((await w.t.admin`select count(*)::int as n from sso_break_glass_uses where org_id = ${o.org.id}`) as Array<{ n: number }>)[0]!.n
    const before = await uses()
    for (const who of [o.member, o.owner2]) {
      const agent = await issueInternalAgentToken(w.t.db, { userId: who.userId, orgId: o.org.id, projectId: randomUUID(), scopes: ['specs:read'], ttlSeconds: 600, now: new Date(w.clock.now) })
      expect(await mcpCall(agent.accessToken, 'search_specs', { query: 'release' })).not.toMatchObject({ isError: true })
    }
    expect(await uses()).toBe(before)
  })

  test('a lapsed domain stops enforcement for its addresses', async () => {
    const p = await acme()
    expect((await app.call(p.owner, 'PATCH', settings(p), { enforced: true })).status).toBe(200)
    expect((await app.call(p.member, 'GET', `/api/v1/orgs/${p.org.id}`)).status).toBe(403)
    // the daily re-check's lapse (sso-domains.integration.ts runs the job) sets the state
    await w.t.admin`update org_domains set state = 'lapsed', lapsed_since = now() where org_id = ${p.org.id}`
    expect((await app.call(p.member, 'GET', `/api/v1/orgs/${p.org.id}`)).status).toBe(200)
  })

  test('turning enforcement off lets the member in again (manual check step 10)', async () => {
    const p = await acme()
    expect((await app.call(p.owner, 'PATCH', settings(p), { enforced: true })).status).toBe(200)
    expect((await app.call(p.member, 'GET', `/api/v1/orgs/${p.org.id}`)).status).toBe(403)
    const off = await app.call(p.owner, 'PATCH', settings(p), { enforced: false })
    expect([off.status, off.body.enforced]).toEqual([200, false])
    expect((await app.call(p.member, 'GET', `/api/v1/orgs/${p.org.id}`)).status).toBe(200)
    expect((await orgAudit(p.org.id, 'sso.settings.changed')).map((r) => r.details)).toEqual([
      { fields: ['enforced'], enforced: true },
      { fields: ['enforced'], enforced: false },
    ])
  })

  test('PLATFORM_SSO_ENFORCEMENT_OFF=1: the member gets 200 while enforced stays true; single sign-on still works', async () => {
    // the service's own authorizer (createDeps), built from the configuration
    const off = w.app({ config: { sso: { dnsResolver: 'system', dnsServers: [], enforcementOff: true } }, deps: { authorizer: undefined, sso: { dns, metrics: ssoMetrics, providers: new Map() } } })
    expect((await off.call(o.member, 'GET', `/api/v1/orgs/${o.org.id}`)).status).toBe(200)
    expect((await off.call(o.owner, 'GET', `/api/v1/orgs/${o.org.id}`)).status).toBe(200)
    expect((await app.call(o.owner, 'GET', `${providersOf(o)}/${o.provider.id}`)).body.enforced).toBe(true)
    const started = await startSignIn(BASE, { loginHint: o.member.email, returnTo: '/' }, { fetch: off.fetch })
    expect(started.authorizeUrl.startsWith(`${idp.issuer}/authorize?`)).toBe(true)
    // and the same configuration without the switch enforces
    const on = w.app({ config: { sso: { dnsResolver: 'system', dnsServers: [], enforcementOff: false } }, deps: { authorizer: undefined, sso: { dns, metrics: ssoMetrics, providers: new Map() } } })
    expect((await on.call(o.member, 'GET', `/api/v1/orgs/${o.org.id}`)).status).toBe(403)
  })
})

describe('the gateway upgrade (acceptance criterion 4)', () => {
  let gateway: Gateway
  let servers: RunningServers
  let o: Acme
  beforeAll(async () => {
    o = await acme()
    expect((await app.call(o.owner, 'PATCH', settings(o), { enforced: true })).status).toBe(200)
    // the workspaces and the projects as in the service
    const grants = new ResourceGrantRegistry()
    for (const resolver of [workspaceGrantResolver, ...specsCoreResolvers()]) grants.register(resolver)
    const gw = w.app({ config: { port: 0, internalPort: 0 }, deps: { lifecycle: new Lifecycle(), authorizer: dbAuthorizer(w.t.db, { grants }), sso: { dns, metrics: ssoMetrics, providers: new Map() } } })
    gateway = createGateway(gw.deps, { instanceId: 'sso-enforcement', timers: false })
    const webSockets = new WebSocketRouteRegistry()
    webSockets.register(gateway.route)
    await gateway.start()
    servers = startServers({ deps: gw.deps, publicApp: gw.publicApp, internalApp: gw.internalApp, webSockets })
  })
  afterAll(async () => {
    await gateway?.shutdown()
    servers?.forceClose()
  })

  const upgrade = async (who: Person) => {
    const r = await RawWs.open(`ws://127.0.0.1:${servers.public.port}/api/v1/orgs/${o.org.id}/workspaces/${Bun.randomUUIDv7()}/rpc`, {
      headers: { Origin: new URL(BASE).origin, Cookie: who.cookie },
    })
    if (!isRefused(r)) {
      r.destroy()
      throw new Error('the upgrade was accepted')
    }
    return { status: r.status, body: JSON.parse(r.body) as { error: { code: string; details?: unknown } } }
  }

  test("a member of the domain gets 403 sso_required before the workspace is looked at; a contractor's check passes on to the workspace", async () => {
    const refused = await upgrade(o.member)
    expect([refused.status, refused.body.error.code, refused.body.error.details]).toEqual([403, 'sso_required', { signInUrl: signInUrl(o) }])
    const denied = (await w.t.admin`select details from audit_events where action = 'authz.denied' and actor_id = ${o.member.userId} and details->>'action' = 'workspace.connect'`) as Array<{ details: Record<string, unknown> }>
    expect(denied.map((d) => d.details.reason)).toEqual(['sso_required'])
    // no such workspace: the contractor is past enforcement and gets what any member gets
    expect((await upgrade(o.contractor)).body.error.code).not.toBe('sso_required')
  })

  test('a line that is open when the organisation turns its own sign-in on ends for whoever signed in elsewhere, and for nobody else (LST-3)', async () => {
    const at = new Date(w.clock.now)
    const workspaceId = Bun.randomUUIDv7()
    await w.t.admin`
      insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, provider)
      values (${workspaceId}, ${o.org.id}, 'Shop', ${o.owner.userId}, 'interactive', 'running', 'running', 'fake')`
    const people = { member: o.member, contractor: o.contractor, owner: o.owner }
    for (const [name, { userId }] of Object.entries(people)) await w.t.admin`insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at) values (${workspaceId}, ${o.org.id}, ${userId}, ${name === 'owner' ? 'owner' : 'editor'}, ${o.owner.userId}, ${at})`
    expect((await app.call(o.owner, 'PATCH', settings(o), { enforced: false })).status).toBe(200)
    const lines = {} as Record<keyof typeof people, RawWs>
    for (const name of Object.keys(people) as Array<keyof typeof people>) {
      const line = await RawWs.open(`ws://127.0.0.1:${servers.public.port}/api/v1/orgs/${o.org.id}/workspaces/${workspaceId}/rpc`, { headers: { Origin: new URL(BASE).origin, Cookie: people[name].cookie } })
      if (isRefused(line)) throw new Error(`${name}: ${line.status} ${line.body}`)
      lines[name] = line
    }
    // the events of a project, which an open page hears
    const project = await app.call(o.owner, 'POST', `/api/v1/orgs/${o.org.id}/spec-projects`, { name: 'Shop', key: 'SHOP', visibility: 'organisation' })
    expect([project.status, project.text]).toEqual([201, project.text])
    const isOver = {} as Record<keyof typeof people, boolean>
    const leaves = new AbortController()
    for (const name of Object.keys(people) as Array<keyof typeof people>) {
      const events = await fetch(`http://127.0.0.1:${servers.public.port}/api/v1/orgs/${o.org.id}/spec-projects/${project.body.id}/events`, { headers: { cookie: people[name].cookie, accept: 'text/event-stream' }, signal: leaves.signal })
      if (events.status !== 200) throw new Error(`${name}: ${events.status} ${await events.text()}`)
      isOver[name] = false
      void events.text().then(() => (isOver[name] = true), () => undefined)
    }
    const until = async (is: () => boolean) => {
      for (const end = Date.now() + 5_000; !is() && Date.now() < end; ) await Bun.sleep(20)
    }
    // a change that asks nobody for another sign-in ends nothing
    expect((await app.call(o.owner, 'PATCH', settings(o), { jitEnabled: true })).status).toBe(200)
    expect((await app.call(o.owner, 'PATCH', settings(o), { enforced: true })).status).toBe(200)
    expect(await lines.member.waitClose(5_000)).toMatchObject({ code: 4106, reason: 'sso_required' })
    // both were looked at with the same change: an answer over each line shows that it is still there
    await Bun.sleep(200)
    expect([lines.contractor.closed, lines.owner.closed]).toEqual([null, null])
    await until(() => isOver.member)
    expect(isOver).toEqual({ member: true, contractor: false, owner: false })

    // the domain of the other person is verified afterwards: from then on it is a must for them too
    const domain = o.contractor.email.split('@')[1]!
    const added = await app.call(o.owner, 'POST', `/api/v1/orgs/${o.org.id}/domains`, { domain })
    zone.set(added.body.record.name, [[added.body.record.value]])
    expect((await app.call(o.owner, 'POST', `/api/v1/orgs/${o.org.id}/domains/${added.body.id}/verify`, undefined)).body.domain?.state).toBe('verified')
    expect(await lines.contractor.waitClose(5_000)).toMatchObject({ code: 4106, reason: 'sso_required' })
    expect(lines.owner.closed).toBeNull()
    await until(() => isOver.contractor)
    expect(isOver).toEqual({ member: true, contractor: true, owner: false })
    leaves.abort()
    for (const line of Object.values(lines)) line.destroy()
  })
})
