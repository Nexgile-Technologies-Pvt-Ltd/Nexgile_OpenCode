/**
 * OAuth 2.1 sign-in for MCP clients and the desktop app (HND-06, docs/cloud/oauth.md): platform-api is the
 * authorization server, and the issuer is PLATFORM_PUBLIC_URL.
 *
 * GET  /.well-known/oauth-authorization-server         oauth.serverMetadata        RFC 8414
 * GET  /.well-known/oauth-protected-resource/mcp       oauth.resourceMetadataMcp   RFC 9728, the Specs MCP endpoint
 * GET  /.well-known/oauth-protected-resource/api       oauth.resourceMetadataApi   RFC 9728, the REST API (first-party clients)
 * GET  /.well-known/oauth-protected-resource/gateway   oauth.resourceMetadataGateway RFC 9728, the runner gateway (the desktop app, HND-05)
 * POST /api/v1/oauth/register                          oauth.register              RFC 7591, public clients only
 * GET  /api/v1/oauth/authorize                         oauth.authorize             302 to the consent page, the client or the error page
 * POST /api/v1/oauth/token                             oauth.token                 code exchange and refresh (form body)
 * POST /api/v1/oauth/revoke                            oauth.revoke                RFC 7009 (form body), always 200
 * POST /api/v1/oauth/device_authorization              oauth.deviceAuthorization   RFC 8628 (form body): a program without a browser asks for a code
 * POST /api/v1/oauth/device                            oauth.device.open           the person types the code of the program (session, CSRF)
 * GET  /api/v1/oauth/requests/:requestId               oauth.requests.get          the consent page's request (session)
 * POST /api/v1/oauth/requests/:requestId/decision      oauth.requests.decide       Allow or Cancel (session, CSRF)
 * GET  /api/v1/me/oauth-grants                         me.oauthGrants.list         Connected apps: the person's grants (session)
 * DELETE /api/v1/me/oauth-grants/:grantId              me.oauthGrants.revoke       Connected apps: Revoke (session, CSRF)
 *
 * The protocol routes are public, read no cookie and answer every origin (`cors: 'any'`, but authorize, which a
 * browser navigates to), so browser-based MCP clients work. The discovery documents may be cached for an hour. The
 * consent routes are the web app's: the signed-in person, with PLT-03's CSRF check.
 *
 * Registration takes its body as JSON read by the handler (`rawBody`), because RFC 7591 §2 says unknown client
 * metadata is ignored rather than refused, and its refusals are OAuth error bodies (`invalid_client_metadata`,
 * `invalid_redirect_uri`, RFC 7591 §3.2.2), not the API's validation error.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'

/**
 * What a client may ask for: `specs:read` (the read tools), `specs:write` (status, links, comments, suggestions) and,
 * for the first-party desktop client only, `workspaces:connect` (HND-05: open a cloud workspace through the runner
 * gateway with a `/gateway` token) and `skills:read` / `skills:write` (SAG-03: the Skills Library over `/api`). `cowork:read` and
 * `cowork:write` (DOR-3): see the workspaces and threads of Cowork at `/mcp`, and start threads, write to them and stop them.
 * `cowork:approve` (CLI-2): say yes or no to what a thread asks, from the terminal; for our own program only. `company_map:read`,
 * `company_map:write` and `data:read` (USE-8): see the company map at `/mcp`, propose changes of it, and ask the company's sources with its words.
 */
export const OAUTH_SCOPES = ['specs:read', 'specs:write', 'workspaces:connect', 'skills:read', 'skills:write', 'cowork:read', 'cowork:write', 'cowork:approve', 'company_map:read', 'company_map:write', 'data:read'] as const
export type OAuthScope = (typeof OAUTH_SCOPES)[number]

/** Threads of Cowork for other AI tools (DOR-3). They exist for a person while `cloud.start_outside` is on in an organisation of theirs. */
export const COWORK_OAUTH_SCOPES = ['cowork:read', 'cowork:write'] as const satisfies readonly OAuthScope[]
export type CoworkOAuthScope = (typeof COWORK_OAUTH_SCOPES)[number]

