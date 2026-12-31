/** HND-06 step 10: OAuth access tokens on `oauth` and `session_or_token` routes, in front of API tokens and sessions. */
import { describe, expect, test } from 'bun:test'
import { defineRoute, type AnyRouteDef, type OAuthScope } from '@nexgile/platform-client'
import { z } from 'zod'
import type { OAuthPrincipal, Principal } from '../../../http/context.ts'
import { ApiError } from '../../../http/errors.ts'
import type { Authenticator } from '../../../http/middleware/authenticate.ts'
import { MemoryRateLimitStore } from '../../../http/middleware/rate-limit.ts'
import { createLogger } from '../../../observability/logger.ts'
import { bearerChallenge, OAUTH_FAILED_AUTH_PER_IP_PER_MINUTE, routeResource, withOAuthTokens } from '../auth.ts'
import { newCredential } from '../tokens.ts'
import type { OAuthVerifier } from '../verify.ts'

const PUBLIC_URL = 'https://nexgile.example'
const SESSION_USER: Principal = { kind: 'user', userId: 'u1', sessionId: 's1' }
const route = (auth: AnyRouteDef['auth'], path = '/api/v1/things'): AnyRouteDef =>
  defineRoute({ id: 'things.get', method: 'GET', path, response: z.strictObject({}), auth, scope: 'user', ...(auth === 'session_or_token' ? { scopes: ['org:read'] } : {}) })

const principal = (resource: string): OAuthPrincipal => ({
  kind: 'oauth',
  userId: 'u2',
  clientId: 'nexgile-desktop-cloud',
  clientName: 'Nexgile Code desktop app',
  grantId: 'g1',
  scopes: ['specs:read'],
  resource: `${PUBLIC_URL}${resource}`,
  expiresAt: 2_000_000_000,
})

function setup(valid: string | null, scopesToAskFor?: () => readonly OAuthScope[] | null) {
  const seen: Array<{ raw: string; resource: string }> = []
  const verifier: OAuthVerifier = {
    async verifyAccessToken(raw, resource) {
      return (await this.check(raw, resource)).principal
    },
    async check(raw, resource) {
      seen.push({ raw, resource })
      return raw === valid ? { principal: principal(resource), outcome: 'ok' } : { principal: null, outcome: 'unknown' }
    },
  }
  const inner: Authenticator = { authenticate: async () => SESSION_USER }
  const store = new MemoryRateLimitStore({ cleanupIntervalMs: 0 })
  const auth = withOAuthTokens(inner, verifier, { rateLimitStore: store, now: () => 0, publicUrl: PUBLIC_URL, sessionCookie: 'nexgile_session', ...(scopesToAskFor ? { scopesToAskFor } : {}) })
  const lines: string[] = []
  const log = createLogger({ env: 'test', version: 't', format: 'json', level: 'debug', write: (l) => void lines.push(l) })
  const call = (r: AnyRouteDef, headers: Record<string, string> = {}) =>
    auth.authenticate({ request: new Request('https://nexgile.example/x', { headers }), route: r, requestId: 'r', clientIp: '10.0.0.1', log })
  return { call, seen, lines }
}

async function refusal(p: Promise<unknown>): Promise<ApiError> {
  try {
    await p
  } catch (err) {
    if (err instanceof ApiError) return err
    throw err
  }
  throw new Error('expected a refusal')
}

