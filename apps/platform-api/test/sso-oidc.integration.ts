/**
 * Organisation identity providers over OpenID Connect against PostgreSQL (PLT-18 M2), with a second fake OIDC server
 * of server-core as Acme's own provider (a confidential client: the token endpoint requires the client secret):
 * creating a provider (the secret stored only encrypted and never answered), Test (a sign-in of the owner that changes
 * no session, marks the provider tested and shows what it sent for 10 minutes), Activate (one active provider, also
 * when two owners activate at once), routing a sign-in by the email's verified domain, `GET /api/v1/auth/sso/:orgSlug`
 * and `discover`, the session's `identity_provider_id` and `session_max_hours`, linking an existing person by a
 * verified domain, just-in-time membership (viewer, a full organisation, a person an owner removed), the roles that
 * groups of the provider give, disabling and
 * deleting a provider (its sessions revoked, default sessions untouched), the organisation's deletion, the cleanup
 * job, and the outbound rules with `NEXGILE_ENV=production`. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { SsoProvider } from '@nexgile/platform-client'
import { startFakeOidcServer, type FakeOidcServer } from '../../../packages/server-core/src/account/__tests__/fake-oidc-server.ts'
import { createAuditSink } from '../src/audit/sink.ts'
import { IdentityStore } from '../src/modules/identity/store.ts'
import { orgDeletedHooks, registerSeatsHook } from '../src/modules/orgs/hooks.ts'
import type { DomainTxtResolver } from '../src/modules/sso/dns.ts'
import { registerSsoHooks } from '../src/modules/sso/hooks.ts'
import { cleanupSso } from '../src/modules/sso/jobs.ts'
import { createSsoMetrics } from '../src/modules/sso/metrics.ts'
import { PlansFile } from '../src/modules/usage/limits.ts'
import { assignPlan, upsertPlans } from '../src/modules/usage/plans.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { MetricsRegistry } from '../src/observability/metrics.ts'
import devPlans from './fixtures/plans/dev-plans.json'
import { HOME, OFFICE, onlyFromOffice } from './helpers/address-list.ts'
import { guardedValue } from './helpers/secret-guard.ts'
import { authorize, callback, me, setCookies, startSignIn } from './helpers/sign-in.ts'
import { addMember, BASE, createOrg, orgsWorld, uniqueEmail, type Answer, type OrgRef, type OrgsWorld, type Person, type WorldApp } from './helpers/two-orgs.ts'

const MINUTE = 60_000

let w: OrgsWorld
/** Acme's own provider. Its client secret is watched by the secret guard of the world (logs, answers, audit rows). */
let idp: FakeOidcServer
const IDP_SECRET = guardedValue()
const NEXT_SECRET = guardedValue()
const zone = new Map<string, string[][]>()
const dns: DomainTxtResolver = {
  async resolveTxt(name) {
    return zone.get(name) ?? []
  },
}
const metrics = new MetricsRegistry()
const ssoMetrics = createSsoMetrics(metrics)
let app: WorldApp
let auditSink: ReturnType<typeof createAuditSink>
let removeHooks: () => void = () => {}

beforeAll(async () => {
  w = await orgsWorld()
  auditSink = createAuditSink({ db: w.t.db, env: 'test' })
  await upsertPlans(w.t.db, PlansFile.parse(devPlans))
  idp = await startFakeOidcServer({ clientId: 'acme-sso', clientSecret: IDP_SECRET, users: [], license: null, now: () => w.clock.now })
  app = w.app({ deps: { sso: { dns, metrics: ssoMetrics, providers: new Map() } } })
  const store = new IdentityStore(w.t.db, app.config.identity, () => w.clock.now, undefined, auditSink)
  removeHooks = registerSsoHooks({ auditSink, revokeProviderSessions: (id) => store.revokeProviderSessions(id, 'sso_provider_disabled', { userId: null, ip: null, userAgent: null, requestId: null }) })
})
afterAll(async () => {
  removeHooks()
  await idp?.close()
  await w?.close()
})

/** Runs `body` with the clock moved forward, then puts it back (the fake provider's ID tokens use the real time). */
async function later<T>(ms: number, body: () => Promise<T>): Promise<T> {
  const saved = w.clock.now
  w.clock.now += ms
  try {
    return await body()
  } finally {
    w.clock.now = saved
  }
}

interface SsoOrg {
  org: OrgRef
  owner: Person
  admin: Person
  /** A domain the organisation verified (`<slug>.test`). */
  domain: string
}

let k = 0
/** An organisation on the `sso-test` plan with an owner, an admin and a verified domain. */
async function ssoOrg(opts: { owners?: number } = {}): Promise<SsoOrg & { owners: Person[] }> {
  const tag = `oidc${++k}-${Date.now().toString(36)}`
  const [owner, admin, ...more] = await Promise.all(['owner', 'admin', ...Array.from({ length: (opts.owners ?? 1) - 1 }, (_, i) => `owner${i + 2}`)].map((r) => app.signIn(uniqueEmail(`${r}-${tag}`))))
  const org = await createOrg(app, owner!, `OIDC ${tag}`, tag)
  await addMember(w, org.id, admin!, 'admin')
  for (const p of more) await addMember(w, org.id, p, 'owner')
  await assignPlan({ db: w.t.db, auditSink }, { org: org.id, planId: 'sso-test', overrides: {}, operator: 'sso-test' })
  const domain = `${tag}.test`
  const added = await app.call(owner!, 'POST', `/api/v1/orgs/${org.id}/domains`, { domain })
  expect([added.status, added.text]).toEqual([201, added.text])
  zone.set(added.body.record.name, [[added.body.record.value]])
  const verified = await app.call(owner!, 'POST', `/api/v1/orgs/${org.id}/domains/${added.body.id}/verify`, undefined)
  expect(verified.body.domain?.state).toBe('verified')
  return { org, owner: owner!, admin: admin!, domain, owners: [owner!, ...more] }
}

const providers = (o: SsoOrg) => `/api/v1/orgs/${o.org.id}/sso/providers`
const error = (a: Answer) => [a.status, a.body.error?.code, a.body.error?.details?.reason]

async function created(o: SsoOrg, body: Record<string, unknown> = {}, a: WorldApp = app): Promise<SsoProvider> {
  const res = await a.call(o.owner, 'POST', providers(o), {
    kind: 'oidc',
    displayName: 'Acme sign-in',
    oidcIssuer: idp.issuer,
    oidcClientId: idp.clientId,
    oidcClientSecret: IDP_SECRET,
    attributeMap: { email: 'email', name: 'name' },
    ...body,
  })
  expect([res.status, res.text]).toEqual([201, res.text])
  return SsoProvider.parse(res.body)
}

/** The sign-in binding cookie an answer sets. */
function bindingOf(headers: Headers): Record<string, string> {
  return Object.fromEntries(Object.entries(setCookies({ headers } as Response)).filter(([name]) => name.endsWith('nexgile_signin')))
}

/** An owner's Test: the route's `url`, the fake provider signs the owner in, the callback's redirect. */
async function runTest(o: SsoOrg, id: string, who: Person = o.owner): Promise<{ location: string; answer: Answer; callback: Response }> {
  const answer = await app.call(who, 'POST', `${providers(o)}/${id}/test`, undefined)
  expect([answer.status, answer.text]).toEqual([200, answer.text])
  const back = await callback(await authorize(answer.body.url, BASE), bindingOf(answer.headers), { fetch: app.fetch })
  return { location: back.headers.get('location') ?? '', answer, callback: back }
}

async function activated(o: SsoOrg, body: Record<string, unknown> = {}): Promise<SsoProvider> {
  const p = await created(o, body)
  expect((await runTest(o, p.id)).location).toBe(`/o/${o.org.slug}/settings/sso?test=succeeded`)
  const res = await app.call(o.owner, 'POST', `${providers(o)}/${p.id}/activate`, undefined)
  expect([res.status, res.body.state]).toEqual([200, 'active'])
  return SsoProvider.parse(res.body)
}

interface SsoSignIn {
  location: string
  /** The session made, when there is one. */
  person: Person | null
}

/** The session cookie of a callback answer, as a person (null when none was set). */
async function sessionOf(res: Response, email: string): Promise<SsoSignIn> {
  const location = res.headers.get('location') ?? ''
  const session = Object.entries(setCookies(res)).find(([name, value]) => name.endsWith('nexgile_session') && value !== '')
  if (!session) return { location, person: null }
  const cookie = `${session[0]}=${session[1]}`
  const who = await me(BASE, cookie, { fetch: app.fetch })
  expect(who.status).toBe(200)
  return { location, person: { cookie, token: session[1], csrfToken: who.body.csrfToken, userId: who.body.user.id, sessionId: who.body.session.id, email } }
}

/** `GET /api/v1/auth/sign-in?loginHint=<email>` as a browser, expecting the organisation's provider. */
async function ssoSignIn(email: string, returnTo = '/'): Promise<SsoSignIn> {
  const started = await startSignIn(BASE, { loginHint: email, returnTo }, { fetch: app.fetch })
  expect(started.authorizeUrl.startsWith(`${idp.issuer}/authorize?`)).toBe(true)
  return sessionOf(await callback(await authorize(started.authorizeUrl, BASE), started.binding, { fetch: app.fetch }), email)
}

const sessionRow = async (id: string) =>
  ((await w.t.admin`select identity_provider_id, created_at, absolute_expires_at, revoked_at, revoked_reason from user_sessions where id = ${id}`) as Array<Record<string, any>>)[0]
