/**
 * Organisation identity providers over SAML 2.0 against PostgreSQL (PLT-18 M3), with a test identity provider built
 * in the test from the chosen library (`src/modules/sso/__tests__/saml-idp.ts`: responses signed by
 * `@node-saml/node-saml`, key pairs made by openssl): a provider from its metadata or its fields, this service's
 * metadata, Test and Activate, a sign-in through the ACS page and `…/acs/continue`, every refusal of acceptance
 * criterion 3 with its audited reason, criterion 12 (a `DOCTYPE` entity never fetched, a 413 over 256 KiB, one
 * assertion posted to two instances sharing the database, no binding cookie), the `Origin` check, certificate rules
 * (expired, rotation of the active provider, activation refused within 7 days), the daily certificate warnings, the
 * cleanup of replay rows, and a Chromium run of the whole flow with the identity provider on another site. Run by
 * `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { SsoProvider } from '@nexgile/platform-client'
import { createAuditSink } from '../src/audit/sink.ts'
import { checkCertificates, cleanupSso } from '../src/modules/sso/jobs.ts'
import { createSsoMetrics } from '../src/modules/sso/metrics.ts'
import type { DomainTxtResolver } from '../src/modules/sso/dns.ts'
import { createTestIdp, makeKeyPair, readAuthnRequest, toBase64, type KeyPair, type ResponseOptions, type TestIdp } from '../src/modules/sso/__tests__/saml-idp.ts'
import { PlansFile } from '../src/modules/usage/limits.ts'
import { assignPlan, upsertPlans } from '../src/modules/usage/plans.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { MetricsRegistry } from '../src/observability/metrics.ts'
import devPlans from './fixtures/plans/dev-plans.json'
import { cookieHeader, me, setCookies } from './helpers/sign-in.ts'
import { addMember, BASE, createOrg, orgsWorld, uniqueEmail, type Answer, type OrgRef, type OrgsWorld, type Person, type WorldApp } from './helpers/two-orgs.ts'

const MINUTE = 60_000
const DAY = 86_400_000
const ORIGIN = new URL(BASE).origin

let w: OrgsWorld
let idp: TestIdp
let other: KeyPair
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

beforeAll(async () => {
  w = await orgsWorld()
  auditSink = createAuditSink({ db: w.t.db, env: 'test' })
  await upsertPlans(w.t.db, PlansFile.parse(devPlans))
  idp = createTestIdp({ entityId: 'https://idp.acme.test/saml', ssoUrl: 'https://idp.acme.test/saml/sso' })
  other = makeKeyPair({ cn: 'Another key' })
  app = w.app({ deps: { sso: { dns, metrics: ssoMetrics, providers: new Map() } } })
})
afterAll(async () => {
  await w?.close()
})

/** Runs `body` with the clock moved forward, then puts it back (SAML times are checked against the system clock). */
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
  domain: string
}

let k = 0
/** An organisation on the `sso-test` plan with an owner and a verified domain. */
async function ssoOrg(): Promise<SsoOrg> {
  const tag = `saml${++k}-${Date.now().toString(36)}`
  const owner = await app.signIn(uniqueEmail(`owner-${tag}`))
  const org = await createOrg(app, owner, `SAML ${tag}`, tag)
  await assignPlan({ db: w.t.db, auditSink }, { org: org.id, planId: 'sso-test', overrides: {}, operator: 'sso-test' })
  const domain = `${tag}.test`
  const added = await app.call(owner, 'POST', `/api/v1/orgs/${org.id}/domains`, { domain })
  expect([added.status, added.text]).toEqual([201, added.text])
  zone.set(added.body.record.name, [[added.body.record.value]])
  expect((await app.call(owner, 'POST', `/api/v1/orgs/${org.id}/domains/${added.body.id}/verify`, undefined)).body.domain?.state).toBe('verified')
  return { org, owner, domain }
}

const providers = (o: SsoOrg) => `/api/v1/orgs/${o.org.id}/sso/providers`
const error = (a: Answer) => [a.status, a.body.error?.code, a.body.error?.details?.reason ?? a.body.error?.details?.[0]?.path]

async function created(o: SsoOrg, body: Record<string, unknown> = {}): Promise<SsoProvider> {
  const res = await app.call(o.owner, 'POST', providers(o), { kind: 'saml', displayName: 'Acme SAML', samlMetadataXml: idp.metadata(), attributeMap: { email: 'email', name: 'name' }, ...body })
  expect([res.status, res.text]).toEqual([201, res.text])
  return SsoProvider.parse(res.body)
}

/** What the test identity provider needs of this service: its entity id and ACS URL, from the provider's answer. */
const spOf = (p: SsoProvider) => ({ entityId: p.saml!.spEntityId, acsUrl: p.saml!.acsUrl })

interface Started {
  /** The identity provider's page with the AuthnRequest. */
  url: string
  requestId: string
  relayState: string
  binding: Record<string, string>
}

function started(url: string, headers: Headers): Started {
  const req = readAuthnRequest(url)
  return { url, requestId: req.id, relayState: req.relayState ?? '', binding: Object.fromEntries(Object.entries(setCookies({ headers } as Response)).filter(([n]) => n.endsWith('nexgile_signin'))) }
}

