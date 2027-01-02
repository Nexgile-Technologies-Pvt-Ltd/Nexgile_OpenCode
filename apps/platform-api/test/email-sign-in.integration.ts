/**
 * The sign-in by email against PostgreSQL (ADR 0013, PLT-03): asking for a code, typing it, signing up and signing in,
 * what refuses a code, the limits, the suppression list and the logs. Run by `bun run test:platform` with
 * TEST_DATABASE_URL.
 *
 * Each test gets its own platform-api app (in-process, `buildTestApp` with the session authenticator of main.ts), its
 * own memory email provider and its own client address, on one database. The codes are read from the emails the
 * memory provider kept, as a person reads them from their mailbox.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { EMAIL_SIGN_IN_CODE_ATTEMPTS } from '@nexgile/platform-client'
import { startFakeOidcServer, type FakeOidcServer } from '../../../packages/server-core/src/account/__tests__/fake-oidc-server.ts'
import { DEV_OIDC_DEFAULT_USERS, readDevPeople } from '../scripts/dev-oidc.ts'
import { testConfig, type IdentityConfig } from '../src/config.ts'
import { MemoryRateLimitStore } from '../src/http/middleware/rate-limit.ts'
import { registerPlatformJobs } from '../src/jobs/platform-jobs.ts'
import { JobRegistry, type JobContext } from '../src/jobs/registry.ts'
import { disableUser } from '../src/modules/identity/disable.ts'
import { addressKey, EMAIL_CODES_PER_ADDRESS, EMAIL_CODES_PER_ADDRESS_WINDOW_SECONDS, EMAIL_CODES_PER_IP_MINUTE, newEmailCode, normalEmail } from '../src/modules/identity/email-handlers.ts'
import { newInvitationToken } from '../src/modules/orgs/invitation-token.ts'
import { spacedCode } from '../src/modules/identity/email-code-message.ts'
import { ACCOUNTS_PER_IP_HOUR, EXHAUSTED_CODES_LIMIT, FAILED_CALLBACK_WINDOW_SECONDS } from '../src/modules/identity/one-address.ts'
import { OidcIdentityProvider, type IdentityProvider } from '../src/modules/identity/provider.ts'
import { requireRecentAuth } from '../src/modules/identity/recent-auth.ts'
import { EmailPermanentError, EmailTransientError, EmailUnansweredError } from '../src/notifications/email/provider.ts'
import { MemoryEmailProvider } from '../src/notifications/email/providers/memory.ts'
import { recordEmailEvent } from '../src/notifications/email/suppressions.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { defineRoute, ROUTES } from '@nexgile/platform-client'
import { z } from 'zod'
import type { HandlerDef } from '../src/http/bind-routes.ts'
import { platformTestDb, type PlatformTestDb } from './helpers/platform-db.ts'
import { cookieHeader, setCookies, signIn, testAppFetch } from './helpers/sign-in.ts'
import { buildTestApp, type TestApp } from './helpers/test-app.ts'

const BASE = 'http://localhost:8080'
const CLIENT_SECRET = 'integration-client-secret'
const DAY = 86_400_000

let t: PlatformTestDb
let oidc: FakeOidcServer
const clock = { now: Date.now() }

/** Every code and binding token of the run; none may appear in any log line (last test). */
const secrets = new Set<string>()
/** Every log line of every app of the run. */
const allLines: string[][] = []

beforeAll(async () => {
  t = await platformTestDb()
  oidc = await startFakeOidcServer({ clientId: 'nexgile-web-test', clientSecret: CLIENT_SECRET, users: readDevPeople(DEV_OIDC_DEFAULT_USERS).people, license: null, now: () => clock.now })
})
afterAll(async () => {
  await oidc?.close()
  await t?.drop()
})

let ipCounter = 0
/** A fresh client address per app, so audit rows and rate limits of one test are its own. */
const nextIp = () => `10.30.${Math.floor(++ipCounter / 250)}.${(ipCounter % 250) + 1}`

let personCounter = 0
const person = (name: string, domain = 'acme.test') => `${name}-${++personCounter}-${Date.now().toString(36)}@${domain}`

interface AppOptions {
  identity?: Partial<IdentityConfig>
  /** `null`: a deployment without a client at the account server (the sign-in by email alone). */
  provider?: IdentityProvider | null
  ip?: string
  /** One store for several apps: callers at different addresses whose limits per email address are shared. */
  store?: MemoryRateLimitStore
  routes?: Record<string, unknown>
  extraHandlers?: (deps: TestApp['deps']) => Record<string, unknown>
}

type Cookies = Record<string, string>