const orgAudit = async (orgId: string, action: string) =>
  (await w.t.admin`select actor_type, actor_id, target_type, target_id, outcome, details from audit_events where org_id = ${orgId} and action = ${action} order by occurred_at, id`) as Array<Record<string, any>>
const membership = async (orgId: string, userId: string) => ((await w.t.admin`select role from memberships where org_id = ${orgId} and user_id = ${userId}`) as Array<{ role: string }>)[0]?.role ?? null

describe('a provider: created, tested, activated, and a sign-in routed to it (acceptance criteria 2 and 8)', () => {
  test('create answers hasClientSecret and no secret; Test signs the owner in without a session and marks it tested; after Activate a loginHint of the domain signs in there', async () => {
    const o = await ssoOrg()
    const p = await created(o)
    expect(p).toMatchObject({ kind: 'oidc', state: 'draft', oidc: { issuer: idp.issuer, clientId: 'acme-sso', hasClientSecret: true, redirectUri: `${BASE}/api/v1/auth/sso/oidc/callback` }, jitEnabled: false, defaultRole: 'viewer', sessionMaxHours: 24 })
    // the database holds only the encrypted secret
    const [stored] = (await w.t.admin`select oidc_client_secret_enc from org_identity_providers where id = ${p.id}`) as Array<{ oidc_client_secret_enc: Uint8Array }>
    expect(Buffer.from(stored!.oidc_client_secret_enc).toString('latin1')).not.toContain(IDP_SECRET)
    expect(Buffer.from(stored!.oidc_client_secret_enc).toString('latin1')).not.toContain(Buffer.from(IDP_SECRET).toString('base64'))

    // only a tested provider is activated
    expect(error(await app.call(o.owner, 'POST', `${providers(o)}/${p.id}/activate`, undefined))).toEqual([409, 'conflict', 'not_tested'])

    const sessionsBefore = ((await w.t.admin`select count(*)::int as n from user_sessions where user_id = ${o.owner.userId}`) as Array<{ n: number }>)[0]!.n
    const tested = await runTest(o, p.id)
    expect(tested.location).toBe(`/o/${o.org.slug}/settings/sso?test=succeeded`)
    expect(Object.entries(setCookies(tested.callback)).filter(([name, value]) => name.endsWith('nexgile_session') && value !== '')).toEqual([])
    expect(((await w.t.admin`select count(*)::int as n from user_sessions where user_id = ${o.owner.userId}`) as Array<{ n: number }>)[0]!.n).toBe(sessionsBefore)
    // the provider was asked as a confidential client, for the owner
    expect(idp.tokenAuthorizations.at(-1)?.startsWith('Basic ')).toBe(true)
    expect(idp.authorizeRequests.at(-1)?.get('login_hint')).toBe(o.owner.email)

    const got = SsoProvider.parse((await app.call(o.owner, 'GET', `${providers(o)}/${p.id}`)).body)
    expect(got.state).toBe('tested')
    expect(got.testedAt).toBe(new Date(w.clock.now).toISOString())
    expect(got.lastTest).toMatchObject({ outcome: 'succeeded', reason: null, attributes: { sub: `dev|${o.owner.email}`, email: o.owner.email, email_verified: 'true' } })
    expect(Object.keys(got.lastTest!.attributes)).not.toContain('nonce')
    expect(await orgAudit(o.org.id, 'sso.provider.tested')).toEqual([
      { actor_type: 'user', actor_id: o.owner.userId, target_type: 'org_identity_provider', target_id: p.id, outcome: 'success', details: { reason: null } },
    ])

    const active = await app.call(o.owner, 'POST', `${providers(o)}/${p.id}/activate`, undefined)
    expect([active.status, active.body.state]).toEqual([200, 'active'])
    // pressed again after an answer that got lost: it is on, nobody reads that it has to be tested first, and it was turned on once (#2305)
    const again = await app.call(o.owner, 'POST', `${providers(o)}/${p.id}/activate`, undefined)
    expect([again.status, again.body]).toEqual([active.status, active.body])
    expect(await orgAudit(o.org.id, 'sso.provider.activated')).toHaveLength(1)

    // a person of the verified domain is sent to Acme's provider and lands where they were going
    const dev = await ssoSignIn(`dev@${o.domain}`, `/o/${o.org.slug}/projects`)
    expect(dev.location).toBe(`/o/${o.org.slug}/projects`)
    expect((await sessionRow(dev.person!.sessionId))!.identity_provider_id).toBe(p.id)
    expect((await me(BASE, dev.person!.cookie, { fetch: app.fetch })).body.user).toMatchObject({ email: `dev@${o.domain}`, emailVerified: true })
    const ok = await orgAudit(o.org.id, 'auth.sso.sign_in.succeeded')
    expect(ok.map((r) => r.details)).toEqual([{ provider_id: p.id, user_id: dev.person!.userId, created: true, linked: false, jit: 'off' }])
    expect(ssoMetrics.signIns.get({ kind: 'oidc', outcome: 'succeeded' })).toBeGreaterThanOrEqual(1)
    expect(ssoMetrics.issuerRequests.get({ outcome: 'ok' })).toBeGreaterThan(0)
    // the identity is the organisation provider's
    expect((await w.t.admin`select provider, subject from user_identities where user_id = ${dev.person!.userId}`) as unknown).toEqual([{ provider: `org:${p.id}`, subject: `dev|dev@${o.domain}` }])

    // an email of another domain still signs in through the default provider
    const other = await startSignIn(BASE, { loginHint: uniqueEmail('contractor', 'elsewhere.test') }, { fetch: app.fetch })
    expect(other.authorizeUrl.startsWith(`${w.oidc.issuer}/authorize?`)).toBe(true)

    // nothing answered, logged or audited holds the secret (the world's guard checks every answer, log and audit row
    // at the end of the suite); the provider never answers it
    expect(JSON.stringify(got)).not.toContain(IDP_SECRET)
  })

  test('the provider answers list, get and update; a new secret makes a tested provider a draft again and the active one refuses it', async () => {
    const o = await ssoOrg()
    const p = await created(o)
    await runTest(o, p.id)
    const list = await app.call(o.owner, 'GET', providers(o))
    expect([list.status, list.body.items.map((i: SsoProvider) => [i.id, i.state])]).toEqual([200, [[p.id, 'tested']]])

    // settings that are not the connection keep it tested
    const renamed = await app.call(o.owner, 'PATCH', `${providers(o)}/${p.id}`, { displayName: 'Acme Okta', jitEnabled: true, sessionMaxHours: 8 })
    expect([renamed.status, renamed.body.state, renamed.body.displayName, renamed.body.sessionMaxHours]).toEqual([200, 'tested', 'Acme Okta', 8])
    const reset = await app.call(o.owner, 'PATCH', `${providers(o)}/${p.id}`, { oidcClientSecret: IDP_SECRET })
    expect([reset.status, reset.body.state, reset.body.testedAt]).toEqual([200, 'draft', null])
    expect((await orgAudit(o.org.id, 'sso.provider.updated')).map((r) => r.details)).toEqual([
      { fields: ['display_name', 'jit_enabled', 'session_max_hours'], reset: false },
      { fields: ['oidc_client_secret'], reset: true },
    ])
    // a test started before a change of the connection does not mark the new one tested
    const started = await app.call(o.owner, 'POST', `${providers(o)}/${p.id}/test`, undefined)
    await app.call(o.owner, 'PATCH', `${providers(o)}/${p.id}`, { oidcClientId: idp.clientId, oidcClientSecret: IDP_SECRET })
    const stale = await callback(await authorize(started.body.url, BASE), bindingOf(started.headers), { fetch: app.fetch })
    expect(stale.headers.get('location')).toBe(`/o/${o.org.slug}/settings/sso?test=failed&reason=config_changed`)
    expect((await app.call(o.owner, 'GET', `${providers(o)}/${p.id}`)).body.state).toBe('draft')

    await runTest(o, p.id)
    expect((await app.call(o.owner, 'POST', `${providers(o)}/${p.id}/activate`, undefined)).status).toBe(200)
    expect(error(await app.call(o.owner, 'PATCH', `${providers(o)}/${p.id}`, { oidcIssuer: 'http://127.0.0.1:9' }))).toEqual([409, 'conflict', 'provider_active'])
    // a setting of the active provider changes
    expect((await app.call(o.owner, 'PATCH', `${providers(o)}/${p.id}`, { defaultRole: 'editor' })).body.defaultRole).toBe('editor')
  })

  test('a test whose sign-in the provider refuses goes back with test=failed and the reason; the draft stays a draft', async () => {
    const o = await ssoOrg()
    const p = await created(o)
    idp.tamperIdTokens((c) => ({ ...c, aud: 'someone-else' }))
    try {
      expect((await runTest(o, p.id)).location).toBe(`/o/${o.org.slug}/settings/sso?test=failed&reason=token_invalid`)
    } finally {
      idp.tamperIdTokens(null)
    }
    const got = SsoProvider.parse((await app.call(o.owner, 'GET', `${providers(o)}/${p.id}`)).body)
    expect([got.state, got.lastTest?.outcome, got.lastTest?.reason, got.lastTest?.attributes]).toEqual(['draft', 'failed', 'token_invalid', {}])
    expect((await orgAudit(o.org.id, 'sso.provider.tested')).map((r) => [r.outcome, r.details])).toEqual([['failure', { reason: 'token_invalid' }]])
    // an unreachable issuer: 400 naming it, before any sign-in starts
    const broken = await created(o, { displayName: 'Broken', oidcIssuer: 'http://127.0.0.1:9' })
    const res = await app.call(o.owner, 'POST', `${providers(o)}/${broken.id}/test`, undefined)
    expect([res.status, res.body.error.code, res.body.error.details[0].path]).toEqual([400, 'validation_failed', 'oidcIssuer'])
    expect(res.body.error.details[0].message).toContain('http://127.0.0.1:9')
  })

  test('test attributes are shown for 10 minutes and sso.cleanup clears them', async () => {
    const o = await ssoOrg()
    const p = await created(o)
    await runTest(o, p.id)
    await later(11 * MINUTE, async () => {
      expect((await app.call(o.owner, 'GET', `${providers(o)}/${p.id}`)).body.lastTest).toBeNull()
      expect((await cleanupSso(w.t.db, new Date(w.clock.now))).tests).toBeGreaterThanOrEqual(1)
    })
    expect((await w.t.admin`select last_test, last_test_expires_at from org_identity_providers where id = ${p.id}`) as unknown).toEqual([{ last_test: null, last_test_expires_at: null }])
  })
})