/** The person's yes or no to what a thread asks to be allowed (CLI-2). Only our own program is given it: an agent does not approve its own work. */
export const APPROVE_OAUTH_SCOPE = 'cowork:approve' satisfies OAuthScope
/** What our own program on somebody's computer asks for to work with threads in the cloud. */
export const TERMINAL_OAUTH_SCOPES = [...COWORK_OAUTH_SCOPES, APPROVE_OAUTH_SCOPE] as const satisfies readonly OAuthScope[]
export const isCoworkOAuthScope = (scope: string): scope is CoworkOAuthScope | typeof APPROVE_OAUTH_SCOPE => (TERMINAL_OAUTH_SCOPES as readonly string[]).includes(scope)

/**
 * The company map and the company's sources for other AI tools (USE-8), each a right of its own. They exist for a person while `cloud.company_map` is on in an organisation of theirs. No scope
 * approves anything in the map.
 */
export const MAP_OAUTH_SCOPES = ['company_map:read', 'company_map:write', 'data:read'] as const satisfies readonly OAuthScope[]
export type MapOAuthScope = (typeof MAP_OAUTH_SCOPES)[number]
export const isMapOAuthScope = (scope: string): scope is MapOAuthScope => (MAP_OAUTH_SCOPES as readonly string[]).includes(scope)

/** The scope of a gateway token (HND-05). Only first-party clients may ask for it, and only by name. */
export const GATEWAY_OAUTH_SCOPE = 'workspaces:connect' satisfies OAuthScope

/**
 * Scopes only first-party clients may be given: never in a request that names no scope, never for another client.
 * SAG-03's `skills:read` and `skills:write` are the desktop app's Skills Library calls (publish, install for me, load).
 */
export const FIRST_PARTY_ONLY_OAUTH_SCOPES: readonly OAuthScope[] = [GATEWAY_OAUTH_SCOPE, 'skills:read', 'skills:write', APPROVE_OAUTH_SCOPE]

/** What a request that names no scope gets: every scope but the first-party-only ones, those of Cowork and those of the company map, which a client asks for by name. */
export const DEFAULT_OAUTH_SCOPES: readonly OAuthScope[] = OAUTH_SCOPES.filter((s) => !FIRST_PARTY_ONLY_OAUTH_SCOPES.includes(s) && !isCoworkOAuthScope(s) && !isMapOAuthScope(s))

/** `first_party`: seeded by the migration; `registered`: RFC 7591; `metadata_document`: an `https` client id. */
export const OAUTH_CLIENT_KINDS = ['first_party', 'registered', 'metadata_document'] as const
export type OAuthClientKind = (typeof OAUTH_CLIENT_KINDS)[number]

/** The resources a token can be for, as paths of PLATFORM_PUBLIC_URL (the identifiers are `<public URL><path>`). */
export const OAUTH_RESOURCE_PATHS = ['/mcp', '/api', '/gateway'] as const
export type OAuthResourcePath = (typeof OAUTH_RESOURCE_PATHS)[number]

/** The runner gateway's resource (HND-05): a token for it opens a cloud workspace from the desktop app, and nothing else. */
export const GATEWAY_RESOURCE_PATH = '/gateway' satisfies OAuthResourcePath

/** The desktop app's client (the Nexgile account sign-in already uses `nexgile-desktop` with the account server). */
export const FIRST_PARTY_CLIENT_ID = 'nexgile-desktop-cloud'

/** The OAuth endpoints, relative to PLATFORM_PUBLIC_URL. */
export const OAUTH_PATHS = {
  authorize: '/api/v1/oauth/authorize',
  token: '/api/v1/oauth/token',
  register: '/api/v1/oauth/register',
  revoke: '/api/v1/oauth/revoke',
  deviceAuthorization: '/api/v1/oauth/device_authorization',
} as const

/** The switch of the terminal program (CLI-1): its page, and its sign-in with a code. */
export const TERMINAL_PROGRAM_FLAG = 'cloud.terminal_program'

/** `grant_type` of a sign-in with a code (RFC 8628 §3.4). */
export const DEVICE_GRANT_TYPE = 'urn:ietf:params:oauth:grant-type:device_code'

/** What a code is written with: no vowels, so that it is never a word, and nothing that looks like a digit (RFC 8628 §6.1). */
export const DEVICE_USER_CODE_SIGNS = 'BCDFGHJKLMNPQRSTVWXZ'
export const DEVICE_USER_CODE_LENGTH = 8
const USER_CODE = new RegExp(`^[${DEVICE_USER_CODE_SIGNS}]{${DEVICE_USER_CODE_LENGTH}}$`)

