/**
 * What the made-up sign-ins share (BAS-3, #1982): codes, tokens with an end, PKCE, signed tokens (JWT), and the page on
 * which a made-up person agrees. The shapes of errors differ from vendor to vendor, so each service writes its own.
 *
 * `SIGN_IN_HOST` is a sign-in of no vendor: OAuth 2.1 as the documents of the protocol say it, for connections "sign in with
 * OAuth" and for the A2A agents.
 */
import { createHash, createPublicKey, generateKeyPairSync, randomBytes, sign, verify, type KeyObject } from 'node:crypto'
import { BadCommand, basicOf, bearerOf, formOf, isRecord, onlyFields, personOf, PEOPLE, uuidOf, type Answer, type AppCall, type AppService, type Around, type Person } from './core.ts'

// ── Signed tokens ───────────────────────────────────────────────────────────────────────────────────────────────────

export interface SigningKey { kid: string; privateKey: KeyObject; publicKey: KeyObject }
export const makeKey = (): SigningKey => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const der = publicKey.export({ type: 'spki', format: 'der' })
  return { kid: createHash('sha256').update(der).digest('base64url').slice(0, 27), privateKey, publicKey }
}
let made: { right: SigningKey; wrong: SigningKey } | null = null
/** The key of this process with which the made-up services sign, and one that nobody published. Made when somebody first needs them. */
export const keys = (): { right: SigningKey; wrong: SigningKey } => (made ??= { right: makeKey(), wrong: makeKey() })

/** The public key as a sign-in service publishes it. */
export function jwkOf(key: SigningKey, more: Record<string, unknown> = {}): Record<string, unknown> {
  const { n, e } = key.publicKey.export({ format: 'jwk' }) as { n: string; e: string }
  return { kty: 'RSA', use: 'sig', kid: key.kid, x5t: key.kid, n, e, ...more }
}

const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
/** `as`: the key id that the token names, when it is not the one of the key that signed it. */
export function jwtOf(key: SigningKey, claims: Record<string, unknown>, as: string = key.kid): string {
  const text = `${part({ typ: 'JWT', alg: 'RS256', x5t: as, kid: as })}.${part(claims)}`
  return `${text}.${sign('sha256', Buffer.from(text), key.privateKey).toString('base64url')}`
}

/** The header and the claims of a token, without a look at its signature; null for a text that is none. */
export function readJwt(token: string): { header: Record<string, unknown>; claims: Record<string, unknown>; signed: string; signature: Buffer } | null {
  const [head, body, signature, ...rest] = token.split('.')
  if (!head || !body || !signature || rest.length > 0) return null
  try {
    const [header, claims] = [head, body].map(text => JSON.parse(Buffer.from(text, 'base64url').toString('utf8')) as unknown)
    return isRecord(header) && isRecord(claims) ? { header, claims, signed: `${head}.${body}`, signature: Buffer.from(signature, 'base64url') } : null
  } catch {
    return null
  }
}
/** RS256 or PS256, as Entra ID and Google take a statement of an app. */
export function signedBy(jwt: NonNullable<ReturnType<typeof readJwt>>, publicKey: KeyObject | string): boolean {
  const key = typeof publicKey === 'string' ? createPublicKey(publicKey) : publicKey
  if (jwt.header.alg === 'RS256') return verify('sha256', Buffer.from(jwt.signed), key, jwt.signature)
  if (jwt.header.alg === 'PS256') return verify('sha256', Buffer.from(jwt.signed), { key, padding: 6, saltLength: 32 }, jwt.signature)
  return false
}

// ── Codes and tokens ────────────────────────────────────────────────────────────────────────────────────────────────

/** For whom a token is, and what it may do. */
export interface Grant {
  id: string
  clientId: string
  /** Null: the app in its own name. */
  person: Person | null
  scopes: readonly string[]
  /** What the token is for, such as `https://graph.microsoft.com`. */
  audience: string
  /** How the app proved itself, where a service asks for a certificate. */
  proof?: 'secret' | 'certificate' | 'none'
  tenant?: string
  ended: boolean
}
interface Code { grant: Grant; redirectUri: string; challenge: string | null; until: number; used: boolean }
export interface Token { grant: Grant; until: number; ended: boolean }

const random = (prefix: string, bytes = 24) => `${prefix}${randomBytes(bytes).toString('base64url')}`

