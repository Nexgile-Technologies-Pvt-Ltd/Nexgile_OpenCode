/**
 * SGN-11: each way to sign in again for a signature, against PostgreSQL: the code of an email, and the single sign-on of an
 * organisation over OpenID Connect and SAML, with the fake identity providers of PLT-18. Each is asked for a new sign-in
 * (`prompt=login` with `max_age=0`, `ForceAuthn`), a new one signs, and one from before, or without a time, does not. The
 * sign-in with the Nexgile account is in src/specs/signatures/__tests__/signatures.integration.ts. Run by
 * `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { SigningRequest, SsoProvider } from '@nexgile/platform-client'
import { startFakeOidcServer, type FakeOidcServer } from '../../../packages/server-core/src/account/__tests__/fake-oidc-server.ts'
import { createAuditSink } from '../src/audit/sink.ts'
import { createTestIdp, readAuthnRequest, type ResponseOptions, type TestIdp } from '../src/modules/sso/__tests__/saml-idp.ts'
import type { DomainTxtResolver } from '../src/modules/sso/dns.ts'
import { createSsoMetrics } from '../src/modules/sso/metrics.ts'
import { PlansFile } from '../src/modules/usage/limits.ts'
import { assignPlan, upsertPlans } from '../src/modules/usage/plans.ts'
import { MemoryEmailProvider } from '../src/notifications/email/providers/memory.ts'
import { MetricsRegistry } from '../src/observability/metrics.ts'
import { errorOf, sessionOf, signaturesWorld, type SignaturesWorld } from '../src/specs/signatures/__tests__/world.ts'
import devPlans from './fixtures/plans/dev-plans.json'
import { guardedValue } from './helpers/secret-guard.ts'
import { authorize, callback, cookieHeader, setCookies } from './helpers/sign-in.ts'
import { BASE, type Person, type WorldApp } from './helpers/two-orgs.ts'

setDefaultTimeout(60_000)

const ORIGIN = new URL(BASE).origin
const IDP_SECRET = guardedValue()

let x: SignaturesWorld
let app: WorldApp
let oidc: FakeOidcServer
let saml: TestIdp
const mail = new MemoryEmailProvider()
const zone = new Map<string, string[][]>()
const dns: DomainTxtResolver = { resolveTxt: async (name) => zone.get(name) ?? [] }
let providers = ''
let slug = ''

beforeAll(async () => {
  x = await signaturesWorld('sga')
  app = x.w.app({ deps: { sso: { dns, metrics: createSsoMetrics(new MetricsRegistry()), providers: new Map() }, emailProvider: mail } })
  oidc = await startFakeOidcServer({ clientId: 'acme-sso', clientSecret: IDP_SECRET, users: [], license: null, now: () => Date.now() })
  saml = createTestIdp({ entityId: 'https://idp.acme.test/saml', ssoUrl: 'https://idp.acme.test/saml/sso' })
  await upsertPlans(x.w.t.db, PlansFile.parse(devPlans))
  await assignPlan({ db: x.w.t.db, auditSink: createAuditSink({ db: x.w.t.db, env: 'test' }) }, { org: x.A, planId: 'sso-test', overrides: {}, operator: 'sso-test' })
  providers = `/api/v1/orgs/${x.A}/sso/providers`
  slug = ((await x.w.t.admin`select slug::text as slug from organizations where id = ${x.A}`) as Array<{ slug: string }>)[0]!.slug
  const added = await app.call(x.P.owner, 'POST', `/api/v1/orgs/${x.A}/domains`, { domain: 'a.test' })
  expect(errorOf(added)).toEqual([201])
  zone.set(added.body.record.name, [[added.body.record.value]])
  expect((await app.call(x.P.owner, 'POST', `/api/v1/orgs/${x.A}/domains/${added.body.id}/verify`, undefined)).body.domain?.state).toBe('verified')
}, 120_000)
afterAll(async () => {
  await oidc?.close()
  await x?.close()
}, 60_000)
// SAML answers are checked on the real clock
beforeEach(() => {
  x.w.clock.now = Date.now()
})

const bindingOf = (headers: Headers) => Object.fromEntries(Object.entries(setCookies({ headers } as Response)).filter(([k]) => k.endsWith('nexgile_signin')))
const signatures = async (specId: string) => (await x.w.t.admin`select method, proved_at from approval_signatures where spec_id = ${specId}`) as Array<{ method: string; proved_at: Date }>
const state = async (who: Person, id: string) => SigningRequest.parse((await x.get(who, id)).body).state

/** A provider made, tested, activated; `through` signs its test in. */
async function activate(body: Record<string, unknown>, through: (url: string, binding: Record<string, string>, p: SsoProvider) => Promise<Response>): Promise<SsoProvider> {
  const made = await app.call(x.P.owner, 'POST', providers, { attributeMap: { email: 'email', name: 'name' }, ...body })
  expect(errorOf(made)).toEqual([201])
  const p = SsoProvider.parse(made.body)
  const begun = await app.call(x.P.owner, 'POST', `${providers}/${p.id}/test`, undefined)
  expect(errorOf(begun)).toEqual([200])
  expect((await through(begun.body.url, bindingOf(begun.headers), p)).headers.get('location')).toContain('test=succeeded')
  expect(errorOf(await app.call(x.P.owner, 'POST', `${providers}/${p.id}/activate`, undefined))).toEqual([200])
  return p
}
const remove = async (p: SsoProvider) => {
  expect(errorOf(await app.call(x.P.owner, 'POST', `${providers}/${p.id}/disable`, undefined))).toEqual([200])
}

