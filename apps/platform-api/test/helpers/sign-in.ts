/**
 * Sign a person in the way a browser does (PLT-03 step 15), for every integration test that needs signed-in people:
 *
 *   const alice = await signIn(baseUrl, 'alice@acme.test')
 *   await fetch(`${baseUrl}/api/v1/me/sessions/revoke-others`, { method: 'POST', headers: authHeaders(alice, baseUrl) })
 *
 * The test starts a fake OIDC server with `users` (packages/server-core/src/account/__tests__/fake-oidc-server.ts,
 * as `scripts/dev-oidc.ts` does) and points `PLATFORM_OIDC_ISSUER` at it. `signIn` follows the same steps as the
 * browser, with `loginHint` so the fake server signs the person in without its page:
 *   1. `GET /api/v1/auth/sign-in?loginHint=<email>` answers 302 to the provider and sets the binding cookie;
 *   2. the provider answers 302 back to `<PLATFORM_PUBLIC_URL>/api/v1/auth/callback?code&state`, which is sent to
 *      `baseUrl` instead (the test server may listen elsewhere than PLATFORM_PUBLIC_URL);
 *   3. the callback answers 302 to `returnTo` and sets the session cookie;
 *   4. `GET /api/v1/me` gives the CSRF token and the user id (after accepting the legal documents when it answers 403
 *      `legal_not_accepted`, OPS-14: `acceptLegalDocuments`).
 * The steps are exported one by one for tests of the sign-in itself (identity.integration.ts).
 */
import type { TestApp } from './test-app.ts'

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>

export interface SignedIn {
  /** The `Cookie` header value: `<session cookie name>=<token>`. */
  cookie: string
  /** The session token alone. */
  token: string
  csrfToken: string
  userId: string
  sessionId: string
}

export interface SignInOptions {
  /** Default: the global fetch (a real listener). `testAppFetch(app)` sends requests to an in-process app. */
  fetch?: FetchLike
  returnTo?: string
  prompt?: 'login' | 'select_account'
  /** Cookies the browser already has (for example an older session cookie), sent with each platform-api request. */
  cookies?: Record<string, string>
  /** Headers sent with each platform-api request (User-Agent, X-Forwarded-For). */
  headers?: Record<string, string>
  /**
   * OPS-14: when `GET /api/v1/me` answers 403 `legal_not_accepted` (an app with the real legal gate, as main.ts has),
   * accept what it asks for through the acceptance screen's routes and ask again. Default true; false leaves the
   * person as they are, and `signIn` then throws.
   */
  acceptLegal?: boolean
}

/** The `name=value` pairs of the `Set-Cookie` headers of a response (an empty value means the cookie is cleared). */
export function setCookies(res: Response): Record<string, string> {
  const out: Record<string, string> = {}
  for (const header of res.headers.getSetCookie()) {
    const pair = header.split(';')[0]!
    const eq = pair.indexOf('=')
    out[pair.slice(0, eq).trim()] = pair.slice(eq + 1).trim()
  }
  return out
}

export function cookieHeader(cookies: Record<string, string>): string {
  return Object.entries(cookies)
    .filter(([, v]) => v !== '')
    .map(([k, v]) => `${k}=${v}`)
    .join('; ')
}

/** Requests to `http://localhost:8080/...` go to the in-process public app (with an optional socket address). */
export function testAppFetch(app: Pick<TestApp, 'request'>, socketIp?: string): FetchLike {
  return (url, init = {}) => {
    const u = new URL(url)
    return app.request(`${u.pathname}${u.search}`, { ...init, ...(socketIp ? { socketIp } : {}) })
  }
}

export interface StartedSignIn {
  /** The provider's authorize URL. */
  authorizeUrl: string
  /** The binding cookie set by the sign-in start, as `{ name: value }`. */
  binding: Record<string, string>
  state: string
  response: Response
}

/** Step 1: `GET /api/v1/auth/sign-in`. */
export async function startSignIn(
  baseUrl: string,
  query: { loginHint?: string; returnTo?: string; prompt?: string },
  options: Pick<SignInOptions, 'fetch' | 'cookies'> & { headers?: Record<string, string> } = {},
): Promise<StartedSignIn> {
  const doFetch = options.fetch ?? fetch
  const url = new URL(`${baseUrl}/api/v1/auth/sign-in`)
  for (const [k, v] of Object.entries(query)) if (v !== undefined) url.searchParams.set(k, v)
  const response = await doFetch(url.toString(), { redirect: 'manual', headers: { ...(options.cookies ? { cookie: cookieHeader(options.cookies) } : {}), ...options.headers } })
  const location = response.headers.get('location')
  if (response.status !== 302 || !location) throw new Error(`sign-in start answered ${response.status} ${location ?? ''}`)
  const binding = Object.fromEntries(Object.entries(setCookies(response)).filter(([k]) => k.endsWith('nexgile_signin')))
  const state = new URL(location, baseUrl).searchParams.get('state') ?? ''
  return { authorizeUrl: location, binding, state, response }
}