/** `POST …/acs/continue` as the ACS page does in the browser: the form, this origin, the sign-in cookie. */
async function post(samlResponse: string, relayState: string | null, binding: Record<string, string>, options: { origin?: string | null; a?: WorldApp } = {}): Promise<Response> {
  const form = new URLSearchParams({ SAMLResponse: samlResponse, ...(relayState !== null ? { RelayState: relayState } : {}) })
  const cookie = cookieHeader(binding)
  const origin = options.origin === undefined ? ORIGIN : options.origin
  return (options.a ?? app).fetch(`${BASE}/api/v1/auth/sso/saml/acs/continue`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', ...(cookie ? { cookie } : {}), ...(origin !== null ? { origin } : {}) },
    body: form.toString(),
  })
}

/** An owner's Test through the test identity provider: the settings page it lands on. */
async function runTest(o: SsoOrg, p: SsoProvider, options: ResponseOptions = {}): Promise<string> {
  const answer = await app.call(o.owner, 'POST', `${providers(o)}/${p.id}/test`, undefined)
  expect([answer.status, answer.text]).toEqual([200, answer.text])
  const s = started(answer.body.url, answer.headers)
  const res = await post(idp.response(spOf(p), { inResponseTo: s.requestId, attributes: { email: o.owner.email, name: 'The Owner' }, ...options }), s.relayState, s.binding)
  expect(res.status).toBe(303)
  return res.headers.get('location') ?? ''
}

async function activated(o: SsoOrg, body: Record<string, unknown> = {}): Promise<SsoProvider> {
  const p = await created(o, body)
  expect(await runTest(o, p)).toBe(`/o/${o.org.slug}/settings/sso?test=succeeded`)
  const res = await app.call(o.owner, 'POST', `${providers(o)}/${p.id}/activate`, undefined)
  expect([res.status, res.body.state]).toEqual([200, 'active'])
  return SsoProvider.parse(res.body)
}

/** A sign-in started at `GET /api/v1/auth/sso/<slug>`, as a browser. */
async function startAt(o: SsoOrg, returnTo = '/api/v1/me', a: WorldApp = app): Promise<Started> {
  const res = await a.fetch(`${BASE}/api/v1/auth/sso/${o.org.slug}?returnTo=${encodeURIComponent(returnTo)}`, { redirect: 'manual' })
  expect(res.status).toBe(302)
  return started(res.headers.get('location') ?? '', res.headers)
}

/** The session a continue answer set, if any. */
async function sessionOf(res: Response): Promise<{ location: string; userId: string | null; sessionId: string | null }> {
  const location = res.headers.get('location') ?? ''
  const session = Object.entries(setCookies(res)).find(([name, value]) => name.endsWith('nexgile_session') && value !== '')
  if (!session) return { location, userId: null, sessionId: null }
  const who = await me(BASE, `${session[0]}=${session[1]}`, { fetch: app.fetch })
  expect(who.status).toBe(200)
  return { location, userId: who.body.user.id, sessionId: who.body.session.id }
}

const orgAudit = async (orgId: string, action: string) =>
  (await w.t.admin`select actor_type, actor_id, target_type, target_id, outcome, details from audit_events where org_id = ${orgId} and action = ${action} order by occurred_at, id`) as Array<Record<string, any>>
const failures = async (orgId: string) => (await orgAudit(orgId, 'auth.sso.sign_in.failed')).map((r) => r.details.reason as string)

