/**
 * HND-04 step 2: personal API tokens on `/mcp` (auth.ts). The check is chosen by the token's prefix; every refused
 * API token gets HND-06's 401 challenge, and only the log and `mcp_auth_failures_total` say why. The integration run
 * (test/mcp.integration.ts, "personal API tokens") checks the same with PLT-14's real tokens.
 */
import { describe, expect, test } from 'bun:test'
import { ROUTES, type AnyRouteDef } from '@nexgile/platform-client'
import { generateApiToken } from '../../auth/api-token-format.ts'
import { ANONYMOUS, type ApiTokenPrincipal, type Principal } from '../../http/context.ts'
import { ApiError } from '../../http/errors.ts'
import type { Authenticator } from '../../http/middleware/authenticate.ts'
import { MemoryRateLimitStore } from '../../http/middleware/rate-limit.ts'
import { createApiTokenMetrics, type ApiTokenAuth, type ApiTokenCheck } from '../../modules/api-tokens/auth.ts'
import { createCapturingLogger } from '../../observability/logger.ts'
import { MetricsRegistry } from '../../observability/metrics.ts'
import { isApiTokenPrefix, withMcpApiTokens } from '../auth.ts'
import { createMcpMetrics } from '../metrics.ts'
import { ORG, USER } from './helpers.ts'

const PUBLIC_URL = 'https://cloud.example.com'
const CHALLENGE = `Bearer error="invalid_token", resource_metadata="${PUBLIC_URL}/.well-known/oauth-protected-resource/mcp"`
const TOKEN_ID = '01900000-0000-7000-8000-0000000000dd'
const MCP_ROUTE = ROUTES['mcp.post'] as AnyRouteDef
const OTHER_ROUTE = (Object.values(ROUTES) as AnyRouteDef[]).find((r) => r.auth === 'session_or_token')!

const personal: ApiTokenPrincipal = { kind: 'api_token', tokenId: TOKEN_ID, orgId: ORG, tokenKind: 'personal', userId: USER, scopes: ['specs:read'], serviceRole: null }