/** RFC 7636: 43 to 128 characters, and its SHA-256 is the challenge. */
export const verifierHolds = (challenge: string, verifier: string | undefined): boolean => /^[A-Za-z0-9\-._~]{43,128}$/.test(verifier ?? '') && createHash('sha256').update(verifier!).digest('base64url') === challenge

export class Grants {
  readonly codes = new Map<string, Code>()
  readonly access = new Map<string, Token>()
  readonly refresh = new Map<string, Token & { replaced: boolean }>()

  constructor(private readonly now: () => Date) {}

  grant(of: Omit<Grant, 'id' | 'ended'>): Grant {
    return { ...of, id: random('g-', 9), ended: false }
  }

  code(prefix: string, grant: Grant, at: { redirectUri: string; challenge: string | null; seconds: number }): string {
    const code = random(prefix)
    this.codes.set(code, { grant, redirectUri: at.redirectUri, challenge: at.challenge, until: this.now().getTime() + at.seconds * 1000, used: false })
    return code
  }

  /** The grant of a code, once; or why there is none. A code that is used again ends what was given for it (RFC 6749, 4.1.2), if the vendor does not say otherwise. */
  redeem(code: string, at: { clientId: string; redirectUri: string; verifier?: string | undefined; stays?: boolean }): Grant | 'unknown' | 'used' | 'expired' | 'other_client' | 'other_redirect' | 'bad_verifier' {
    const found = this.codes.get(code)
    if (!found) return 'unknown'
    if (found.grant.clientId !== at.clientId) return 'other_client'
    if (found.used) {
      if (!at.stays) found.grant.ended = true
      return 'used'
    }
    if (found.until <= this.now().getTime()) return 'expired'
    if (found.redirectUri !== at.redirectUri) return 'other_redirect'
    if (found.challenge === null ? at.verifier !== undefined : !verifierHolds(found.challenge, at.verifier)) return 'bad_verifier'
    found.used = true
    return found.grant
  }

  issue(token: string | null, grant: Grant, seconds: number): string {
    const value = token ?? random('made-up-access-')
    this.access.set(value, { grant, until: this.now().getTime() + seconds * 1000, ended: false })
    return value
  }

  issueRefresh(prefix: string, grant: Grant, seconds = 90 * 86_400): string {
    const value = random(prefix)
    this.refresh.set(value, { grant, until: this.now().getTime() + seconds * 1000, ended: false, replaced: false })
    return value
  }

  /** The live access token, or why it is refused. */
  look(token: string | null): Token | 'missing' | 'unknown' | 'expired' {
    if (token === null || token === '') return 'missing'
    const found = this.access.get(token)
    if (!found || found.grant.ended) return 'unknown'
    return found.ended || found.until <= this.now().getTime() ? 'expired' : found
  }

  /** The token ends now, as if its time had run out. */
  end(token: string | null): void {
    const found = this.access.get(token ?? '')
    if (found) found.ended = true
  }

  /** Every access token ends now; the answer is how many did. Refresh tokens stay. */
  endAll(): number {
    const live = [...this.access.values()].filter(t => !t.ended)
    for (const token of live) token.ended = true
    return live.length
  }
}

// ── The page on which a person agrees ───────────────────────────────────────────────────────────────────────────────

export const escapeHtml = (text: string) => text.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
export const html = (status: number, title: string, body: string): Answer => ({
  status,
  headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
  body: `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)}</title><style>:root{color-scheme:light dark}body{font:16px/1.5 system-ui,sans-serif;margin:2rem auto;max-width:36rem;padding:0 1rem}li{margin:.4rem 0}code{overflow-wrap:anywhere}</style></head><body>${body}</body></html>`,
})

/**
 * The page lists the made-up people as links; a link agrees, "Do not agree" refuses. It asks for no password. A test takes the
 * address with `&as=mia` and is sent back with a code, or with `&as=` and is sent back with `access_denied`.
 */