function app(o: AppOptions = {}) {
  const origin = new URL(BASE).origin
  const base = testConfig()
  const identity: IdentityConfig = { ...base.identity, issuer: oidc.issuer, clientId: oidc.clientId, clientSecret: CLIENT_SECRET, ...o.identity }
  const provider = o.provider !== undefined ? o.provider : new OidcIdentityProvider({ issuer: identity.issuer, clientId: identity.clientId!, clientSecret: identity.clientSecret }, { now: () => clock.now })
  const mail = new MemoryEmailProvider()
  const a = buildTestApp({
    config: { publicUrl: BASE, publicOrigin: origin, allowedOrigins: [origin], identity },
    sessions: true,
    deps: { db: t.db, now: () => clock.now, rateLimitStore: o.store ?? new MemoryRateLimitStore({ cleanupIntervalMs: 0, now: () => clock.now }), identityProvider: provider, emailProvider: mail },
    ...(o.routes ? { routes: o.routes as typeof ROUTES } : {}),
    ...(o.extraHandlers ? { extraHandlers: o.extraHandlers } : {}),
  })
  allLines.push(a.lines)
  const ip = o.ip ?? nextIp()
  const f = testAppFetch(a, ip)
  const post = (path: string, body: unknown, cookies: Cookies = {}, headers: Record<string, string> = {}) => {
    const cookie = cookieHeader(cookies)
    return f(`${BASE}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', origin, ...(cookie ? { cookie } : {}), ...headers }, body: JSON.stringify(body) })
  }
  const get = (path: string, cookies: Cookies = {}) => {
    const cookie = cookieHeader(cookies)
    return f(`${BASE}${path}`, { redirect: 'manual', headers: cookie ? { cookie } : {} })
  }
  /** Asks for a code; the binding cookie of the answer is the browser's. */
  const start = async (email: string, extra: { returnTo?: string; cookies?: Cookies; headers?: Record<string, string> } = {}) => {
    const res = await post('/api/v1/auth/email/start', { email, ...(extra.returnTo !== undefined ? { returnTo: extra.returnTo } : {}) }, extra.cookies, extra.headers)
    const binding = Object.fromEntries(Object.entries(setCookies(res)).filter(([k]) => k.endsWith('nexgile_signin')))
    for (const v of Object.values(binding)) if (v) secrets.add(v)
    return { res, binding }
  }
  /** The code of the last email to `email`, read from its text as a person would. */
  const codeFor = (email: string): string => {
    const message = mail.to(email).at(-1)
    if (!message) throw new Error(`no email to ${email}`)
    const code = /#code=([0-9]{8})\b/.exec(message.text)?.[1]
    if (!code) throw new Error('the email has no sign-in link')
    secrets.add(code)
    return code
  }
  const verify = (code: string, cookies: Cookies = {}, headers: Record<string, string> = {}) => post('/api/v1/auth/email/verify', { code }, cookies, headers)
  /** Start and verify: the session cookie of a person who signed in by email. */
  const signInByEmail = async (email: string, extra: { returnTo?: string; cookies?: Cookies } = {}) => {
    const started = await start(email, extra)
    if (started.res.status !== 200) throw new Error(`start answered ${started.res.status}`)
    const res = await verify(codeFor(email), { ...extra.cookies, ...started.binding })
    const session = Object.fromEntries(Object.entries(setCookies(res)).filter(([k]) => k.endsWith('nexgile_session')))
    for (const v of Object.values(session)) if (v) secrets.add(v)
    return { res, session, binding: started.binding }
  }
  return { ...a, ip, origin, mail, fetch: f, post, get, start, verify, codeFor, signInByEmail }
}

type App = ReturnType<typeof app>

async function errorOf(res: Response): Promise<{ code: string; details: Record<string, unknown> | undefined }> {
  const body = (await res.json()) as { error: { code: string; details?: Record<string, unknown> } }
  return { code: body.error.code, details: body.error.details }
}

async function meOf(a: App, cookies: Cookies) {
  const res = await a.get('/api/v1/me', cookies)
  return { status: res.status, body: (await res.json()) as { user?: { id: string; email: string | null; emailVerified: boolean; displayName: string | null } } }
}

async function userRows(email: string) {
  return (await t.admin`select id, primary_email::text as email, email_verified from users where primary_email = ${email}`) as Array<{ id: string; email: string; email_verified: boolean }>
}

async function identitiesOf(userId: string) {
  return (await t.admin`select provider, subject, email::text as email from user_identities where user_id = ${userId} order by created_at, id`) as Array<{ provider: string; subject: string; email: string | null }>
}

async function codeRows(email: string) {
  return (await t.admin`select id, code_hash, return_to, consumed_at, failed_attempts, host(created_ip) as ip from email_sign_in_codes where email = ${email} order by created_at, id`) as Array<{
    id: string
    code_hash: Uint8Array
    return_to: string
    consumed_at: Date | null
    failed_attempts: number
    ip: string | null
  }>
}

async function auditRows(ip: string, action: string) {
  return (await t.admin`select action, outcome, actor_id, details from audit_events where ip = ${ip}::inet and action = ${action} order by occurred_at, id`) as Array<{
    action: string
    outcome: string
    actor_id: string | null
    details: Record<string, unknown>
  }>
}

const failedReasons = async (ip: string) => (await auditRows(ip, 'auth.sign_in.failed')).map((r) => r.details.reason)

// ---------------------------------------------------------------------------------------------------------------

describe('which sign-ins a deployment offers', () => {
  test('GET /api/v1/auth/methods: email and account by default, email alone without a client at the account server, account alone with PLATFORM_EMAIL_SIGNIN off', async () => {
    const both = await app().get('/api/v1/auth/methods')
    expect(both.status).toBe(200)
    expect(both.headers.get('cache-control')).toBe('no-store')
    expect(await both.json()).toEqual({ email: true, account: true })
    expect(await (await app({ provider: null }).get('/api/v1/auth/methods')).json()).toEqual({ email: true, account: false })
    expect(await (await app({ identity: { emailSignIn: false } }).get('/api/v1/auth/methods')).json()).toEqual({ email: false, account: true })
  })

  test('with PLATFORM_EMAIL_SIGNIN off both email routes answer 404 and send nothing', async () => {
    const a = app({ identity: { emailSignIn: false } })
    const started = await a.start(person('off'))
    expect(started.res.status).toBe(404)
    expect((await a.verify('12345678')).status).toBe(404)
    expect(a.mail.messages).toEqual([])
  })

  test('EVR-5: the email with the code is in the language of the page; another word for a language is refused', async () => {
    const a = app({ provider: null })
    const email = person('german')
    expect((await a.post('/api/v1/auth/email/start', { email, language: 'de' })).status).toBe(200)
    const message = a.mail.to(email)[0]!
    expect(message.html).toContain('<html lang="de">')
    expect(message.subject).toContain(spacedCode(a.codeFor(email)))
    expect(message.subject).not.toContain('sign-in code')
    for (const language of ['xx', '../de', '', null]) expect((await a.post('/api/v1/auth/email/start', { email: person('other'), language })).status).toBe(400)
  })

  test('without a client at the account server, GET /api/v1/auth/sign-in goes to the page with the email form; prompt adds again=1; with the sign-in by email off it is provider_unavailable', async () => {
    const a = app({ provider: null })
    expect((await a.get('/api/v1/auth/sign-in')).headers.get('location')).toBe('/sign-in?returnTo=%2F')
    expect((await a.get('/api/v1/auth/sign-in?returnTo=%2Finvite')).headers.get('location')).toBe('/sign-in?returnTo=%2Finvite')
    expect((await a.get('/api/v1/auth/sign-in?prompt=login&returnTo=%2Faccount')).headers.get('location')).toBe('/sign-in?returnTo=%2Faccount&again=1')
    expect((await a.get('/api/v1/auth/sign-in?returnTo=https%3A%2F%2Fevil.example')).headers.get('location')).toBe('/sign-in?returnTo=%2F')
    const off = app({ provider: null, identity: { emailSignIn: false } })
    expect((await off.get('/api/v1/auth/sign-in')).headers.get('location')).toBe('/sign-in?error=provider_unavailable')
  })
})

describe('signing up and signing in', () => {
  test('a new address: the code comes by email, typing it makes the account with a verified address and a session; the code is stored as a hash and works once', async () => {
    const a = app({ provider: null })
    const email = person('new')
    const started = await a.start(email)
    expect(started.res.status).toBe(200)
    expect(started.res.headers.get('cache-control')).toBe('no-store')
    expect(await started.res.json()).toEqual({ expiresInSeconds: 600 })
    expect(Object.keys(started.binding)).toHaveLength(1)

    // One email, to that address, with the code in the subject and the body and the link that fills it in
    expect(a.mail.messages).toHaveLength(1)
    const message = a.mail.to(email)[0]!
    const code = a.codeFor(email)
    expect(message.subject).toBe(`${spacedCode(code)} is your Nexgile sign-in code`)
    expect(message.text).toContain(spacedCode(code))
    expect(message.text).toContain(`${BASE}/sign-in#code=${code}`)
    expect(message.html).toContain(`${BASE}/sign-in#code=${code}`)
    expect(message.headers).toEqual({ 'X-Nexgile-Notification': 'auth.sign_in_code' })
    expect(message.text).not.toContain('unsubscribe')

    // The row keeps a hash, never the code, and nobody has an account yet
    const [row] = await codeRows(email)
    expect(row).toMatchObject({ return_to: '/', consumed_at: null, failed_attempts: 0, ip: a.ip })
    expect(Buffer.from(row!.code_hash).toString('utf8')).not.toContain(code)
    expect(await userRows(email)).toEqual([])

    const res = await a.verify(code, started.binding)
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(await res.json()).toEqual({ returnTo: '/' })
    const cookies = setCookies(res)
    const session = Object.fromEntries(Object.entries(cookies).filter(([k]) => k.endsWith('nexgile_session')))
    expect(Object.values(session)[0]!.length).toBeGreaterThan(20)
    // the binding cookie is cleared
    expect(Object.entries(cookies).filter(([k]) => k.endsWith('nexgile_signin'))).toEqual([[Object.keys(started.binding)[0]!, '']])

    const me = await meOf(a, session)
    expect(me.status).toBe(200)
    expect(me.body.user).toMatchObject({ email, emailVerified: true })
    const [user] = await userRows(email)
    expect(user).toMatchObject({ email, email_verified: true })
    expect(await identitiesOf(user!.id)).toEqual([{ provider: 'email', subject: email, email }])
    expect((await auditRows(a.ip, 'user.created')).map((r) => r.details.provider)).toEqual(['email'])
    expect((await auditRows(a.ip, 'auth.sign_in.succeeded')).map((r) => [r.actor_id, r.details.provider])).toEqual([[user!.id, 'email']])
    expect(a.deps.metrics.authSignIns.get({ outcome: 'succeeded' })).toBe(1)
    expect(a.deps.metrics.authEmailCodes.get({ outcome: 'sent' })).toBe(1)

    // The same code again, even with the cookie it came with: used
    const again = await a.verify(code, started.binding)
    expect(again.status).toBe(400)
    expect(await errorOf(again)).toEqual({ code: 'sign_in_code_invalid', details: { reason: 'expired' } })
    expect((await codeRows(email))[0]!.consumed_at).not.toBeNull()
  })

  test('the same address again signs in to the same account; the address is taken in any case, and the answer is the same for a new and a known address', async () => {
    const a = app({ provider: null })
    const email = person('again')
    const first = await a.signInByEmail(email)
    expect(first.res.status).toBe(200)
    const userId = (await meOf(a, first.session)).body.user!.id

    const known = await a.start(` ${email.toUpperCase()} `.trim())
    const unknown = await a.start(person('nobody'))
    expect([known.res.status, await known.res.json()]).toEqual([unknown.res.status, await unknown.res.json()])

    const res = await a.verify(a.codeFor(email), known.binding)
    expect(res.status).toBe(200)
    const session = Object.fromEntries(Object.entries(setCookies(res)).filter(([k]) => k.endsWith('nexgile_session')))
    expect((await meOf(a, session)).body.user!.id).toBe(userId)
    expect(await userRows(email)).toHaveLength(1)
    expect(await identitiesOf(userId)).toHaveLength(1)
    expect(await auditRows(a.ip, 'user.created')).toHaveLength(1)
  })

  test('returnTo comes back from the code: a page of the app as it is, another site as /', async () => {
    const a = app({ provider: null })
    const email = person('return')
    const inApp = await a.signInByEmail(email, { returnTo: '/o/acme/specs?tab=open' })
    expect(await inApp.res.json()).toEqual({ returnTo: '/o/acme/specs?tab=open' })
    for (const returnTo of ['https://evil.example', '//evil.example', '/\\evil.example', 'javascript:alert(1)']) {
      clock.now += 61_000
      expect(await (await a.signInByEmail(email, { returnTo })).res.json()).toEqual({ returnTo: '/' })
    }
  })

  test.each([
    ['without an account server', null],
    // an account made by email cannot sign in at the account server (account_exists), so it is never sent there
    ['with an account server beside it', undefined],
  ] as const)('a sign-in in a browser that has a session ends that session and starts a new one, which counts as a recent sign-in (%s)', async (_, provider) => {
    const recent = defineRoute({ id: 'test.sensitive', method: 'GET', path: '/api/v1/test/sensitive', response: z.strictObject({ ok: z.literal(true) }), auth: 'session', scope: 'user' })
    const sensitive: HandlerDef = {
      authz: async (ctx) => (ctx.principal.kind === 'user' ? 'allow' : 'deny'),
      rateLimit: { key: 'user', limit: 100, windowSeconds: 60 },
      audit: null,
      handle: async (ctx) => {
        requireRecentAuth(ctx, 300, { returnTo: '/account' })
        return { ok: true }
      },
    } as HandlerDef
    const a = app({ provider, routes: { ...ROUTES, [recent.id]: recent }, extraHandlers: () => ({ [recent.id]: sensitive }) })
    const email = person('recent')
    const first = await a.signInByEmail(email)
    expect((await a.get('/api/v1/test/sensitive', first.session)).status).toBe(200)
    clock.now += 6 * 60_000
    const stale = await a.get('/api/v1/test/sensitive', first.session)
    expect(stale.status).toBe(401)
    const { code, details } = await errorOf(stale)
    expect(code).toBe('reauth_required')
    // The email form, kept for someone who is signed in
    expect(details!.signInUrl).toBe('/sign-in?returnTo=%2Faccount&again=1')

    const second = await a.signInByEmail(email, { cookies: first.session, returnTo: '/account' })
    expect(await second.res.json()).toEqual({ returnTo: '/account' })
    expect((await a.get('/api/v1/test/sensitive', second.session)).status).toBe(200)
    expect((await a.get('/api/v1/me', first.session)).status).toBe(401)
  })
})