function world(answers: Record<string, ApiTokenCheck> = {}, startsOutside = false, hasMap = false) {
  const registry = new MetricsRegistry()
  const metrics = createMcpMetrics(registry)
  const checked: string[] = []
  const auth: ApiTokenAuth = {
    async authenticateApiToken(token) {
      checked.push(token)
      return answers[token] ?? { ok: false, reason: 'unknown' }
    },
  }
  const passed: string[] = []
  const inner: Authenticator = {
    async authenticate(input) {
      passed.push(input.request.headers.get('authorization') ?? '')
      return ANONYMOUS
    },
  }
  const store = new MemoryRateLimitStore({ cleanupIntervalMs: 0 })
  const authenticator = withMcpApiTokens(inner, auth, {
    rateLimitStore: store,
    now: () => 1_000_000,
    publicUrl: PUBLIC_URL,
    sessionCookie: 'nexgile_session',
    metrics,
    startsOutside: (orgId, userId) => startsOutside && orgId === ORG && userId === USER,
    hasMap: (orgId) => hasMap && orgId === ORG,
    isMapThere: () => hasMap,
    apiTokenMetrics: createApiTokenMetrics(registry),
  })
  const { logger, entries, lines } = createCapturingLogger()
  const run = (authorization: string | null, options: { route?: AnyRouteDef; cookie?: string; ip?: string } = {}): Promise<Principal> => {
    const headers = new Headers()
    if (authorization !== null) headers.set('authorization', authorization)
    if (options.cookie) headers.set('cookie', options.cookie)
    return authenticator.authenticate({
      request: new Request(`${PUBLIC_URL}/mcp`, { method: 'POST', headers }),
      route: options.route ?? MCP_ROUTE,
      requestId: 'req-1',
      clientIp: options.ip ?? '203.0.113.9',
      log: logger,
    })
  }
  return { run, checked, passed, metrics, entries, lines, registry }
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

describe('isApiTokenPrefix', () => {
  test('ngp_ and ngs_ are API tokens; ngat_ and anything else are not', () => {
    expect(isApiTokenPrefix(generateApiToken('personal').token)).toBe(true)
    expect(isApiTokenPrefix(generateApiToken('service').token)).toBe(true)
    expect(isApiTokenPrefix('ngat_abc')).toBe(false)
    expect(isApiTokenPrefix('nope')).toBe(false)
  })
})

describe('withMcpApiTokens', () => {
  test('a valid personal token on /mcp is the token principal, checked by PLT-14 and counted as a token request', async () => {
    const token = generateApiToken('personal').token
    const w = world({ [token]: { ok: true, principal: personal } })
    expect(await w.run(`Bearer ${token}`)).toEqual(personal)
    expect(w.checked).toEqual([token])
    expect(w.passed).toEqual([])
    expect(w.registry.render()).toContain('api_token_requests_total{kind="personal"} 1')
  })

  test('OAuth tokens, no token, other text and every other route go on to the next authenticator unchanged', async () => {
    const w = world()
    const token = generateApiToken('personal').token
    await w.run('Bearer ngat_someaccesstoken')
    await w.run(null)
    await w.run('Basic dXNlcjpwYXNz')
    await w.run(`Bearer ${token}`, { route: OTHER_ROUTE })
    expect(w.passed).toEqual(['Bearer ngat_someaccesstoken', '', 'Basic dXNlcjpwYXNz', `Bearer ${token}`])
    expect(w.checked).toEqual([])
  })

  test('malformed, unknown, expired and revoked tokens all get the same 401, words and challenge, a service token what to use instead; only the log and the metric say why', async () => {
    const expired = generateApiToken('personal').token
    const revoked = generateApiToken('personal').token
    const unknown = generateApiToken('personal').token
    const service = generateApiToken('service').token
    const w = world({
      ngp_short: { ok: false, reason: 'malformed' },
      [expired]: { ok: false, reason: 'expired', tokenId: TOKEN_ID },
      [revoked]: { ok: false, reason: 'revoked', tokenId: TOKEN_ID },
    })
    const cases: Array<[string, string]> = [
      ['malformed', 'ngp_short'],
      ['unknown', unknown],
      ['expired', expired],
      ['revoked', revoked],
      ['service_token', service],
    ]
    const errors: ApiError[] = []
    for (const [, token] of cases) errors.push(await refusal(w.run(`Bearer ${token}`)))
    for (const err of errors) expect([err.status, err.code, err.headers['WWW-Authenticate']]).toEqual([401, 'unauthenticated', CHALLENGE])
    // which of these it is, nobody is told; that it is a service token, its own first letters say
    for (const err of errors.slice(0, 4)) expect(err.message).toBe('This API token does not work: it has ended, was revoked, or was not copied whole. Make a new one in Nexgile, under API tokens.')
    expect(errors[4]!.message).toContain('This is a service token (ngs_…).')
    // a service token is refused without a lookup
    expect(w.checked).toEqual(['ngp_short', unknown, expired, revoked])
    const logged = w.entries().filter((e) => e.event === 'mcp_auth_failed')
    expect(logged.map((e) => e.reason)).toEqual(cases.map(([reason]) => reason))
    expect(logged[2]).toMatchObject({ actor_type: 'api_token', actor_id: TOKEN_ID })
    for (const [reason] of cases) expect(w.metrics.authFailures.get({ reason })).toBe(1)
    const text = w.lines.join('\n')
    for (const [, token] of cases) expect(text).not.toContain(token)
  })

  test('threads:read and threads:write of a token count as the scopes of Cowork while it is on (DOR-3), and a token with neither kind hears which it could have', async () => {
    const scoped = (scopes: ApiTokenPrincipal['scopes'], startsOutside: boolean) => {
      const token = generateApiToken('personal').token
      return { token, w: world({ [token]: { ok: true, principal: { ...personal, scopes } } }, startsOutside) }
    }
    const scopesOf = async (scopes: ApiTokenPrincipal['scopes'], startsOutside: boolean): Promise<readonly string[]> => {
      const { token, w } = scoped(scopes, startsOutside)
      const got = await w.run(`Bearer ${token}`)
      return got.kind === 'api_token' ? got.scopes : []
    }
    expect(await scopesOf(['threads:read'], true)).toEqual(['threads:read', 'cowork:read'] as never)
    expect(await scopesOf(['specs:read', 'threads:read', 'threads:write'], true)).toEqual(['specs:read', 'threads:read', 'threads:write', 'cowork:read', 'cowork:write'] as never)
    expect(await scopesOf(['specs:read', 'threads:write'], false)).toEqual(['specs:read', 'threads:write'])
    const refused = async (scopes: ApiTokenPrincipal['scopes'], startsOutside: boolean) => {
      const { token, w } = scoped(scopes, startsOutside)
      const err = await refusal(w.run(`Bearer ${token}`))
      expect([err.status, err.code]).toEqual([403, 'forbidden'])
      expect(err.headers['WWW-Authenticate']).toBe(`Bearer error="insufficient_scope", scope="${(err.details as { requiredScopes: string[] }).requiredScopes.join(' ')}"`)
      return (err.details as { requiredScopes: string[] }).requiredScopes
    }
    expect(await refused(['workspaces:read'], true)).toEqual(['specs:read', 'specs:write', 'threads:read', 'threads:write'])
    expect(await refused(['threads:write'], false)).toEqual(['specs:read', 'specs:write'])
  })

  test('the scopes of the company map (USE-8) let a token in while the organisation has a map, and a service token with the one for looking alone', async () => {
    const run = async (kind: 'personal' | 'service', scopes: ApiTokenPrincipal['scopes'], hasMap: boolean, startsOutside = false) => {
      const token = generateApiToken(kind).token
      const w = world({ [token]: { ok: true, principal: { ...personal, tokenKind: kind, serviceRole: kind === 'service' ? 'admin' : null, scopes } } }, startsOutside, hasMap)
      return w.run(`Bearer ${token}`).then((got) => (got.kind === 'api_token' ? [...got.scopes] : []), (err: unknown) => { const { status, message, details } = err as ApiError; return { status, message, scopes: (details as { requiredScopes?: string[] } | undefined)?.requiredScopes } })
    }
    expect(await run('personal', ['company_map:read'], true)).toEqual(['company_map:read'])
    expect(await run('personal', ['data:read', 'specs:read'], true)).toEqual(['data:read', 'specs:read'])
    expect(await run('personal', ['company_map:read'], false)).toMatchObject({ status: 403, scopes: ['specs:read', 'specs:write'] })
    expect(await run('personal', ['workspaces:read'], true)).toMatchObject({ status: 403, scopes: ['specs:read', 'specs:write', 'company_map:read', 'company_map:write', 'data:read'] })
    // whatever else a service token may do elsewhere, here it only looks at the map
    expect(await run('service', ['specs:write', 'company_map:read', 'company_map:write', 'data:read', 'threads:write'], true, true)).toEqual(['company_map:read'])
    for (const [scopes, hasMap] of [[['company_map:read'], false], [['specs:read', 'data:read', 'company_map:write'], true]] as const) {
      const refused = await run('service', [...scopes], hasMap)
      expect(refused).toMatchObject({ status: 401 })
      expect((refused as { message: string }).message).toContain('This is a service token (ngs_…).')
    }
  })

  test('a personal-prefixed token that PLT-14 resolves to a service token is refused as one', async () => {
    const token = generateApiToken('personal').token
    const w = world({ [token]: { ok: true, principal: { ...personal, tokenKind: 'service', serviceRole: 'editor' } } })
    const err = await refusal(w.run(`Bearer ${token}`))
    expect(err.status).toBe(401)
    expect(w.metrics.authFailures.get({ reason: 'service_token' })).toBe(1)
  })

  test('a token and a session cookie together answer 400 ambiguous_credentials', async () => {
    const w = world()
    const err = await refusal(w.run(`Bearer ${generateApiToken('personal').token}`, { cookie: 'nexgile_session=abc' }))
    expect([err.status, err.details]).toEqual([400, { reason: 'ambiguous_credentials' }])
  })

  test('after 30 refused tokens from one address in a minute, its next token answers 429, a valid one too', async () => {
    const good = generateApiToken('personal').token
    const w = world({ [good]: { ok: true, principal: personal } })
    for (let i = 0; i < 30; i++) expect((await refusal(w.run(`Bearer ${generateApiToken('personal').token}`))).status).toBe(401)
    const err = await refusal(w.run(`Bearer ${good}`))
    expect(err.status).toBe(429)
    expect(Number(err.headers['Retry-After'])).toBeGreaterThan(0)
    // another address is not blocked
    expect(await w.run(`Bearer ${good}`, { ip: '198.51.100.4' })).toEqual(personal)
  })
})