export function agreePage(call: AppCall, title: string, app: string, scopes: readonly string[], people: readonly Person[] = PEOPLE): Answer {
  const to = (as: string) => {
    const query = new URLSearchParams(call.query)
    query.set('as', as)
    return escapeHtml(`?${query}`)
  }
  return html(200, title, `<h1>${escapeHtml(title)}</h1><p><strong>${escapeHtml(app)}</strong> asks to work in your name. This is a made-up sign-in: nobody here is real, and there is no password.</p><p>It asks for: <code>${escapeHtml(scopes.join(' ') || 'nothing')}</code></p><h2>Agree as</h2><ul>${people.map(p => `<li><a href="${to(p.key)}">${escapeHtml(p.name)}</a> (${escapeHtml(p.email)})</li>`).join('')}</ul><p><a href="${to('')}">Do not agree</a></p>`)
}
export function backTo(redirectUri: string, fields: Record<string, string | null>): Answer {
  const url = new URL(redirectUri)
  for (const [key, value] of Object.entries(fields)) if (value !== null) url.searchParams.set(key, value)
  return { status: 302, headers: { location: url.href, 'cache-control': 'no-store' } }
}
/** Who agreed on the page: a person, `denied`, or null while nobody has. */
export function agreedAs(call: AppCall): Person | 'denied' | null {
  const as = call.query.get('as')
  return as === null ? null : as === '' ? 'denied' : personOf(as)
}
/** Where an app of this machine is sent back to. The real services take only what was entered for the app. */
export const isLoopback = (address: string): boolean => URL.canParse(address) && /^http:$/.test(new URL(address).protocol) && ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(address).hostname) && !address.includes('#')

/** The basic sign-in of a client: both parts are encoded as in a form (RFC 6749, 2.3.1). */
export function clientOf(call: AppCall, form: Map<string, unknown>): { id: string; secret: string | null; ways: number } {
  const basic = basicOf(call.headers.authorization)
  const text = (name: string) => (typeof form.get(name) === 'string' ? (form.get(name) as string) : null)
  const plain = (value: string) => {
    try {
      return decodeURIComponent(value.replaceAll('+', ' '))
    } catch {
      return value
    }
  }
  if (basic) return { id: plain(basic.user), secret: plain(basic.password), ways: text('client_secret') === null ? 1 : 2 }
  return { id: text('client_id') ?? '', secret: text('client_secret'), ways: 1 }
}

// ── A sign-in of no vendor ──────────────────────────────────────────────────────────────────────────────────────────

export const SIGN_IN_HOST = 'sign-in.fabrikam.test'
/** Made up: they open nothing but these services. */
export const DEV_SIGN_IN = {
  /** Proves itself with a secret, in the header or in the form. */
  confidential: { clientId: 'nexgile-runtime', clientSecret: 'made-up-sign-in-secret' },
  /** Has no secret. PKCE is asked of both. */
  public: { clientId: 'nexgile-public' },
  scopes: ['openid', 'profile', 'email', 'offline_access', 'records.read', 'records.write', 'agents.ask'],
  /** A token lasts so many seconds. */
  lasts: 3600,
} as const

const refuse = (status: number, error: string, error_description: string, headers: Record<string, string> = {}): Answer => ({ status, headers: { 'cache-control': 'no-store', ...headers }, body: { error, error_description } })

export interface SignInService extends AppService {
  readonly grants: Grants
  /** The grant of a token with one of these scopes, or the refusal of RFC 6750. */
  permits(authorization: string | undefined, scope: string): Grant | Answer
}