describe('codes that are refused', () => {
  test(`a wrong code says how many tries are left; after ${EMAIL_SIGN_IN_CODE_ATTEMPTS} wrong ones the right code is refused too`, async () => {
    const a = app({ provider: null })
    const email = person('wrong')
    const started = await a.start(email)
    const code = a.codeFor(email)
    const wrong = code === '00000000' ? '00000001' : '00000000'
    for (let left = EMAIL_SIGN_IN_CODE_ATTEMPTS - 1; left >= 1; left -= 1) {
      const res = await a.verify(wrong, started.binding)
      expect(res.status).toBe(400)
      expect(await errorOf(res)).toEqual({ code: 'sign_in_code_invalid', details: { reason: 'wrong', attemptsLeft: left } })
    }
    const last = await a.verify(wrong, started.binding)
    expect(await errorOf(last)).toEqual({ code: 'sign_in_code_invalid', details: { reason: 'attempts' } })
    const right = await a.verify(code, started.binding)
    expect(await errorOf(right)).toEqual({ code: 'sign_in_code_invalid', details: { reason: 'attempts' } })
    expect(Object.keys(setCookies(right)).some((k) => k.endsWith('nexgile_session'))).toBe(false)
    expect(await userRows(email)).toEqual([])
    expect(await failedReasons(a.ip)).toEqual(['code_wrong', 'code_wrong', 'code_wrong', 'code_wrong', 'code_attempts', 'code_attempts'])
    expect(a.deps.metrics.authEmailCodes.get({ outcome: 'wrong' })).toBe(EMAIL_SIGN_IN_CODE_ATTEMPTS - 1)
    // A new code works
    clock.now += 61_000
    expect((await a.signInByEmail(email)).res.status).toBe(200)
  })

  test('a code typed 10 minutes and a second after it was sent has expired', async () => {
    const a = app({ provider: null })
    const email = person('late')
    const started = await a.start(email)
    const code = a.codeFor(email)
    clock.now += 600_000 + 1000
    const res = await a.verify(code, started.binding)
    expect(await errorOf(res)).toEqual({ code: 'sign_in_code_invalid', details: { reason: 'expired' } })
    expect(await userRows(email)).toEqual([])
  })

  test('a code works only in the browser that asked for it: without its cookie, or with the cookie of another request, it signs nobody in', async () => {
    const a = app({ provider: null })
    const victim = person('victim')
    const attacker = person('attacker')
    const asked = await a.start(victim)
    const code = a.codeFor(victim)

    const noCookie = await a.verify(code)
    expect(await errorOf(noCookie)).toEqual({ code: 'sign_in_code_invalid', details: { reason: 'no_request' } })
    // Someone who read the code but asked from their own browser (their own request, for their own address)
    const other = await a.start(attacker)
    const stolen = await a.verify(code, other.binding)
    expect((await errorOf(stolen)).details).toMatchObject({ reason: 'wrong' })
    expect(await userRows(victim)).toEqual([])
    // A made-up cookie value
    const made = await a.verify(code, { [Object.keys(asked.binding)[0]!]: 'A'.repeat(43) })
    expect(await errorOf(made)).toEqual({ code: 'sign_in_code_invalid', details: { reason: 'no_request' } })
    // The browser that asked still signs in
    expect((await a.verify(code, asked.binding)).status).toBe(200)
  })

  test('a code that is not 8 digits, and an address that is none, answer 400 validation_failed before anything is looked up', async () => {
    const a = app({ provider: null })
    for (const code of ['1234567', '123456789', '1234 5678', 'abcdefgh', '']) {
      const res = await a.verify(code)
      expect([code, res.status, (await errorOf(res)).code]).toEqual([code, 400, 'validation_failed'])
    }
    for (const email of ['', 'ada', 'ada@', `${'a'.repeat(250)}@acme.test`, `${'b'.repeat(65)}@acme.test`]) {
      const { res } = await a.start(email)
      expect([email.slice(0, 12), res.status, (await errorOf(res)).code]).toEqual([email.slice(0, 12), 400, 'validation_failed'])
    }
    expect(a.mail.messages).toEqual([])
    expect(await failedReasons(a.ip)).toEqual([])
  })

  test('a request from another site (an Origin outside PLATFORM_ALLOWED_ORIGINS) is refused with 403 csrf_invalid; one without Origin is no browser and passes', async () => {
    const a = app({ provider: null })
    const email = person('origin')
    const cross = await a.start(email, { headers: { origin: 'https://evil.example' } })
    expect([cross.res.status, (await errorOf(cross.res)).code]).toEqual([403, 'csrf_invalid'])
    expect(a.mail.messages).toEqual([])
    const crossVerify = await a.verify('12345678', {}, { origin: 'https://evil.example' })
    expect([crossVerify.status, (await errorOf(crossVerify)).code]).toEqual([403, 'csrf_invalid'])

    const res = await a.fetch(`${BASE}/api/v1/auth/email/start`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email }) })
    expect(res.status).toBe(200)
    expect(a.mail.to(email)).toHaveLength(1)
  })

  test(`after ${EXHAUSTED_CODES_LIMIT} codes of one address were tried out, every code is refused with 429 for 10 minutes, the right one too; wrong codes alone lock nobody out`, async () => {
    // The lock is a sliding-window counter of 10-minute windows: failures count in full to the end of their window and
    // then less each second, so 10 of them lock until a tenth into the next window, from 1 to 11 minutes after them as
    // they fall. Two minutes into a window, the lock is over 9 minutes later and 601 s is past it wherever the run starts
    // (Cloud CI, 21 Dec: failures in the first minute of a window were still locked 601 s later).
    clock.now = Math.ceil(clock.now / (FAILED_CALLBACK_WINDOW_SECONDS * 1000)) * FAILED_CALLBACK_WINDOW_SECONDS * 1000 + 120_000
    const a = app({ provider: null })
    const wrong = (c: string) => (c === '00000000' ? '00000001' : '00000000')
    const email = person('locked')
    // forty people of one office mistype their code once: the forty-first still signs in
    for (let i = 0; i < 40; i++) {
      const who = person(`typo${i}`)
      if (i % EMAIL_CODES_PER_IP_MINUTE === EMAIL_CODES_PER_IP_MINUTE - 1) clock.now += 121_000
      const started = await a.start(who)
      expect((await errorOf(await a.verify(wrong(a.codeFor(who)), started.binding))).details).toEqual({ reason: 'wrong', attemptsLeft: EMAIL_SIGN_IN_CODE_ATTEMPTS - 1 })
    }
    expect((await a.signInByEmail(person('careful'))).res.status).toBe(200)

    clock.now = Math.ceil(clock.now / (FAILED_CALLBACK_WINDOW_SECONDS * 1000)) * FAILED_CALLBACK_WINDOW_SECONDS * 1000 + 120_000
    for (let i = 0; i < EXHAUSTED_CODES_LIMIT; i++) {
      const who = person(`guessed${i}`)
      const started = await a.start(who)
      const code = a.codeFor(who)
      for (let n = 0; n < EMAIL_SIGN_IN_CODE_ATTEMPTS; n++) expect((await a.verify(wrong(code), started.binding)).status).toBe(400)
    }
    const started = await a.start(email)
    const code = a.codeFor(email)
    const locked = await a.verify(code, started.binding)
    expect(locked.status).toBe(429)
    expect(Number(locked.headers.get('retry-after'))).toBeGreaterThan(0)
    expect((await errorOf(locked)).code).toBe('rate_limited')
    expect(await userRows(email)).toEqual([])
    clock.now += 601_000
    expect((await a.verify(code, started.binding)).status).toBe(400) // the code itself expired meanwhile
    expect((await a.signInByEmail(email)).res.status).toBe(200)
  }, 60_000)
})

