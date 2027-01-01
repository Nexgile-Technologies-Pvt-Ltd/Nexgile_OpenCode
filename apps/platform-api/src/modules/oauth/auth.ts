/**
 * Bearer authentication with OAuth access tokens (HND-06 step 10), in front of PLT-14's API tokens and PLT-03's
 * sessions (`withOAuthTokens`, wired in http/deps.ts):
 *
 * - `oauth` routes take only an access token for their resource (`/mcp` for a path under `/mcp`, else `/api`);
 *   without one they answer 401 with `WWW-Authenticate: Bearer resource_metadata="…"` (RFC 9728 §5.1), which is how
 *   an MCP client finds the authorization server. While threads of Cowork can be started from other tools (DOR-3), the answer for `/mcp`
 *   also names the scopes to ask for (`scope="…"`): some clients ask for those alone, and not for what the documents list;
 * - `session_or_token` routes also take an access token for `/api` (first-party clients);
 * - `Authorization: Bearer ngat_…` together with the session cookie answers 400 (`ambiguous_credentials`), and on any
 *   other route 401;
 * - a refused token answers 401 `Bearer error="invalid_token", resource_metadata="…"`; the reason goes only to the log
 *   (`oauth_auth_failed`) and `oauth_verify_total{outcome}`;
 * - after 30 refused bearer authentications from one address in a minute, its OAuth bearer requests answer 429.
 *
 * Every other request goes to `inner` unchanged.
 */
import type { AnyRouteDef, OAuthResourcePath, OAuthScope } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { bearerToken, type Authenticator } from '../../http/middleware/authenticate.ts'
import { failedTokens, type RateLimitStore } from '../../http/middleware/rate-limit.ts'
import { issuerOf } from './metadata.ts'
import { TOKEN_PREFIXES } from './tokens.ts'
import type { OAuthVerifier } from './verify.ts'
import { networkOf } from '../../http/middleware/client-ip.ts'

/** Different refused tokens from one address in a minute; then its next OAuth bearer requests answer 429. */
export const OAUTH_FAILED_AUTH_PER_IP_PER_MINUTE = 30

export interface OAuthAuthDeps {
  rateLimitStore: RateLimitStore
  now: () => number
  publicUrl: string
  /** The session cookie's name, to refuse a request that carries both credentials. */
  sessionCookie: string
  /** What a client should ask for at `/mcp`, when that is not what it gets without asking (DOR-3); null: say nothing of scopes. */
  scopesToAskFor?: () => readonly OAuthScope[] | null
}

/** The resource of an `oauth` route: `/mcp` for `/mcp` and the paths under it, else `/api`. */
export function routeResource(route: Pick<AnyRouteDef, 'path'>): OAuthResourcePath {
  return route.path === '/mcp' || route.path.startsWith('/mcp/') ? '/mcp' : '/api'
}

/** The `WWW-Authenticate` value of a 401 for `resource`, with `error="invalid_token"` when a token was refused, and the scopes to ask for when they are given. */
export function bearerChallenge(publicUrl: string, resource: OAuthResourcePath, refused: boolean, scopes: readonly OAuthScope[] | null = null): string {
  const metadata = `resource_metadata="${issuerOf(publicUrl)}/.well-known/oauth-protected-resource${resource}"`
  return `Bearer ${[...(refused ? ['error="invalid_token"'] : []), ...(scopes ? [`scope="${scopes.join(' ')}"`] : []), metadata].join(', ')}`
}

function hasCookie(header: string | null, name: string): boolean {
  if (!header) return false
  return header.split(';').some((part) => part.trim().startsWith(`${name}=`) && part.trim().length > name.length + 1)
}

/** What a client whose token was refused can show its person (#1865); not whether it ended, was revoked or never was one. */
const SIGN_IN_REFUSED = 'The token that was sent does not work: it has ended, was revoked, or is not one of Nexgile. Sign in to Nexgile again, or make a new API token.'

export function withOAuthTokens(inner: Authenticator, verifier: OAuthVerifier, deps: OAuthAuthDeps): Authenticator {
  return {
    async authenticate(input) {
      const route = input.route
      if (route.auth === 'public' || route.auth === 'webhook' || route.auth === 'runner' || route.auth === 'operator') return inner.authenticate(input)
      const resource: OAuthResourcePath = route.auth === 'oauth' ? routeResource(route) : '/api'
      const unauthenticated = (refused: boolean) =>
        new ApiError('unauthenticated', refused ? SIGN_IN_REFUSED : undefined, { headers: { 'WWW-Authenticate': bearerChallenge(deps.publicUrl, resource, refused, resource === '/mcp' ? deps.scopesToAskFor?.() : null) } })
      const header = input.request.headers.get('authorization')
      const token = header && /^bearer\b/i.test(header) ? bearerToken(header) : null
      if (token === null || !token.startsWith(TOKEN_PREFIXES.access)) {
        if (route.auth === 'oauth') throw unauthenticated(header !== null)
        return inner.authenticate(input)
      }
      if (hasCookie(input.request.headers.get('cookie'), deps.sessionCookie)) {
        throw new ApiError('bad_request', 'Send a session cookie or a bearer token, not both.', { details: { reason: 'ambiguous_credentials' } })
      }
      if (route.auth !== 'oauth' && route.auth !== 'session_or_token') throw unauthenticated(true)
      const failed = failedTokens(deps.rateLimitStore, `oauth_failed|ip:${networkOf(input.clientIp)}`, OAUTH_FAILED_AUTH_PER_IP_PER_MINUTE, token)
      const blocked = await failed.blocked()
      if (blocked) {
        const retryAfter = Math.max(1, Math.ceil((blocked.resetAt - deps.now()) / 1000))
        throw new ApiError('rate_limited', undefined, { headers: { 'Retry-After': String(retryAfter) }, details: { retryAfterSeconds: retryAfter } })
      }
      const { principal, outcome } = await verifier.check(token, resource)
      if (!principal) {
        input.log.info('OAuth access token refused', { event: 'oauth_auth_failed', reason: outcome, resource })
        await failed.count()
        throw unauthenticated(true)
      }
      return principal
    },
  }
}
