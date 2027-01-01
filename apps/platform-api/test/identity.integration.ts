/**
 * Sign-in and sessions against PostgreSQL and the fake OIDC server (PLT-03): every acceptance criterion of #447 that a
 * test can check, with a fake clock for the time limits. Run by `bun run test:platform` with TEST_DATABASE_URL.
 *
 * Each test gets its own platform-api app (in-process, `buildTestApp` with the session authenticator of main.ts) and
 * its own people, on one database. The last test searches the log of the whole run for every cookie, CSRF token,
 * authorization code, state, PKCE verifier and ID token the run created.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { Db, Tx } from '@nexgile/db'
import { defineRoute, ROUTES } from '@nexgile/platform-client'
import { z } from 'zod'
import { startFakeOidcServer, type FakeOidcServer } from '../../../packages/server-core/src/account/__tests__/fake-oidc-server.ts'
import { DEV_OIDC_DEFAULT_USERS, readDevPeople } from '../scripts/dev-oidc.ts'
import { testConfig, type IdentityConfig, type PlatformConfig } from '../src/config.ts'
import type { HandlerDef } from '../src/http/bind-routes.ts'
import { MemoryRateLimitStore } from '../src/http/middleware/rate-limit.ts'
import { registerPlatformJobs } from '../src/jobs/platform-jobs.ts'
import { JobRegistry, type JobContext } from '../src/jobs/registry.ts'
import { disableUser } from '../src/modules/identity/disable.ts'
import { OidcIdentityProvider, type IdentityProvider, type VerifiedIdentity } from '../src/modules/identity/provider.ts'
import { requireRecentAuth } from '../src/modules/identity/recent-auth.ts'
import { IdentityStore, SESSION_REVOKED_CHANNEL, type FinishResult } from '../src/modules/identity/store.ts'
import { startActiveSessionSampler } from '../src/modules/identity/wiring.ts'
import { Lifecycle } from '../src/lifecycle.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { platformTestDb, type PlatformTestDb } from './helpers/platform-db.ts'
import { ACCOUNTS_PER_IP_HOUR, FAILED_CALLBACK_LIMIT, STARTS_PER_IP_MINUTE } from '../src/modules/identity/one-address.ts'
import { authHeaders, authorize, callback, me, setCookies, signIn, startSignIn, testAppFetch, type SignedIn, type SignInOptions } from './helpers/sign-in.ts'
import { buildTestApp, type TestApp } from './helpers/test-app.ts'

const BASE = 'http://localhost:8080'
const CLIENT_SECRET = 'integration-client-secret'
const DAY = 86_400_000

let t: PlatformTestDb
let oidc: FakeOidcServer
const clock = { now: Date.now() }
const seeded = readDevPeople(DEV_OIDC_DEFAULT_USERS).people

/** Every secret value the run created; none may appear in any log line (last test). */
const secrets = new Set<string>()
/** Every log line of every app of the run. */
const allLines: string[][] = []

/** The provider's calls to the fake server, recording the codes, verifiers and tokens that pass. */
const recordingFetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const res = await fetch(input, init)
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  if (url.endsWith('/token')) {
    const params = new URLSearchParams(typeof init?.body === 'string' ? init.body : '')
    for (const key of ['code', 'code_verifier']) {
      const v = params.get(key)
      if (v) secrets.add(v)
    }
    const body = (await res
      .clone()
      .json()
      .catch(() => ({}))) as Record<string, unknown>
    for (const key of ['id_token', 'access_token', 'refresh_token']) if (typeof body[key] === 'string') secrets.add(body[key] as string)
  }
  return res
}) as typeof fetch

beforeAll(async () => {
  t = await platformTestDb()
  oidc = await startFakeOidcServer({ clientId: 'nexgile-web-test', clientSecret: CLIENT_SECRET, users: seeded, license: null, now: () => clock.now })
})
afterAll(async () => {
  await oidc?.close()
  await t?.drop()
})

let ipCounter = 0
/** A fresh client address per test, so audit rows and rate limits of one test are its own. */
const nextIp = () => `10.20.${Math.floor(++ipCounter / 250)}.${(ipCounter % 250) + 1}`

let personCounter = 0
const person = (name: string) => `${name}-${++personCounter}-${Date.now().toString(36)}@acme.test`

interface AppOptions {
  publicUrl?: string
  identity?: Partial<IdentityConfig>
  config?: Partial<PlatformConfig>
  provider?: IdentityProvider | null
  ip?: string
  routes?: Record<string, unknown>
  extraHandlers?: (deps: TestApp['deps']) => Record<string, unknown>
}

function app(o: AppOptions = {}) {
  const publicUrl = o.publicUrl ?? BASE
  const origin = new URL(publicUrl).origin
  const base = testConfig()
  const identity: IdentityConfig = { ...base.identity, issuer: oidc.issuer, clientId: oidc.clientId, clientSecret: CLIENT_SECRET, ...o.identity }
  const provider =
    o.provider !== undefined
      ? o.provider
      : new OidcIdentityProvider({ issuer: identity.issuer, clientId: identity.clientId!, clientSecret: identity.clientSecret }, { fetch: recordingFetch, now: () => clock.now })
  const a = buildTestApp({
    config: { publicUrl, publicOrigin: origin, allowedOrigins: [origin], identity, ...o.config },
    sessions: true,
    deps: { db: t.db, now: () => clock.now, rateLimitStore: new MemoryRateLimitStore({ cleanupIntervalMs: 0, now: () => clock.now }), identityProvider: provider },
    ...(o.routes ? { routes: o.routes as typeof ROUTES } : {}),
    ...(o.extraHandlers ? { extraHandlers: o.extraHandlers } : {}),
  })
  allLines.push(a.lines)
  const ip = o.ip ?? nextIp()
  const f = testAppFetch(a, ip)
  const signInAs = async (email: string, opts: SignInOptions = {}): Promise<SignedIn> => {
    const s = await signIn(BASE, email, { fetch: f, ...opts })
    secrets.add(s.token)
    secrets.add(s.csrfToken)
    return s
  }
  const get = (path: string, cookie?: string, headers: Record<string, string> = {}) => f(`${BASE}${path}`, { headers: { ...headers, ...(cookie ? { cookie } : {}) } })
  const send = (method: string, path: string, who: SignedIn | null, headers: Record<string, string> = {}) =>
    f(`${BASE}${path}`, { method, headers: { ...(who ? authHeaders(who, origin) : {}), ...headers } })
  return { ...a, ip, origin, fetch: f, signIn: signInAs, get, send }
}

/** A sign-in started and sent to the provider; the callback is not sent yet. */
async function startAndAuthorize(a: ReturnType<typeof app>, email: string, query: { returnTo?: string; prompt?: string } = {}) {
  const started = await startSignIn(BASE, { loginHint: email, ...query }, { fetch: a.fetch })
  secrets.add(started.state)
  for (const v of Object.values(started.binding)) secrets.add(v)
  const callbackUrl = await authorize(started.authorizeUrl, BASE)
  const code = new URL(callbackUrl).searchParams.get('code')
  if (code) secrets.add(code)
  return { ...started, callbackUrl }
}

async function errorCode(res: Response): Promise<string> {
  return ((await res.json()) as { error: { code: string } }).error.code
}