describe('a whole company behind one network address (organisations-and-roles.md#one-network-address)', () => {
  /** An organisation with its administrator, made straight in the database. */
  async function company() {
    const a = app({ provider: null })
    const owner = person('it')
    const me = await meOf(a, (await a.signInByEmail(owner)).session)
    const [orgId, tag] = [Bun.randomUUIDv7(), Bun.randomUUIDv7().slice(-12)]
    await t.admin`insert into organizations (id, name, slug, created_by) values (${orgId}, 'Morning GmbH', ${`morning-${tag}`}, ${me.body.user!.id})`
    return { orgId, ownerId: me.body.user!.id, domain: `morning-${tag}.test` }
  }

  test('a confirmed domain: 70 of its people sign up from one address within minutes, and strangers there are still limited', async () => {
    const c = await company()
    await t.admin`insert into org_domains (id, org_id, domain, token_hash, token_enc, state, verified_at, created_by)
      values (${Bun.randomUUIDv7()}, ${c.orgId}, ${c.domain}, ${Buffer.alloc(32, 7)}, ${Buffer.alloc(8, 1)}, 'verified', now(), ${c.ownerId})`
    const a = app({ provider: null })
    for (let i = 0; i < 70; i++) expect([i, (await a.signInByEmail(person(`colleague${i}`, c.domain))).res.status]).toEqual([i, 200])
    for (let i = 0; i < ACCOUNTS_PER_IP_HOUR; i++) expect((await a.signInByEmail(person(`stranger${i}`))).res.status).toBe(200)
    const extra = person('stranger-extra')
    const started = await a.start(extra)
    expect(await errorOf(await a.verify(a.codeFor(extra), started.binding))).toEqual({ code: 'sign_in_refused', details: { error: 'signup_limited' } })
    expect((await a.signInByEmail(person('late-colleague', c.domain))).res.status).toBe(200)
  }, 60_000)

  test('people who were invited: they come with the link; without it the code counts as a stranger’s, and the answer is the same', async () => {
    const c = await company()
    const invite = async (email: string) => {
      const { token, hash } = newInvitationToken()
      secrets.add(token)
      await t.admin`insert into invitations (id, org_id, email, role, token_hash, invited_by, created_at, expires_at)
        values (${Bun.randomUUIDv7()}, ${c.orgId}, ${email}, 'editor', ${Buffer.from(hash)}, ${c.ownerId}, ${new Date(clock.now)}, ${new Date(clock.now + 7 * DAY)})`
      return token
    }
    const a = app({ provider: null })
    for (let i = 0; i < 40; i++) {
      const email = person(`invited${i}`, 'another-mail.test')
      const token = await invite(email)
      const res = await a.post('/api/v1/auth/email/start', { email, link: token })
      expect([i, res.status]).toEqual([i, 200])
      const binding = Object.fromEntries(Object.entries(setCookies(res)).filter(([k]) => k.endsWith('nexgile_signin')))
      for (const v of Object.values(binding)) secrets.add(v)
      expect([i, (await a.verify(a.codeFor(email), binding)).status]).toEqual([i, 200])
    }
    // the token of somebody else's link opens nothing for another address
    const token = await invite(person('somebody', 'another-mail.test'))
    const answers: number[] = []
    for (let i = 0; i <= EMAIL_CODES_PER_IP_MINUTE; i++) answers.push((await a.post('/api/v1/auth/email/start', { email: person(`other${i}`), link: token })).status)
    expect(answers).toEqual([...Array(EMAIL_CODES_PER_IP_MINUTE).fill(200), 429])
    // an invited address without its link: the answer tells nobody that it was invited
    const known = person('known', 'another-mail.test')
    await invite(known)
    expect((await a.start(known)).res.status).toBe(429)
  }, 60_000)
})