describe('a SAML provider: from metadata, this service metadata, Test, Activate and a sign-in (acceptance criterion 3, first part)', () => {
  test('created from the metadata, tested and activated; a loginHint of the domain goes to the provider; the ACS page posts on; continue signs the person in', async () => {
    const o = await ssoOrg()
    const p = await created(o)
    expect(p).toMatchObject({
      kind: 'saml',
      state: 'draft',
      oidc: null,
      saml: { idpEntityId: idp.entityId, ssoUrl: idp.ssoUrl, spEntityId: `${BASE}/api/v1/auth/sso/saml/metadata/${p.id}`, acsUrl: `${BASE}/api/v1/auth/sso/saml/acs`, metadataUrl: `${BASE}/api/v1/auth/sso/saml/metadata/${p.id}` },
    })
    expect(p.saml!.certificates).toHaveLength(1)
    expect(p.saml!.certificates[0]!.fingerprint).toMatch(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/)
    expect((await orgAudit(o.org.id, 'sso.provider.created')).at(-1)?.details).toEqual({ kind: 'saml', host: 'idp.acme.test' })

    // this service's metadata for the provider; 404 for any other id
    const meta = await app.fetch(`${BASE}/api/v1/auth/sso/saml/metadata/${p.id}`)
    expect([meta.status, meta.headers.get('content-type')]).toEqual([200, 'application/samlmetadata+xml'])
    const metaXml = await meta.text()
    expect(metaXml).toContain(`entityID="${p.saml!.spEntityId}"`)
    expect(metaXml).toContain(`Location="${p.saml!.acsUrl}"`)
    expect((await app.fetch(`${BASE}/api/v1/auth/sso/saml/metadata/${crypto.randomUUID()}`)).status).toBe(404)

    // Test: the AuthnRequest of the owner's attempt, the response through continue, no session, tested
    const sessionsBefore = ((await w.t.admin`select count(*)::int as n from user_sessions where user_id = ${o.owner.userId}`) as Array<{ n: number }>)[0]!.n
    expect(await runTest(o, p)).toBe(`/o/${o.org.slug}/settings/sso?test=succeeded`)
    expect(((await w.t.admin`select count(*)::int as n from user_sessions where user_id = ${o.owner.userId}`) as Array<{ n: number }>)[0]!.n).toBe(sessionsBefore)
    const tested = SsoProvider.parse((await app.call(o.owner, 'GET', `${providers(o)}/${p.id}`)).body)
    expect(tested.state).toBe('tested')
    expect(tested.lastTest).toMatchObject({ outcome: 'succeeded', reason: null, attributes: { email: o.owner.email, name: 'The Owner', nameID: 'user-1' } })
    expect((await app.call(o.owner, 'POST', `${providers(o)}/${p.id}/activate`, undefined)).body.state).toBe('active')

    // a sign-in routed by the email's domain
    const email = `dev@${o.domain}`
    const start = await app.fetch(`${BASE}/api/v1/auth/sign-in?loginHint=${encodeURIComponent(email)}&returnTo=${encodeURIComponent(`/o/${o.org.slug}/agents`)}`, { redirect: 'manual' })
    expect(start.status).toBe(302)
    const s = started(start.headers.get('location') ?? '', start.headers)
    expect(s.url.startsWith(`${idp.ssoUrl}?SAMLRequest=`)).toBe(true)
    expect(s.requestId).toBe(`_${s.relayState}`)

    // the identity provider's cross-site post: the ACS answers a page of this origin that posts on, and nothing else
    const samlResponse = idp.response(spOf(p), { inResponseTo: s.requestId, nameId: `persistent-${o.domain}`, attributes: { email, name: 'Dev Person' } })
    const acs = await app.fetch(`${BASE}/api/v1/auth/sso/saml/acs`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ SAMLResponse: samlResponse, RelayState: s.relayState }).toString() })
    expect(acs.status).toBe(200)
    expect(acs.headers.get('content-type')).toBe('text/html; charset=utf-8')
    expect(acs.headers.get('cache-control')).toBe('no-store')
    expect(acs.headers.get('referrer-policy')).toBe('no-referrer')
    const csp = acs.headers.get('content-security-policy') ?? ''
    const nonce = /script-src 'nonce-([A-Za-z0-9_-]+)'/.exec(csp)?.[1]
    expect(nonce).toBeDefined()
    expect(csp).toContain("default-src 'none'")
    expect(csp).toContain("form-action 'self'")
    const page = await acs.text()
    expect(page).toContain('action="/api/v1/auth/sso/saml/acs/continue"')
    expect(page).toContain(`<script nonce="${nonce}">`)
    expect(page).toContain(`value="${s.relayState}"`)
    expect(Object.keys(setCookies(acs))).toEqual([])

    const res = await post(samlResponse, s.relayState, s.binding)
    expect(res.status).toBe(303)
    const signedIn = await sessionOf(res)
    // signed in, and not a member yet: this organisation adds its people by hand
    expect(signedIn.location).toBe('/welcome?sso=not_added')
    expect(signedIn.userId).not.toBeNull()
    const [session] = (await w.t.admin`select identity_provider_id from user_sessions where id = ${signedIn.sessionId}`) as Array<{ identity_provider_id: string }>
    expect(session!.identity_provider_id).toBe(p.id)
    const [identity] = (await w.t.admin`select provider, subject from user_identities where user_id = ${signedIn.userId}`) as Array<{ provider: string; subject: string }>
    expect(identity).toEqual({ provider: `org:${p.id}`, subject: `persistent-${o.domain}` })
    expect((await orgAudit(o.org.id, 'auth.sso.sign_in.succeeded')).at(-1)?.details).toMatchObject({ provider_id: p.id, user_id: signedIn.userId, created: true })
    // the assertion is kept for the replay check
    expect(((await w.t.admin`select count(*)::int as n from sso_saml_assertions where provider_id = ${p.id}`) as Array<{ n: number }>)[0]!.n).toBe(2)
  })
})

describe('roles from groups (#1147)', () => {
  const GROUPS = 'http://schemas.microsoft.com/ws/2008/06/identity/claims/groups'
  test('the groups of the assertion, one or several, give the role; with the link that Entra ID sends for too many the role stays', async () => {
    const o = await ssoOrg()
    const p = await activated(o, {
      jitEnabled: true,
      attributeMap: { email: 'email', name: 'name', groups: GROUPS },
      groupRoles: [{ group: '0f1e-admins', role: 'admin' }, { group: '0f1e-editors', role: 'editor' }],
    })
    expect(p.groupRoles).toHaveLength(2)
    const email = `dev@${o.domain}`
    const signIn = async (attributes: Record<string, string | string[]>) => {
      const s = await startAt(o)
      const { userId } = await sessionOf(await post(idp.response(spOf(p), { inResponseTo: s.requestId, nameId: `dev-${o.domain}`, attributes: { email, name: 'Dev', ...attributes } }), s.relayState, s.binding))
      return ((await w.t.admin`select role, role_group from memberships where org_id = ${o.org.id} and user_id = ${userId}`) as Array<{ role: string; role_group: string | null }>)[0]
    }
    expect(await signIn({ [GROUPS]: '0f1e-editors' })).toEqual({ role: 'editor', role_group: '0f1e-editors' })
    expect(await signIn({ [GROUPS]: ['other', '0f1e-editors', '0f1e-admins'] })).toEqual({ role: 'admin', role_group: '0f1e-admins' })
    expect(await signIn({ 'http://schemas.microsoft.com/claims/groups.link': 'https://graph.example.test/groups' })).toEqual({ role: 'admin', role_group: '0f1e-admins' })
    expect(await signIn({})).toEqual({ role: 'viewer', role_group: null })
    expect(await runTest(o, p, { attributes: { email: o.owner.email, [GROUPS]: ['0f1e-admins', 'other'] } })).toBe(`/o/${o.org.slug}/settings/sso?test=succeeded`)
    expect(SsoProvider.parse((await app.call(o.owner, 'GET', `${providers(o)}/${p.id}`)).body).lastTest?.groups).toEqual(['0f1e-admins', 'other'])
  })
})