async function userRows(email: string) {
  return (await t.admin`select id, primary_email::text as email, email_verified, display_name, disabled_at from users where primary_email = ${email}`) as Array<{
    id: string
    email: string
    email_verified: boolean
    display_name: string | null
    disabled_at: Date | null
  }>
}

async function sessionsOf(userId: string) {
  return (await t.admin`select id, revoked_at, revoked_reason, host(created_ip) as ip, user_agent from user_sessions where user_id = ${userId} order by created_at, id`) as Array<{
    id: string
    revoked_at: Date | null
    revoked_reason: string | null
    ip: string | null
    user_agent: string | null
  }>
}

async function auditRows(filter: { ip?: string; actorId?: string; action?: string }) {
  const rows = (await t.admin`
    select action, outcome, actor_type, actor_id, target_type, target_id, host(ip) as ip, details, org_id
    from audit_events
    where (${filter.ip ?? null}::inet is null or ip = ${filter.ip ?? null}::inet)
      and (${filter.actorId ?? null}::text is null or actor_id = ${filter.actorId ?? null})
      and (${filter.action ?? null}::text is null or action = ${filter.action ?? null})
    order by occurred_at, id`) as Array<{ action: string; outcome: string; actor_type: string; actor_id: string | null; target_type: string | null; target_id: string | null; ip: string | null; details: Record<string, unknown>; org_id: string | null }>
  return rows
}

const failedReasons = async (ip: string) => (await auditRows({ ip, action: 'auth.sign_in.failed' })).map((r) => r.details.reason)

function cookieAttributes(setCookie: string): Record<string, string | true> {
  const out: Record<string, string | true> = {}
  for (const part of setCookie.split('; ').slice(1)) {
    const i = part.indexOf('=')
    out[i < 0 ? part : part.slice(0, i)] = i < 0 ? true : part.slice(i + 1)
  }
  return out
}

// ---------------------------------------------------------------------------------------------------------------