describe('accounts that exist', () => {
  test("a person of the account server whose address is verified signs in by email to the same account; one whose address is not verified is refused with account_exists", async () => {
    const a = app()
    const verified = person('linked')
    const viaAccount = await signIn(BASE, verified, { fetch: a.fetch })
    const byEmail = await a.signInByEmail(verified)
    expect(byEmail.res.status).toBe(200)
    expect((await meOf(a, byEmail.session)).body.user!.id).toBe(viaAccount.userId)
    expect((await identitiesOf(viaAccount.userId)).map((i) => i.provider).sort()).toEqual(['email', 'nexgile'])
    expect(await userRows(verified)).toHaveLength(1)

    // An address the account server never checked proves nothing about who made that account
    const unverified = person('unverified')
    oidc.tamperIdTokens((c) => ({ ...c, email_verified: false }))
    let first: { userId: string }
    try {
      first = await signIn(BASE, unverified, { fetch: a.fetch })
    } finally {
      oidc.tamperIdTokens(null)
    }
    expect((await userRows(unverified))[0]).toMatchObject({ id: first.userId, email_verified: false })
    const started = await a.start(unverified)
    const res = await a.verify(a.codeFor(unverified), started.binding)
    expect(res.status).toBe(403)
    expect(await errorOf(res)).toEqual({ code: 'sign_in_refused', details: { error: 'account_exists' } })
    expect(Object.keys(setCookies(res)).some((k) => k.endsWith('nexgile_session'))).toBe(false)
    expect(await identitiesOf(first.userId)).toHaveLength(1)
    expect(await userRows(unverified)).toHaveLength(1)
    expect((await failedReasons(a.ip)).at(-1)).toBe('account_exists')
  })

  test('a person who was turned off gets the code and then 403 sign_in_refused user_disabled, and no session', async () => {
    const a = app({ provider: null })
    const email = person('disabled')
    const first = await a.signInByEmail(email)
    const userId = (await meOf(a, first.session)).body.user!.id
    expect(await disableUser(a.deps, userId, 'abuse report 7')).toBe(1)
    clock.now += 61_000
    const started = await a.start(email)
    expect(started.res.status).toBe(200)
    const res = await a.verify(a.codeFor(email), started.binding)
    expect([res.status, await errorOf(res)]).toEqual([403, { code: 'sign_in_refused', details: { error: 'user_disabled' } }])
    expect(Object.keys(setCookies(res)).some((k) => k.endsWith('nexgile_session'))).toBe(false)
    expect((await failedReasons(a.ip)).at(-1)).toBe('user_disabled')
  })

  test('with PLATFORM_SIGNIN_ALLOWED_EMAIL_DOMAINS=acme.test another domain is told at once, gets no email and no account', async () => {
    const a = app({ provider: null, identity: { allowedEmailDomains: ['acme.test'] } })
    const outside = person('outside', 'globex.test')
    const { res } = await a.start(outside)
    expect([res.status, await errorOf(res)]).toEqual([403, { code: 'sign_in_refused', details: { error: 'domain_not_allowed' } }])
    expect(a.mail.messages).toEqual([])
    expect(await codeRows(outside)).toEqual([])
    expect(await failedReasons(a.ip)).toEqual(['domain_not_allowed'])
    expect((await a.signInByEmail(person('inside'))).res.status).toBe(200)
  })

  test(`OPS-13: ${ACCOUNTS_PER_IP_HOUR} new accounts from one address in an hour; the next first sign-in is refused with signup_limited, existing accounts still sign in`, async () => {
    const a = app({ provider: null })
    const made: string[] = []
    for (let i = 0; i < ACCOUNTS_PER_IP_HOUR; i += 1) {
      const email = person(`quota${i}`)
      clock.now += 7000
      expect((await a.signInByEmail(email)).res.status).toBe(200)
      made.push(email)
    }
    clock.now += 7000
    const extra = person('quota-extra')
    const started = await a.start(extra)
    const res = await a.verify(a.codeFor(extra), started.binding)
    expect([res.status, await errorOf(res)]).toEqual([403, { code: 'sign_in_refused', details: { error: 'signup_limited' } }])
    expect(await userRows(extra)).toEqual([])
    clock.now += 7000
    expect((await a.signInByEmail(made[0]!)).res.status).toBe(200)
  })
})

