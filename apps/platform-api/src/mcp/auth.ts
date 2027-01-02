/**
 * Personal API tokens on the Specs MCP endpoint (HND-04 step 2), for coding agents that cannot sign in through OAuth.
 * `/mcp` is an `oauth` route: HND-06's `withOAuthTokens` takes its `ngat_` access tokens and answers anything else 401.
 * This authenticator sits in front of it (http/deps.ts) and, on `/mcp` only, chooses the check by the token's prefix:
 *
 * - `ngp_` (PLT-14's personal tokens) goes to PLT-14's `authenticateApiToken`. The principal is the token's
 *   (`api_token`); the route then needs one of its scopes (`specs:read`, `specs:write`, as an OAuth token's).
 *   DOR-3: `threads:read` and `threads:write` open the tools for threads of Cowork as well, as `cowork:read` and `cowork:write` of an OAuth
 *   token do, while `cloud.start_outside` is on for the token's organisation. A token with neither kind hears here which scopes it could have.
 *   USE-8: so do `company_map:read`, `company_map:write` and `data:read` for the tools for the company map, while `cloud.company_map` is on there.
 * - `ngs_` (service tokens) is refused: MCP tools act as one person, and a service token is shared by a system. One with
 *   `company_map:read` gets in with that scope alone: looking at the company map takes no person, and it gets no value.
 * - Everything else (`ngat_`, no token, other text) goes on to `withOAuthTokens` unchanged.
 *
 * A refused API token, whatever the reason (malformed, unknown, expired, revoked, a service token), answers the same
 * 401 as a refused OAuth token: `WWW-Authenticate: Bearer error="invalid_token", resource_metadata="…"`, so a client
 * that can sign in through OAuth still finds the authorization server. The reason goes only to the log line
 * (`mcp_auth_failed`) and to `mcp_auth_failures_total{reason}`. As on PLT-14's routes, 30 refused bearer tokens from
 * one address in a minute make its bearer requests answer 429, and a valid token counts against its own 600 requests
 * a minute and its organisation's 3000.
 */
import { MAP_OAUTH_SCOPES } from '@nexgile/platform-client'
import { SPECS_MCP_PATH } from '@nexgile/platform-client/mcp-tools'
import { API_TOKEN_PREFIX } from '../auth/api-token-format.ts'
import { SAME_AS_TOKEN_SCOPE } from '../authz/scopes.ts'
import { ApiError } from '../http/errors.ts'
import { bearerToken, type Authenticator } from '../http/middleware/authenticate.ts'
import { failedTokens, type RateLimitResult, type RateLimitStore } from '../http/middleware/rate-limit.ts'
import { FAILED_AUTH_PER_IP_PER_MINUTE, ORG_TOKEN_LIMIT_PER_MINUTE, TOKEN_LIMIT_PER_MINUTE, TOKEN_REFUSED, type ApiTokenAuth, type ApiTokenMetrics } from '../modules/api-tokens/auth.ts'
import { bearerChallenge } from '../modules/oauth/auth.ts'
import { mapScopesOfToken } from './company-map/scopes.ts'
import { coworkScopesOfToken } from './cowork/scopes.ts'
import type { McpAuthFailureReason, McpMetrics } from './metrics.ts'
import { networkOf } from '../http/middleware/client-ip.ts'

export interface McpTokenAuthDeps {
  rateLimitStore: RateLimitStore
  now: () => number
  publicUrl: string
  /** The session cookie's name, to refuse a request that carries both credentials. */
  sessionCookie: string
  /** `mcp_auth_failures_total`. */
  metrics: Pick<McpMetrics, 'authFailures'>
  /** Whether other tools may start work in Cowork in the organisation of a token (`cloud.start_outside`). */
  startsOutside: (orgId: string, userId: string) => boolean
  /** USE-8: whether the organisation has a company map (`cloud.company_map`). */
  hasMap: (orgId: string, userId?: string) => boolean
  /** Whether any organisation has one. While none has, a service token is refused without a look at it. */
  isMapThere: () => boolean
  /** PLT-14's `api_token_requests_total{kind}`, which counts every request a token makes. */
  apiTokenMetrics: Pick<ApiTokenMetrics, 'requests'>
}

/** What a service token is answered here, whether it still works elsewhere or not. */
const SERVICE_TOKEN_REFUSED = `This is a service token (${API_TOKEN_PREFIX.service}…). Coding agents need a personal API token (${API_TOKEN_PREFIX.personal}…): make one in Nexgile, under API tokens.`
const SERVICE_TOKEN_FOR_MAP = ' A program without a person reads the company map with a service token that has the scope company_map:read.'

/** Whether `token` is a PLT-14 API token by its prefix (`ngp_` or `ngs_`); its format is checked later. */
export function isApiTokenPrefix(token: string): boolean {
  return token.startsWith(API_TOKEN_PREFIX.personal) || token.startsWith(API_TOKEN_PREFIX.service)
}

function hasCookie(header: string | null, name: string): boolean {
  if (!header) return false
  return header.split(';').some((part) => part.trim().startsWith(`${name}=`) && part.trim().length > name.length + 1)
}