describe('the sign-in', () => {
  test('sign-in redirects to the provider with PKCE S256, state and nonce; the callback lands on returnTo with the session cookie', async () => {
    const a = app()
    const email = person('first')
    const started = await startSignIn(BASE, { returnTo: '/o/acme-dev/agents', loginHint: email }, { fetch: a.fetch })
    secrets.add(started.state)
    const authorizeUrl = new URL(started.authorizeUrl)
    expect(authorizeUrl.origin).toBe(new URL(oidc.issuer).origin)
    expect(authorizeUrl.pathname).toBe('/authorize')
    const q = authorizeUrl.searchParams
    expect(q.get('response_type')).toBe('code')
    expect(q.get('client_id')).toBe('nexgile-web-test')
    expect(q.get('redirect_uri')).toBe(`${BASE}/api/v1/auth/callback`)
    expect(q.get('code_challenge_method')).toBe('S256')
    expect(q.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(q.get('state')).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(q.get('nonce')).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(q.get('scope')).toBe('openid profile email')
    expect(started.response.headers.get('cache-control')).toBe('no-store')
    // The binding cookie, without Secure on http://localhost.
    const binding = started.response.headers.getSetCookie().find((c) => c.startsWith('nexgile_signin='))!
    expect(cookieAttributes(binding)).toEqual({ Path: '/', 'Max-Age': '600', HttpOnly: true, SameSite: 'Lax' })
    // Only hashes of the state and binding are stored.
    const [attempt] = await t.admin`select state_hash, browser_binding_hash, return_to, consumed_at from sign_in_attempts where state_hash = sha256(${q.get('state')!}::bytea)`
    expect(attempt.return_to).toBe('/o/acme-dev/agents')
    expect(attempt.consumed_at).toBeNull()

    const callbackUrl = await authorize(started.authorizeUrl, BASE)
    secrets.add(new URL(callbackUrl).searchParams.get('code')!)
    const res = await callback(callbackUrl, started.binding, { fetch: a.fetch })
    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toBe('/o/acme-dev/agents')
    const cookies = res.headers.getSetCookie()
    const session = cookies.find((c) => c.startsWith('nexgile_session='))!
    expect(cookieAttributes(session)).toEqual({ Path: '/', 'Max-Age': String(30 * 86_400), HttpOnly: true, SameSite: 'Lax' })
    expect(cookies).toContain('nexgile_signin=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax')
    const token = setCookies(res).nexgile_session!
    secrets.add(token)

    const who = await me(BASE, `nexgile_session=${token}`, { fetch: a.fetch })
    expect(who.status).toBe(200)
    secrets.add(who.body.csrfToken)
    expect(who.body.user).toMatchObject({ email, emailVerified: true, displayName: email.slice(0, email.indexOf('@')) })
    expect(who.body.csrfToken).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(Date.parse(who.body.session.expiresAt)).toBe(clock.now + 7 * DAY)

    const [user] = await userRows(email)
    const audit = await auditRows({ ip: a.ip })
    expect(audit.map((r) => r.action)).toEqual(['user.created', 'auth.sign_in.succeeded'])
    expect(audit.every((r) => r.org_id === null && r.outcome === 'success' && r.actor_id === user!.id)).toBe(true)
    expect(audit[1]).toMatchObject({ target_type: 'session', target_id: who.body.session.id, ip: a.ip, details: { provider: 'nexgile', user_id: user!.id } })
    expect(a.deps.metrics.authSignIns.get({ outcome: 'succeeded' })).toBe(1)
  })

  test('with an https PLATFORM_PUBLIC_URL both cookies are __Host- cookies with Secure', async () => {
    // localhost: the fake server only redirects to loopback addresses.
    const a = app({ publicUrl: 'https://localhost:8443' })
    const started = await startAndAuthorize(a, person('secure'))
    const binding = started.response.headers.getSetCookie().find((c) => c.startsWith('__Host-nexgile_signin='))!
    expect(cookieAttributes(binding)).toEqual({ Path: '/', 'Max-Age': '600', HttpOnly: true, SameSite: 'Lax', Secure: true })
    expect(new URL(started.authorizeUrl).searchParams.get('redirect_uri')).toBe('https://localhost:8443/api/v1/auth/callback')
    const res = await callback(started.callbackUrl, started.binding, { fetch: a.fetch })
    const session = res.headers.getSetCookie().find((c) => c.startsWith('__Host-nexgile_session='))!
    expect(cookieAttributes(session)).toMatchObject({ Path: '/', HttpOnly: true, SameSite: 'Lax', Secure: true })
    expect('Domain' in cookieAttributes(session)).toBe(false)
    secrets.add(setCookies(res)['__Host-nexgile_session']!)
  })

  test('loginHint=editor@acme.test signs in as that person without the picker; without a hint the picker lists every seeded person', async () => {
    const a = app()
    const editor = await a.signIn('editor@acme.test')
    const who = await me(BASE, editor.cookie, { fetch: a.fetch })
    expect(who.body.user).toMatchObject({ email: 'editor@acme.test', displayName: 'Eddie Editor', emailVerified: true })
    expect(oidc.authorizeRequests.at(-1)!.get('login_hint')).toBe('editor@acme.test')
    const started = await startSignIn(BASE, {}, { fetch: a.fetch })
    const page = await (await fetch(started.authorizeUrl)).text()
    expect(seeded.length).toBe(8)
    for (const p of seeded) expect(page).toContain(p.email)
  })

  test('platform-api with NEXGILE_ENV=staging and PLATFORM_OIDC_ISSUER=http://127.0.0.1:9400 refuses to start', async () => {
    const proc = Bun.spawn(['bun', 'src/index.ts'], {
      cwd: `${import.meta.dir}/..`,
      env: {
        PATH: process.env.PATH ?? '',
        HOME: process.env.HOME ?? '',
        NEXGILE_ENV: 'staging',
        NEXGILE_CLOUD: 'aws',
        PLATFORM_KEY_PROVIDER: 'local',
        PLATFORM_METRICS_TOKEN: 'm'.repeat(32),
        PLATFORM_OIDC_ISSUER: 'http://127.0.0.1:9400',
        PLATFORM_OIDC_CLIENT_ID: 'nexgile-web',
        DATABASE_URL: 'postgres://u:p@db.internal/nexgile?sslmode=require',
        DATABASE_SYSTEM_URL: 'postgres://s:q@db.internal/nexgile?sslmode=require',
      },
      stdout: 'pipe',
      stderr: 'pipe',
    })
    const [code, out, err] = await Promise.all([proc.exited, new Response(proc.stdout).text(), new Response(proc.stderr).text()])
    expect(code).toBe(1)
    expect(out + err).toContain('PLATFORM_OIDC_ISSUER - must be an https URL that is not on this machine in staging')
  }, 60_000)

  test('requireRecentAuth(ctx, 300): 401 reauth_required with a signInUrl 6 minutes after sign-in, 200 after signing in again with prompt=login', async () => {
    const recent = defineRoute({ id: 'test.recent', method: 'GET', path: '/api/v1/test/recent', response: z.strictObject({ ok: z.literal(true) }), auth: 'session', scope: 'user' })
    const handler: HandlerDef = {
      authz: async (ctx) => (ctx.principal.kind === 'user' ? 'allow' : 'deny'),
      rateLimit: { key: 'user', limit: 100, windowSeconds: 60 },
      audit: null,
      handle: async (ctx) => {
        requireRecentAuth(ctx, 300)
        return { ok: true }
      },
    } as HandlerDef
    const a = app({ routes: { ...ROUTES, [recent.id]: recent }, extraHandlers: () => ({ [recent.id]: handler }) })
    const email = person('recent')
    const first = await a.signIn(email)
    expect((await a.get('/api/v1/test/recent', first.cookie)).status).toBe(200)
    clock.now += 6 * 60_000
    const stale = await a.get('/api/v1/test/recent', first.cookie, { referer: `${BASE}/o/acme/settings?tab=danger` })
    expect(stale.status).toBe(401)
    const body = (await stale.json()) as { error: { code: string; details: { signInUrl: string } } }
    expect(body.error.code).toBe('reauth_required')
    expect(body.error.details.signInUrl).toBe('/api/v1/auth/sign-in?prompt=login&returnTo=%2Fo%2Facme%2Fsettings%3Ftab%3Ddanger')
    // A Referer of another site is never the way back.
    const foreign = (await (await a.get('/api/v1/test/recent', first.cookie, { referer: 'https://evil.example/x' })).json()) as typeof body
    expect(foreign.error.details.signInUrl).toBe('/api/v1/auth/sign-in?prompt=login&returnTo=%2F')

    const signInUrl = new URL(body.error.details.signInUrl, BASE)
    const again = await a.signIn(email, { prompt: 'login', returnTo: signInUrl.searchParams.get('returnTo')!, cookies: { nexgile_session: first.token } })
    expect(oidc.authorizeRequests.at(-1)!.get('prompt')).toBe('login')
    expect((await a.get('/api/v1/test/recent', again.cookie)).status).toBe(200)
    // The old session was replaced (revoked as reauth) and gives 401. A tab may still ask with it at that moment: its answer leaves the new cookie alone.
    const late = await a.get('/api/v1/me', first.cookie)
    expect(late.status).toBe(401)
    expect(late.headers.get('set-cookie')).toBeNull()
    const rows = await sessionsOf(first.userId)
    expect(rows.find((r) => r.id === first.sessionId)).toMatchObject({ revoked_reason: 'reauth' })
  })
})

describe('callbacks that fail', () => {
  test('replaying the same callback URL fails with state_invalid and creates no session', async () => {
    const a = app()
    const started = await startAndAuthorize(a, person('replay'))
    const ok = await callback(started.callbackUrl, started.binding, { fetch: a.fetch })
    expect(ok.status).toBe(302)
    secrets.add(setCookies(ok).nexgile_session!)
    const who = await me(BASE, `nexgile_session=${setCookies(ok).nexgile_session}`, { fetch: a.fetch })
    const before = (await sessionsOf(who.body.user.id)).length
    const replay = await callback(started.callbackUrl, started.binding, { fetch: a.fetch })
    expect(replay.status).toBe(302)
    expect(replay.headers.get('location')).toBe('/sign-in?error=state_invalid')
    expect(setCookies(replay).nexgile_session).toBeUndefined()
    expect((await sessionsOf(who.body.user.id)).length).toBe(before)
    expect(await failedReasons(a.ip)).toEqual(['state_invalid'])
  })

  test('a valid state without the matching binding cookie fails with binding_mismatch (login CSRF); the right browser can still finish', async () => {
    const a = app()
    const email = person('binding')
    const started = await startAndAuthorize(a, email)
    const none = await callback(started.callbackUrl, {}, { fetch: a.fetch })
    expect(none.headers.get('location')).toBe('/sign-in?error=binding_mismatch')
    const other = await callback(started.callbackUrl, { nexgile_signin: 'A'.repeat(43) }, { fetch: a.fetch })
    expect(other.headers.get('location')).toBe('/sign-in?error=binding_mismatch')
    expect(await userRows(email)).toEqual([])
    expect(await failedReasons(a.ip)).toEqual(['binding_mismatch', 'binding_mismatch'])
    const ok = await callback(started.callbackUrl, started.binding, { fetch: a.fetch })
    expect(ok.headers.get('location')).toBe('/')
    secrets.add(setCookies(ok).nexgile_session!)
  })

  test('an ID token with a wrong nonce, issuer, audience or an expired exp is refused with token_invalid', async () => {
    const a = app()
    const cases: Array<(c: Record<string, unknown>) => Record<string, unknown>> = [
      (c) => ({ ...c, nonce: 'not-the-nonce' }),
      (c) => ({ ...c, iss: 'https://evil.example' }),
      (c) => ({ ...c, aud: 'another-client' }),
      (c) => ({ ...c, iat: Math.floor(Date.now() / 1000) - 7200, exp: Math.floor(Date.now() / 1000) - 3600 }),
    ]
    try {
      for (const tamper of cases) {
        const email = person('tampered')
        oidc.tamperIdTokens(tamper)
        const started = await startAndAuthorize(a, email)
        const res = await callback(started.callbackUrl, started.binding, { fetch: a.fetch })
        expect(res.headers.get('location')).toBe('/sign-in?error=token_invalid')
        expect(setCookies(res).nexgile_session).toBeUndefined()
        expect(await userRows(email)).toEqual([])
      }
    } finally {
      oidc.tamperIdTokens(null)
    }
    expect(await failedReasons(a.ip)).toEqual(['token_invalid', 'token_invalid', 'token_invalid', 'token_invalid'])
    expect(a.deps.metrics.authSignIns.get({ outcome: 'token_invalid' })).toBe(4)
  })

  test('returnTo values //evil.example, https://evil.example, /\\evil.example and javascript:alert(1) all land on /', async () => {
    const a = app()
    for (const returnTo of ['//evil.example', 'https://evil.example', '/\\evil.example', 'javascript:alert(1)']) {
      const started = await startAndAuthorize(a, person('return'), { returnTo })
      const res = await callback(started.callbackUrl, started.binding, { fetch: a.fetch })
      expect(res.headers.get('location')).toBe('/')
      secrets.add(setCookies(res).nexgile_session!)
    }
  })

  test('a callback 11 minutes after its start ends at state_invalid', async () => {
    const a = app()
    const started = await startAndAuthorize(a, person('late'))
    clock.now += 11 * 60_000
    const res = await callback(started.callbackUrl, started.binding, { fetch: a.fetch })
    expect(res.headers.get('location')).toBe('/sign-in?error=state_invalid')
    expect(await failedReasons(a.ip)).toEqual(['state_invalid'])
  })

  test('two callbacks with the same valid state at the same moment create exactly one session', async () => {
    const a = app()
    const email = person('race')
    const started = await startAndAuthorize(a, email)
    const [x, y] = await Promise.all([callback(started.callbackUrl, started.binding, { fetch: a.fetch }), callback(started.callbackUrl, started.binding, { fetch: a.fetch })])
    const locations = [x.headers.get('location'), y.headers.get('location')].sort()
    expect(locations).toEqual(['/', '/sign-in?error=state_invalid'])
    for (const r of [x, y]) if (setCookies(r).nexgile_session) secrets.add(setCookies(r).nexgile_session!)
    const [user] = await userRows(email)
    expect((await sessionsOf(user!.id)).length).toBe(1)
  })

  test('first sign-ins of one new person from two browsers at once make one user with two sessions', async () => {
    const a = app()
    const email = person('twin')
    const [s1, s2] = await Promise.all([startAndAuthorize(a, email), startAndAuthorize(a, email)])
    const [r1, r2] = await Promise.all([callback(s1.callbackUrl, s1.binding, { fetch: a.fetch }), callback(s2.callbackUrl, s2.binding, { fetch: a.fetch })])
    expect([r1.headers.get('location'), r2.headers.get('location')]).toEqual(['/', '/'])
    for (const r of [r1, r2]) secrets.add(setCookies(r).nexgile_session!)
    const users = await userRows(email)
    expect(users.length).toBe(1)
    expect((await sessionsOf(users[0]!.id)).length).toBe(2)
    expect((await auditRows({ actorId: users[0]!.id, action: 'user.created' })).length).toBe(1)
  })

  test("a first sign-in whose email check runs after the same identity's other first sign-in committed signs in too", async () => {
    const email = person('race')
    const identity: VerifiedIdentity = { provider: 'nexgile', subject: `dev|${email}`, email, emailVerified: true, name: 'Race', organizationHint: null, authenticatedAt: null }
    const input = { identity, ip: nextIp(), userAgent: 'race-test', requestId: 'race-test', previousTokenHash: null }
    const config = testConfig().identity
    let other: Promise<FinishResult> | null = null
    // This sign-in has found no identity; just before its email check, the other one runs to its commit.
    const racing = {
      ...t.db,
      system: (task: Parameters<Db['system']>[0], fn: (tx: Tx) => Promise<unknown>, opts?: Parameters<Db['system']>[2]) =>
        t.db.system(
          task,
          (tx) =>
            fn({
              ...tx,
              sql: (async (strings: TemplateStringsArray, ...values: unknown[]) => {
                if (!other && strings.join('').includes('from users u where u.primary_email')) {
                  other = new IdentityStore(t.db, config, () => clock.now).finishSignIn(input)
                  await other
                }
                return tx.sql(strings, ...values)
              }) as unknown as Tx['sql'],
            }),
          opts,
        ),
    } as Db
    const result = await new IdentityStore(racing, config, () => clock.now).finishSignIn(input)
    expect(other).not.toBeNull()
    expect((await other!).kind).toBe('ok')
    expect(result.kind).toBe('ok')
    const users = await userRows(email)
    expect(users.length).toBe(1)
    expect((await sessionsOf(users[0]!.id)).length).toBe(2)
    expect((await auditRows({ actorId: users[0]!.id, action: 'user.created' })).length).toBe(1)
  })

  test('the provider answering error=access_denied ends at /sign-in?error=denied with audit reason provider_error', async () => {
    const a = app()
    oidc.setDeny(true)
    try {
      const started = await startSignIn(BASE, { loginHint: person('deny') }, { fetch: a.fetch })
      secrets.add(started.state)
      const callbackUrl = await authorize(started.authorizeUrl, BASE)
      expect(new URL(callbackUrl).searchParams.get('error')).toBe('access_denied')
      const res = await callback(callbackUrl, started.binding, { fetch: a.fetch })
      expect(res.headers.get('location')).toBe('/sign-in?error=denied')
      expect(res.headers.getSetCookie()).toContain('nexgile_signin=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax')
    } finally {
      oidc.setDeny(false)
    }
    const [row] = await auditRows({ ip: a.ip, action: 'auth.sign_in.failed' })
    expect(row).toMatchObject({ outcome: 'failure', actor_type: 'anonymous', details: { reason: 'provider_error', provider_error: 'access_denied' } })
    expect(a.deps.metrics.authSignIns.get({ outcome: 'denied' })).toBe(1)
  })

  test('with the provider stopped and no cached discovery, sign-in ends at provider_unavailable within 16 s and the metric increases', async () => {
    const gone = await startFakeOidcServer({ clientId: 'gone', license: null })
    const issuer = gone.issuer
    await gone.close()
    const a = app({ identity: { issuer, clientId: 'gone' }, provider: new OidcIdentityProvider({ issuer, clientId: 'gone', clientSecret: null }, { now: () => clock.now }) })
    const started = performance.now()
    const res = await a.get('/api/v1/auth/sign-in?returnTo=/o/x')
    expect(performance.now() - started).toBeLessThan(16_000)
    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toBe('/sign-in?error=provider_unavailable')
    expect(a.deps.metrics.authSignIns.get({ outcome: 'provider_unavailable' })).toBe(1)
    expect(await failedReasons(a.ip)).toEqual(['provider_error'])
    // Not counted toward the failed-callback lockout, and no attempt was stored.
    expect(a.logs().some((l) => l.event === 'auth_sign_in' && l.outcome === 'provider_unavailable')).toBe(true)
  })

  test('without PLATFORM_OIDC_CLIENT_ID and with the sign-in by email off, sign-in ends at provider_unavailable', async () => {
    // With the sign-in by email (the default) it goes to the page's email form: email-sign-in.integration.ts
    const a = app({ provider: null, identity: { emailSignIn: false } })
    const res = await a.get('/api/v1/auth/sign-in')
    expect(res.headers.get('location')).toBe('/sign-in?error=provider_unavailable')
  })

  test(`after ${FAILED_CALLBACK_LIMIT} forged or unknown callbacks from one address in 10 minutes the next answers 429 with Retry-After, even with a valid state; a cancelled sign-in counts for nothing`, async () => {
    const a = app()
    for (let i = 0; i < FAILED_CALLBACK_LIMIT + 5; i++) {
      if (i % STARTS_PER_IP_MINUTE === STARTS_PER_IP_MINUTE - 1) clock.now += 121_000
      const cancelled = await startAndAuthorize(a, person(`cancelled${i}`))
      const back = new URL(cancelled.callbackUrl)
      const res = await callback(`${back.origin}${back.pathname}?state=${back.searchParams.get('state')}&error=access_denied`, cancelled.binding, { fetch: a.fetch })
      expect(res.headers.get('location')).toBe('/sign-in?error=denied')
    }
    clock.now += 121_000
    const started = await startAndAuthorize(a, person('locked'))
    for (let i = 0; i < FAILED_CALLBACK_LIMIT; i++) {
      const res = await a.get(`/api/v1/auth/callback?state=${'b'.repeat(43)}&code=x`)
      expect(res.headers.get('location')).toBe('/sign-in?error=state_invalid')
    }
    const locked = await callback(started.callbackUrl, started.binding, { fetch: a.fetch })
    expect(locked.status).toBe(429)
    expect(await errorCode(locked)).toBe('rate_limited')
    expect(Number(locked.headers.get('retry-after'))).toBeGreaterThan(0)
    // The memory store's window slides: the failures of one 10-minute window still count in part a minute into the next,
    // so the wait is at most 1.1 windows (660 s) when they came right at a window's start.
    expect(Number(locked.headers.get('retry-after'))).toBeLessThanOrEqual(660)
    // Another address is not locked out.
    const other = testAppFetch(a, nextIp())
    const elsewhere = await signIn(BASE, person('elsewhere'), { fetch: other })
    secrets.add(elsewhere.token)
    // Once the Retry-After has passed the address can sign in again (up to 1.1 windows, see above: a fixed 10 minutes
    // failed whenever the run's clock started in the first minute of a window).
    clock.now += Number(locked.headers.get('retry-after')) * 1000 + 1000
    const later = await a.signIn(person('later'))
    expect(later.userId).toBeTruthy()
  })
})

describe('sign-in limits and untrusted values', () => {
  test(`the ${STARTS_PER_IP_MINUTE + 1}st sign-in begun from one address within 60 s goes back to the sign-in page, which says so and keeps where the person was going`, async () => {
    const a = app()
    for (let i = 0; i < STARTS_PER_IP_MINUTE; i++) expect((await a.get('/api/v1/auth/sign-in')).headers.get('location')).toStartWith(oidc.issuer)
    const res = await a.get('/api/v1/auth/sign-in?returnTo=/specs')
    expect([res.status, res.headers.get('location')]).toEqual([302, '/sign-in?returnTo=%2Fspecs&error=too_many'])
    clock.now += 121_000
    expect((await a.get('/api/v1/auth/sign-in')).headers.get('location')).toStartWith(oidc.issuer)
  })

  test('whoever has IPv6 does not get past that limit with another address of the same network for each start', async () => {
    const a = app({ config: { trustProxyHops: 1 } })
    const from = async (address: string) => (await a.get('/api/v1/auth/sign-in', undefined, { 'x-forwarded-for': address })).headers.get('location')!
    for (let i = 0; i < STARTS_PER_IP_MINUTE; i++) expect(await from(`2001:db8:5:5:${i + 1}::1`)).toStartWith(oidc.issuer)
    expect(await from('2001:db8:5:5:ffff::1')).toEndWith('error=too_many')
    expect(await from('2001:db8:5:6::1')).toStartWith(oidc.issuer)
  })

  test('a loginHint of 321 characters answers 400 validation_failed; a returnTo of 2,049 characters lands on /', async () => {
    const a = app()
    const hint = `${'h'.repeat(321 - '@acme.test'.length)}@acme.test`
    expect(hint.length).toBe(321)
    const res = await a.get(`/api/v1/auth/sign-in?loginHint=${hint}`)
    expect(res.status).toBe(400)
    expect(await errorCode(res)).toBe('validation_failed')
    const long = `/${'r'.repeat(2048)}`
    const started = await startAndAuthorize(a, person('long'), { returnTo: long })
    const done = await callback(started.callbackUrl, started.binding, { fetch: a.fetch })
    expect(done.headers.get('location')).toBe('/')
    secrets.add(setCookies(done).nexgile_session!)
  })

  test('a loginHint of 320 characters works, and a provider subject over 255 characters ends at token_invalid instead of an error', async () => {
    const a = app()
    // An address the fake server takes: a 64-character local part and a 255-character domain.
    const hint = `${'k'.repeat(64)}@${'d'.repeat(250)}.test`
    expect(hint.length).toBe(320)
    const started = await startAndAuthorize(a, hint)
    // The fake server's subject is dev|<email>: 324 characters.
    const res = await callback(started.callbackUrl, started.binding, { fetch: a.fetch })
    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toBe('/sign-in?error=token_invalid')
    expect(await userRows(hint)).toEqual([])
    const short = await a.signIn(`${'k'.repeat(64)}@${'d'.repeat(170)}.test`)
    expect(short.userId).toBeTruthy()
  })

  test('behind one proxy, the session list shows the /24 prefix of X-Forwarded-For and never the address; long provider and browser values are cut', async () => {
    const a = app({ config: { trustProxyHops: 1 } })
    const email = person('proxied')
    oidc.tamperIdTokens((c) => ({ ...c, name: 'N'.repeat(5000) }))
    let s: SignedIn
    try {
      s = await a.signIn(email, { headers: { 'x-forwarded-for': '203.0.113.7', 'user-agent': `UA-${'u'.repeat(700)}` } })
    } finally {
      oidc.tamperIdTokens(null)
    }
    const res = await a.get('/api/v1/me/sessions', s.cookie, { 'x-forwarded-for': '203.0.113.7' })
    const text = await res.text()
    expect(res.status).toBe(200)
    expect(text).toContain('"ipPrefix":"203.0.113.0/24"')
    expect(text).not.toContain('203.0.113.7')
    const body = JSON.parse(text) as { items: Array<{ id: string; current: boolean; userAgent: string; ipPrefix: string }> }
    expect(body.items).toEqual([expect.objectContaining({ id: s.sessionId, current: true, ipPrefix: '203.0.113.0/24' })])
    expect(body.items[0]!.userAgent.length).toBe(512)
    const [user] = await userRows(email)
    expect(user!.display_name!.length).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    // An IPv6 client shows its /48.
    const v6 = await a.signIn(person('v6'), { headers: { 'x-forwarded-for': '2001:db8:abcd:12::7' } })
    const list = (await (await a.get('/api/v1/me/sessions', v6.cookie)).json()) as typeof body
    expect(list.items[0]!.ipPrefix).toBe('2001:db8:abcd::/48')
  })
})

describe('sessions', () => {
  test('signed out: no cookie gives 401 unauthenticated; a random cookie gives 401 and a Set-Cookie that clears it', async () => {
    const a = app()
    const none = await a.get('/api/v1/me')
    expect(none.status).toBe(401)
    expect(await errorCode(none)).toBe('unauthenticated')
    expect(none.headers.get('set-cookie')).toBeNull()
    const random = await a.get('/api/v1/me', `nexgile_session=${'Z'.repeat(43)}`)
    expect(random.status).toBe(401)
    expect(random.headers.get('set-cookie')).toBe('nexgile_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax')
  })

  test('a session cookie planted before sign-in is not the cookie after it, and the planted value gives 401', async () => {
    const a = app()
    const planted = 'P'.repeat(43)
    const victim = await a.signIn(person('victim'), { cookies: { nexgile_session: planted } })
    expect(victim.token).not.toBe(planted)
    expect((await a.get('/api/v1/me', `nexgile_session=${planted}`)).status).toBe(401)
    // An attacker's own valid session planted in the victim's browser is ended by the victim's sign-in.
    const attacker = await a.signIn(person('attacker'))
    const victim2 = await a.signIn(person('victim2'), { cookies: { nexgile_session: attacker.token } })
    expect(victim2.token).not.toBe(attacker.token)
    expect((await a.get('/api/v1/me', attacker.cookie)).status).toBe(401)
    expect((await sessionsOf(attacker.userId))[0]).toMatchObject({ revoked_reason: 'replaced' })
    expect((await me(BASE, victim2.cookie, { fetch: a.fetch })).body.user.id).toBe(victim2.userId)
  })

  test('after POST /api/v1/auth/sign-out the old cookie gives 401 on the very next request', async () => {
    const a = app()
    const s = await a.signIn(person('signout'))
    const without = await a.send('POST', '/api/v1/auth/sign-out', { ...s, csrfToken: '' })
    expect(without.status).toBe(403)
    const res = await a.send('POST', '/api/v1/auth/sign-out', s)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ endSessionUrl: null })
    expect(res.headers.get('set-cookie')).toBe('nexgile_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax')
    expect((await a.get('/api/v1/me', s.cookie)).status).toBe(401)
    expect((await sessionsOf(s.userId))[0]).toMatchObject({ revoked_reason: 'sign_out' })
    const audit = await auditRows({ actorId: s.userId, action: 'auth.sign_out' })
    expect(audit).toEqual([expect.objectContaining({ outcome: 'success', target_id: s.sessionId, org_id: null })])
  })

  test('a session idle for longer than PLATFORM_SESSION_IDLE_DAYS gives 401', async () => {
    const a = app()
    const s = await a.signIn(person('idle'))
    clock.now += 7 * DAY - 60_000
    expect((await a.get('/api/v1/me', s.cookie)).status).toBe(200)
    // That use moved the idle limit: 7 more days from now.
    clock.now += 7 * DAY - 60_000
    expect((await a.get('/api/v1/me', s.cookie)).status).toBe(200)
    clock.now += 7 * DAY + 1
    const res = await a.get('/api/v1/me', s.cookie)
    expect(res.status).toBe(401)
    expect(a.logs().some((l) => l.event === 'session_refused' && l.reason === 'idle_expired')).toBe(true)
  })

  test('a session older than PLATFORM_SESSION_MAX_DAYS gives 401 even if used every hour', async () => {
    const a = app()
    const s = await a.signIn(person('absolute'))
    const signedInAt = clock.now
    while (clock.now + 3_600_000 < signedInAt + 30 * DAY) {
      clock.now += 3_600_000
      const res = await a.get('/api/v1/me', s.cookie)
      if (res.status !== 200) throw new Error(`refused after ${(clock.now - signedInAt) / 3_600_000} hours`)
    }
    clock.now = signedInAt + 30 * DAY
    expect((await a.get('/api/v1/me', s.cookie)).status).toBe(401)
    expect(a.logs().some((l) => l.event === 'session_refused' && l.reason === 'expired')).toBe(true)
  }, 30_000) // 720 requests take about 4 s on their own, close to bun's 5 s default when the whole suite runs

  test('revoke-others leaves exactly one active session; deleting another person’s session gives 404', async () => {
    const a = app()
    const email = person('multi')
    const s1 = await a.signIn(email)
    const s2 = await a.signIn(email)
    const s3 = await a.signIn(email)
    const bob = await a.signIn(person('bob'))
    const list = (await (await a.get('/api/v1/me/sessions', s1.cookie)).json()) as { items: Array<{ id: string; current: boolean }> }
    expect(list.items.length).toBe(3)
    expect(list.items.filter((i) => i.current).map((i) => i.id)).toEqual([s1.sessionId])

    expect((await a.send('DELETE', `/api/v1/me/sessions/${bob.sessionId}`, s1)).status).toBe(404)
    expect((await a.send('DELETE', `/api/v1/me/sessions/${crypto.randomUUID()}`, s1)).status).toBe(404)
    expect((await a.send('DELETE', '/api/v1/me/sessions/not-a-uuid', s1)).status).toBe(400)
    expect((await a.get('/api/v1/me', bob.cookie)).status).toBe(200)

    const del = await a.send('DELETE', `/api/v1/me/sessions/${s3.sessionId}`, s1)
    expect(del.status).toBe(204)
    expect((await a.get('/api/v1/me', s3.cookie)).status).toBe(401)
    // Deleting an already revoked session of one's own is fine.
    expect((await a.send('DELETE', `/api/v1/me/sessions/${s3.sessionId}`, s1)).status).toBe(204)

    const others = await a.send('POST', '/api/v1/me/sessions/revoke-others', s1)
    expect(others.status).toBe(200)
    expect(await others.json()).toEqual({ revoked: 1 })
    const after = (await (await a.get('/api/v1/me/sessions', s1.cookie)).json()) as typeof list
    expect(after.items.map((i) => i.id)).toEqual([s1.sessionId])
    expect((await a.get('/api/v1/me', s2.cookie)).status).toBe(401)
    expect(await (await a.send('POST', '/api/v1/me/sessions/revoke-others', s1)).json()).toEqual({ revoked: 0 })
    const revoked = await auditRows({ actorId: s1.userId, action: 'auth.session.revoked' })
    expect(revoked.map((r) => [r.target_id, r.details.reason])).toEqual([
      [s3.sessionId, 'user'],
      [s2.sessionId, 'others'],
    ])

    // Deleting the current session signs this browser out.
    const self = await a.send('DELETE', `/api/v1/me/sessions/${s1.sessionId}`, s1)
    expect(self.status).toBe(204)
    expect(self.headers.get('set-cookie')).toBe('nexgile_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax')
    expect((await a.get('/api/v1/me', s1.cookie)).status).toBe(401)
  })

  test('a POST with a valid session cookie and no X-CSRF-Token gives 403 csrf_invalid; with the token of GET /api/v1/me it succeeds', async () => {
    const a = app()
    const s = await a.signIn(person('csrf'))
    const res = await a.fetch(`${BASE}/api/v1/me/sessions/revoke-others`, { method: 'POST', headers: { cookie: s.cookie, origin: a.origin } })
    expect(res.status).toBe(403)
    expect(await errorCode(res)).toBe('csrf_invalid')
    const token = (await me(BASE, s.cookie, { fetch: a.fetch })).body.csrfToken
    expect(token).toBe(s.csrfToken)
    const ok = await a.fetch(`${BASE}/api/v1/me/sessions/revoke-others`, { method: 'POST', headers: { cookie: s.cookie, origin: a.origin, 'x-csrf-token': token } })
    expect(ok.status).toBe(200)
    // The same call without the Origin header is refused too.
    const noOrigin = await a.fetch(`${BASE}/api/v1/me/sessions/revoke-others`, { method: 'POST', headers: { cookie: s.cookie, 'x-csrf-token': token } })
    expect(noOrigin.status).toBe(403)
    expect(await errorCode(noOrigin)).toBe('csrf_invalid')
  })
})