describe('withOAuthTokens', () => {
  test('an oauth route takes a valid access token for its resource: /mcp under /mcp, else /api', async () => {
    const token = newCredential('access')
    const { call, seen } = setup(token)
    expect(await call(route('oauth', '/mcp'), { authorization: `Bearer ${token}` })).toMatchObject({ kind: 'oauth', resource: `${PUBLIC_URL}/mcp` })
    expect(await call(route('oauth', '/api/v1/desktop/things'), { authorization: `Bearer ${token}` })).toMatchObject({ kind: 'oauth', resource: `${PUBLIC_URL}/api` })
    expect(seen.map((s) => s.resource)).toEqual(['/mcp', '/api'])
    expect(routeResource({ path: '/mcp/sessions' })).toBe('/mcp')
    expect(routeResource({ path: '/mcpx' })).toBe('/api')
  })

  test('without a token an oauth route answers 401 naming its resource metadata (RFC 9728), with invalid_token for another credential', async () => {
    const { call } = setup(null)
    const none = await refusal(call(route('oauth', '/mcp')))
    expect(none.code).toBe('unauthenticated')
    expect(none.headers['WWW-Authenticate']).toBe(`Bearer resource_metadata="${PUBLIC_URL}/.well-known/oauth-protected-resource/mcp"`)
    const other = await refusal(call(route('oauth', '/mcp'), { authorization: 'Bearer ngp_notOurs' }))
    expect(other.headers['WWW-Authenticate']).toBe(bearerChallenge(PUBLIC_URL, '/mcp', true))
    expect(other.headers['WWW-Authenticate']).toContain('error="invalid_token"')
    // a session cookie does not reach an oauth route
    expect((await refusal(call(route('oauth', '/mcp'), { cookie: 'nexgile_session=abc' }))).code).toBe('unauthenticated')
  })

  test('the first refusal at /mcp names the scopes to ask for when there are more than a client gets without asking (DOR-3), and no other address does', async () => {
    const scopes = ['specs:read', 'cowork:read'] as const
    expect(bearerChallenge(PUBLIC_URL, '/mcp', false, scopes)).toBe(`Bearer scope="specs:read cowork:read", resource_metadata="${PUBLIC_URL}/.well-known/oauth-protected-resource/mcp"`)
    expect(bearerChallenge(PUBLIC_URL, '/mcp', true, scopes)).toBe(`Bearer error="invalid_token", scope="specs:read cowork:read", resource_metadata="${PUBLIC_URL}/.well-known/oauth-protected-resource/mcp"`)
    const { call } = setup(null, () => scopes)
    const asks = async (path: string) => (await refusal(call(route('oauth', path)))).headers['WWW-Authenticate']
    expect([await asks('/mcp'), await asks('/api/v1/desktop/things')]).toEqual([bearerChallenge(PUBLIC_URL, '/mcp', false, scopes), bearerChallenge(PUBLIC_URL, '/api', false)])
    const { call: quiet } = setup(null, () => null)
    expect((await refusal(quiet(route('oauth', '/mcp')))).headers['WWW-Authenticate']).toBe(bearerChallenge(PUBLIC_URL, '/mcp', false))
  })

  test('a session_or_token route takes an access token for /api only', async () => {
    const token = newCredential('access')
    const { call, seen } = setup(token)
    expect(await call(route('session_or_token'), { authorization: `Bearer ${token}` })).toMatchObject({ kind: 'oauth' })
    expect(seen).toEqual([{ raw: token, resource: '/api' }])
  })

  test('a refused token answers 401 invalid_token with the reason only in the log, never the token', async () => {
    const token = newCredential('access')
    const { call, lines } = setup(null)
    const err = await refusal(call(route('session_or_token'), { authorization: `Bearer ${token}` }))
    expect(err.status).toBe(401)
    expect(err.headers['WWW-Authenticate']).toBe(`Bearer error="invalid_token", resource_metadata="${PUBLIC_URL}/.well-known/oauth-protected-resource/api"`)
    const out = lines.join('\n')
    expect(out).toContain('"event":"oauth_auth_failed"')
    expect(out).toContain('"reason":"unknown"')
    expect(out).not.toContain(token.slice(5))
  })

  test('a token with the session cookie answers 400; a token on a session-only route 401', async () => {
    const token = newCredential('access')
    const { call } = setup(token)
    const both = await refusal(call(route('session_or_token'), { authorization: `Bearer ${token}`, cookie: 'nexgile_session=abc' }))
    expect([both.status, both.details]).toEqual([400, { reason: 'ambiguous_credentials' }])
    expect((await refusal(call(route('session'), { authorization: `Bearer ${token}` }))).status).toBe(401)
  })

  test('everything else goes to the inner authenticator: sessions, API tokens, public routes', async () => {
    const token = newCredential('access')
    const { call, seen } = setup(token)
    expect(await call(route('session'), { cookie: 'nexgile_session=abc' })).toBe(SESSION_USER)
    expect(await call(route('session_or_token'), { authorization: 'Bearer ngp_abc' })).toBe(SESSION_USER)
    expect(await call(route('public'), { authorization: `Bearer ${token}` })).toBe(SESSION_USER)
    expect(seen).toEqual([])
  })

  test(`after ${OAUTH_FAILED_AUTH_PER_IP_PER_MINUTE} different refused tokens from one address in a minute, its next OAuth bearer request answers 429`, async () => {
    const good = newCredential('access')
    const { call } = setup(good)
    for (let i = 0; i < OAUTH_FAILED_AUTH_PER_IP_PER_MINUTE; i++) expect((await refusal(call(route('oauth', '/mcp'), { authorization: `Bearer ${newCredential('access')}` }))).status).toBe(401)
    const limited = await refusal(call(route('oauth', '/mcp'), { authorization: `Bearer ${good}` }))
    expect(limited.status).toBe(429)
    expect(Number(limited.headers['Retry-After'])).toBeGreaterThan(0)
  })

  test('a program that repeats one dead token is refused itself, unread after a while, and its neighbours behind the address are not', async () => {
    const good = newCredential('access')
    const { call, seen } = setup(good)
    const dead = `Bearer ${newCredential('access')}`
    const answers: number[] = []
    for (let i = 0; i < 3 * OAUTH_FAILED_AUTH_PER_IP_PER_MINUTE; i++) answers.push((await refusal(call(route('oauth', '/mcp'), { authorization: dead }))).status)
    expect(answers).toEqual([...Array(OAUTH_FAILED_AUTH_PER_IP_PER_MINUTE).fill(401), ...Array(2 * OAUTH_FAILED_AUTH_PER_IP_PER_MINUTE).fill(429)])
    expect(seen).toHaveLength(OAUTH_FAILED_AUTH_PER_IP_PER_MINUTE)
    await call(route('oauth', '/mcp'), { authorization: `Bearer ${good}` })
    expect(seen).toHaveLength(OAUTH_FAILED_AUTH_PER_IP_PER_MINUTE + 1)
  })
})