export function createSignIn(around: Around): SignInService {
  let grants = new Grants(around.now)
  let lasts: number = DEV_SIGN_IN.lasts
  const issuer = () => around.at(SIGN_IN_HOST)
  const known = (id: string) => (id === DEV_SIGN_IN.confidential.clientId ? 'confidential' : id === DEV_SIGN_IN.public.clientId ? 'public' : null)

  const metadata = () => ({
    issuer: issuer(), authorization_endpoint: `${issuer()}/authorize`, token_endpoint: `${issuer()}/token`, revocation_endpoint: `${issuer()}/revoke`, jwks_uri: `${issuer()}/keys`, userinfo_endpoint: `${issuer()}/userinfo`,
    scopes_supported: DEV_SIGN_IN.scopes, response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'client_credentials', 'refresh_token'], code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['client_secret_basic', 'client_secret_post', 'none'], subject_types_supported: ['public'], id_token_signing_alg_values_supported: ['RS256'], authorization_response_iss_parameter_supported: true,
  })

  const accessToken = (grant: Grant) => {
    const seconds = Math.floor(around.now().getTime() / 1000)
    return grants.issue(jwtOf(keys().right, { iss: issuer(), aud: grant.audience, sub: grant.person ? uuidOf(grant.person.email) : grant.clientId, client_id: grant.clientId, scope: grant.scopes.join(' '), iat: seconds, exp: seconds + lasts, jti: crypto.randomUUID() }), grant, lasts)
  }
  const answer = (grant: Grant, refresh: string | null): Answer => {
    const seconds = Math.floor(around.now().getTime() / 1000)
    const person = grant.person
    const idToken = person && grant.scopes.includes('openid') ? { id_token: jwtOf(keys().right, { iss: issuer(), aud: grant.clientId, sub: uuidOf(person.email), name: person.name, email: person.email, email_verified: true, iat: seconds, exp: seconds + lasts }) } : {}
    return { status: 200, headers: { 'cache-control': 'no-store' }, body: { access_token: accessToken(grant), token_type: 'Bearer', expires_in: lasts, scope: grant.scopes.join(' '), ...(refresh === null ? {} : { refresh_token: refresh }), ...idToken } }
  }

  function authorize(call: AppCall): Answer {
    const q = call.query
    const [clientId, redirectUri] = [q.get('client_id') ?? '', q.get('redirect_uri') ?? '']
    // With one of these two wrong, nobody is sent anywhere (RFC 6749, 4.1.2.1)
    if (!known(clientId)) return html(400, 'Unknown app', '<h1>Unknown app</h1><p>The client_id is not one of this sign-in.</p>')
    if (!isLoopback(redirectUri)) return html(400, 'Wrong address', '<h1>Wrong address</h1><p>The redirect_uri is not one that was entered for this app: an address of this machine without a fragment.</p>')
    const back = (fields: Record<string, string | null>) => backTo(redirectUri, { ...fields, state: q.get('state'), iss: issuer() })
    const no = (error: string, error_description: string) => back({ error, error_description })
    if (q.get('response_type') !== 'code') return no('unsupported_response_type', 'response_type is code')
    if (!q.get('code_challenge')) return no('invalid_request', 'code_challenge is missing: this sign-in asks every app for PKCE')
    if (q.get('code_challenge_method') !== 'S256' || !/^[A-Za-z0-9\-_]{43}$/.test(q.get('code_challenge')!)) return no('invalid_request', 'code_challenge_method is S256, and code_challenge the SHA-256 in base64url')
    const scopes = (q.get('scope') ?? '').split(' ').filter(s => s !== '')
    const odd = scopes.filter(s => !(DEV_SIGN_IN.scopes as readonly string[]).includes(s))
    if (odd.length > 0) return no('invalid_scope', `there is no scope ${odd.join(' ')}`)
    const as = agreedAs(call)
    if (as === null) return agreePage(call, 'Sign in at Fabrikam', clientId, scopes)
    if (as === 'denied') return no('access_denied', 'The person did not agree.')
    return back({ code: grants.code('made-up-code-', grants.grant({ clientId, person: as, scopes, audience: q.get('resource') ?? issuer() }), { redirectUri, challenge: q.get('code_challenge'), seconds: 60 }) })
  }

  async function token(call: AppCall): Promise<Answer> {
    const form = await formOf(call)
    if (!form || call.headers['content-type']?.startsWith('multipart/')) return refuse(400, 'invalid_request', 'the body is a form: application/x-www-form-urlencoded')
    const field = (name: string) => (typeof form.get(name) === 'string' ? (form.get(name) as string) : undefined)
    const client = clientOf(call, form)
    if (client.ways > 1) return refuse(400, 'invalid_request', 'the app proves itself in one way only, not in the header and in the form')
    const kind = known(client.id)
    if (kind === null || (kind === 'confidential' && client.secret !== DEV_SIGN_IN.confidential.clientSecret) || (kind === 'public' && client.secret !== null)) return refuse(401, 'invalid_client', 'the app or its secret is wrong', { 'www-authenticate': 'Basic realm="Fabrikam"' })
    switch (field('grant_type')) {
      case 'authorization_code': {
        const found = grants.redeem(field('code') ?? '', { clientId: client.id, redirectUri: field('redirect_uri') ?? '', verifier: field('code_verifier') })
        if (typeof found === 'string') return refuse(400, 'invalid_grant', { unknown: 'the code is unknown', used: 'the code was used: what was given for it ends', expired: 'the code is older than 60 seconds', other_client: 'the code is of another app', other_redirect: 'redirect_uri is not the one of the first step', bad_verifier: 'code_verifier does not fit the code_challenge' }[found])
        return answer(found, found.scopes.includes('offline_access') ? grants.issueRefresh('made-up-refresh-', found) : null)
      }
      case 'refresh_token': {
        const old = grants.refresh.get(field('refresh_token') ?? '')
        if (!old || old.grant.ended || old.grant.clientId !== client.id || old.until <= around.now().getTime()) return refuse(400, 'invalid_grant', 'the refresh token is unknown or ended')
        if (old.replaced) {
          // Somebody uses it a second time: one of the two is not the app (OAuth 2.1, 4.3.1)
          old.grant.ended = true
          return refuse(400, 'invalid_grant', 'the refresh token was used before: everything that was given for this sign-in ends')
        }
        const asked = field('scope')?.split(' ').filter(s => s !== '')
        if (asked?.some(s => !old.grant.scopes.includes(s))) return refuse(400, 'invalid_scope', 'a new token cannot do more than the first one')
        old.replaced = true
        return answer(old.grant, grants.issueRefresh('made-up-refresh-', old.grant))
      }
      case 'client_credentials': {
        if (kind !== 'confidential') return refuse(400, 'unauthorized_client', 'an app without a secret cannot sign in in its own name')
        const scopes = (field('scope') ?? '').split(' ').filter(s => s !== '')
        const odd = scopes.filter(s => !(DEV_SIGN_IN.scopes as readonly string[]).includes(s) || ['openid', 'profile', 'email', 'offline_access'].includes(s))
        if (odd.length > 0) return refuse(400, 'invalid_scope', `an app in its own name cannot have ${odd.join(' ')}`)
        return answer(grants.grant({ clientId: client.id, person: null, scopes, audience: field('resource') ?? issuer(), proof: 'secret' }), null)
      }
      case undefined:
        return refuse(400, 'invalid_request', 'grant_type is missing')
      default:
        return refuse(400, 'unsupported_grant_type', 'grant_type is authorization_code, refresh_token or client_credentials')
    }
  }

  function permits(authorization: string | undefined, scope: string): Grant | Answer {
    const found = grants.look(bearerOf(authorization))
    const realm = `Bearer realm="${SIGN_IN_HOST}"`
    if (found === 'missing') return { status: 401, headers: { 'www-authenticate': realm }, body: { error: 'missing_token' } }
    if (typeof found === 'string') return refuse(401, 'invalid_token', `the token is ${found}`, { 'www-authenticate': `${realm}, error="invalid_token", error_description="The token is ${found}"` })
    if (!found.grant.scopes.includes(scope)) return refuse(403, 'insufficient_scope', `this needs ${scope}`, { 'www-authenticate': `${realm}, error="insufficient_scope", scope="${scope}"` })
    return found.grant
  }

  return {
    name: 'sign_in',
    label: 'A sign-in for apps (OAuth 2.1), of no vendor',
    hosts: [SIGN_IN_HOST],
    get grants() {
      return grants
    },
    permits,
    async handle(call) {
      const { method, path } = call
      const only = (allowed: string, run: () => Answer | Promise<Answer>) => (method === allowed ? run() : { status: 405, headers: { allow: allowed }, body: { error: 'method_not_allowed' } })
      if (path === '/.well-known/oauth-authorization-server' || path === '/.well-known/openid-configuration') return only('GET', () => ({ status: 200, body: metadata() }))
      if (path === '/keys') return only('GET', () => ({ status: 200, body: { keys: [{ ...jwkOf(keys().right), alg: 'RS256' }] } }))
      if (path === '/authorize') return only('GET', () => authorize(call))
      if (path === '/token') return only('POST', () => token(call))
      if (path === '/userinfo')
        return only('GET', () => {
          const found = permits(call.headers.authorization, 'openid')
          return 'status' in found ? found : { status: 200, body: { sub: uuidOf(found.person!.email), name: found.person!.name, email: found.person!.email, email_verified: true } }
        })
      if (path === '/revoke')
        return only('POST', async () => {
          const form = await formOf(call)
          const value = form?.get('token')
          if (typeof value !== 'string') return refuse(400, 'invalid_request', 'token is missing')
          const found = grants.refresh.get(value) ?? grants.access.get(value)
          if (found) found.grant.ended = true
          // RFC 7009: a token that is unknown is no error
          return { status: 200 }
        })
      return { status: 404, body: { error: 'not_found' } }
    },
    failure(kind, call, retryAfter) {
      if (kind === 'token_ended') {
        const token = bearerOf(call.headers.authorization)
        grants.end(token)
        return permits(call.headers.authorization, 'openid') as Answer
      }
      return kind === 'limit_429' ? refuse(429, 'temporarily_unavailable', 'too many calls', { 'retry-after': String(retryAfter) }) : refuse(500, 'server_error', 'the sign-in failed (ordered)')
    },
    state: () => ({ sign_ins: [...grants.access.values()].map(t => ({ app: t.grant.clientId, person: t.grant.person?.email ?? null, scopes: t.grant.scopes, ends: new Date(t.until).toISOString(), ended: t.ended || t.grant.ended })) }),
    signIns: () => ({ metadata: `${issuer()}/.well-known/oauth-authorization-server`, with_secret: DEV_SIGN_IN.confidential, without_secret: DEV_SIGN_IN.public, scopes: DEV_SIGN_IN.scopes, redirect_uri: 'any address of this machine' }),
    guide: {
      follows: ['https://datatracker.ietf.org/doc/html/draft-ietf-oauth-v2-1', 'https://datatracker.ietf.org/doc/html/rfc6749', 'https://datatracker.ietf.org/doc/html/rfc6750', 'https://datatracker.ietf.org/doc/html/rfc7009', 'https://datatracker.ietf.org/doc/html/rfc7636', 'https://datatracker.ietf.org/doc/html/rfc8414', 'https://datatracker.ietf.org/doc/html/rfc8707'],
      read: '2026-12-28',
      notPlayed: ['a password or a second factor', 'dynamic registration of apps (infra/dev/fake-oauth-mcp.ts has it)', 'device codes', 'a sign-in of the app with a certificate or a signed statement'],
      refusals: [
        { what: 'A sign-in without PKCE', answer: 'back with invalid_request', document: 'https://datatracker.ietf.org/doc/html/draft-ietf-oauth-v2-1' },
        { what: 'A wrong secret, or an unknown app', answer: '401 invalid_client', document: 'https://datatracker.ietf.org/doc/html/rfc6749#section-5.2' },
        { what: 'A code that is used twice; what was given for it ends', answer: '400 invalid_grant', document: 'https://datatracker.ietf.org/doc/html/rfc6749#section-4.1.2' },
        { what: 'Another redirect_uri than in the first step, or a wrong code_verifier', answer: '400 invalid_grant', document: 'https://datatracker.ietf.org/doc/html/rfc7636#section-4.6' },
        { what: 'A refresh token that was replaced; the whole sign-in ends', answer: '400 invalid_grant', document: 'https://datatracker.ietf.org/doc/html/draft-ietf-oauth-v2-1' },
        { what: 'More scopes than the first sign-in gave', answer: '400 invalid_scope', document: 'https://datatracker.ietf.org/doc/html/rfc6749#section-6' },
        { what: 'A token that ran out, or without the right', answer: '401 invalid_token, 403 insufficient_scope, both with WWW-Authenticate', document: 'https://datatracker.ietf.org/doc/html/rfc6750#section-3.1' },
      ],
    },
    commands: {
      lifetime: {
        takes: '{ "seconds": 5 } gives the tokens from now on that lifetime (3600 at the start)',
        run(input) {
          if (typeof input.seconds !== 'number' || !Number.isInteger(input.seconds) || input.seconds < 1 || input.seconds > 86_400) throw new BadCommand('seconds is a whole number from 1 to 86400')
          lasts = input.seconds
        },
      },
      expire_tokens: { takes: 'nothing: every access token ends now, refresh tokens stay', run: () => ({ ended: grants.endAll() }) },
      take_back: {
        takes: '{ "person": "mia", "app"?: "<client_id>" }: the person takes the access of the apps away. Access tokens and refresh tokens end at once',
        run(input) {
          onlyFields(input, 'person', 'app')
          const person = personOf(input.person)
          const theirs = new Set([...grants.access.values(), ...grants.refresh.values()].map(t => t.grant).filter(g => !g.ended && g.person?.key === person.key && (input.app === undefined || g.clientId === input.app)))
          for (const grant of theirs) grant.ended = true
          return { ended: theirs.size }
        },
      },
    },
    reset() {
      grants = new Grants(around.now)
      lasts = DEV_SIGN_IN.lasts
    },
  }
}