describe('limits, the suppression list and emails that cannot be sent', () => {
  test(`one address gets ${EMAIL_CODES_PER_ADDRESS} codes in 15 minutes, whoever asks; the next request answers 429 with Retry-After and sends nothing`, async () => {
    // The limit counts in a sliding window (docs/cloud/limits.md): the codes of the fixed window before count in
    // proportion to how much of it the sliding window still covers. So a burst at the start of a fixed window waits
    // longest, up to the window and a `1 / limit` part of it (1,080 s here), and one at its end about one window. The
    // burst starts a second into a fixed window, the longest wait, so the result does not depend on the time the
    // file started at (it failed about one CI run in five when it did).
    const windowMs = EMAIL_CODES_PER_ADDRESS_WINDOW_SECONDS * 1000
    clock.now = Math.ceil(clock.now / windowMs) * windowMs + 1000
    const email = person('flood')
    // every request comes from another caller address: the limit is the email address's
    const store = new MemoryRateLimitStore({ cleanupIntervalMs: 0, now: () => clock.now })
    const callers = Array.from({ length: EMAIL_CODES_PER_ADDRESS + 1 }, () => app({ provider: null, store }))
    for (const caller of callers.slice(0, EMAIL_CODES_PER_ADDRESS)) expect((await caller.start(email)).res.status).toBe(200)
    const last = callers.at(-1)!
    const over = await last.start(email.toUpperCase())
    expect(over.res.status).toBe(429)
    const retryAfter = Number(over.res.headers.get('retry-after'))
    expect(retryAfter).toBeGreaterThan(EMAIL_CODES_PER_ADDRESS_WINDOW_SECONDS)
    expect(retryAfter).toBeLessThanOrEqual(EMAIL_CODES_PER_ADDRESS_WINDOW_SECONDS * (1 + 1 / EMAIL_CODES_PER_ADDRESS))
    expect(await errorOf(over.res)).toMatchObject({ code: 'rate_limited', details: { retryAfterSeconds: retryAfter } })
    expect(callers.flatMap((c) => c.mail.to(email))).toHaveLength(EMAIL_CODES_PER_ADDRESS)
    expect(last.deps.metrics.rateLimitRefusals.get({ route: 'auth.email.codes' })).toBe(1)
    // Another address is not held back by it
    expect((await last.start(person('other'))).res.status).toBe(200)
    // Retry-After is exact: a second before it the address is still held back and gets no email; at it, a code again
    clock.now += (retryAfter - 1) * 1000
    expect((await last.start(email)).res.status).toBe(429)
    expect(callers.flatMap((c) => c.mail.to(email))).toHaveLength(EMAIL_CODES_PER_ADDRESS)
    clock.now += 1000
    expect((await last.start(email)).res.status).toBe(200)
    expect(callers.flatMap((c) => c.mail.to(email))).toHaveLength(EMAIL_CODES_PER_ADDRESS + 1)
    // The limit's key holds a hash of the address, never the address
    expect(addressKey(email)).toMatch(/^[0-9a-f]{32}$/)
    expect(addressKey(` ${email.toUpperCase()} `)).toBe(addressKey(normalEmail(email)))
  })

  test('an address that bounced or complained gets the same answer and no email; its code step finds no request', async () => {
    const a = app({ provider: null })
    const email = person('bounced')
    await recordEmailEvent(a.deps, { type: 'bounce', address: email })
    const started = await a.start(email)
    expect([started.res.status, await started.res.json()]).toEqual([200, { expiresInSeconds: 600 }])
    expect(Object.keys(started.binding)).toHaveLength(1)
    expect(a.mail.messages).toEqual([])
    expect(await codeRows(email)).toEqual([])
    expect(a.deps.metrics.authEmailCodes.get({ outcome: 'suppressed' })).toBe(1)
    expect(await errorOf(await a.verify('12345678', started.binding))).toEqual({ code: 'sign_in_code_invalid', details: { reason: 'no_request' } })
  })

  test('an email the provider does not take: 503 unavailable for a failure that may pass, 400 validation_failed for an address it refuses; no code is kept', async () => {
    const a = app({ provider: null })
    const email = person('unsent')
    a.mail.failWith(() => new EmailTransientError('421 try later'))
    const later = await a.start(email)
    expect([later.res.status, (await errorOf(later.res)).code]).toEqual([503, 'unavailable'])
    expect(Object.keys(later.binding)).toEqual([])
    expect(await codeRows(email)).toEqual([])

    a.mail.failWith(() => new EmailPermanentError('invalid_address', '550 no such user'))
    const refused = await a.start(email)
    expect(refused.res.status).toBe(400)
    expect(await errorOf(refused.res)).toMatchObject({ code: 'validation_failed' })
    expect(await codeRows(email)).toEqual([])
    expect(a.deps.metrics.authEmailCodes.get({ outcome: 'send_failed' })).toBe(2)
    // The next one goes out
    expect((await a.signInByEmail(email)).res.status).toBe(200)
  })

  test('a mail server that has the email and has not said yes yet: the page goes on, and the code that arrives signs in', async () => {
    const a = app({ provider: null })
    const email = person('slow')
    a.mail.onAfterSend(() => {
      throw new EmailUnansweredError('SMTP: no answer to the message yet')
    })
    expect((await a.signInByEmail(email)).res.status).toBe(200)
    expect(a.deps.metrics.authEmailCodes.get({ outcome: 'send_failed' })).toBe(0)
  })

  test('newEmailCode gives 8 digits with leading zeros kept, and the codes differ', () => {
    const codes = Array.from({ length: 200 }, () => newEmailCode())
    expect(codes.every((c) => /^[0-9]{8}$/.test(c))).toBe(true)
    expect(new Set(codes).size).toBeGreaterThan(195)
  })
})