describe('people', () => {
  test('a second identity whose email equals an existing user’s email gets account_exists and no new user row', async () => {
    const a = app()
    const email = person('taken')
    const first = await a.signIn(email)
    for (const variant of [email, email.toUpperCase()]) {
      oidc.tamperIdTokens((c) => ({ ...c, sub: `other|${variant}`, email: variant }))
      try {
        const started = await startAndAuthorize(a, email)
        const res = await callback(started.callbackUrl, started.binding, { fetch: a.fetch })
        expect(res.headers.get('location')).toBe('/sign-in?error=account_exists')
      } finally {
        oidc.tamperIdTokens(null)
      }
    }
    expect((await t.admin`select count(*)::int as n from users where primary_email = ${email}`)[0].n).toBe(1)
    expect((await t.admin`select count(*)::int as n from user_identities where subject like 'other|%' and lower(email) = lower(${email})`)[0].n).toBe(0)
    expect(await failedReasons(a.ip)).toEqual(['account_exists', 'account_exists'])
    // The first person still signs in.
    expect((await a.signIn(email)).userId).toBe(first.userId)
  })

  test('after disableUser(bob) his old cookies give 401, one session_revoked notification arrives per open session, and his sign-in ends at user_disabled', async () => {
    const a = app()
    const email = person('disabled')
    const b1 = await a.signIn(email)
    const b2 = await a.signIn(email)
    const received: Array<{ session_id: string; user_id: string; reason: string }> = []
    const sub = await t.db.listen(SESSION_REVOKED_CHANNEL, (payload) => received.push(JSON.parse(payload)))
    try {
      const ended = await disableUser(a.deps, b1.userId, 'abuse report 42')
      expect(ended).toBe(2)
      const deadline = Date.now() + 5000
      while (received.filter((r) => r.user_id === b1.userId).length < 2 && Date.now() < deadline) await Bun.sleep(25)
    } finally {
      await sub.unlisten()
    }
    const mine = received.filter((r) => r.user_id === b1.userId)
    expect(mine.map((r) => r.session_id).sort()).toEqual([b1.sessionId, b2.sessionId].sort())
    expect(mine.every((r) => r.reason === 'user_disabled')).toBe(true)
    expect((await a.get('/api/v1/me', b1.cookie)).status).toBe(401)
    expect((await a.get('/api/v1/me', b2.cookie)).status).toBe(401)
    expect((await sessionsOf(b1.userId)).every((s) => s.revoked_reason === 'user_disabled')).toBe(true)
    expect(await disableUser(a.deps, b1.userId, 'again')).toBe(0)

    const started = await startAndAuthorize(a, email)
    const res = await callback(started.callbackUrl, started.binding, { fetch: a.fetch })
    expect(res.headers.get('location')).toBe('/sign-in?error=user_disabled')
    expect(await failedReasons(a.ip)).toEqual(['user_disabled'])
    const disabledAudit = await auditRows({ action: 'user.disabled' })
    expect(disabledAudit.filter((r) => r.target_id === b1.userId).map((r) => r.details.reason)).toEqual(['abuse report 42', 'again'])
  })

  test('with PLATFORM_SIGNIN_ALLOWED_EMAIL_DOMAINS=acme.test, x@globex.test and an unverified x@acme.test end at domain_not_allowed and create no user', async () => {
    const a = app({ identity: { allowedEmailDomains: ['acme.test'] } })
    const globex = `x-${Date.now().toString(36)}@globex.test`
    const s1 = await startAndAuthorize(a, globex)
    expect((await callback(s1.callbackUrl, s1.binding, { fetch: a.fetch })).headers.get('location')).toBe('/sign-in?error=domain_not_allowed')
    expect(await userRows(globex)).toEqual([])

    const unverified = person('unverified')
    oidc.tamperIdTokens((c) => ({ ...c, email_verified: false }))
    try {
      const s2 = await startAndAuthorize(a, unverified)
      expect((await callback(s2.callbackUrl, s2.binding, { fetch: a.fetch })).headers.get('location')).toBe('/sign-in?error=domain_not_allowed')
    } finally {
      oidc.tamperIdTokens(null)
    }
    expect(await userRows(unverified)).toEqual([])
    expect(await failedReasons(a.ip)).toEqual(['domain_not_allowed', 'domain_not_allowed'])
    // A verified acme.test person signs in.
    expect((await a.signIn(person('allowed'))).userId).toBeTruthy()
  })

  test(`OPS-13: ${ACCOUNTS_PER_IP_HOUR} new accounts from one address in an hour; the next first sign-in ends at signup_limited, existing accounts still sign in`, async () => {
    const a = app()
    const first = person('many')
    secrets.add((await a.signIn(first)).token)
    for (let i = 1; i < ACCOUNTS_PER_IP_HOUR; i++) secrets.add((await a.signIn(person(`many-${i}`))).token)
    const eleventh = person('eleventh')
    const started = await startAndAuthorize(a, eleventh)
    expect((await callback(started.callbackUrl, started.binding, { fetch: a.fetch })).headers.get('location')).toBe('/sign-in?error=signup_limited')
    expect(await userRows(eleventh)).toEqual([])
    expect(await failedReasons(a.ip)).toEqual(['signup_limited'])
    expect(a.logs().some((l) => l.event === 'rate_limited' && l.reason === 'auth.accounts')).toBe(true)
    // Someone who already has an account signs in from the same address; another address makes a new one
    const again = await a.signIn(first)
    secrets.add(again.token)
    expect((await userRows(first))[0]?.id).toBe(again.userId)
    const elsewhere = await signIn(BASE, person('elsewhere'), { fetch: testAppFetch(a, nextIp()) })
    secrets.add(elsewhere.token)
    // Not a failure that locks the address out; two hours on, it makes accounts again
    clock.now += 2 * 3_600_000
    const later = await a.signIn(eleventh)
    secrets.add(later.token)
    expect((await userRows(eleventh))[0]?.id).toBe(later.userId)
  })

  test('inside Db.withUser(A) a select on user_sessions returns none of B’s sessions', async () => {
    const a = app()
    const alice = await a.signIn(person('rls-a'))
    const bob = await a.signIn(person('rls-b'))
    const seen = (await t.db.withUser(alice.userId, (tx) => tx.sql<{ id: string; user_id: string }>`select id, user_id from user_sessions`)) as Array<{ id: string; user_id: string }>
    expect(seen.length).toBeGreaterThan(0)
    expect(seen.every((r) => r.user_id === alice.userId)).toBe(true)
    expect(seen.some((r) => r.id === bob.sessionId)).toBe(false)
    const users = (await t.db.withUser(alice.userId, (tx) => tx.sql<{ id: string }>`select id from users`)) as Array<{ id: string }>
    expect(users.map((u) => u.id)).toEqual([alice.userId])
    const identities = (await t.db.withUser(alice.userId, (tx) => tx.sql<{ user_id: string }>`select user_id from user_identities`)) as Array<{ user_id: string }>
    expect(identities.every((r) => r.user_id === alice.userId)).toBe(true)
    // The request role has no privilege at all on sign_in_attempts.
    for (const privilege of ['SELECT', 'INSERT', 'UPDATE', 'DELETE']) {
      const [row] = await t.admin`select has_table_privilege('nexgile_app', 'public.sign_in_attempts', ${privilege}) as ok`
      expect(row.ok).toBe(false)
    }
  })
})