describe('a new client secret for the provider that is on (END-5)', () => {
  const get = async (o: SsoOrg, id: string) => SsoProvider.parse((await app.call(o.owner, 'GET', `${providers(o)}/${id}`)).body).oidc!
  const give = (o: SsoOrg, id: string, body: object) => app.call(o.owner, 'PATCH', `${providers(o)}/${id}`, body)
  const dayIn = (days: number) => new Date(w.clock.now + days * 86_400_000).toISOString().slice(0, 10)
  const sealed = async (id: string) => ((await w.t.admin`select (oidc_next_secret_enc is not null) as waits, config_version as version from org_identity_providers where id = ${id}`) as Array<{ waits: boolean; version: number }>)[0]
  afterEach(() => idp.knowSecrets([IDP_SECRET]))

  test('it is tried first from the next sign-in on, takes the place of the one before, and nobody is signed out', async () => {
    const o = await ssoOrg()
    const p = await activated(o, { oidcClientSecretEndsOn: dayIn(20) })
    expect(await get(o, p.id)).toMatchObject({ clientSecretEndsOn: dayIn(20), nextClientSecret: null })
    const before = await ssoSignIn(`before@${o.domain}`)
    // both work at the identity provider for a while
    idp.knowSecrets([IDP_SECRET, NEXT_SECRET])
    const since = new Date(w.clock.now).toISOString()
    const given = await give(o, p.id, { oidcClientSecret: NEXT_SECRET, oidcClientSecretEndsOn: dayIn(700) })
    expect([given.status, given.body.state, given.body.enforced]).toEqual([200, 'active', false])
    expect(given.body.oidc).toMatchObject({ clientSecretEndsOn: dayIn(20), nextClientSecret: { since, endsOn: dayIn(700), refusedAt: null } })
    const asked = idp.tokenAuthorizations.length
    await ssoSignIn(`after@${o.domain}`)
    expect(idp.tokenAuthorizations.length - asked).toBe(1)
    expect(await get(o, p.id)).toMatchObject({ clientSecretEndsOn: dayIn(700), nextClientSecret: null })
    expect((await sealed(p.id))!.waits).toBe(false)
    expect((await orgAudit(o.org.id, 'sso.provider.updated')).map((r) => r.details)).toEqual([{ fields: ['oidc_client_secret', 'oidc_client_secret_ends_on'], reset: false }])
    expect((await orgAudit(o.org.id, 'sso.provider.secret_changed')).map((r) => [r.actor_type, r.target_id, r.details])).toEqual([['system', p.id, {}]])
    // the one before ends, and everybody still signs in; whoever was signed in is
    idp.knowSecrets([NEXT_SECRET])
    await ssoSignIn(`later@${o.domain}`)
    expect((await me(BASE, before.person!.cookie, { fetch: app.fetch })).status).toBe(200)
  })

  test('one that the identity provider does not know locks nobody out, is tried again a while later, and can be taken away', async () => {
    const o = await ssoOrg()
    const p = await activated(o)
    await give(o, p.id, { oidcClientSecret: NEXT_SECRET })
    const asked = idp.tokenAuthorizations.length
    await ssoSignIn(`one@${o.domain}`)
    expect(idp.tokenAuthorizations.length - asked).toBe(2)
    expect((await get(o, p.id)).nextClientSecret).toMatchObject({ endsOn: null, refusedAt: new Date(w.clock.now).toISOString() })
    // for ten minutes it is left alone
    await ssoSignIn(`two@${o.domain}`)
    expect(idp.tokenAuthorizations.length - asked).toBe(3)
    // by then the identity provider knows it
    idp.knowSecrets([IDP_SECRET, NEXT_SECRET])
    await later(11 * MINUTE, () => ssoSignIn(`three@${o.domain}`).then(() => undefined))
    expect(idp.tokenAuthorizations.length - asked).toBe(4)
    expect((await get(o, p.id)).nextClientSecret).toBeNull()

    idp.knowSecrets([NEXT_SECRET])
    await give(o, p.id, { oidcClientSecret: 'a-wrong-one' })
    const gone = await give(o, p.id, { oidcClientSecret: null })
    expect([gone.status, gone.body.oidc.nextClientSecret]).toEqual([200, null])
    await ssoSignIn(`four@${o.domain}`)
    expect((await give(o, p.id, { oidcClientSecret: null })).status).toBe(400)
  })

  test('a test tells of the new one alone, and with it everybody uses it', async () => {
    const o = await ssoOrg()
    const p = await activated(o)
    await give(o, p.id, { oidcClientSecret: NEXT_SECRET })
    expect((await runTest(o, p.id)).location).toContain('test=failed&reason=token_invalid')
    expect((await get(o, p.id)).nextClientSecret!.refusedAt).not.toBeNull()
    await ssoSignIn(`one@${o.domain}`)
    idp.knowSecrets([NEXT_SECRET])
    // a test does not wait
    expect((await runTest(o, p.id)).location).toContain('test=succeeded')
    expect((await get(o, p.id)).nextClientSecret).toBeNull()
    await ssoSignIn(`two@${o.domain}`)
  })

  test('the last day can be changed alone; another client, a day that is over and a field of SAML are refused', async () => {
    const o = await ssoOrg()
    const p = await activated(o)
    expect((await give(o, p.id, { oidcClientSecretEndsOn: dayIn(90) })).body.oidc).toMatchObject({ clientSecretEndsOn: dayIn(90), nextClientSecret: null })
    await give(o, p.id, { oidcClientSecret: NEXT_SECRET, oidcClientSecretEndsOn: dayIn(300) })
    // of the newest one
    expect((await give(o, p.id, { oidcClientSecretEndsOn: dayIn(400) })).body.oidc).toMatchObject({ clientSecretEndsOn: dayIn(90), nextClientSecret: { endsOn: dayIn(400) } })
    expect((await give(o, p.id, { oidcClientSecretEndsOn: dayIn(-1) })).status).toBe(400)
    expect(error(await give(o, p.id, { oidcClientId: 'another', oidcClientSecret: NEXT_SECRET }))).toEqual([409, 'conflict', 'provider_active'])
    expect((await get(o, p.id)).nextClientSecret).toMatchObject({ endsOn: dayIn(400) })
    // of one that is not on, a new secret takes the place at once, with its own day or none
    await app.call(o.owner, 'POST', `${providers(o)}/${p.id}/disable`, undefined)
    const other = await created(o, { oidcClientSecretEndsOn: dayIn(5) })
    expect((await give(o, other.id, { oidcClientSecret: NEXT_SECRET })).body).toMatchObject({ state: 'draft', oidc: { clientSecretEndsOn: null, nextClientSecret: null } })
  })

  test('two people who sign in at the same moment: both get in, and it changes once', async () => {
    const o = await ssoOrg()
    const p = await activated(o)
    idp.knowSecrets([IDP_SECRET, NEXT_SECRET])
    await give(o, p.id, { oidcClientSecret: NEXT_SECRET })
    await Promise.all([1, 2, 3, 4].map((n) => ssoSignIn(`same-${n}@${o.domain}`)))
    expect((await orgAudit(o.org.id, 'sso.provider.secret_changed')).length).toBe(1)
  })
})