describe("a person's own name", () => {
  /** PATCH /api/v1/me as the browser sends it: the session cookie and the CSRF token of `me.get`. */
  const rename = async (a: App, session: Cookies, displayName: unknown, o: { csrf?: boolean } = {}) => {
    const me = (await (await a.get('/api/v1/me', session)).json()) as { csrfToken: string }
    return a.fetch(`${BASE}/api/v1/me`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', origin: a.origin, cookie: cookieHeader(session), ...(o.csrf === false ? {} : { 'x-csrf-token': me.csrfToken }) },
      body: JSON.stringify({ displayName }),
    })
  }

  test('someone who signed up by email has no name; PATCH /api/v1/me gives one (trimmed), with a user.name_changed audit row that does not hold it; signing in again keeps it', async () => {
    const a = app({ provider: null })
    const email = person('named')
    const first = await a.signInByEmail(email)
    expect((await meOf(a, first.session)).body.user?.displayName).toBeNull()

    const res = await rename(a, first.session, '  Ada Lovelace  ')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ displayName: 'Ada Lovelace', workArea: null, acceptsAtOnce: false, quietUseSign: false })
    expect((await meOf(a, first.session)).body.user?.displayName).toBe('Ada Lovelace')
    const [user] = await userRows(email)
    const audit = await auditRows(a.ip, 'user.name_changed')
    expect(audit).toEqual([{ action: 'user.name_changed', outcome: 'success', actor_id: user!.id, details: {} }])
    expect(JSON.stringify(a.logs())).not.toContain('Ada Lovelace')

    // The sign-in by email gives no name, so the person's own stays.
    const again = await a.signInByEmail(email)
    expect((await meOf(a, again.session)).body.user?.displayName).toBe('Ada Lovelace')
  })

  test('a name that is empty, longer than 80 characters or holds a control character is refused with 400; a request without the CSRF token with 403; nobody signed in with 401', async () => {
    const a = app({ provider: null })
    const { session } = await a.signInByEmail(person('unnamed'))
    for (const bad of ['', '   ', 'x'.repeat(81), 'Ada\nLovelace', 'Ada\u0000', 42]) {
      const res = await rename(a, session, bad)
      expect([JSON.stringify(bad).slice(0, 20), res.status, (await errorOf(res)).code]).toEqual([JSON.stringify(bad).slice(0, 20), 400, 'validation_failed'])
    }
    expect((await rename(a, session, 'x'.repeat(80))).status).toBe(200)

    const noCsrf = await rename(a, session, 'Ada', { csrf: false })
    expect([noCsrf.status, (await errorOf(noCsrf)).code]).toEqual([403, 'csrf_invalid'])
    const nobody = await a.fetch(`${BASE}/api/v1/me`, { method: 'PATCH', headers: { 'content-type': 'application/json', origin: a.origin }, body: JSON.stringify({ displayName: 'Ada' }) })
    expect([nobody.status, (await errorOf(nobody)).code]).toEqual([401, 'unauthenticated'])
    expect((await meOf(a, session)).body.user?.displayName).toBe('x'.repeat(80))
  })

  test("a name the account server gives at a later sign-in replaces the person's own", async () => {
    const a = app()
    // The development account server names this person "Adam Admin" (infra/dev/seed/users.json).
    const email = 'admin@acme.test'
    const cookiesOf = (cookie: string): Cookies => ({ [cookie.slice(0, cookie.indexOf('='))]: cookie.slice(cookie.indexOf('=') + 1) })
    const first = await signIn(BASE, email, { fetch: a.fetch })
    expect((await meOf(a, cookiesOf(first.cookie))).body.user?.displayName).toBe('Adam Admin')
    const byEmail = await a.signInByEmail(email)
    expect((await rename(a, byEmail.session, 'My own name')).status).toBe(200)
    expect((await meOf(a, byEmail.session)).body.user?.displayName).toBe('My own name')
    const again = await signIn(BASE, email, { fetch: a.fetch })
    expect(again.userId).toBe(first.userId)
    expect((await meOf(a, cookiesOf(again.cookie))).body.user?.displayName).toBe('Adam Admin')
  })
})

