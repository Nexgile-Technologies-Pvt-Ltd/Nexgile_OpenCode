/**
 * The optional parameters of oidc.ts that platform-api's sign-in uses (PLT-03): a client secret (sent as
 * client_secret_basic), custom scopes, prompt, login_hint and the end_session_endpoint. Without them the requests are
 * exactly what the desktop app has always sent.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { ACCOUNT_SCOPES, buildAuthorizationUrl, discover, exchangeCode, refreshTokens, revokeToken, verifyIdToken, type OidcDiscovery } from '../oidc.ts'
import { startFakeOidcServer, type FakeOidcServer } from './fake-oidc-server.ts'

const discovery: OidcDiscovery = {
  issuer: 'https://accounts.example.test',
  authorization_endpoint: 'https://accounts.example.test/authorize',
  token_endpoint: 'https://accounts.example.test/token',
  jwks_uri: 'https://accounts.example.test/jwks',
  revocation_endpoint: 'https://accounts.example.test/revoke',
}

interface Captured {
  url: string
  headers: Headers
  form: URLSearchParams
}

function recordingFetch(): { fetch: typeof fetch; calls: Captured[] } {
  const calls: Captured[] = []
  const fn = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), headers: new Headers(init?.headers), form: new URLSearchParams(String(init?.body ?? '')) })
    return new Response(JSON.stringify({ access_token: 'a', token_type: 'Bearer' }), { status: 200, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
  return { fetch: fn, calls }
}

function basic(id: string, secret: string): string {
  return `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}`
}

describe('buildAuthorizationUrl', () => {
  const base = { discovery, clientId: 'web', redirectUri: 'https://app.example.test/cb', state: 's', nonce: 'n', codeChallenge: 'c' }

  test('without options: the desktop scopes and no prompt or login_hint', () => {
    const url = new URL(buildAuthorizationUrl(base))
    expect(url.searchParams.get('scope')).toBe(ACCOUNT_SCOPES.join(' '))
    expect(url.searchParams.has('prompt')).toBe(false)
    expect(url.searchParams.has('login_hint')).toBe(false)
    expect(url.searchParams.get('code_challenge_method')).toBe('S256')
  })

  test('scopes, prompt and loginHint are sent when given', () => {
    const url = new URL(buildAuthorizationUrl({ ...base, scopes: ['openid', 'email'], prompt: 'login', loginHint: 'editor@acme.test' }))
    expect(url.searchParams.get('scope')).toBe('openid email')
    expect(url.searchParams.get('prompt')).toBe('login')
    expect(url.searchParams.get('login_hint')).toBe('editor@acme.test')
  })
})

describe('client authentication', () => {
  test('a public client sends client_id in the form and no Authorization header', async () => {
    const { fetch, calls } = recordingFetch()
    await exchangeCode({ discovery, clientId: 'nexgile-desktop', code: 'x', redirectUri: 'http://127.0.0.1:1/cb', codeVerifier: 'v' }, fetch)
    await refreshTokens({ discovery, clientId: 'nexgile-desktop', refreshToken: 'r' }, fetch)
    await revokeToken({ discovery, clientId: 'nexgile-desktop', token: 't', tokenTypeHint: 'refresh_token' }, fetch)
    expect(calls).toHaveLength(3)
    for (const call of calls) {
      expect(call.form.get('client_id')).toBe('nexgile-desktop')
      expect(call.form.has('client_secret')).toBe(false)
      expect(call.headers.has('authorization')).toBe(false)
    }
  })

  test('with clientSecret: HTTP Basic (client_secret_basic), and neither client_id nor the secret in the form', async () => {
    const { fetch, calls } = recordingFetch()
    await exchangeCode({ discovery, clientId: 'web', clientSecret: 's3cret', code: 'x', redirectUri: 'https://app/cb', codeVerifier: 'v' }, fetch)
    await refreshTokens({ discovery, clientId: 'web', clientSecret: 's3cret', refreshToken: 'r' }, fetch)
    await revokeToken({ discovery, clientId: 'web', clientSecret: 's3cret', token: 't', tokenTypeHint: 'access_token' }, fetch)
    for (const call of calls) {
      expect(call.headers.get('authorization')).toBe(basic('web', 's3cret'))
      expect(call.form.has('client_id')).toBe(false)
      expect(call.form.has('client_secret')).toBe(false)
      expect([...call.form.values()].join('&')).not.toContain('s3cret')
    }
    expect(calls[0]!.form.get('code_verifier')).toBe('v')
  })

  test('the id and secret are form-encoded before Basic encoding (RFC 6749 2.3.1)', async () => {
    const { fetch, calls } = recordingFetch()
    await exchangeCode({ discovery, clientId: 'web app', clientSecret: 'a:b%c', code: 'x', redirectUri: 'https://app/cb', codeVerifier: 'v' }, fetch)
    expect(calls[0]!.headers.get('authorization')).toBe(basic('web+app', 'a%3Ab%25c'))
  })
})

describe('against the fake provider', () => {
  let server: FakeOidcServer
  beforeAll(async () => {
    server = await startFakeOidcServer({ clientId: 'web', clientSecret: 'dev-only', users: [{ email: 'editor@acme.test', name: 'Eddie Editor' }] })
  })
  afterAll(async () => {
    await server.close()
  })

  async function signIn(clientSecret: string | undefined, loginHint = 'editor@acme.test') {
    const d = await discover(server.issuer)
    const verifier = 'v'.repeat(43)
    const challenge = createHash('sha256').update(verifier).digest('base64url')
    const redirectUri = 'http://127.0.0.1:9/cb'
    const auth = await fetch(buildAuthorizationUrl({ discovery: d, clientId: 'web', redirectUri, state: 'st', nonce: 'no', codeChallenge: challenge, loginHint }), { redirect: 'manual' })
    const code = new URL(auth.headers.get('location')!).searchParams.get('code')!
    return { d, tokens: await exchangeCode({ discovery: d, clientId: 'web', clientSecret, code, redirectUri, codeVerifier: verifier }) }
  }

  test('a confidential client signs in with its secret; a wrong or missing secret is refused', async () => {
    const { d, tokens } = await signIn('dev-only')
    const claims = await verifyIdToken(tokens.id_token!, { discovery: d, clientId: 'web', nonce: 'no' })
    expect(claims.sub).toBe('dev|editor@acme.test')
    expect(claims.email).toBe('editor@acme.test')
    expect(claims.email_verified).toBe(true)
    expect(typeof claims.auth_time).toBe('number')
    await expect(signIn('wrong')).rejects.toMatchObject({ code: 'invalid_client' })
    await expect(signIn(undefined)).rejects.toMatchObject({ code: 'invalid_client' })
  })

  test('without login_hint the authorize page lists the people; an unlisted email signs in as a new person', async () => {
    const d = await discover(server.issuer)
    const page = await fetch(buildAuthorizationUrl({ discovery: d, clientId: 'web', redirectUri: 'http://127.0.0.1:9/cb', state: 's', nonce: 'n', codeChallenge: 'c' }), { redirect: 'manual' })
    expect(page.status).toBe(200)
    const html = await page.text()
    expect(html).toContain('value="editor@acme.test"')
    expect(html).toContain('Eddie Editor')
    const { d: d2, tokens } = await signIn('dev-only', 'new.person@acme.test')
    const claims = await verifyIdToken(tokens.id_token!, { discovery: d2, clientId: 'web', nonce: 'no' })
    expect(claims).toMatchObject({ sub: 'dev|new.person@acme.test', email: 'new.person@acme.test', name: 'new.person', email_verified: true })
  })

  test('end_session_endpoint is read from discovery when present and refused when not https', async () => {
    const doc = (extra: Record<string, unknown>) =>
      (async () => new Response(JSON.stringify({ ...discovery, ...extra }), { status: 200 })) as unknown as typeof fetch
    expect((await discover(discovery.issuer, doc({ end_session_endpoint: 'https://accounts.example.test/logout' }))).end_session_endpoint).toBe('https://accounts.example.test/logout')
    expect((await discover(discovery.issuer, doc({}))).end_session_endpoint).toBeUndefined()
    await expect(discover(discovery.issuer, doc({ end_session_endpoint: 'http://evil.example/logout' }))).rejects.toThrow(/end_session_endpoint must use https/)
  })
})