describe('an address that goes to somebody else (END-5)', () => {
  const PERSISTENT = 'urn:oasis:names:tc:SAML:2.0:nameid-format:persistent'
  const ADDRESS = 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress'
  /** Somebody signs in with this address; `number`: the persistent NameID, else the provider says nothing but the address. */
  const comes = async (o: SsoOrg, p: SsoProvider, email: string, number: string | null, nameIdFormat = number ? PERSISTENT : ADDRESS) => {
    const s = await startAt(o)
    const answer = idp.response(spOf(p), { inResponseTo: s.requestId, nameId: number ?? email, nameIdFormat, attributes: { email, name: 'Lena' } })
    const { userId, location } = await sessionOf(await post(answer, s.relayState, s.binding))
    if (!userId) throw new Error(location)
    return userId
  }
  /** What the company's directory has sent: its people with their number, their address and their account here. */
  const sends = async (o: SsoOrg, number: string, email: string, account: string | null, active = true) =>
    w.t.admin`insert into org_directory_people (id, org_id, external_id, user_name, email, user_id, active) values (${Bun.randomUUIDv7()}, ${o.org.id}, ${number}, ${email}, ${email}, ${account}, ${active})`

  test('with the persistent NameID the account belongs to the number, and not to the address', async () => {
    const o = await ssoOrg()
    const p = await activated(o, { jitEnabled: true })
    const [meier, schmidt] = [`lena.meier@${o.domain}`, `lena.schmidt@${o.domain}`]
    const before = await comes(o, p, meier, 'number-1')
    const next = await comes(o, p, meier, 'number-2')
    expect(next).not.toBe(before)
    expect([await comes(o, p, schmidt, 'number-1'), await comes(o, p, meier, 'number-2')]).toEqual([before, next])
  })

  // Google Workspace sends the primary email as the NameID in every format, until somebody chooses another attribute
  test.each([['says that it is the address', ADDRESS], ['calls the address persistent', PERSISTENT]])('with the address alone, where the provider %s, the directory of the company says who has it: after a marriage it is the same account, and a new colleague gets one of their own', async (_, format) => {
    const o = await ssoOrg()
    const p = await activated(o, { jitEnabled: true })
    const [meier, schmidt] = [`lena.meier@${o.domain}`, `lena.schmidt@${o.domain}`]
    const lena = await comes(o, p, meier, null, format)
    await sends(o, 'oid-1', schmidt, lena)
    expect(await comes(o, p, schmidt, null, format)).toBe(lena)
    // the address of before goes to the next Lena Meier
    await sends(o, 'oid-2', meier, null)
    const next = await comes(o, p, meier, null, format)
    expect(next).not.toBe(lena)
    expect([await comes(o, p, schmidt, null, format), await comes(o, p, meier, null, format)]).toEqual([lena, next])
    const entries = (await w.t.admin`select external_id as number, user_id::text as account from org_directory_people where org_id = ${o.org.id} order by external_id`) as unknown
    expect(entries).toEqual([{ number: 'oid-1', account: lena }, { number: 'oid-2', account: next }])
  })

  test('a company that turns the persistent NameID on, or off again, keeps everybody in their account', async () => {
    const o = await ssoOrg()
    const p = await activated(o, { jitEnabled: true })
    const address = `lena.meier@${o.domain}`
    const lena = await comes(o, p, address, null)
    expect([await comes(o, p, address, null, PERSISTENT), await comes(o, p, address, 'number-1'), await comes(o, p, address, null), await comes(o, p, address, 'number-1')]).toEqual([lena, lena, lena, lena])
  })
})