describe('starting a sign-in through an organisation (steps 5; acceptance criterion 12)', () => {
  test('GET /api/v1/auth/sso/:orgSlug with returnTo=https://evil.example lands on /; an unknown slug and an organisation without an active provider look the same', async () => {
    const o = await ssoOrg()
    const none = await app.fetch(`${BASE}/api/v1/auth/sso/${o.org.slug}`, { redirect: 'manual' })
    const unknown = await app.fetch(`${BASE}/api/v1/auth/sso/no-such-org-${Date.now().toString(36)}`, { redirect: 'manual' })
    expect([none.status, none.headers.get('location')]).toEqual([302, '/sign-in?error=sso_unavailable'])
    expect([unknown.status, unknown.headers.get('location')]).toEqual([302, '/sign-in?error=sso_unavailable'])

    await activated(o)
    const start = await app.fetch(`${BASE}/api/v1/auth/sso/${o.org.slug.toUpperCase()}?returnTo=${encodeURIComponent('https://evil.example')}`, { redirect: 'manual' })
    expect(start.status).toBe(302)
    const page = new URL(start.headers.get('location') ?? '')
    expect(`${page.origin}${page.pathname}`).toBe(`${idp.issuer}/authorize`)
    expect(start.headers.get('cache-control')).toBe('no-store')
    // the person picks themselves on the provider's page
    page.searchParams.set('login_hint', `slug@${o.domain}`)
    const landed = await sessionOf(await callback(await authorize(page.toString(), BASE), bindingOf(start.headers), { fetch: app.fetch }), `slug@${o.domain}`)
    // Acme does not add people on their first sign-in, and this one has no other organisation: the start page says so
    expect(landed.location).toBe('/welcome?sso=not_added')
    expect(landed.person).not.toBeNull()
  })

  test('the tile of the company\'s own portal goes on leading to its sign-in after the organisation changed its URL name', async () => {
    const o = await ssoOrg()
    await activated(o)
    const before = `before-${Date.now().toString(36)}`
    const starts = async () => (await app.fetch(`${BASE}/api/v1/auth/sso/${before}`, { redirect: 'manual' })).headers.get('location') ?? ''
    expect(await starts()).toBe('/sign-in?error=sso_unavailable')
    await w.t.admin`insert into org_slugs (slug, org_id, released_at) values (${before}, ${o.org.id}, now())`
    expect(await starts()).toStartWith(`${idp.issuer}/authorize`)
  })

  test('somebody the provider let in and nobody added is told so where they would find nothing, and goes on to a page of their own', async () => {
    const o = await ssoOrg()
    await activated(o)
    const email = `new@${o.domain}`
    for (const home of [`/o/${o.org.slug}`, `/o/${o.org.slug}/agents`, '/']) expect((await ssoSignIn(email, home)).location).toBe('/welcome?sso=not_added')
    // an invitation and a document shared with a guest say themselves what is wrong with them
    for (const page of ['/invitations/accept', `/o/${o.org.slug}/shared/doc`]) expect((await ssoSignIn(email, page)).location).toBe(page)
    // somebody with another organisation goes on to it, and hears it only at this organisation's door
    const elsewhere = (await ssoSignIn(email, '/')).person!
    await createOrg(app, elsewhere, 'Side project', `side-${Date.now().toString(36)}`)
    expect((await ssoSignIn(email, '/')).location).toBe('/')
    expect((await ssoSignIn(email, `/o/${o.org.slug}/agents`)).location).toBe('/welcome?sso=not_added')
  })

  test('from an address that the organisation did not list: signed in, and shown the page that says why nothing of it opens (CTL-4)', async () => {
    const o = await ssoOrg()
    await activated(o)
    const { email } = await app.signIn(`it@${o.domain}`)
    await addMember(w, o.org.id, (await ssoSignIn(email)).person!, 'editor')
    const from = async (ip: string, returnTo = '/') => {
      const started = await startSignIn(BASE, { loginHint: email, returnTo }, { fetch: app.fetch })
      const { location, person } = await sessionOf(await callback(await authorize(started.authorizeUrl, BASE), started.binding, { fetch: app.fetch, headers: { 'x-test-ip': ip } }), email)
      return { location, org: (await app.call(person!, 'GET', `/api/v1/orgs/${o.org.id}`, undefined, { 'x-test-ip': ip })).status, account: (await app.call(person!, 'GET', '/api/v1/me', undefined, { 'x-test-ip': ip })).status }
    }
    await onlyFromOffice(w, o.org.id, 'watch', [app])
    expect((await from(HOME)).location).toBe('/')
    await onlyFromOffice(w, o.org.id, 'on', [app])
    try {
      expect(await from(HOME)).toEqual({ location: `/o/${o.org.slug}`, org: 403, account: 200 })
      expect((await from(HOME, `/o/${o.org.slug}/agents`)).location).toBe(`/o/${o.org.slug}/agents`)
      expect(await from(OFFICE)).toEqual({ location: '/', org: 200, account: 200 })
    } finally {
      await onlyFromOffice(w, o.org.id, null, [app])
    }
  })

  test('discover answers sso for an email of a verified domain with an active provider, default otherwise, and nothing more', async () => {
    const o = await ssoOrg()
    const ask = async (email: string) => {
      const res = await app.call(null, 'POST', '/api/v1/auth/sso/discover', { email })
      expect(res.status).toBe(200)
      expect(res.headers.get('cache-control')).toBe('no-store')
      return res.body
    }
    expect(await ask(`a@${o.domain}`)).toEqual({ method: 'default' })
    await activated(o)
    expect(await ask(`a@${o.domain.toUpperCase()}`)).toEqual({ method: 'sso' })
    expect(await ask('a@elsewhere.test')).toEqual({ method: 'default' })
    expect(error(await app.call(null, 'POST', '/api/v1/auth/sso/discover', { email: 'not-an-email' }))[0]).toBe(400)
  })

  test('two owners activating two tested providers at the same moment leave one active and one 409', async () => {
    const o = await ssoOrg({ owners: 2 })
    const first = await created(o)
    const second = await created(o, { displayName: 'Second' })
    await runTest(o, first.id)
    await runTest(o, second.id)
    const both = await Promise.all([
      app.call(o.owners[0]!, 'POST', `${providers(o)}/${first.id}/activate`, undefined),
      app.call(o.owners[1]!, 'POST', `${providers(o)}/${second.id}/activate`, undefined),
    ])
    expect(both.map((a) => a.status).sort()).toEqual([200, 409])
    expect(error(both.find((a) => a.status === 409)!)).toEqual([409, 'conflict', 'active_provider_exists'])
    expect(((await w.t.admin`select count(*)::int as n from org_identity_providers where org_id = ${o.org.id} and state = 'active'`) as Array<{ n: number }>)[0]!.n).toBe(1)
  })

  test('at most five providers; a disabled provider cannot be tested', async () => {
    const o = await ssoOrg()
    const made = []
    for (let i = 0; i < 5; i++) made.push(await created(o, { displayName: `Provider ${i}` }))
    const sixth = await app.call(o.owner, 'POST', providers(o), { kind: 'oidc', displayName: 'Sixth', oidcIssuer: idp.issuer, oidcClientId: 'c', oidcClientSecret: 's' })
    expect(error(sixth)).toEqual([409, 'conflict', 'provider_limit'])
    expect((await app.call(o.owner, 'POST', `${providers(o)}/${made[0]!.id}/disable`, undefined)).body.state).toBe('disabled')
    expect(error(await app.call(o.owner, 'POST', `${providers(o)}/${made[0]!.id}/test`, undefined))).toEqual([409, 'conflict', 'provider_disabled'])
  })
})

