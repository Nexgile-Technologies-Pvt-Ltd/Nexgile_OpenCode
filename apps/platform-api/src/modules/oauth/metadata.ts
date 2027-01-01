/**
 * The discovery documents (HND-06 step 3), public, cacheable for an hour and readable from every origin:
 * - `GET /.well-known/oauth-protected-resource/mcp`, `/api` and `/gateway` (RFC 9728): the resource, its authorization
 *   server (PLATFORM_PUBLIC_URL), scopes and bearer method. The path form is what `CraftOAuth` and the MCP SDK read
 *   first. `/gateway` (HND-05) names its one scope, `workspaces:connect`; the others and the server's document name
 *   the scopes any client may ask for, so a client that asks for every scope it reads is not refused.
 * - `GET /.well-known/oauth-authorization-server` (RFC 8414): the issuer, the endpoints under `/api/v1/oauth/`, public
 *   clients with PKCE S256 only, client ID metadata documents and `iss` in the authorization response (RFC 9207).
 * DOR-3: the scopes of Cowork's threads are named for `/mcp` and by the server while `cloud.start_outside` is on for anybody here (`cowork`).
 * CLI-1: signing in with a code (RFC 8628) is named while `cloud.terminal_program` is on for anybody here (`device`).
 * CLI-2: for `/api`, which only our own programs may ask for, those of the terminal are named while both are on. So a program on a computer knows
 * whether this server has them before it asks.
 * USE-2: `/api` names `data:read` while questions to the company map are on for anybody: our own programs ask them there, and write nothing into the map.
 * The SDK's `OAuthProtectedResourceMetadataSchema` and `OAuthMetadataSchema` parse both (metadata.test.ts).
 */
import { TERMINAL_OAUTH_SCOPES, COWORK_OAUTH_SCOPES, type MapOAuthScope, DEFAULT_OAUTH_SCOPES, DEVICE_GRANT_TYPE, GATEWAY_OAUTH_SCOPE, OAUTH_PATHS, type OAuthAuthorizationServerMetadata, type OAuthProtectedResourceMetadata, type OAuthResourcePath } from '@nexgile/platform-client'
import { resourceUrl } from './resources.ts'

/** `Cache-Control` of the three documents. */
export const METADATA_CACHE_CONTROL = 'public, max-age=3600'

/** The name a client may show for the protected resource. */
export const RESOURCE_NAME = 'Nexgile Specs'
/** The gateway's name (HND-05). */
export const GATEWAY_RESOURCE_NAME = 'Nexgile Cloud workspaces'

/** The issuer: PLATFORM_PUBLIC_URL without a trailing slash. */
export function issuerOf(publicUrl: string): string {
  return publicUrl.replace(/\/+$/, '')
}

/** What any client may ask for. `map`: the scopes of the company map that some organisation has (USE-8). */
export const scopesOf = (cowork: boolean, map: readonly MapOAuthScope[] = []) => [...DEFAULT_OAUTH_SCOPES, ...(cowork ? COWORK_OAUTH_SCOPES : []), ...map]

export function protectedResourceMetadata(publicUrl: string, path: OAuthResourcePath, cowork = false, terminal = false, map: readonly MapOAuthScope[] = []): OAuthProtectedResourceMetadata {
  return {
    resource: resourceUrl(publicUrl, path),
    authorization_servers: [issuerOf(publicUrl)],
    scopes_supported:
      path === '/gateway' ? [GATEWAY_OAUTH_SCOPE]
      : path === '/api' ? [...DEFAULT_OAUTH_SCOPES, ...(cowork && terminal ? TERMINAL_OAUTH_SCOPES : []), ...map.filter((scope) => scope === 'data:read')]
      : scopesOf(cowork, map),
    bearer_methods_supported: ['header'],
    resource_name: path === '/gateway' ? GATEWAY_RESOURCE_NAME : RESOURCE_NAME,
  }
}

export function authorizationServerMetadata(publicUrl: string, cowork = false, device = false, map: readonly MapOAuthScope[] = []): OAuthAuthorizationServerMetadata {
  const issuer = issuerOf(publicUrl)
  return {
    issuer,
    authorization_endpoint: `${issuer}${OAUTH_PATHS.authorize}`,
    token_endpoint: `${issuer}${OAUTH_PATHS.token}`,
    registration_endpoint: `${issuer}${OAUTH_PATHS.register}`,
    revocation_endpoint: `${issuer}${OAUTH_PATHS.revoke}`,
    ...(device ? { device_authorization_endpoint: `${issuer}${OAUTH_PATHS.deviceAuthorization}` } : {}),
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token', ...(device ? [DEVICE_GRANT_TYPE] as const : [])],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    revocation_endpoint_auth_methods_supported: ['none'],
    scopes_supported: scopesOf(cowork, map),
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
  }
}