describe('jobs and metrics', () => {
  test('identity.cleanup deletes attempts older than a day and sessions revoked or expired more than 30 days ago, and keeps one revoked 29 days ago', async () => {
    const a = app()
    const s = await a.signIn(person('cleanup'))
    const now = clock.now
    const at = (ms: number) => new Date(now - ms)
    const insertSession = async (label: string, revokedAgo: number | null, expiredAgo: number | null) => {
      const id = Bun.randomUUIDv7()
      const random = crypto.getRandomValues(new Uint8Array(32))
      const absolute = expiredAgo === null ? new Date(now + DAY) : at(expiredAgo)
      await t.admin`
        insert into user_sessions (id, user_id, token_hash, csrf_token_hash, created_at, last_seen_at, idle_expires_at, absolute_expires_at, revoked_at, revoked_reason, authenticated_at)
        values (${id}, ${s.userId}, ${random}, ${random}, ${at(40 * DAY)}, ${at(35 * DAY)}, ${absolute}, ${absolute},
          ${revokedAgo === null ? null : at(revokedAgo)}, ${revokedAgo === null ? null : 'user'}, ${at(40 * DAY)})`
      return { label, id }
    }
    const old = await insertSession('revoked 31 days ago', 31 * DAY, null)
    const recent = await insertSession('revoked 29 days ago', 29 * DAY, null)
    const expired = await insertSession('expired 31 days ago', null, 31 * DAY)
    const expiredRecently = await insertSession('expired 10 days ago', null, 10 * DAY)
    const oldAttempt = Bun.randomUUIDv7()
    const newAttempt = Bun.randomUUIDv7()
    for (const [id, ago] of [
      [oldAttempt, DAY + 60_000],
      [newAttempt, DAY - 60_000],
    ] as const) {
      const hash = crypto.getRandomValues(new Uint8Array(32))
      await t.admin`
        insert into sign_in_attempts (id, state_hash, browser_binding_hash, nonce, code_verifier, return_to, created_at, expires_at)
        values (${id}, ${hash}, ${hash}, 'n', ${'v'.repeat(43)}, '/', ${at(ago)}, ${at(ago - 600_000)})`
    }

    const registry = new JobRegistry()
    registerPlatformJobs(registry)
    const { logger, entries } = createCapturingLogger({ env: 'test', version: 'test' })
    await registry.get('identity.cleanup')!.handler({}, { db: t.db, now: () => new Date(now), log: logger } as unknown as JobContext)
    const left = new Set(((await t.admin`select id from user_sessions where user_id = ${s.userId}`) as Array<{ id: string }>).map((r) => r.id))
    expect(left.has(old.id)).toBe(false)
    expect(left.has(expired.id)).toBe(false)
    expect(left.has(recent.id)).toBe(true)
    expect(left.has(expiredRecently.id)).toBe(true)
    expect(left.has(s.sessionId)).toBe(true)
    const attempts = new Set(((await t.admin`select id from sign_in_attempts where id in (${oldAttempt}, ${newAttempt})`) as Array<{ id: string }>).map((r) => r.id))
    expect([...attempts]).toEqual([newAttempt])
    const line = entries().find((l) => l.event === 'identity_cleanup')!
    expect(Number(line.sessions_deleted)).toBeGreaterThanOrEqual(2)
    expect(Number(line.sign_in_attempts_deleted)).toBeGreaterThanOrEqual(1)
    expect(registry.get('identity.cleanup')!.schedule).toEqual({ everySeconds: 86_400 })
  })

  test('auth_sessions_active counts active sessions only', async () => {
    const a = app()
    const store = new IdentityStore(t.db, a.config.identity, () => clock.now)
    const before = await store.countActiveSessions()
    const s = await a.signIn(person('gauge'))
    expect(await store.countActiveSessions()).toBe(before + 1)
    await a.send('POST', '/api/v1/auth/sign-out', s)
    expect(await store.countActiveSessions()).toBe(before)
    const lifecycle = new Lifecycle()
    const sampler = startActiveSessionSampler({ store, metrics: a.deps.metrics, lifecycle, logger: a.deps.logger, intervalMs: 60_000 })
    await sampler.sample()
    expect(a.deps.metrics.registry.render()).toContain(`auth_sessions_active ${before}`)
    expect(lifecycle.hookNames).toContain('auth_sessions_active sampler')
    sampler.stop()
  })

  test('the sign-in callback p95 over 100 sign-ins, without the provider’s time, is under 500 ms', async () => {
    const a = app()
    // Ten addresses, each within OPS-13's 10 new accounts an hour
    const fetches = Array.from({ length: 10 }, () => testAppFetch(a, nextIp()))
    for (let i = 0; i < 100; i++) {
      // 15 sign-ins a minute on the fake clock, under the 20 a minute of one address.
      clock.now += 4000
      secrets.add((await signIn(BASE, person('perf'), { fetch: fetches[Math.floor(i / 10)]! })).token)
    }
    const own = a
      .logs()
      .filter((l) => l.event === 'auth_sign_in' && l.outcome === 'succeeded')
      .map((l) => Number(l.duration_ms))
      .sort((x, y) => x - y)
    expect(own.length).toBe(100)
    const p95 = own[Math.ceil(0.95 * own.length) - 1]!
    const provider = a
      .logs()
      .filter((l) => l.event === 'auth_sign_in' && l.outcome === 'succeeded')
      .map((l) => Number(l.provider_ms))
      .sort((x, y) => x - y)
    console.log(`[identity] callback p95 ${p95.toFixed(1)} ms without the provider (provider p95 ${provider[94]!.toFixed(1)} ms), 100 sign-ins`)
    expect(p95).toBeLessThan(500)
    expect(a.deps.metrics.registry.render()).toContain('auth_callback_duration_seconds_count 100')
  })
})

describe('logs', () => {
  test('the log of the whole run holds none of the cookies, CSRF tokens, codes, states, verifiers, ID tokens or email addresses it created', async () => {
    // The PKCE verifiers and nonces of every attempt of the run.
    for (const r of (await t.admin`select code_verifier, nonce from sign_in_attempts`) as Array<{ code_verifier: string; nonce: string }>) {
      secrets.add(r.code_verifier)
      secrets.add(r.nonce)
    }
    const values = [...secrets].filter((v) => v.length >= 16)
    expect(values.length).toBeGreaterThan(500)
    const text = allLines.flat().join('\n')
    expect(text.length).toBeGreaterThan(10_000)
    const found = values.filter((v) => text.includes(v))
    expect(found).toEqual([])
    // Nor any email address of the run (sign-in start carries one as `loginHint` in its query string).
    const emails = (await t.admin`select primary_email as e from users where primary_email is not null union select email from user_identities where email is not null`) as Array<{ e: string }>
    expect(emails.length).toBeGreaterThan(50)
    const lower = text.toLowerCase()
    expect(emails.map((r) => r.e).filter((e) => lower.includes(e.toLowerCase()))).toEqual([])
    // every value of the run is looked for in megabytes of log
  }, 60_000)
})