describe('membership, linking and the session (step 6; acceptance criteria 4, 6 and 13)', () => {
  test('JIT with default_role viewer: a first sign-in makes a viewer; with the seats taken it is refused seats_full and no session is made', async () => {
    const o = await ssoOrg()
    const p = await activated(o, { jitEnabled: true, defaultRole: 'viewer' })
    const first = await ssoSignIn(`new@${o.domain}`, `/o/${o.org.slug}`)
    expect(first.location).toBe(`/o/${o.org.slug}`)
    expect(await membership(o.org.id, first.person!.userId)).toBe('viewer')
    expect((await orgAudit(o.org.id, 'sso.member.jit_added')).map((r) => [r.target_id, r.details])).toEqual([[first.person!.userId, { role: 'viewer', provider_id: p.id }]])
    expect((await orgAudit(o.org.id, 'auth.sso.sign_in.succeeded')).at(-1)!.details).toMatchObject({ created: true, jit: 'added' })
    // signing in again: already a member
    const again = await ssoSignIn(`new@${o.domain}`)
    expect(again.person!.userId).toBe(first.person!.userId)
    expect((await orgAudit(o.org.id, 'auth.sso.sign_in.succeeded')).at(-1)!.details).toMatchObject({ created: false, jit: 'member' })

    // the plan's members.max through PLT-11's seat hook: owner, admin and the viewer fill 3 seats
    const remove = registerSeatsHook(app.deps.usage.seatsHook)
    try {
      await assignPlan({ db: w.t.db, auditSink }, { org: o.org.id, planId: 'sso-test', overrides: { 'members.max': 3 }, operator: 'sso-test' })
      const full = await ssoSignIn(`late@${o.domain}`)
      expect(full).toEqual({ location: '/sign-in?error=seats_full', person: null })
      expect((await w.t.admin`select 1 from users where primary_email = ${`late@${o.domain}`}`) as unknown[]).toHaveLength(0)
      expect((await orgAudit(o.org.id, 'auth.sso.sign_in.failed')).map((r) => r.details)).toEqual([{ provider_id: p.id, reason: 'seats_full' }])
      expect(ssoMetrics.signIns.get({ kind: 'oidc', outcome: 'seats_full' })).toBeGreaterThanOrEqual(1)
      // a member signs in although the organisation is full
      expect((await ssoSignIn(`new@${o.domain}`)).person).not.toBeNull()
    } finally {
      remove()
    }
  })

  test('a member removed by an owner who signs in again gets no membership (jit_skipped: removed); after a new invitation they join', async () => {
    const o = await ssoOrg()
    const p = await activated(o, { jitEnabled: true })
    const person = (await ssoSignIn(`moved@${o.domain}`)).person!
    expect(await membership(o.org.id, person.userId)).toBe('viewer')
    expect((await app.call(o.owner, 'DELETE', `/api/v1/orgs/${o.org.id}/members/${person.userId}`)).status).toBe(204)

    const again = await ssoSignIn(`moved@${o.domain}`, `/o/${o.org.slug}/agents`)
    expect(again.location).toBe('/welcome?sso=not_added')
    const back = again.person!
    expect(back.userId).toBe(person.userId)
    expect(await membership(o.org.id, person.userId)).toBeNull()
    expect((await orgAudit(o.org.id, 'auth.sso.sign_in.succeeded')).at(-1)!.details).toEqual({ provider_id: p.id, user_id: person.userId, created: false, linked: false, jit: 'skipped', jit_skipped: 'removed' })

    const invite = await app.call(o.owner, 'POST', `/api/v1/orgs/${o.org.id}/invitations`, { email: `moved@${o.domain}`, role: 'editor' })
    expect(invite.status).toBe(201)
    const token = new URL(invite.body.acceptUrl).hash.slice('#token='.length)
    expect((await app.call(back, 'POST', '/api/v1/invitations/accept', { token })).status).toBe(200)
    expect(await membership(o.org.id, person.userId)).toBe('editor')
  })

  test('an existing person with an email of the verified domain is linked; outside the verified domains the email is never linked (account_exists)', async () => {
    const o = await ssoOrg()
    // both signed in through the default provider before the organisation had a provider
    const known = await app.signIn(`known@${o.domain}`)
    const outsider = await app.signIn(uniqueEmail('outsider', 'elsewhere.test'))
    const p = await activated(o)
    const linked = (await ssoSignIn(`known@${o.domain}`)).person!
    expect(linked.userId).toBe(known.userId)
    expect((await orgAudit(o.org.id, 'auth.sso.sign_in.succeeded')).at(-1)!.details).toMatchObject({ created: false, linked: true })
    // By provider: the fake clock gives both identities the same created_at, so ordering by it is the database's choice
    expect(((await w.t.admin`select provider from user_identities where user_id = ${known.userId} order by provider`) as Array<{ provider: string }>).map((r) => r.provider)).toEqual(['nexgile', `org:${p.id}`])

    // the slug start of the provider with an email outside its domains: the provider's word is not enough
    const start = await app.fetch(`${BASE}/api/v1/auth/sso/${o.org.slug}`, { redirect: 'manual' })
    const page = new URL(start.headers.get('location') ?? '')
    page.searchParams.set('login_hint', outsider.email)
    const refused = await sessionOf(await callback(await authorize(page.toString(), BASE), bindingOf(start.headers), { fetch: app.fetch }), outsider.email)
    expect(refused).toEqual({ location: '/sign-in?error=account_exists', person: null })
    expect((await orgAudit(o.org.id, 'auth.sso.sign_in.failed')).map((r) => r.details.reason)).toEqual(['account_exists'])

    // a new person outside the verified domains is made with an unverified email
    const start2 = await app.fetch(`${BASE}/api/v1/auth/sso/${o.org.slug}`, { redirect: 'manual' })
    const page2 = new URL(start2.headers.get('location') ?? '')
    const guest = uniqueEmail('guest', 'elsewhere.test')
    page2.searchParams.set('login_hint', guest)
    const made = await sessionOf(await callback(await authorize(page2.toString(), BASE), bindingOf(start2.headers), { fetch: app.fetch }), guest)
    expect((await me(BASE, made.person!.cookie, { fetch: app.fetch })).body.user).toMatchObject({ email: guest, emailVerified: false })
  })

  /** A sign-in through the provider of this organisation by the link with its name, where the provider says `email`. */
  async function bySlug(o: SsoOrg, email: string): Promise<SsoSignIn> {
    const start = await app.fetch(`${BASE}/api/v1/auth/sso/${o.org.slug}`, { redirect: 'manual' })
    const page = new URL(start.headers.get('location') ?? '')
    page.searchParams.set('login_hint', email)
    return sessionOf(await callback(await authorize(page.toString(), BASE), bindingOf(start.headers), { fetch: app.fetch }), email)
  }
  const person = async (id: string) => ((await w.t.admin`select primary_email::text as email, email_verified from users where id = ${id}`) as Array<{ email: string | null; email_verified: boolean }>)[0]

  test('an account that another company opened with an address of ours, which nobody proved, is not the one our provider signs in', async () => {
    const o = await ssoOrg()
    const other = await ssoOrg()
    await activated(o, { jitEnabled: true, defaultRole: 'editor' })
    await activated(other, { jitEnabled: true })
    const address = `boss@${o.domain}`
    // the provider of the other company says what it likes: the account is made with an address that is not proved
    const made = (await bySlug(other, address)).person!
    expect(await person(made.userId)).toEqual({ email: address, email_verified: false })

    const boss = (await ssoSignIn(address)).person!
    expect(boss.userId).not.toBe(made.userId)
    expect(await person(boss.userId)).toEqual({ email: address, email_verified: true })
    expect(await membership(o.org.id, boss.userId)).toBe('editor')
    expect(await membership(o.org.id, made.userId)).toBeNull()
    // whoever opened the other account keeps it, without the address, and sees nothing of this organisation
    expect(await person(made.userId)).toEqual({ email: null, email_verified: false })
    const again = (await bySlug(other, address)).person!
    expect(again.userId).toBe(made.userId)
    for (const who of [made, again]) expect((await app.call(who, 'GET', `/api/v1/orgs/${o.org.id}`, undefined)).status).toBe(404)
    expect((await ssoSignIn(address)).person!.userId).toBe(boss.userId)
  })

  test('people whom a provider of the same organisation signed in before the domain was verified keep their account with the next provider', async () => {
    const o = await ssoOrg()
    await w.t.admin`update org_domains set state = 'pending', verified_at = null where org_id = ${o.org.id}`
    const first = await activated(o, { jitEnabled: true })
    const before = (await bySlug(o, `early@${o.domain}`)).person!
    expect(await person(before.userId)).toEqual({ email: `early@${o.domain}`, email_verified: false })
    await w.t.admin`update org_domains set state = 'verified', verified_at = now() where org_id = ${o.org.id}`
    expect((await app.call(o.owner, 'POST', `${providers(o)}/${first.id}/disable`, undefined)).status).toBe(200)
    await activated(o, { jitEnabled: true })
    expect((await ssoSignIn(`early@${o.domain}`)).person!.userId).toBe(before.userId)
    expect((await person(before.userId))!.email_verified).toBe(true)
  })

  test('a domain that another organisation has proved since: the provider of the one before no longer signs its people in', async () => {
    const o = await ssoOrg()
    const next = await ssoOrg()
    await activated(o, { jitEnabled: true })
    await activated(next, { jitEnabled: true })
    const address = `pat@${o.domain}`
    const pat = (await ssoSignIn(address)).person!
    expect(await person(pat.userId)).toEqual({ email: address, email_verified: true })
    // without the domain it goes on as before, as after a mistake in the DNS
    await w.t.admin`update org_domains set state = 'lapsed', lapsed_since = now() where org_id = ${o.org.id}`
    await w.t.admin`update users set email_verified = true where id = ${pat.userId}`
    await w.t.admin`update org_domains set domain = ${o.domain} where org_id = ${next.org.id}`

    expect(await bySlug(o, address)).toEqual({ location: '/sign-in?error=domain_not_allowed', person: null })
    expect((await orgAudit(o.org.id, 'auth.sso.sign_in.failed')).map((r) => r.details.reason)).toEqual(['domain_not_allowed'])
    expect(await person(pat.userId)).toEqual({ email: address, email_verified: true })
    // the one that has the domain now signs them in to the account they have
    const now = (await ssoSignIn(address)).person!
    expect([now.userId, await membership(next.org.id, now.userId)]).toEqual([pat.userId, 'viewer'])
  })

  test("OPS-04's signal: each failed sign-in beyond the 20th of one organisation within 10 minutes counts sso_sign_in_failures_excess_total", async () => {
    const o = await ssoOrg()
    const p = await activated(o)
    const outsider = await app.signIn(uniqueEmail('outsider-burst', 'elsewhere.test'))
    /** A real failure of the organisation: an email outside its domains that already has an account (account_exists). */
    const fail = async () => {
      const start = await app.fetch(`${BASE}/api/v1/auth/sso/${o.org.slug}`, { redirect: 'manual' })
      const page = new URL(start.headers.get('location') ?? '')
      page.searchParams.set('login_hint', outsider.email)
      expect((await sessionOf(await callback(await authorize(page.toString(), BASE), bindingOf(start.headers), { fetch: app.fetch }), outsider.email)).location).toBe('/sign-in?error=account_exists')
    }
    // 18 earlier failures of the organisation, as its audit rows; another organisation's do not count
    const row = (orgId: string) => ({ action: 'auth.sso.sign_in.failed' as const, orgId, actor: { type: 'anonymous' as const, id: null }, outcome: 'failure' as const, details: { provider_id: p.id, reason: 'token_invalid' } })
    for (let i = 0; i < 18; i++) await auditSink.record(row(o.org.id))
    const other = await ssoOrg()
    for (let i = 0; i < 5; i++) await auditSink.record(row(other.org.id))
    const before = ssoMetrics.signInFailuresExcess.get({})
    await fail() // the 19th
    await fail() // the 20th
    expect(ssoMetrics.signInFailuresExcess.get({})).toBe(before)
    await fail() // the 21st
    expect(ssoMetrics.signInFailuresExcess.get({})).toBe(before + 1)
    expect(await orgAudit(o.org.id, 'auth.sso.sign_in.failed')).toHaveLength(21)
  })

  test('what needs a recent sign-in sends them back to the provider they came from; an owner from the account server goes back there', async () => {
    const o = await ssoOrg()
    const p = await activated(o, { jitEnabled: true, defaultRole: 'editor' })
    const { person } = await ssoSignIn(`recent@${o.domain}`)
    const newToken = () => app.call(person!, 'POST', `/api/v1/orgs/${o.org.id}/me/api-tokens`, { name: 'ci', scopes: ['org:read'], expiresInDays: 30 })
    await later(20 * 60_000, async () => {
      const stale = await newToken()
      expect(error(stale)).toEqual([401, 'reauth_required', undefined])
      const signInUrl = String(stale.body.error!.details!.signInUrl)
      expect(signInUrl).toBe(`/api/v1/auth/sso/${o.org.slug}?prompt=login&returnTo=%2F`)
      const start = await app.fetch(`${BASE}${signInUrl}`, { redirect: 'manual' })
      const at = new URL(start.headers.get('location')!)
      expect([at.origin, at.searchParams.get('client_id'), at.searchParams.get('prompt')]).toEqual([idp.issuer, idp.clientId, 'login'])
    })
    // An owner signed in at the account server goes back there
    await later(20 * 60_000, async () => {
      const stale = await app.call(o.owner, 'POST', `${providers(o)}/${p.id}/disable`, undefined)
      expect(stale.body.error?.details?.signInUrl).toBe('/api/v1/auth/sign-in?prompt=login&returnTo=%2F')
    })
  })

  test('a single sign-on session ends after session_max_hours (fake clock): 401', async () => {
    const o = await ssoOrg()
    await activated(o, { sessionMaxHours: 1 })
    const person = (await ssoSignIn(`short@${o.domain}`)).person!
    const row = await sessionRow(person.sessionId)
    expect(new Date(row!.absolute_expires_at).getTime() - new Date(row!.created_at).getTime()).toBe(3_600_000)
    expect((await app.call(person, 'GET', '/api/v1/me')).status).toBe(200)
    await later(61 * MINUTE, async () => {
      expect((await app.call(person, 'GET', '/api/v1/me')).status).toBe(401)
    })
  })
})