/** The code that somebody typed, whatever spaces, dashes and small letters it has; null when it can be none. */
export function deviceUserCode(typed: string): string | null {
  const code = typed.normalize('NFKC').toUpperCase().replace(/[\s\p{Pd}._]/gu, '')
  return USER_CODE.test(code) ? code : null
}

/** The code as people read it: `WDJB-MJHT`. */
export const shownDeviceUserCode = (code: string): string => `${code.slice(0, DEVICE_USER_CODE_LENGTH / 2)}-${code.slice(DEVICE_USER_CODE_LENGTH / 2)}`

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
  /** Named while `cloud.terminal_program` is on for anybody here (RFC 8628 §4). */
  device_authorization_endpoint: Url.optional(),
  response_types_supported: z.array(z.literal('code')).length(1),
  grant_types_supported: z.array(z.enum(['authorization_code', 'refresh_token', DEVICE_GRANT_TYPE])).max(3),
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

/** The web app's pages of the flow (same origin as the API): the consent page, the error page, and where the code of a program is typed. */
export const OAUTH_WEB_PATHS = { consent: '/oauth/consent', error: '/oauth/error', device: '/oauth/device' } as const

/**
 * Why the error page is shown instead of sending the browser back to the client (a client or redirect URI that cannot
 * be trusted with the answer, RFC 6749 §4.1.2.1): `code` of `/oauth/error?code=…`.
 */
export const OAUTH_ERROR_PAGE_CODES = ['invalid_request', 'unknown_client', 'client_disabled', 'client_document', 'registration_disabled', 'invalid_redirect_uri', 'request_expired'] as const
export type OAuthErrorPageCode = (typeof OAUTH_ERROR_PAGE_CODES)[number]

const Text = (max: number) => z.string().max(max)

/**
 * The authorization request's query. Not strict: RFC 6749 §3.1 says unknown parameters are ignored, and every value is
 * checked by the handler, which decides between the error page and an error sent to the client. `resource` may repeat
 * (RFC 8707: a first-party client asks for several).
 */
export const OAuthAuthorizeQuery = z.object({
  response_type: Text(64).optional(),
  client_id: Text(2048).optional(),
  redirect_uri: Text(4096).optional(),
  code_challenge: Text(256).optional(),
  code_challenge_method: Text(64).optional(),
  state: Text(4096).optional(),
  scope: Text(1024).optional(),
  resource: z.union([Text(2048), z.array(Text(2048)).max(10)]).optional(),
})
export type OAuthAuthorizeQuery = z.infer<typeof OAuthAuthorizeQuery>

/** What a program without a browser gets (RFC 8628 §3.2): a code for itself, and one for the person to type. */
export const OAuthDeviceAuthorization = z.strictObject({
  device_code: z.string().min(1).max(200),
  user_code: z.string().min(1).max(20),
  verification_uri: Url,
  verification_uri_complete: Url,
  expires_in: z.number().int().min(1),
  interval: z.number().int().min(1),
})
export type OAuthDeviceAuthorization = z.infer<typeof OAuthDeviceAuthorization>

/** The code as somebody typed it. */
export const OAuthDeviceOpen = z.strictObject({ userCode: z.string().trim().min(1).max(40) })
/** The request that the consent page asks about. */
export const OAuthDeviceOpened = z.strictObject({ requestId: Id })

/** A token answer (RFC 6749 §5.1): opaque bearer tokens, never stored by the server in the clear. */
export const OAuthTokenResponse = z.strictObject({
  access_token: z.string().min(1).max(200),
  token_type: z.literal('Bearer'),
  expires_in: z.number().int().min(1),
  refresh_token: z.string().min(1).max(200),
  scope: z.string().max(200),
})
export type OAuthTokenResponse = z.infer<typeof OAuthTokenResponse>

const RequestParams = z.strictObject({ requestId: Id })

/** Organisations that the consent page names. */
export const COWORK_IN_MAX = 20

