/**
 * OAuth 2.1 sign-in for MCP clients and the desktop app (HND-06, docs/cloud/oauth.md): platform-api is the
 * authorization server, and the issuer is PLATFORM_PUBLIC_URL.
 *
 * GET  /.well-known/oauth-authorization-server         oauth.serverMetadata        RFC 8414
 * GET  /.well-known/oauth-protected-resource/mcp       oauth.resourceMetadataMcp   RFC 9728, the Specs MCP endpoint
 * GET  /.well-known/oauth-protected-resource/api       oauth.resourceMetadataApi   RFC 9728, the REST API (first-party clients)
 * POST /api/v1/oauth/register                          oauth.register              RFC 7591, public clients only
 *
 * Every route here is public, reads no cookie and answers every origin (`cors: 'any'`), so browser-based MCP clients
 * work. The discovery documents may be cached for an hour.
 *
 * Registration takes its body as JSON read by the handler (`rawBody`), because RFC 7591 §2 says unknown client
 * metadata is ignored rather than refused, and its refusals are OAuth error bodies (`invalid_client_metadata`,
 * `invalid_redirect_uri`, RFC 7591 §3.2.2), not the API's validation error.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'

/** What a client may ask for: `specs:read` (the read tools) and `specs:write` (status, links, comments, suggestions). */
export const OAUTH_SCOPES = ['specs:read', 'specs:write'] as const
export type OAuthScope = (typeof OAUTH_SCOPES)[number]

/** `first_party`: seeded by the migration; `registered`: RFC 7591; `metadata_document`: an `https` client id. */
export const OAUTH_CLIENT_KINDS = ['first_party', 'registered', 'metadata_document'] as const
export type OAuthClientKind = (typeof OAUTH_CLIENT_KINDS)[number]

/** The resources a token can be for, as paths of PLATFORM_PUBLIC_URL (the identifiers are `<public URL><path>`). */
export const OAUTH_RESOURCE_PATHS = ['/mcp', '/api'] as const
export type OAuthResourcePath = (typeof OAUTH_RESOURCE_PATHS)[number]

/** The desktop app's client (the Nexgile account sign-in already uses `nexgile-desktop` with the account server). */
export const FIRST_PARTY_CLIENT_ID = 'nexgile-desktop-cloud'

/** The OAuth endpoints, relative to PLATFORM_PUBLIC_URL. */
export const OAUTH_PATHS = {
  authorize: '/api/v1/oauth/authorize',
  token: '/api/v1/oauth/token',
  register: '/api/v1/oauth/register',
  revoke: '/api/v1/oauth/revoke',
} as const

const Url = z.string().min(1).max(2048)

export const OAuthProtectedResourceMetadata = z.strictObject({
  resource: Url,
  authorization_servers: z.array(Url).length(1),
  scopes_supported: z.array(z.enum(OAUTH_SCOPES)).max(OAUTH_SCOPES.length),
  bearer_methods_supported: z.array(z.literal('header')).length(1),
  resource_name: z.string().max(100),
})
export type OAuthProtectedResourceMetadata = z.infer<typeof OAuthProtectedResourceMetadata>

export const OAuthAuthorizationServerMetadata = z.strictObject({
  issuer: Url,
  authorization_endpoint: Url,
  token_endpoint: Url,
  registration_endpoint: Url,
  revocation_endpoint: Url,
  response_types_supported: z.array(z.literal('code')).length(1),
  grant_types_supported: z.array(z.enum(['authorization_code', 'refresh_token'])).max(2),
  code_challenge_methods_supported: z.array(z.literal('S256')).length(1),
  token_endpoint_auth_methods_supported: z.array(z.literal('none')).length(1),
  revocation_endpoint_auth_methods_supported: z.array(z.literal('none')).length(1),
  scopes_supported: z.array(z.enum(OAUTH_SCOPES)).max(OAUTH_SCOPES.length),
  client_id_metadata_document_supported: z.literal(true),
  authorization_response_iss_parameter_supported: z.literal(true),
})
export type OAuthAuthorizationServerMetadata = z.infer<typeof OAuthAuthorizationServerMetadata>

/** The OAuth error body (RFC 6749 §5.2, RFC 7591 §3.2.2): a code and a sentence; never a token or a client secret. */
export const OAuthErrorBody = z.strictObject({
  error: z.string().min(1).max(64).regex(/^[a-z_]+$/),
  error_description: z.string().max(500).optional(),
})
export type OAuthErrorBody = z.infer<typeof OAuthErrorBody>

/** A registered client as RFC 7591 §3.2.1 answers it: public, so no `client_secret`. */
export const OAuthRegisteredClient = z.strictObject({
  client_id: z.string().min(1).max(200),
  client_id_issued_at: z.number().int().min(0),
  client_name: z.string().min(1).max(100),
  redirect_uris: z.array(Url).min(1).max(10),
  grant_types: z.array(z.enum(['authorization_code', 'refresh_token'])).min(1).max(2),
  response_types: z.array(z.literal('code')).length(1),
  token_endpoint_auth_method: z.literal('none'),
  scope: z.string().max(200),
  client_uri: Url.optional(),
  software_id: z.string().max(200).optional(),
  software_version: z.string().max(100).optional(),
})
export type OAuthRegisteredClient = z.infer<typeof OAuthRegisteredClient>

/** Most redirect URIs one client may register. */
export const OAUTH_MAX_REDIRECT_URIS = 10

const PUBLIC_DOCUMENT = { auth: 'public', scope: 'none', cors: 'any' } as const

export const OAUTH_ROUTES = {
  'oauth.serverMetadata': defineRoute({
    id: 'oauth.serverMetadata',
    method: 'GET',
    path: '/.well-known/oauth-authorization-server',
    response: OAuthAuthorizationServerMetadata,
    ...PUBLIC_DOCUMENT,
  }),
  'oauth.resourceMetadataMcp': defineRoute({
    id: 'oauth.resourceMetadataMcp',
    method: 'GET',
    path: '/.well-known/oauth-protected-resource/mcp',
    response: OAuthProtectedResourceMetadata,
    ...PUBLIC_DOCUMENT,
  }),
  'oauth.resourceMetadataApi': defineRoute({
    id: 'oauth.resourceMetadataApi',
    method: 'GET',
    path: '/.well-known/oauth-protected-resource/api',
    response: OAuthProtectedResourceMetadata,
    ...PUBLIC_DOCUMENT,
  }),
  'oauth.register': defineRoute({
    id: 'oauth.register',
    method: 'POST',
    path: OAUTH_PATHS.register,
    rawBody: { contentTypes: ['application/json'], timeoutSeconds: 10 },
    maxBodyBytes: 16_384,
    response: z.union([OAuthRegisteredClient, OAuthErrorBody]),
    status: 201,
    idempotency: { refuse: 'each registration makes a new client, and an anonymous caller has no key to store an answer under' },
    ...PUBLIC_DOCUMENT,
  }),
} as const