describe('roles from groups (#1147)', () => {
  const settings = (o: SsoOrg) => `/api/v1/orgs/${o.org.id}/sso/settings`
  const table = [
    { group: 'nexgile-viewers', role: 'viewer' },
    { group: 'nexgile-admins', role: 'admin' },
    { group: 'nexgile-editors', role: 'editor' },
  ]
  const save = async (o: SsoOrg, body: Record<string, unknown>) => {
    const res = await app.call(o.owner, 'PATCH', settings(o), body)
    expect([res.status, res.text]).toEqual([200, res.text])
    return res.body
  }
  const roleAndGroup = async (o: SsoOrg, userId: string) => {
    const [row] = (await w.t.admin`select role, role_group from memberships where org_id = ${o.org.id} and user_id = ${userId}`) as Array<{ role: string; role_group: string | null }>
    return row ? [row.role, row.role_group] : null
  }
  /** Signs the person in with these groups at the provider; what they are in the organisation afterwards. */
  const signInWith = async (o: SsoOrg, name: string, groups: string[]) => {
    const email = `${name}@${o.domain}`
    idp.setGroups(email, groups)
    const { person } = await ssoSignIn(email)
    return { person: person!, is: await roleAndGroup(o, person!.userId) }
  }

  test('a new member gets the role of their group, a change of the groups changes the role at the next sign-in, and out of all of them the role is the one for new members', async () => {
    const o = await ssoOrg()
    idp.setGroups(`first@${o.domain}`, [])
    const p = await activated(o, { jitEnabled: true, defaultRole: 'viewer' })
    // without a table nobody asks the provider for groups
    await ssoSignIn(`plain@${o.domain}`)
    expect(idp.authorizeRequests.at(-1)?.get('scope')).toBe('openid profile email')

    expect(await save(o, { groupRoles: table })).toMatchObject({ groupRoles: table, groupsAttribute: null })
    // two Owners at once (#1148): the one who still sees no group is told which ones there are, and changes nothing
    const late = await app.call(o.owner, 'PATCH', settings(o), { groupRoles: [{ group: 'late', role: 'admin' }], sessionMaxHours: 2, expected: { groupRoles: [] } })
    expect(late).toMatchObject({ status: 409, body: { error: { code: 'conflict', details: { reason: 'settings_changed', current: { groupRoles: table } } } } })
    expect(await save(o, { groupRoles: table, expected: { groupRoles: table } })).toMatchObject({ groupRoles: table })
    const first = await signInWith(o, 'first', ['everybody', 'nexgile-editors'])
    expect(idp.authorizeRequests.at(-1)?.get('scope')).toBe('openid profile email groups')
    expect(first.is).toEqual(['editor', 'nexgile-editors'])
    expect((await orgAudit(o.org.id, 'sso.member.jit_added')).at(-1)!.details).toEqual({ role: 'editor', provider_id: p.id, group: 'nexgile-editors' })
    const id = first.person.userId
    // what they may do follows at once, in the session they have
    const invite = () => app.call(first.person, 'POST', `/api/v1/orgs/${o.org.id}/invitations`, { email: uniqueEmail('guest'), role: 'viewer' })
    expect((await invite()).status).toBe(403)

    // two groups: the highest role, whatever the order in the table or in the token
    expect((await signInWith(o, 'first', ['nexgile-viewers', 'nexgile-admins', 'nexgile-editors'])).is).toEqual(['admin', 'nexgile-admins'])
    expect((await invite()).status).toBe(201)
    // the same groups again change nothing and write nothing
    const written = (await orgAudit(o.org.id, 'sso.member.role_changed')).length
    expect((await signInWith(o, 'first', ['nexgile-admins', 'nexgile-viewers'])).is).toEqual(['admin', 'nexgile-admins'])
    expect((await orgAudit(o.org.id, 'sso.member.role_changed')).length).toBe(written)
    // a group with another spelling is another group
    expect((await signInWith(o, 'first', ['Nexgile-Admins', 'nexgile-viewers'])).is).toEqual(['viewer', 'nexgile-viewers'])
    await signInWith(o, 'first', ['nexgile-admins'])
    // out of every group
    expect((await signInWith(o, 'first', ['everybody'])).is).toEqual(['viewer', null])
    expect((await orgAudit(o.org.id, 'sso.member.role_changed')).map((r) => [r.actor_type, r.actor_id, r.target_id, r.details])).toEqual(
      [
        { from: 'editor', to: 'admin', group: 'nexgile-admins' },
        { from: 'admin', to: 'viewer', group: 'nexgile-viewers' },
        { from: 'viewer', to: 'admin', group: 'nexgile-admins' },
        { from: 'admin', to: 'viewer', group: null },
      ].map((d) => ['system', 'sso.groups', id, { ...d, provider_id: p.id }]),
    )
  })

  test('with adding people on their first sign-in off, members follow their groups and nobody is added', async () => {
    const o = await ssoOrg()
    await activated(o)
    await save(o, { groupRoles: table })
    const kim = await app.signIn(`kim@${o.domain}`)
    await addMember(w, o.org.id, kim, 'viewer')
    // chosen by hand, and in no group of the table: the choice stays
    expect((await signInWith(o, 'kim', ['everybody'])).is).toEqual(['viewer', null])
    expect((await signInWith(o, 'kim', ['nexgile-editors'])).is).toEqual(['editor', 'nexgile-editors'])
    expect((await signInWith(o, 'stranger', ['nexgile-admins'])).is).toBeNull()
  })

  test('a role changed by hand holds until the next sign-in, and the owners stay owners', async () => {
    const o = await ssoOrg({ owners: 2 })
    await activated(o, { jitEnabled: true })
    await save(o, { groupRoles: table })
    const { person } = await signInWith(o, 'hand', ['nexgile-editors'])
    const member = `/api/v1/orgs/${o.org.id}/members/${person.userId}`
    const listed = async (as: Person) => ((await app.call(as, 'GET', `/api/v1/orgs/${o.org.id}/members?limit=100`)).body.items as Array<{ userId: string; roleGroup?: string }>).find((m) => m.userId === person.userId)
    const colleague = (await signInWith(o, 'colleague', ['nexgile-editors'])).person
    // owners, admins and the person read where the role comes from; a colleague does not
    expect([(await listed(o.owner))?.roleGroup, (await listed(o.admin))?.roleGroup, (await listed(person))?.roleGroup]).toEqual(['nexgile-editors', 'nexgile-editors', 'nexgile-editors'])
    expect(Object.keys((await listed(colleague))!)).not.toContain('roleGroup')
    expect((await app.call(o.owner, 'PATCH', member, { role: 'admin' })).status).toBe(200)
    expect(await roleAndGroup(o, person.userId)).toEqual(['admin', null])
    expect((await listed(o.owner))?.roleGroup).toBeUndefined()
    // no group of the table: the choice of the owner stays
    expect((await signInWith(o, 'hand', [])).is).toEqual(['admin', null])
    expect((await signInWith(o, 'hand', ['nexgile-viewers'])).is).toEqual(['viewer', 'nexgile-viewers'])
    // somebody made an owner is one whatever their groups say
    expect((await app.call(o.owner, 'PATCH', member, { role: 'owner' })).status).toBe(200)
    expect((await signInWith(o, 'hand', ['nexgile-viewers'])).is).toEqual(['owner', null])
  })

  test('nothing changes where the provider leaves the groups out because they are too many; groups it sends only from userinfo count', async () => {
    const o = await ssoOrg()
    const p = await activated(o, { jitEnabled: true })
    await save(o, { groupRoles: table })
    await signInWith(o, 'many', ['nexgile-admins'])
    const without = (more: Record<string, unknown>) => idp.tamperIdTokens(({ groups: _groups, ...claims }) => ({ ...claims, ...more }))
    try {
      without({ _claim_names: { groups: 'src1' }, _claim_sources: { src1: { endpoint: 'https://graph.example.test' } } })
      expect((await signInWith(o, 'many', ['nexgile-viewers'])).is).toEqual(['admin', 'nexgile-admins'])
      await runTest(o, p.id)
      expect((await app.call(o.owner, 'GET', `${providers(o)}/${p.id}`)).body.lastTest).toMatchObject({ outcome: 'succeeded', groups: null })
      without({ hasgroups: true })
      expect((await signInWith(o, 'many', ['nexgile-viewers'])).is).toEqual(['admin', 'nexgile-admins'])
      without({})
      expect((await signInWith(o, 'many', ['nexgile-viewers'])).is).toEqual(['viewer', 'nexgile-viewers'])
    } finally {
      idp.tamperIdTokens(null)
    }
  })

  test("an owner's test asks for the groups before any of them gives a role, so that the owner can choose; other sign-ins do not", async () => {
    const o = await ssoOrg()
    const p = await activated(o, { jitEnabled: true })
    const [owner] = (await w.t.admin`select primary_email::text as email from users where id = ${o.owner.userId}`) as Array<{ email: string }>
    idp.setGroups(owner!.email, ['everybody', 'شبكة ☎'])
    await runTest(o, p.id)
    expect(idp.authorizeRequests.at(-1)?.get('scope')).toBe('openid profile email groups')
    expect((await app.call(o.owner, 'GET', `${providers(o)}/${p.id}`)).body.lastTest.groups).toEqual(['everybody', 'شبكة ☎'])
    await signInWith(o, 'ann', ['everybody'])
    expect(idp.authorizeRequests.at(-1)?.get('scope')).toBe('openid profile email')
  })

  test('the claim can have another name; a test shows the groups; turning the table off or the provider off leaves the roles, as chosen by hand', async () => {
    const o = await ssoOrg()
    const p = await activated(o, { jitEnabled: true })
    expect(await save(o, { groupRoles: table, groupsAttribute: 'https://acme.test/teams' })).toMatchObject({ groupsAttribute: 'https://acme.test/teams' })
    // the name of the email stays
    expect((await app.call(o.owner, 'GET', `${providers(o)}/${p.id}`)).body.attributeMap).toEqual({ email: 'email', name: 'name', groups: 'https://acme.test/teams' })
    const teams = (value: unknown) => idp.tamperIdTokens((c) => ({ ...c, 'https://acme.test/teams': value }))
    try {
      teams(['nexgile-admins', 'nexgile-admins', '', 7, 'x'.repeat(300)])
      const a = await signInWith(o, 'ann', ['nexgile-viewers'])
      expect(a.is).toEqual(['admin', 'nexgile-admins'])
      await runTest(o, p.id)
      expect((await app.call(o.owner, 'GET', `${providers(o)}/${p.id}`)).body.lastTest.groups).toEqual(['nexgile-admins'])
      teams('nexgile-editors')
      const b = await signInWith(o, 'ben', [])
      expect(b.is).toEqual(['editor', 'nexgile-editors'])

      expect(await save(o, { groupRoles: [], groupsAttribute: null })).toMatchObject({ groupRoles: [], groupsAttribute: null })
      expect([await roleAndGroup(o, a.person.userId), await roleAndGroup(o, b.person.userId)]).toEqual([['admin', null], ['editor', null]])
      expect((await signInWith(o, 'ben', ['nexgile-admins'])).is).toEqual(['editor', null])

      await save(o, { groupRoles: table })
      expect((await orgAudit(o.org.id, 'sso.settings.changed')).map((r) => r.details.fields)).toEqual([['group_roles', 'groups_attribute'], ['group_roles', 'groups_attribute'], ['group_roles']])
      idp.tamperIdTokens(null)
      expect((await signInWith(o, 'ben', ['nexgile-admins'])).is).toEqual(['admin', 'nexgile-admins'])
      expect((await app.call(o.owner, 'POST', `${providers(o)}/${p.id}/disable`, undefined)).status).toBe(200)
      expect(await roleAndGroup(o, b.person.userId)).toEqual(['admin', null])
    } finally {
      idp.tamperIdTokens(null)
    }
  })

  test('the table is refused with an owner in it, a group twice, no name, a name that turns the text around, or more than 50 groups', async () => {
    const o = await ssoOrg()
    await activated(o)
    const refused = async (groupRoles: unknown) => (await app.call(o.owner, 'PATCH', settings(o), { groupRoles })).status
    expect(await refused([{ group: 'a', role: 'owner' }])).toBe(400)
    expect(await refused([{ group: 'a', role: 'editor' }, { group: ' a ', role: 'viewer' }])).toBe(400)
    expect(await refused([{ group: '  ', role: 'editor' }])).toBe(400)
    expect(await refused([{ group: 'a\u202eb', role: 'editor' }])).toBe(400)
    expect(await refused([{ group: 'g'.repeat(257), role: 'editor' }])).toBe(400)
    const many = Array.from({ length: 51 }, (_, i) => ({ group: `group ${i} ☎ بناء`, role: 'editor' }))
    expect(await refused(many)).toBe(400)
    expect((await save(o, { groupRoles: many.slice(0, 50) })).groupRoles).toEqual(many.slice(0, 50))
    // an admin does not decide who becomes an admin this way
    expect((await app.call(o.admin, 'PATCH', settings(o), { groupRoles: table })).status).toBe(403)
  })
})