/** What the consent page shows: who asks, where the answer goes, and what for. */
export const OAuthConsentRequest = z.strictObject({
  id: Id,
  client: z.strictObject({
    id: z.string().min(1).max(200),
    name: z.string().min(1).max(100),
    kind: z.enum(OAUTH_CLIENT_KINDS),
    /** The host of a metadata document's URL or of `client_uri` ("from example.com"); null when there is none. */
    host: z.string().max(255).nullable(),
    /** True only for Nexgile's own clients ("Verified by Nexgile"). */
    verified: z.boolean(),
  }),
  /** The host name of the redirect URI, which the page shows (the MCP specification asks for it). */
  redirectHost: z.string().max(255),
  /** Every redirect URI of the client is on this computer: the page warns to allow only a sign-in you started. */
  loopbackOnly: z.boolean(),
  /** Each requested scope, and whether the person's grant already covers it. */
  scopes: z.array(z.strictObject({ scope: z.enum(OAUTH_SCOPES), granted: z.boolean() })).min(1).max(OAUTH_SCOPES.length),
  /**
   * Where the scopes of Cowork count: the names of the person's organisations that have it on. Absent: none of these scopes is asked for,
   * or they were left out for a person without such an organisation. Empty: they are all that is asked for, so there is nothing to allow.
   */
  coworkIn: z.array(z.string().max(200)).max(COWORK_IN_MAX).optional(),
  /** The same for the company map and the company's sources (USE-8): the organisations that have them on and let other AI tools in. */
  mapIn: z.array(z.string().max(200)).max(COWORK_IN_MAX).optional(),
  resources: z.array(z.enum(OAUTH_RESOURCE_PATHS)).min(1).max(OAUTH_RESOURCE_PATHS.length),
  /**
   * A sign-in with a code (RFC 8628): whoever began it is not in this browser, so the page asks every time, and says what is known of them.
   * `isHere`: the program asked from the address that this browser has; null when the two can not be compared.
   */
  device: z.strictObject({
    userCode: z.string().min(1).max(20),
    askedFrom: z.string().max(64).nullable(),
    isHere: z.boolean().nullable(),
    askedAt: Timestamp,
    program: z.string().max(200).nullable(),
  }).optional(),
  /**
   * Nothing reads it any more, and the platform always says false: nobody is allowed without a press. A page of a release until 1 January 2027 cannot
   * read the answer without it (scripts/deploy/open-pages.ts), so nobody could allow a program while the next release goes out.
   */
  covered: z.boolean().optional(),
  expiresAt: Timestamp,
})
export type OAuthConsentRequest = z.infer<typeof OAuthConsentRequest>

/** Allow or Cancel. `scopes`, when sent, narrows what is granted (Allow read only): a subset of the requested scopes. */
export const OAuthConsentDecision = z.strictObject({
  allow: z.boolean(),
  scopes: z.array(z.enum(OAUTH_SCOPES)).min(1).max(OAUTH_SCOPES.length).optional(),
})
export type OAuthConsentDecision = z.infer<typeof OAuthConsentDecision>

/** Where the browser goes next: the client's redirect URI with `code` (or `error`), `state` and `iss`. */
export const OAuthConsentRedirect = z.strictObject({ redirectTo: z.string().min(1).max(8192) })
export type OAuthConsentRedirect = z.infer<typeof OAuthConsentRedirect>

/** The app of a grant on Connected apps: its name, kind and the host it comes from (as on the consent page). */
const OAuthGrantClient = z.strictObject({
  id: z.string().min(1).max(200),
  name: z.string().min(1).max(100),
  kind: z.enum(OAUTH_CLIENT_KINDS),
  host: z.string().max(255).nullable(),
  verified: z.boolean(),
})

/** What the app last said about itself on the token endpoint (its `User-Agent`), or null. */
export const OAuthLastClientInfo = z.strictObject({ userAgent: z.string().max(200).optional() })

/** One live grant of the person on Connected apps (`/account/connected-apps`). */
export const OAuthGrantItem = z.strictObject({
  id: Id,
  client: OAuthGrantClient,
  /** Empty when it has only what a newer release gave it, which this one does not know: it can still be disconnected. */
  scopes: z.array(z.enum(OAUTH_SCOPES)).max(OAUTH_SCOPES.length),
  resources: z.array(z.enum(OAUTH_RESOURCE_PATHS)).max(OAUTH_RESOURCE_PATHS.length),
  createdAt: Timestamp,
  lastUsedAt: Timestamp.nullable(),
  lastClientInfo: OAuthLastClientInfo.nullable(),
})
export type OAuthGrantItem = z.infer<typeof OAuthGrantItem>