describe('jobs and logs', () => {
  test('identity.cleanup deletes codes older than a day and keeps newer ones', async () => {
    const now = clock.now
    const oldId = Bun.randomUUIDv7()
    const newId = Bun.randomUUIDv7()
    for (const [id, ago] of [
      [oldId, DAY + 60_000],
      [newId, DAY - 60_000],
    ] as const) {
      const hash = crypto.getRandomValues(new Uint8Array(32))
      await t.admin`
        insert into email_sign_in_codes (id, email, browser_binding_hash, code_hash, return_to, created_at, expires_at)
        values (${id}, ${person('cleanup')}, ${hash}, ${hash}, '/', ${new Date(now - ago)}, ${new Date(now - ago + 600_000)})`
    }
    const registry = new JobRegistry()
    registerPlatformJobs(registry)
    const { logger, entries } = createCapturingLogger({ env: 'test', version: 'test' })
    await registry.get('identity.cleanup')!.handler({}, { db: t.db, now: () => new Date(now), log: logger } as unknown as JobContext)
    const left = ((await t.admin`select id from email_sign_in_codes where id in (${oldId}, ${newId})`) as Array<{ id: string }>).map((r) => r.id)
    expect(left).toEqual([newId])
    expect(Number(entries().find((l) => l.event === 'identity_cleanup')!.email_codes_deleted)).toBeGreaterThanOrEqual(1)
  })

  test('nexgile_app cannot read or write the codes', async () => {
    await expect(t.db.withUser(Bun.randomUUIDv7(), (tx) => tx.sql`select 1 from email_sign_in_codes limit 1`)).rejects.toThrow(/permission denied/)
  })

  test('the log of the whole run holds none of the codes, binding tokens, session tokens or email addresses it created', async () => {
    const values = [...secrets]
    expect(values.length).toBeGreaterThan(40)
    const text = allLines.flat().join('\n')
    expect(text.length).toBeGreaterThan(5000)
    // A code is 8 digits: looked for as a whole word, so a timestamp that happens to hold its digits does not count
    const found = values.filter((v) => (/^[0-9]{8}$/.test(v) ? new RegExp(`(^|[^0-9])${v}([^0-9]|$)`).test(text) : text.includes(v)))
    expect(found).toEqual([])
    const emails = (await t.admin`select email::text as e from email_sign_in_codes`) as Array<{ e: string }>
    expect(emails.length).toBeGreaterThan(20)
    expect(emails.map((r) => r.e).filter((e) => text.toLowerCase().includes(e.toLowerCase()))).toEqual([])
  })
})