describe('disabling and removing a provider (acceptance criterion 14)', () => {
  test('disable revokes the single sign-on sessions it made (401) and leaves default-provider sessions working; routing goes back to the default provider', async () => {
    const o = await ssoOrg()
    const p = await activated(o)
    const sso = (await ssoSignIn(`gone@${o.domain}`)).person!
    expect((await app.call(sso, 'GET', '/api/v1/me')).status).toBe(200)
    const off = await app.call(o.owner, 'POST', `${providers(o)}/${p.id}/disable`, undefined)
    expect([off.status, off.body.state, off.body.enforced]).toEqual([200, 'disabled', false])
    expect((await app.call(sso, 'GET', '/api/v1/me')).status).toBe(401)
    expect((await sessionRow(sso.sessionId))!.revoked_reason).toBe('sso_provider_disabled')
    expect((await app.call(o.owner, 'GET', `/api/v1/orgs/${o.org.id}`)).status).toBe(200)
    expect((await orgAudit(o.org.id, 'sso.provider.disabled')).map((r) => r.details)).toEqual([{ previous_state: 'active' }])
    // the email goes to the default provider again; a callback of an attempt made before is refused
    const next = await startSignIn(BASE, { loginHint: `gone@${o.domain}` }, { fetch: app.fetch })
    expect(next.authorizeUrl.startsWith(`${w.oidc.issuer}/authorize?`)).toBe(true)
  })

  test('a callback for a provider disabled after the sign-in started is refused provider_unavailable', async () => {
    const o = await ssoOrg()
    const p = await activated(o)
    const started = await startSignIn(BASE, { loginHint: `mid@${o.domain}` }, { fetch: app.fetch })
    const back = await authorize(started.authorizeUrl, BASE)
    await app.call(o.owner, 'POST', `${providers(o)}/${p.id}/disable`, undefined)
    expect((await sessionOf(await callback(back, started.binding, { fetch: app.fetch }), `mid@${o.domain}`)).location).toBe('/sign-in?error=provider_unavailable')
  })

  test('delete removes the provider and revokes its sessions; a deleted organisation loses its providers', async () => {
    const o = await ssoOrg()
    const p = await activated(o)
    const sso = (await ssoSignIn(`del@${o.domain}`)).person!
    expect((await app.call(o.owner, 'DELETE', `${providers(o)}/${p.id}`)).status).toBe(204)
    expect((await app.call(sso, 'GET', '/api/v1/me')).status).toBe(401)
    expect((await app.call(o.owner, 'GET', `${providers(o)}/${p.id}`)).status).toBe(404)
    expect((await orgAudit(o.org.id, 'sso.provider.removed')).map((r) => r.details)).toEqual([{ kind: 'oidc', state: 'active', reason: 'removed' }])

    const d = await ssoOrg()
    const q = await activated(d)
    const member = (await ssoSignIn(`left@${d.domain}`)).person!
    await w.t.admin`update organizations set deleted_at = now() where id = ${d.org.id}`
    const log = createCapturingLogger({ level: 'debug' })
    const hook = orgDeletedHooks().find(([name]) => name === 'sso.org_domains')![1]
    await hook(d.org.id, { db: w.t.db, log: log.logger, now: () => new Date(w.clock.now) })
    await hook(d.org.id, { db: w.t.db, log: log.logger, now: () => new Date(w.clock.now) })
    expect((await w.t.admin`select id from org_identity_providers where org_id = ${d.org.id}`) as unknown[]).toEqual([])
    expect((await orgAudit(d.org.id, 'sso.provider.removed')).map((r) => [r.actor_type, r.details])).toEqual([['system', { kind: 'oidc', state: 'active', reason: 'org_deleted' }]])
    expect((await sessionRow(member.sessionId))!.revoked_reason).toBe('sso_provider_disabled')
    expect(q.id).toBeTruthy()
  })
})