describe('every refusal is audited with its reason (acceptance criterion 3)', () => {
  test('unsigned, unsigned in a signed response, another key, wrapping, wrong audience, expired, replayed and unsolicited', async () => {
    const o = await ssoOrg()
    const p = await activated(o)
    const sp = spOf(p)
    const email = `dev@${o.domain}`
    const refused = async (make: (s: Started) => string, relay?: (s: Started) => string | null): Promise<string> => {
      const s = await startAt(o)
      const res = await post(make(s), relay ? relay(s) : s.relayState, s.binding)
      expect(res.status).toBe(303)
      expect(Object.entries(setCookies(res)).filter(([n, v]) => n.endsWith('nexgile_session') && v !== '')).toEqual([])
      return res.headers.get('location') ?? ''
    }
    const evil = (s: Started) => idp.assertion(sp, { id: '_evil', inResponseTo: s.requestId, attributes: { email: `ceo@${o.domain}` } })
    const cases: Array<[string, (s: Started) => string, string]> = [
      ['unsigned assertion', (s) => idp.response(sp, { inResponseTo: s.requestId, signAssertion: false, attributes: { email } }), 'token_invalid'],
      ['unsigned assertion in a signed response', (s) => idp.response(sp, { inResponseTo: s.requestId, signAssertion: false, signResponse: true, attributes: { email } }), 'token_invalid'],
      ['signed by another key', (s) => idp.response(sp, { inResponseTo: s.requestId, signingKey: other, attributes: { email } }), 'token_invalid'],
      ['signature wrapping', (s) => idp.response(sp, { inResponseTo: s.requestId, attributes: { email }, before: evil(s) }), 'token_invalid'],
      ['wrong audience', (s) => idp.response(sp, { inResponseTo: s.requestId, audience: 'https://other.example.test/sp', attributes: { email } }), 'token_invalid'],
      ['expired', (s) => idp.response(sp, { inResponseTo: s.requestId, notOnOrAfter: Date.now() - 10 * MINUTE, issueInstant: Date.now() - 15 * MINUTE, attributes: { email } }), 'token_invalid'],
    ]
    for (const [name, make, code] of cases) expect(`${name}: ${await refused(make)}`).toBe(`${name}: /sign-in?error=${code}`)
    expect(await failures(o.org.id)).toEqual(['signature_invalid', 'signature_invalid', 'signature_invalid', 'signature_invalid', 'audience_mismatch', 'expired'])

    // replayed: an assertion that signed someone in, posted again in a new sign-in of the same browser
    const first = await startAt(o)
    const used = idp.response(sp, { inResponseTo: first.requestId, attributes: { email } })
    expect((await post(used, first.relayState, first.binding)).headers.get('location')).toBe('/api/v1/me')
    expect(await refused(() => used, () => first.relayState)).toBe('/sign-in?error=token_invalid')
    // unsolicited: a response to no request of this attempt, then one with neither RelayState nor InResponseTo
    expect(await refused(() => idp.response(sp, { inResponseTo: null, responseInResponseTo: null, attributes: { email } }))).toBe('/sign-in?error=state_invalid')
    expect((await failures(o.org.id)).slice(6)).toEqual(['replayed', 'not_in_response_to'])
    const before = ((await w.t.admin`select count(*)::int as n from audit_events where org_id is null and action = 'auth.sign_in.failed' and details->>'reason' = 'not_in_response_to'`) as Array<{ n: number }>)[0]!.n
    expect(await refused(() => idp.response(sp, { inResponseTo: null, responseInResponseTo: null, attributes: { email } }), () => null)).toBe('/sign-in?error=state_invalid')
    expect(((await w.t.admin`select count(*)::int as n from audit_events where org_id is null and action = 'auth.sign_in.failed' and details->>'reason' = 'not_in_response_to'`) as Array<{ n: number }>)[0]!.n).toBe(before + 1)
    // counted by protocol and sign-in error code
    expect(ssoMetrics.signIns.get({ kind: 'saml', outcome: 'token_invalid' })).toBeGreaterThanOrEqual(7)
  })

  test("a failed test shows the owner why on the settings page and audits sso.provider.tested", async () => {
    const o = await ssoOrg()
    const p = await created(o)
    expect(await runTest(o, p, { signingKey: other })).toBe(`/o/${o.org.slug}/settings/sso?test=failed&reason=signature_invalid`)
    expect((await orgAudit(o.org.id, 'sso.provider.tested')).at(-1)).toMatchObject({ outcome: 'failure', details: { reason: 'signature_invalid' } })
    expect(SsoProvider.parse((await app.call(o.owner, 'GET', `${providers(o)}/${p.id}`)).body).state).toBe('draft')
  })
})