/** The browser at an address of ours that leads to a provider: the provider's address and the cookie of the attempt. */
async function open(address: string, who?: Person): Promise<{ url: string; binding: Record<string, string> }> {
  const res = await app.fetch(new URL(address, BASE).toString(), { redirect: 'manual', headers: who ? { cookie: who.cookie } : {} })
  expect(res.status).toBe(302)
  return { url: res.headers.get('location')!, binding: bindingOf(res.headers) }
}
const cookiesOf = (who: Person | undefined, binding: Record<string, string>) => ({ ...(who ? Object.fromEntries([who.cookie.split('=') as [string, string]]) : {}), ...binding })

describe('the code of an email', () => {
  /** Asks for a code, types it; the session of whoever does. */
  async function byCode(who: Person, returnTo: string): Promise<Person & { returnTo: string }> {
    const post = (path: string, body: unknown, cookies: Record<string, string>) => app.fetch(`${BASE}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN, cookie: cookieHeader(cookies) }, body: JSON.stringify(body) })
    const begun = await post('/api/v1/auth/email/start', { email: who.email, returnTo }, cookiesOf(who, {}))
    expect(begun.status).toBe(200)
    const code = /#code=([0-9]{8})\b/.exec(mail.to(who.email).at(-1)!.text)![1]
    const done = await post('/api/v1/auth/email/verify', { code }, cookiesOf(who, bindingOf(begun.headers)))
    expect(done.status).toBe(200)
    const body = (await done.clone().json()) as { returnTo: string }
    return { ...(await sessionOf(app, done, who.email)), returnTo: body.returnTo }
  }

  test('somebody who signed in with a code gets our page, and signs with a new code', async () => {
    const spec = await x.aSpec()
    const kim = await byCode(x.P.kim, '/')
    const request = await x.started(kim, spec)
    const url = new URL(request.signInUrl, BASE)
    expect([url.pathname, url.searchParams.get('again')]).toEqual(['/sign-in', '1'])
    const returnTo = url.searchParams.get('returnTo')!
    expect(returnTo).toEndWith(`sign=${request.id}`)
    expect(await state(kim, request.id)).toBe('sign_in')
    x.w.clock.now += 1_000
    const again = await byCode(kim, returnTo)
    expect(again.returnTo).toBe(returnTo)
    expect(await state(again, request.id)).toBe('ready')
    expect(errorOf(await x.sign(again, request.id))).toEqual([200])
    expect(await signatures(spec.id)).toEqual([{ method: 'email_code', proved_at: new Date(x.w.clock.now) }])
  })
})

describe('single sign-on', () => {
  test('OpenID Connect: the provider is asked for a new sign-in, and an old one is not accepted', async () => {
    const authorized = async (url: string) => {
      const to = new URL(url)
      if (!to.searchParams.has('login_hint')) to.searchParams.set('login_hint', x.P.ed.email)
      return authorize(to.toString(), BASE)
    }
    const p = await activate({ kind: 'oidc', displayName: 'Acme sign-in', oidcIssuer: oidc.issuer, oidcClientId: oidc.clientId, oidcClientSecret: IDP_SECRET }, async (url, binding) => callback(await authorize(url, BASE), binding, { fetch: app.fetch }))
    /** The browser through the provider and back. */
    const through = async (address: string, who?: Person) => {
      const { url, binding } = await open(address, who)
      const back = await callback(await authorized(url), cookiesOf(who, binding), { fetch: app.fetch })
      return { asked: new URL(url).searchParams, location: back.headers.get('location'), session: await sessionOf(app, back, x.P.ed.email) }
    }
    const first = await through(`/api/v1/auth/sso/${slug}?returnTo=%2F`)
    expect([first.asked.get('prompt'), first.asked.get('max_age')]).toEqual([null, null])
    const ed = first.session
    const spec = await x.aSpec()
    const request = await x.started(ed, spec)
    expect(request.signInUrl.startsWith(`/api/v1/auth/sso/${slug}?prompt=login&maxAge=0&`)).toBe(true)

    // a provider that lets them in on the sign-in of this morning, or does not say when they signed in
    let who = ed
    x.w.clock.now += 1_000
    for (const tamper of [(c: Record<string, unknown>) => ({ ...c, auth_time: Number(c.auth_time) - 4 * 3600 }), ({ auth_time: _none, ...c }: Record<string, unknown>) => c]) {
      oidc.tamperIdTokens(tamper)
      try {
        const old = await through(request.signInUrl, who)
        expect([old.asked.get('prompt'), old.asked.get('max_age')]).toEqual(['login', '0'])
        who = old.session
        expect(await state(who, request.id)).toBe('old_sign_in')
        expect(errorOf(await x.sign(who, request.id))).toEqual([409, 'conflict', 'old_sign_in'])
      } finally {
        oidc.tamperIdTokens(null)
      }
    }
    expect(await signatures(spec.id)).toEqual([])

    const fresh = await through(request.signInUrl, who)
    expect(fresh.location).toEndWith(`sign=${request.id}`)
    expect(errorOf(await x.sign(fresh.session, request.id))).toEqual([200])
    expect((await signatures(spec.id)).map((s) => s.method)).toEqual(['single_sign_on'])
    await remove(p)
  })

  test('SAML: ForceAuthn, and the time of the statement', async () => {
    const post = (response: string, relayState: string, cookies: Record<string, string>) =>
      app.fetch(`${BASE}/api/v1/auth/sso/saml/acs/continue`, {
        method: 'POST',
        redirect: 'manual',
        headers: { 'content-type': 'application/x-www-form-urlencoded', origin: ORIGIN, cookie: cookieHeader(cookies) },
        body: new URLSearchParams({ SAMLResponse: response, RelayState: relayState }).toString(),
      })
    let sp = { entityId: '', acsUrl: '' }
    const answered = (url: string, cookies: Record<string, string>, email: string, options: ResponseOptions = {}) => {
      const asked = readAuthnRequest(url)
      return post(saml.response(sp, { inResponseTo: asked.id, attributes: { email, name: 'Kim Example' }, nameId: `id-${email}`, ...options }), asked.relayState ?? '', cookies)
    }
    const p = await activate({ kind: 'saml', displayName: 'Acme SAML', samlMetadataXml: saml.metadata() }, (url, binding, made) => {
      sp = { entityId: made.saml!.spEntityId, acsUrl: made.saml!.acsUrl }
      return answered(url, binding, x.P.owner.email)
    })
    const through = async (address: string, who?: Person, options: ResponseOptions = {}) => {
      const { url, binding } = await open(address, who)
      const back = await answered(url, cookiesOf(who, binding), x.P.kim.email, options)
      return { xml: readAuthnRequest(url).xml, session: await sessionOf(app, back, x.P.kim.email) }
    }
    const first = await through(`/api/v1/auth/sso/${slug}?returnTo=%2F`)
    expect(first.xml).not.toContain('ForceAuthn="true"')
    const spec = await x.aSpec()
    const request = await x.started(first.session, spec)
    x.w.clock.now += 1_000
    let who = first.session
    for (const authnInstant of [Date.now() - 4 * 3_600_000, null]) {
      const old = await through(request.signInUrl, who, { authnInstant })
      expect(old.xml).toContain('ForceAuthn="true"')
      who = old.session
      expect(await state(who, request.id)).toBe('old_sign_in')
      expect(errorOf(await x.sign(who, request.id))).toEqual([409, 'conflict', 'old_sign_in'])
    }
    expect(await signatures(spec.id)).toEqual([])
    const fresh = await through(request.signInUrl, who)
    expect(errorOf(await x.sign(fresh.session, request.id))).toEqual([200])
    expect((await signatures(spec.id)).map((s) => s.method)).toEqual(['single_sign_on'])
    await remove(p)

    // without the provider, they sign in with their account the next time
    const next = await x.started(await x.w.signIn(x.P.owner.email), await x.aSpec())
    expect(next.signInUrl.startsWith('/api/v1/auth/sign-in?')).toBe(true)
  })
})