/** Step 2: the provider's authorize URL (with `login_hint` the fake server answers at once); the callback URL on `baseUrl`. */
export async function authorize(authorizeUrl: string, baseUrl: string): Promise<string> {
  const res = await fetch(authorizeUrl, { redirect: 'manual' })
  const location = res.headers.get('location')
  if (res.status !== 302 || !location) throw new Error(`the provider answered ${res.status} (is loginHint set?)`)
  const back = new URL(location)
  return `${baseUrl}${back.pathname}${back.search}`
}

/** Step 3: the callback, with the given cookies. */
export async function callback(callbackUrl: string, cookies: Record<string, string>, options: Pick<SignInOptions, 'fetch'> & { headers?: Record<string, string> } = {}): Promise<Response> {
  const doFetch = options.fetch ?? fetch
  const cookie = cookieHeader(cookies)
  return doFetch(callbackUrl, { redirect: 'manual', headers: { ...(cookie ? { cookie } : {}), ...options.headers } })
}

/** Step 4: `GET /api/v1/me` with a session cookie. */
export async function me(baseUrl: string, cookie: string, options: Pick<SignInOptions, 'fetch' | 'headers'> = {}): Promise<{ status: number; body: MeBody }> {
  const res = await (options.fetch ?? fetch)(`${baseUrl}/api/v1/me`, { headers: { ...options.headers, cookie } })
  return { status: res.status, body: (await res.json()) as MeBody }
}

export interface MeBody {
  user: { id: string; email: string | null; emailVerified: boolean; displayName: string | null }
  csrfToken: string
  session: { id: string; createdAt: string; expiresAt: string }
  memberships: Array<{ orgId: string; slug: string; name: string; role: string }>
  currentOrgId: string | null
  error?: { code: string }
}

/** Sign `email` in through the fake OIDC server and return the session. */
export async function signIn(baseUrl: string, email: string, options: SignInOptions = {}): Promise<SignedIn> {
  const started = await startSignIn(baseUrl, { loginHint: email, returnTo: options.returnTo ?? '/', prompt: options.prompt }, options)
  const callbackUrl = await authorize(started.authorizeUrl, baseUrl)
  const res = await callback(callbackUrl, { ...options.cookies, ...started.binding }, options)
  const location = res.headers.get('location') ?? ''
  if (res.status !== 302 || location.startsWith('/sign-in?error=')) throw new Error(`sign-in of ${email} failed: ${res.status} ${location}`)
  const session = Object.entries(setCookies(res)).find(([k, v]) => k.endsWith('nexgile_session') && v !== '')
  if (!session) throw new Error(`sign-in of ${email} set no session cookie`)
  const cookie = `${session[0]}=${session[1]}`
  let who = await me(baseUrl, cookie, options)
  if (who.status === 403 && who.body.error?.code === 'legal_not_accepted' && options.acceptLegal !== false) {
    await acceptLegalDocuments(baseUrl, cookie, options)
    who = await me(baseUrl, cookie, options)
  }
  if (who.status !== 200) throw new Error(`GET /api/v1/me after sign-in answered ${who.status}`)
  return { cookie, token: session[1], csrfToken: who.body.csrfToken, userId: who.body.user.id, sessionId: who.body.session.id }
}

/**
 * OPS-14: accepts what `GET /api/v1/legal/required` asks the person to (the acceptance screen's two calls); answers
 * what it accepted (nothing when the person was up to date). The POST is a same-origin request (`Sec-Fetch-Site`, as
 * the web app's page sends it), since the allowed Origin of a spawned process is not `baseUrl`'s; an `origin` in
 * `options.headers` is sent instead, and checked against PLATFORM_ALLOWED_ORIGINS.
 */
export async function acceptLegalDocuments(baseUrl: string, cookie: string, options: Pick<SignInOptions, 'fetch' | 'headers'> = {}): Promise<Array<{ document: string; version: string }>> {
  const doFetch = options.fetch ?? fetch
  const res = await doFetch(`${baseUrl}/api/v1/legal/required`, { headers: { ...options.headers, cookie } })
  if (res.status !== 200) throw new Error(`GET /api/v1/legal/required answered ${res.status}`)
  const required = (await res.json()) as { required: Array<{ document: string; version: string }>; csrfToken: string }
  if (required.required.length === 0) return []
  const items = required.required.map(({ document, version }) => ({ document, version }))
  const accept = await doFetch(`${baseUrl}/api/v1/legal/accept`, {
    method: 'POST',
    headers: { 'sec-fetch-site': 'same-origin', ...options.headers, cookie, 'x-csrf-token': required.csrfToken, 'content-type': 'application/json' },
    body: JSON.stringify(items),
  })
  if (accept.status !== 200) throw new Error(`POST /api/v1/legal/accept answered ${accept.status}: ${await accept.text()}`)
  return items
}

/** The headers of an unsafe request of a signed-in person: cookie, Origin and X-CSRF-Token. */
export function authHeaders(person: Pick<SignedIn, 'cookie' | 'csrfToken'>, origin: string): Record<string, string> {
  return { cookie: person.cookie, origin, 'x-csrf-token': person.csrfToken }
}