describe('acceptance criterion 12 (SAML), and the Origin check', () => {
  test('a DOCTYPE with an external entity is refused without the entity being fetched', async () => {
    const o = await ssoOrg()
    const p = await activated(o)
    let fetched = 0
    const server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch() {
        fetched++
        return new Response(`dev@${o.domain}`)
      },
    })
    try {
      for (const withRelay of [true, false]) {
        const s = await startAt(o)
        const xml = idp.responseXml(spOf(p), { inResponseTo: s.requestId, attributes: { email: 'placeholder@x.test' } })
        const doc = `<?xml version="1.0"?><!DOCTYPE samlp:Response [<!ENTITY e SYSTEM "http://127.0.0.1:${server.port}/e">]>${xml.replace('placeholder@x.test', '&e;')}`
        const res = await post(toBase64(doc), withRelay ? s.relayState : null, s.binding)
        expect(res.headers.get('location')).toBe('/sign-in?error=token_invalid')
      }
      expect(fetched).toBe(0)
      expect((await failures(o.org.id)).at(-1)).toBe('signature_invalid')
    } finally {
      server.stop(true)
    }
  })

  test('an ACS or continue body over 256 KiB answers 413', async () => {
    const big = new URLSearchParams({ SAMLResponse: 'A'.repeat(262_145), RelayState: 'x' }).toString()
    for (const path of ['/api/v1/auth/sso/saml/acs', '/api/v1/auth/sso/saml/acs/continue']) {
      const res = await app.fetch(`${BASE}${path}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: ORIGIN }, body: big })
      expect([path, res.status]).toEqual([path, 413])
    }
  })

  test('one assertion posted to two instances on one database at once signs in once and is replayed on the other', async () => {
    const o = await ssoOrg()
    const p = await activated(o)
    const second = w.app({ deps: { sso: { dns, metrics: ssoMetrics, providers: new Map() } } })
    const s = await startAt(o)
    const samlResponse = idp.response(spOf(p), { inResponseTo: s.requestId, attributes: { email: `twice@${o.domain}` } })
    const answers = await Promise.all([post(samlResponse, s.relayState, s.binding), post(samlResponse, s.relayState, s.binding, { a: second })])
    expect(answers.map((r) => r.headers.get('location')).sort()).toEqual(['/api/v1/me', '/sign-in?error=token_invalid'])
    expect(await failures(o.org.id)).toEqual(['replayed'])
    expect(((await w.t.admin`select count(*)::int as n from user_sessions where identity_provider_id = ${p.id}`) as Array<{ n: number }>)[0]!.n).toBe(1)
  })

  test('continue without the binding cookie, or with another browser’s, is not_in_response_to; an Origin of another site is refused; Origin null is accepted', async () => {
    const o = await ssoOrg()
    const p = await activated(o)
    const email = `dev@${o.domain}`
    const a = await startAt(o)
    expect((await post(idp.response(spOf(p), { inResponseTo: a.requestId, attributes: { email } }), a.relayState, {})).headers.get('location')).toBe('/sign-in?error=state_invalid')
    const b = await startAt(o)
    const c = await startAt(o)
    expect((await post(idp.response(spOf(p), { inResponseTo: b.requestId, attributes: { email } }), b.relayState, c.binding)).headers.get('location')).toBe('/sign-in?error=state_invalid')
    expect(await failures(o.org.id)).toEqual(['not_in_response_to', 'not_in_response_to'])
    const d = await startAt(o)
    expect((await post(idp.response(spOf(p), { inResponseTo: d.requestId, attributes: { email } }), d.relayState, d.binding, { origin: 'https://evil.example.test' })).headers.get('location')).toBe(
      '/sign-in?error=state_invalid',
    )
    const e = await startAt(o)
    expect((await post(idp.response(spOf(p), { inResponseTo: e.requestId, attributes: { email } }), e.relayState, e.binding, { origin: 'null' })).headers.get('location')).toBe('/api/v1/me')
  })
})

describe('provider settings for SAML', () => {
  test('from fields; refused: an invalid or expired certificate, a DOCTYPE in the metadata, metadata and fields together, an OIDC field', async () => {
    const o = await ssoOrg()
    const byFields = await created(o, { samlMetadataXml: undefined, samlIdpEntityId: 'https://idp2.acme.test', samlSsoUrl: 'https://idp2.acme.test/sso?tenant=acme', samlCertificates: [idp.keys.cert, other.cert] })
    expect(byFields.saml).toMatchObject({ idpEntityId: 'https://idp2.acme.test', ssoUrl: 'https://idp2.acme.test/sso?tenant=acme' })
    expect(byFields.saml!.certificates).toHaveLength(2)

    const short = makeKeyPair({ days: 1, cn: 'Short-lived' })
    const post = (body: Record<string, unknown>) => app.call(o.owner, 'POST', providers(o), { kind: 'saml', displayName: 'Bad', ...body })
    expect(error(await post({ samlIdpEntityId: 'x', samlSsoUrl: 'https://idp.acme.test/sso', samlCertificates: ['not a certificate'] }))).toEqual([400, 'validation_failed', 'body.samlCertificates'])
    // two days later the certificate has expired (the owner signs in again: changes need a recent sign-in)
    const expired = await later(2 * DAY, async () => {
      const again = await app.signIn(o.owner.email)
      return app.call(again, 'POST', providers(o), { kind: 'saml', displayName: 'Bad', samlIdpEntityId: 'x', samlSsoUrl: 'https://idp.acme.test/sso', samlCertificates: [short.cert] })
    })
    expect(error(expired)).toEqual([400, 'validation_failed', 'body.samlCertificates'])
    expect(expired.text).toContain('expired')
    expect(error(await post({ samlMetadataXml: `<!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]>${idp.metadata().replace('<?xml version="1.0"?>', '')}` }))).toEqual([400, 'validation_failed', 'body.samlMetadataXml'])
    expect((await post({ samlMetadataXml: idp.metadata(), samlSsoUrl: 'https://idp.acme.test/sso' })).status).toBe(400)
    expect(error(await app.call(o.owner, 'PATCH', `${providers(o)}/${byFields.id}`, { oidcClientId: 'x' }))).toEqual([400, 'validation_failed', 'body.oidcClientId'])
  })

  test('the active provider: a rotation that keeps a certificate is allowed and stays active; all new certificates, or a new entity id, are refused', async () => {
    const o = await ssoOrg()
    const p = await activated(o)
    const path = `${providers(o)}/${p.id}`
    const rotated = await app.call(o.owner, 'PATCH', path, { samlCertificates: [idp.keys.cert, other.cert] })
    expect([rotated.status, rotated.body.state, rotated.body.saml.certificates.length]).toEqual([200, 'active', 2])
    expect((await orgAudit(o.org.id, 'sso.provider.updated')).at(-1)?.details).toEqual({ fields: ['saml_certificates'], reset: false })
    expect(error(await app.call(o.owner, 'PATCH', path, { samlCertificates: [makeKeyPair().cert] }))).toEqual([409, 'conflict', 'provider_active'])
    expect(error(await app.call(o.owner, 'PATCH', path, { samlIdpEntityId: 'https://elsewhere.test' }))).toEqual([409, 'conflict', 'provider_active'])
    // metadata names one certificate at a time at most identity providers: the new one goes beside the ones in use, and
    // the same metadata again, once the identity provider signs with it, takes the old ones away
    const next = makeKeyPair({ cn: 'Next' })
    const nextMetadata = createTestIdp({ entityId: idp.entityId, ssoUrl: idp.ssoUrl, keys: next }).metadata()
    const added = await app.call(o.owner, 'PATCH', path, { samlMetadataXml: nextMetadata })
    expect([added.status, added.body.state, added.body.saml.certificates.length]).toEqual([200, 'active', 3])
    const old = await startAt(o)
    expect((await post(idp.response(spOf(p), { inResponseTo: old.requestId, attributes: { email: `dev@${o.domain}` } }), old.relayState, old.binding)).headers.get('location')).toBe('/api/v1/me')
    const again = await app.call(o.owner, 'PATCH', path, { samlMetadataXml: nextMetadata })
    expect([again.status, again.body.state, again.body.saml.certificates.length]).toEqual([200, 'active', 1])
    expect(error(await app.call(o.owner, 'PATCH', path, { samlMetadataXml: createTestIdp({ entityId: 'https://elsewhere.test', ssoUrl: idp.ssoUrl, keys: next }).metadata() }))).toEqual([409, 'conflict', 'provider_active'])
    // a tested provider with new certificates is a draft again
    const q = await created(o)
    expect(await runTest(o, q)).toContain('test=succeeded')
    expect((await app.call(o.owner, 'PATCH', `${providers(o)}/${q.id}`, { samlCertificates: [other.cert] })).body.state).toBe('draft')
  })

  test('activation is refused while a certificate expires within 7 days', async () => {
    const o = await ssoOrg()
    const soon = makeKeyPair({ days: 5, cn: 'Expiring' })
    const soonIdp = createTestIdp({ entityId: idp.entityId, ssoUrl: idp.ssoUrl, keys: soon })
    const p = await created(o, { samlMetadataXml: soonIdp.metadata() })
    const answer = await app.call(o.owner, 'POST', `${providers(o)}/${p.id}/test`, undefined)
    const s = started(answer.body.url, answer.headers)
    expect((await post(soonIdp.response(spOf(p), { inResponseTo: s.requestId, attributes: { email: o.owner.email } }), s.relayState, s.binding)).headers.get('location')).toContain('test=succeeded')
    expect(error(await app.call(o.owner, 'POST', `${providers(o)}/${p.id}/activate`, undefined))).toEqual([409, 'conflict', 'certificate_expiring'])
    // with the next certificate beside it nothing stops when this one expires
    const both = await created(o, { samlMetadataXml: soonIdp.metadata([other.cert]) })
    const test2 = await app.call(o.owner, 'POST', `${providers(o)}/${both.id}/test`, undefined)
    const s2 = started(test2.body.url, test2.headers)
    expect((await post(soonIdp.response(spOf(both), { inResponseTo: s2.requestId, attributes: { email: o.owner.email } }), s2.relayState, s2.binding)).headers.get('location')).toContain('test=succeeded')
    expect((await app.call(o.owner, 'POST', `${providers(o)}/${both.id}/activate`, undefined)).body.state).toBe('active')
  })
})

describe('jobs: certificate warnings and replay cleanup', () => {
  test('owners get sso.certificate_expiring 30 days before, then 7, once each; an active provider within 7 days is counted for OPS-04; replay rows go once expired', async () => {
    const o = await ssoOrg()
    const second = await w.signIn(uniqueEmail('owner2-saml'))
    await addMember(w, o.org.id, second, 'owner')
    const month = makeKeyPair({ days: 20, cn: 'Twenty days' })
    const p = await created(o, { samlMetadataXml: createTestIdp({ entityId: idp.entityId, ssoUrl: idp.ssoUrl, keys: month }).metadata() })
    const jobLog = createCapturingLogger({ env: 'test', version: 'test' })
    // a second organisation's provider with the same certificate, tested and active: only its 7-day warning is counted
    const o2 = await ssoOrg()
    const monthIdp = createTestIdp({ entityId: idp.entityId, ssoUrl: idp.ssoUrl, keys: month })
    const p2 = await created(o2, { samlMetadataXml: monthIdp.metadata() })
    // and a provider that has its next certificate already: nothing to tell its owners
    const o3 = await ssoOrg()
    await created(o3, { samlMetadataXml: monthIdp.metadata([other.cert]) })
    const tested = await app.call(o2.owner, 'POST', `${providers(o2)}/${p2.id}/test`, undefined)
    const s2 = started(tested.body.url, tested.headers)
    expect((await post(monthIdp.response(spOf(p2), { inResponseTo: s2.requestId, attributes: { email: o2.owner.email } }), s2.relayState, s2.binding)).headers.get('location')).toContain('test=succeeded')
    expect((await app.call(o2.owner, 'POST', `${providers(o2)}/${p2.id}/activate`, undefined)).body.state).toBe('active')
    const expiringBefore = ssoMetrics.certificatesExpiring.get({})
    const deps = () => ({ sso: { dns, metrics: ssoMetrics }, keys: w.deps.keys, auditSink, notifier: w.deps.notifier, logger: jobLog.logger, db: w.t.db, now: () => new Date(w.clock.now) })
    const notices = async () =>
      ((await w.t.admin`select user_id, payload from notifications where org_id = ${o.org.id} and type = 'sso.certificate_expiring' order by created_at, user_id`) as Array<{ user_id: string; payload: Record<string, unknown> }>).map(
        (n) => [n.user_id, n.payload.days, n.payload.providerId],
      )
    await checkCertificates(deps())
    expect(await notices()).toEqual([o.owner.userId, second.userId].sort().map((u) => [u, 30, p.id]))
    await checkCertificates(deps())
    expect(await notices()).toHaveLength(2)
    await later(14 * DAY, async () => {
      await checkCertificates(deps())
      await checkCertificates(deps())
    })
    expect((await notices()).map((n) => n[1])).toEqual([30, 30, 7, 7])
    expect((await w.t.admin`select count(*)::int as n from notifications where org_id = ${o3.org.id} and type = 'sso.certificate_expiring'`)[0].n).toBe(0)
    // the draft's 7-day warning is not counted, the active provider's is (once)
    expect(ssoMetrics.certificatesExpiring.get({}) - expiringBefore).toBe(1)
    // (the job looks at every SAML provider of the database: other tests' providers are left out here)
    expect(jobLog.lines.filter((l) => l.includes('sso_certificate_expiring') && l.includes(p.id))).toHaveLength(2)

    // replay rows: kept while the assertion could be accepted, deleted by the hourly cleanup after
    const q = await activated(await ssoOrg())
    const kept = ((await w.t.admin`select count(*)::int as n from sso_saml_assertions where provider_id = ${q.id}`) as Array<{ n: number }>)[0]!.n
    expect(kept).toBe(1)
    await cleanupSso(w.t.db, new Date(w.clock.now))
    expect(((await w.t.admin`select count(*)::int as n from sso_saml_assertions where provider_id = ${q.id}`) as Array<{ n: number }>)[0]!.n).toBe(1)
    const { assertions } = await cleanupSso(w.t.db, new Date(Date.now() + 2 * 60 * MINUTE))
    expect(assertions).toBeGreaterThanOrEqual(1)
    expect(((await w.t.admin`select count(*)::int as n from sso_saml_assertions where provider_id = ${q.id}`) as Array<{ n: number }>)[0]!.n).toBe(0)
  })
})

describe('a Chromium run of the SAML flow, with the identity provider on another site (acceptance criterion 12)', () => {
  test('a sign-in from the organisation link through the test identity provider lands signed in', async () => {
    let chromium: typeof import('playwright').chromium
    try {
      ;({ chromium } = await import('playwright'))
    } catch {
      console.warn('[sso-saml] skipped the Chromium run: playwright is not installed')
      return
    }
    const o = await ssoOrg()
    const p = await activated(o)
    // the app at http://localhost:<port>, the identity provider at http://127.0.0.1:<port>: two sites
    let handle: (req: Request) => Promise<Response> = async () => new Response('starting', { status: 503 })
    const appServer = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: (req) => handle(req) })
    const appUrl = `http://localhost:${appServer.port}`
    const browserApp = w.app({ config: { publicUrl: appUrl, publicOrigin: appUrl, allowedOrigins: [appUrl] }, deps: { sso: { dns, metrics: ssoMetrics, providers: new Map() } } })
    handle = async (req) => {
      const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : new Uint8Array(await req.arrayBuffer())
      return browserApp.fetch(req.url.replace(/^http:\/\/[^/]+/, appUrl), { method: req.method, headers: req.headers, redirect: 'manual', ...(body ? { body } : {}) })
    }
    const acsCookies: string[] = []
    const idpServer = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch(req) {
        const request = readAuthnRequest(req.url)
        const samlResponse = idp.response({ entityId: request.issuer, acsUrl: request.acsUrl }, { inResponseTo: request.id, attributes: { email: `browser@${o.domain}`, name: 'Browser Person' } })
        const page = `<!doctype html><form method="post" action="${request.acsUrl}"><input type="hidden" name="SAMLResponse" value="${samlResponse}"><input type="hidden" name="RelayState" value="${request.relayState ?? ''}"></form><script>document.forms[0].submit()</script>`
        return new Response(page, { headers: { 'content-type': 'text/html; charset=utf-8' } })
      },
    })
    // the provider's SSO URL is the identity provider on the other site
    const ssoUrl = `http://127.0.0.1:${idpServer.port}/sso`
    await w.t.admin`update org_identity_providers set saml_sso_url = ${ssoUrl}, config_version = config_version + 1 where id = ${p.id}`
    let browser: Awaited<ReturnType<typeof chromium.launch>>
    try {
      browser = await chromium.launch()
    } catch (err) {
      // A machine without Playwright's Chromium skips this run (Cloud CI's stack job does not install it yet)
      if (!String(err).includes("Executable doesn't exist")) throw err
      console.warn('[sso-saml] skipped the Chromium run: no Chromium for this Playwright (bunx playwright install chromium)')
      appServer.stop(true)
      idpServer.stop(true)
      return
    }
    try {
      const page = await browser.newPage()
      page.on('request', (r) => {
        if (r.url().endsWith('/api/v1/auth/sso/saml/acs') && r.method() === 'POST') acsCookies.push(r.headers().cookie ?? '')
      })
      await page.goto(`${appUrl}/api/v1/auth/sso/${o.org.slug}?returnTo=${encodeURIComponent('/api/v1/me')}`)
      await page.waitForURL(`${appUrl}/api/v1/me`, { timeout: 15_000 })
      const body = JSON.parse((await page.textContent('body')) ?? '{}') as { user?: { email?: string } }
      expect(body.user?.email).toBe(`browser@${o.domain}`)
      // the identity provider's post was cross-site: the sign-in cookie was not sent with it
      expect(acsCookies).toEqual([''])
    } finally {
      await browser.close()
      appServer.stop(true)
      idpServer.stop(true)
    }
    const [session] = (await w.t.admin`select identity_provider_id from user_sessions where identity_provider_id = ${p.id} order by created_at desc limit 1`) as Array<{ identity_provider_id: string }>
    expect(session?.identity_provider_id).toBe(p.id)
  }, 60_000)
})
