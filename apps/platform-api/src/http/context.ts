/**
 * The request context every handler gets, and the Hono environment of the platform-api apps.
 */
import type { AnyRouteDef } from '@nexgile/platform-client'
import type { OrgScope } from '../authz/authorize.ts'
import type { PlatformConfig } from '../config.ts'
import type { Logger } from '../observability/logger.ts'
import type { Waited } from './waited.ts'

/**
 * Who is calling, with `kind` as the discriminator. `user` is a signed-in person (PLT-03 fills it from the session
 * cookie). A new variant also needs a case in `principalKey` (middleware/idempotency.ts), which TypeScript enforces.
 *
 * `api_token` (PLT-14, modules/api-tokens): a bearer token of one organisation. `userId` is the owner of a personal
 * token and the creator of a service token; `serviceRole` is a service token's role (a personal token acts with its
 * owner's current role, read in the request transaction).
 *
 * `runner` (PLT-15, modules/runners/credentials.ts): a runner instance, by the credential it sent. Its organisation and
 * workspace come from the credential, never from the request. `credential` is `bootstrap` only on `runner.register`.
 *
 * `identityProviderId` of `user` (PLT-18): the organisation identity provider the session came from, null for the
 * default provider. Only the session authenticator sets it, and single sign-on enforcement (authz/sso-enforcement.ts)
 * applies only to principals that have it, so a principal a service makes for itself (the notifier, a job) is not
 * subject to it.
 *
 * `oauth` (HND-06, modules/oauth/verify.ts): a person through an OAuth client, by an access token for one resource.
 * It reaches `oauth` routes, and `session_or_token` routes when the token is for `/api` (first-party clients).
 */
export type Principal =
  | { kind: 'anonymous' }
  | { kind: 'operator'; name: string }
  | { kind: 'user'; userId: string; sessionId: string; identityProviderId?: string | null }
  | ApiTokenPrincipal
  | RunnerPrincipal
  | OAuthPrincipal

/** A person through an OAuth client and grant (HND-06): what `verifyAccessToken` returns. */
export interface OAuthPrincipal {
  kind: 'oauth'
  userId: string
  clientId: string
  clientName: string
  grantId: string
  /** OAuth scope names (`specs:read`, `specs:write`), mapped to actions by `OAUTH_SCOPE_ACTIONS` (authz/scopes.ts). */
  scopes: readonly string[]
  /** The resource identifier the token is for: `<PLATFORM_PUBLIC_URL>/mcp` or `/api`. */
  resource: string
  /** When the token expires, in seconds since the epoch (as the MCP SDK's `AuthInfo`). */
  expiresAt: number
  /**
   * The organisation's identity provider the person had signed in through when they allowed the app, until that sign-in
   * ends (PLT-18's enforcement); null or absent for any other.
   */
  identityProviderId?: string | null
  /** This one sign-in of the app, on one computer: its tokens renew each other, and signing out there ends it. The grant stays. Absent where no token was shown. */
  familyId?: string
}

export interface ApiTokenPrincipal {
  kind: 'api_token'
  tokenId: string
  orgId: string
  tokenKind: 'personal' | 'service'
  userId: string
  scopes: readonly string[]
  serviceRole: 'admin' | 'editor' | 'viewer' | null
  /** The rights of the organisation's own roles that a service token has (CTL-3). */
  serviceRights?: readonly string[]
}

export interface RunnerPrincipal {
  kind: 'runner'
  runnerInstanceId: string
  orgId: string
  workspaceId: string
  /**
   * The workspace whose repositories, secrets, AI settings, Skills and events are this runner's: `workspaceId` itself, or for the machine
   * of a thread (MCH-1) the workspace that the thread belongs to.
   */
  homeWorkspaceId: string
  /** The `runner_credentials` row (never the token). */
  credentialId: string
  credential: 'bootstrap' | 'session'
  /** MCH-9: the machine of the organisation on which the workspace lies. Absent: our cloud. */
  ownMachineId?: string | null
}

export type PrincipalKind = Principal['kind']

export const ANONYMOUS: Principal = Object.freeze({ kind: 'anonymous' }) as Principal

/** What a handler adds to the audit event the binder writes after it (PLT-10 replaces this with its AuditSink). */
export interface AuditDetails {
  /** Ids of what the action touched, for example `{ org_id, workspace_id }`. Ids only, never names or email addresses. */
  target?: Record<string, string>
  details?: Record<string, unknown>
}

export interface RequestContext {
  requestId: string
  /** The caller's address (socket address, or from X-Forwarded-For when PLATFORM_TRUST_PROXY_HOPS is set). */
  clientIp: string
  principal: Principal
  route: AnyRouteDef
  config: PlatformConfig
  /** Logger bound to this request (request_id, route, trace ids). */
  log: Logger
  /** Aborted when the request times out or the client goes away: pass it to database and HTTP calls. */
  signal: AbortSignal
  /** How long it waited because the caller asked for it (`onPurpose` in waited.ts). Absent in tests of a part. */
  waited?: Waited
  /** Request headers. */
  headers: Headers
  /** Headers to add to the response (for example `Set-Cookie`, `Location`, `Retry-After`). */
  responseHeaders: Headers
  traceId: string
  spanId: string
  /**
   * Attributes the request's span ends with, besides the route's: OPS-04's request attributes (docs/cloud/observability.md),
   * ids only, never names. The binder sets `nexgile.org.id` and `nexgile.workspace.id` from the path; a module adds its
   * own (Specs: `nexgile.spec_project.id`).
   */
  spanAttributes: Record<string, string>
  /** Fill in to describe the audited action. */
  audit: AuditDetails
  /**
   * Organisation routes (PLT-04): the organisation of the path, the caller's role in it and the transaction the
   * binder read the membership in (`orgScope(ctx)` in authz/authorize.ts). Absent on other routes.
   */
  org?: OrgScope
}

/** Values the middleware keeps on the Hono context. */
export interface AppVariables {
  requestId: string
  clientIp: string
  traceId: string
  spanId: string
  /** The time that the request waited because its caller asked for it (`RequestContext.waited`). */
  waited: Waited
  /** The request span's attributes (`RequestContext.spanAttributes`). */
  spanAttributes: Record<string, string>
  log: Logger
  principal: Principal
  route: AnyRouteDef | undefined
  routeId: string
  abort: AbortController
  signal: AbortSignal
  responseHeaders: Headers
  /** The request carried a Cookie or Authorization header. */
  credentialed: boolean
  /** A CORS preflight for a `cors: 'any'` route answered every origin (the security headers keep its CORS headers). */
  corsAny?: boolean
  /** A module set this request's CORS headers itself (HND-01's `/mcp`, with MCP_ALLOWED_ORIGINS): the security headers keep them. */
  corsByModule?: boolean
  /** A `rawBody` route's body, read from the start of the request (`bodyLimitMiddleware`). */
  rawBodyStream?: ReadableStream<Uint8Array>
}

export interface AppBindings {
  /** The socket address of the caller, set by the server's fetch wrapper. */
  socketIp?: string
  /** Lets this request go without data for so many seconds before the server closes its connection; set like `socketIp`. */
  allowSilence?: (seconds: number) => void
}

export interface AppEnv {
  Bindings: AppBindings
  Variables: AppVariables
}