describe('the outbound rules (acceptance criterion 11, NEXGILE_ENV=production)', () => {
  test('issuers on 127.0.0.1, 169.254.169.254, a host resolving to 10.0.0.5 and a discovery naming such a token endpoint are refused by Test, and no request reaches them', async () => {
    const reached: string[] = []
    const resolve = async (host: string): Promise<string[]> => (host === 'idp.public.test' ? ['93.184.216.34'] : host === 'internal.acme.test' || host === 'token.internal.test' ? ['10.0.0.5'] : [])
    const fetchFn = async (input: string): Promise<Response> => {
      const url = new URL(input)
      reached.push(`${url.host}${url.pathname}`)
      if (url.host === 'idp.public.test' && url.pathname === '/.well-known/openid-configuration') {
        return Response.json({
          issuer: 'https://idp.public.test',
          authorization_endpoint: 'https://idp.public.test/authorize',
          token_endpoint: 'https://token.internal.test/token',
          jwks_uri: 'https://idp.public.test/jwks',
          response_types_supported: ['code'],
        })
      }
      return new Response('not found', { status: 404 })
    }
    const prod = w.app({ config: { env: 'production' }, deps: { sso: { dns, metrics: ssoMetrics, providers: new Map(), outbound: { resolve, fetch: fetchFn } } } })
    const o = await ssoOrg()
    // plain http is refused when the provider is made
    const plain = await prod.call(o.owner, 'POST', providers(o), { kind: 'oidc', displayName: 'Plain', oidcIssuer: 'http://idp.public.test', oidcClientId: 'c', oidcClientSecret: IDP_SECRET })
    expect([plain.status, plain.body.error.details[0].path]).toEqual([400, 'body.oidcIssuer'])
    const refusedBefore = ssoMetrics.issuerRequests.get({ outcome: 'address_blocked' })
    for (const issuer of ['https://127.0.0.1', 'https://169.254.169.254', 'https://internal.acme.test', 'https://idp.public.test']) {
      const p = await created(o, { displayName: issuer.slice(8), oidcIssuer: issuer, oidcClientId: 'acme-sso' }, prod)
      const res = await prod.call(o.owner, 'POST', `${providers(o)}/${p.id}/test`, undefined)
      expect([res.status, res.body.error?.code, res.body.error?.details?.[0]?.path]).toEqual([400, 'validation_failed', 'oidcIssuer'])
      expect(res.body.error.details[0].message).toContain(issuer)
      expect(res.body.error.details[0].message).toContain('address_blocked')
      expect(res.headers.getSetCookie().filter((c) => c.includes('nexgile_signin'))).toEqual([])
    }
    expect(reached).toEqual(['idp.public.test/.well-known/openid-configuration'])
    expect(ssoMetrics.issuerRequests.get({ outcome: 'address_blocked' }) - refusedBefore).toBe(3)
  })
})

/**
 * People marry, a company takes another domain, and a year later lena.meier@ goes to the next Lena Meier. The address moves, and the number that the
 * provider gives somebody stays: an account belongs to the number.
 */
describe('an address that goes to somebody else', () => {
  /** Signs somebody in through the company who has this number there, and this address today. */
  async function comes(email: string, sub: string): Promise<SsoSignIn> {
    idp.tamperIdTokens((claims) => ({ ...claims, sub }))
    try {
      return await ssoSignIn(email)
    } finally {
      idp.tamperIdTokens(null)
    }
  }
  const addressOf = async (userId: string) => ((await w.t.admin`select primary_email::text as email from users where id = ${userId}`) as Array<{ email: string | null }>)[0]!.email

  test('a new colleague with the address of somebody who has left gets an account of their own, and nothing of the person before', async () => {
    const o = await ssoOrg()
    await activated(o, { jitEnabled: true })
    const address = `lena.meier@${o.domain}`
    const before = (await comes(address, 'number-1')).person!
    await w.t.admin`update memberships set role = 'admin' where org_id = ${o.org.id} and user_id = ${before.userId}`

    const next = (await comes(address, 'number-2')).person!
    expect(next.userId).not.toBe(before.userId)
    expect(await membership(o.org.id, next.userId)).toBe('viewer')
    expect([await addressOf(before.userId), await addressOf(next.userId)]).toEqual([null, address])
    // both come back to their own account; the first one has another address by now, or none that anybody else has
    expect((await comes(address, 'number-2')).person!.userId).toBe(next.userId)
    expect((await comes(`lena.schmidt@${o.domain}`, 'number-1')).person!.userId).toBe(before.userId)
    expect(await addressOf(before.userId)).toBe(`lena.schmidt@${o.domain}`)
  })

  const store = () => new IdentityStore(w.t.db, app.config.identity, () => w.clock.now, undefined, auditSink)
  const from = { ip: '203.0.113.7', userAgent: null, requestId: 'test', previousTokenHash: null }
  /** A sign-in with a code that was sent to this address. */
  const byCode = async (address: string) => {
    const done = await store().finishSignIn({ identity: { provider: 'email', subject: address, email: address, emailVerified: true, name: null, organizationHint: null, authenticatedAt: null }, linkVerifiedEmail: true, ...from })
    return done.kind === 'ok' ? done.userId : done.kind
  }

  test('a code that is sent to the address opens the account of whoever has it today, also when the person before had signed in by email', async () => {
    const o = await ssoOrg()
    const address = `lena.meier@${o.domain}`
    const byEmail = await byCode(address)
    await activated(o)
    const before = (await comes(address, 'number-1')).person!
    expect(before.userId).toBe(byEmail)
    const next = (await comes(address, 'number-2')).person!
    expect(await byCode(address)).toBe(next.userId)

    // she has another address first, and her old one goes to the next one later
    const other = `mia.koch@${o.domain}`
    const mia = await byCode(other)
    expect((await comes(other, 'number-3')).person!.userId).toBe(mia)
    expect((await comes(`mia.berg@${o.domain}`, 'number-3')).person!.userId).toBe(mia)
    const third = (await comes(other, 'number-4')).person!
    expect(third.userId).not.toBe(mia)
    expect([await byCode(other), await byCode(`mia.berg@${o.domain}`)]).toEqual([third.userId, mia])
  })

  test('somebody gets the address of a colleague who has left: it is theirs, and their account stays the same', async () => {
    const o = await ssoOrg()
    await activated(o)
    const left = (await comes(`lena.schmidt@${o.domain}`, 'number-1')).person!
    const bride = (await comes(`lena.meier@${o.domain}`, 'number-2')).person!
    expect((await comes(`lena.schmidt@${o.domain}`, 'number-2')).person!.userId).toBe(bride.userId)
    expect([await addressOf(left.userId), await addressOf(bride.userId)]).toEqual([null, `lena.schmidt@${o.domain}`])
  })

  test('an account of which nobody knows whose it is keeps its address, and the one who comes is not refused', async () => {
    const o = await ssoOrg()
    // made by email, and never came through the company: it can be the same person
    const private_ = await byCode(`lena.schmidt@${o.domain}`)
    await activated(o)
    const bride = (await comes(`lena.meier@${o.domain}`, 'number-2')).person!
    expect((await comes(`lena.schmidt@${o.domain}`, 'number-2')).person!.userId).toBe(bride.userId)
    expect([await addressOf(private_), await addressOf(bride.userId)]).toEqual([`lena.schmidt@${o.domain}`, `lena.meier@${o.domain}`])
  })

  test('with another client at the provider everybody can have another number, and keeps their account', async () => {
    const o = await ssoOrg()
    const p = await activated(o)
    const address = `lena.meier@${o.domain}`
    const before = (await comes(address, 'number-1')).person!
    const settings = ((await w.t.admin`select issued_by from user_identities where provider = ${`org:${p.id}`} and subject = 'number-1'`) as Array<{ issued_by: string }>)[0]!.issued_by
    expect(settings).toBe(`${idp.issuer} ${idp.clientId}`)
    await w.t.admin`update user_identities set issued_by = ${`${idp.issuer} the-client-before`} where provider = ${`org:${p.id}`} and subject = 'number-1'`
    expect((await comes(address, 'number-of-the-new-client')).person!.userId).toBe(before.userId)
    // and the one after that is somebody else again
    expect((await comes(address, 'number-2')).person!.userId).not.toBe(before.userId)
  })

  test('whoever came before this was kept counts as known: their account is not given away', async () => {
    const o = await ssoOrg()
    await activated(o)
    const address = `lena.meier@${o.domain}`
    const before = (await comes(address, 'number-1')).person!
    await w.t.admin`update user_identities set issued_by = null where user_id = ${before.userId}`
    expect((await comes(address, 'number-2')).person!.userId).not.toBe(before.userId)
  })

  test.each([['nobody had it before', false], ['an account was there that had never come through the company', true]])('both at the same moment, twenty times, where %s: each in their own account, and the address is with one of them', async (_, wasThere) => {
    const o = await ssoOrg()
    const p = await activated(o)
    for (let i = 0; i < 20; i++) {
      const address = `lena-${i}@${o.domain}`
      const there = wasThere ? await byCode(address) : null
      const signs = (subject: string, email = address) =>
        store().finishSignIn({
          identity: { provider: `org:${p.id}`, subject, email, emailVerified: true, name: 'Lena', organizationHint: null, authenticatedAt: null },
          org: { orgId: o.org.id, providerId: p.id, issuedBy: `${idp.issuer} ${idp.clientId}`, linkByEmail: true, sessionMaxHours: 8 },
          ...from,
        })
      const [first, second, again] = await Promise.all([signs(`a-${i}`), signs(`b-${i}`), signs(`b-${i}`)])
      if (first.kind !== 'ok' || second.kind !== 'ok' || again.kind !== 'ok') throw new Error(`${first.kind} ${second.kind} ${again.kind}`)
      expect([second.userId === again.userId, first.userId === second.userId]).toEqual([true, false])
      expect([await addressOf(first.userId), await addressOf(second.userId)].filter((one) => one !== null)).toEqual([address])
      if (there !== null) expect([first.userId, second.userId]).toContain(there)
    }
  })
})