function limited(result: RateLimitResult, limit: number, now: number): ApiError {
  const retryAfter = Math.max(1, Math.ceil((result.resetAt - now) / 1000))
  return new ApiError('rate_limited', undefined, {
    headers: { 'Retry-After': String(retryAfter), 'RateLimit-Limit': String(limit), 'RateLimit-Remaining': '0', 'RateLimit-Reset': String(retryAfter) },
    details: { retryAfterSeconds: retryAfter },
  })
}

const SPECS_SCOPES = ['specs:read', 'specs:write'] as const

/** The binder would name the scopes of an OAuth token, which no API token has. */
function withoutScope(requiredScopes: readonly string[]): ApiError {
  return new ApiError('forbidden', 'This token does not have the scope this route needs.', {
    headers: { 'WWW-Authenticate': `Bearer error="insufficient_scope", scope="${requiredScopes.join(' ')}"` },
    details: { requiredScopes: [...requiredScopes] },
  })
}

export function withMcpApiTokens(inner: Authenticator, auth: ApiTokenAuth, deps: McpTokenAuthDeps): Authenticator {
  return {
    async authenticate(input) {
      if (input.route.path !== SPECS_MCP_PATH) return inner.authenticate(input)
      const header = input.request.headers.get('authorization')
      const token = header && /^bearer\b/i.test(header) ? bearerToken(header) : null
      if (token === null || !isApiTokenPrefix(token)) return inner.authenticate(input)
      if (hasCookie(input.request.headers.get('cookie'), deps.sessionCookie)) {
        throw new ApiError('bad_request', 'Send a session cookie or a bearer token, not both.', { details: { reason: 'ambiguous_credentials' } })
      }
      // PLT-14's per-address count of refused bearer tokens, shared with its routes
      const failed = failedTokens(deps.rateLimitStore, `api_token_failed|ip:${networkOf(input.clientIp)}`, FAILED_AUTH_PER_IP_PER_MINUTE, token)
      const now = deps.now()
      const blocked = await failed.blocked()
      if (blocked) throw limited(blocked, FAILED_AUTH_PER_IP_PER_MINUTE, now)
      const refuse = async (reason: McpAuthFailureReason, tokenId?: string): Promise<never> => {
        deps.metrics.authFailures.inc({ reason })
        // the known token's id goes out as actor_id: the log redacts every field whose name says token
        input.log.info('API token refused on /mcp', { event: 'mcp_auth_failed', reason, ...(tokenId ? { actor_type: 'api_token', actor_id: tokenId } : {}) })
        await failed.count()
        // that it is a service token stands in the token itself; why another one is refused is not said
        const words = reason === 'service_token' ? `${SERVICE_TOKEN_REFUSED}${deps.isMapThere() ? SERVICE_TOKEN_FOR_MAP : ''}` : TOKEN_REFUSED
        throw new ApiError('unauthenticated', words, { headers: { 'WWW-Authenticate': bearerChallenge(deps.publicUrl, SPECS_MCP_PATH, true) } })
      }
      if (token.startsWith(API_TOKEN_PREFIX.service) && !deps.isMapThere()) return refuse('service_token')
      const check = await auth.authenticateApiToken(token, { ip: input.clientIp })
      // nobody learns whether a service token still works elsewhere
      if (!check.ok) return refuse(token.startsWith(API_TOKEN_PREFIX.service) ? 'service_token' : check.reason, check.tokenId)
      const p = check.principal
      const isPersonal = p.tokenKind === 'personal'
      const hasMap = deps.hasMap(p.orgId, isPersonal ? p.userId : undefined)
      const map = hasMap ? mapScopesOfToken(p) : []
      if (!isPersonal && map.length === 0) return refuse('service_token', p.tokenId)
      const own = await deps.rateLimitStore.hit(`api_token|token:${p.tokenId}`, TOKEN_LIMIT_PER_MINUTE, 60)
      if (!own.allowed) throw limited(own, TOKEN_LIMIT_PER_MINUTE, now)
      const org = await deps.rateLimitStore.hit(`api_token|org:${p.orgId}`, ORG_TOKEN_LIMIT_PER_MINUTE, 60)
      if (!org.allowed) throw limited(org, ORG_TOKEN_LIMIT_PER_MINUTE, now)
      deps.apiTokenMetrics.requests.inc({ kind: p.tokenKind })
      if (!isPersonal) return { ...p, scopes: map }
      const startsOutside = deps.startsOutside(p.orgId, p.userId)
      const threads = startsOutside ? coworkScopesOfToken(p.scopes) : []
      if (threads.length > 0) return { ...p, scopes: [...p.scopes, ...threads] }
      if (map.length === 0 && !p.scopes.some((scope) => (SPECS_SCOPES as readonly string[]).includes(scope))) throw withoutScope([...SPECS_SCOPES, ...(startsOutside ? Object.values(SAME_AS_TOKEN_SCOPE) : []), ...(hasMap ? MAP_OAUTH_SCOPES : [])])
      return p
    },
  }
}