/** Most live grants one person has: a new one past it revokes the one used longest ago (`endedByLimit`). */
export const OAUTH_MAX_LIVE_GRANTS = 50

/**
 * The person's live grants, the most recently used first, and the grants Nexgile ended in the last 30 days because a
 * new one went past `OAUTH_MAX_LIVE_GRANTS` (the page tells the person which apps were signed out).
 */
export const OAuthGrantsList = z.strictObject({
  grants: z.array(OAuthGrantItem).max(OAUTH_MAX_LIVE_GRANTS),
  endedByLimit: z.array(z.strictObject({ id: Id, client: OAuthGrantClient, revokedAt: Timestamp })).max(100),
  limit: z.number().int().min(1),
})
export type OAuthGrantsList = z.infer<typeof OAuthGrantsList>

const GrantParams = z.strictObject({ grantId: Id })

const FORM = { contentTypes: ['application/x-www-form-urlencoded'], timeoutSeconds: 10 } as const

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
  'oauth.resourceMetadataGateway': defineRoute({
    id: 'oauth.resourceMetadataGateway',
    method: 'GET',
    path: '/.well-known/oauth-protected-resource/gateway',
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
  'oauth.authorize': defineRoute({
    id: 'oauth.authorize',
    method: 'GET',
    path: OAUTH_PATHS.authorize,
    query: OAuthAuthorizeQuery,
    response: { kind: 'redirect' },
    status: 302,
    auth: 'public',
    scope: 'none',
  }),
  'oauth.token': defineRoute({
    id: 'oauth.token',
    method: 'POST',
    path: OAUTH_PATHS.token,
    rawBody: FORM,
    maxBodyBytes: 8192,
    response: z.union([OAuthTokenResponse, OAuthErrorBody]),
    ...PUBLIC_DOCUMENT,
  }),
  'oauth.revoke': defineRoute({
    id: 'oauth.revoke',
    method: 'POST',
    path: OAUTH_PATHS.revoke,
    rawBody: FORM,
    maxBodyBytes: 8192,
    response: z.union([z.strictObject({}), OAuthErrorBody]),
    ...PUBLIC_DOCUMENT,
  }),
  'oauth.deviceAuthorization': defineRoute({
    id: 'oauth.deviceAuthorization',
    method: 'POST',
    path: OAUTH_PATHS.deviceAuthorization,
    rawBody: FORM,
    maxBodyBytes: 8192,
    response: z.union([OAuthDeviceAuthorization, OAuthErrorBody]),
    ...PUBLIC_DOCUMENT,
  }),
  'oauth.device.open': defineRoute({
    id: 'oauth.device.open',
    method: 'POST',
    path: '/api/v1/oauth/device',
    body: OAuthDeviceOpen,
    response: OAuthDeviceOpened,
    auth: 'session',
    scope: 'user',
  }),
  'oauth.requests.get': defineRoute({
    id: 'oauth.requests.get',
    method: 'GET',
    path: '/api/v1/oauth/requests/:requestId',
    params: RequestParams,
    response: OAuthConsentRequest,
    auth: 'session',
    scope: 'user',
  }),
  'oauth.requests.decide': defineRoute({
    id: 'oauth.requests.decide',
    method: 'POST',
    path: '/api/v1/oauth/requests/:requestId/decision',
    params: RequestParams,
    body: OAuthConsentDecision,
    response: OAuthConsentRedirect,
    auth: 'session',
    scope: 'user',
  }),
  'me.oauthGrants.list': defineRoute({
    id: 'me.oauthGrants.list',
    method: 'GET',
    path: '/api/v1/me/oauth-grants',
    response: OAuthGrantsList,
    auth: 'session',
    scope: 'user',
  }),
  'me.oauthGrants.revoke': defineRoute({
    id: 'me.oauthGrants.revoke',
    method: 'DELETE',
    path: '/api/v1/me/oauth-grants/:grantId',
    params: GrantParams,
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'user',
  }),
} as const
