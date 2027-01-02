/**
 * The route binder: binds the route table (packages/platform-client) to handlers, with every check in one place.
 *
 * Startup stops, naming the route, when a route has no handler, an unsafe method has `audit: null`, a public route
 * has no reason, a route has no rate limit (or an `exempt` one outside `health.*`), a `runner` or `operator` route is
 * bound to the public listener, a route breaks a structural route rule (`scope` against its path, `idempotency` on a
 * create route; `structuralRouteProblems` of packages/platform-client), or the table is inconsistent (duplicate ids,
 * paths, or path parameters without a schema). Each route is logged once at startup with its reasons (`route_bound`).
 *
 * Per-request order (after the app-wide request id, client IP and security headers): body limit → content type →
 * Origin → authenticate → CSRF → rate limit → request timeout → handler (principal check, token scope, the legal
 * documents' acceptance (OPS-14, legal/acceptance.ts), Idempotency-Key header check, input validation, authorization, feature flags, stored answer lookup (middleware/idempotency.ts), the
 * handler, response check, audit, storing the answer). A `session` GET redirect route with `signedOut` takes a caller
 * without a usable session to its handler as `anonymous` (WEB-16's source callback) instead of answering 401.
 *
 * Feature flags (OPS-16): a route that a flag of the registry gates (`gates.routes`, flags/registry.ts) answers 403
 * `feature_disabled` with `details.flag` while that flag is off for the caller: evaluated for the path's organisation
 * after authorization (so someone outside the organisation still gets 404) and for the signed-in person. A flag can also gate a
 * route for API tokens alone (`gates.tokenRoutes`, OPN-1).
 *
 * Organisation routes (`scope: 'org'`, not public) declare `authz: { action, orgFrom: 'params.orgId', resource? }`
 * (PLT-04); startup refuses a function rule there and an `OrgAuthz` anywhere else. The binder then runs
 * `authorize()`'s decision, the stored answer lookup, the handler and the response check in one
 * `Db.withOrg(orgId, { userId })` transaction (`ctx.org`), so the membership is read in the transaction of the work
 * and an answer that fails its schema rolls the change back. A refusal answers 404 (not a member, a deleted
 * organisation, a resource of another organisation) or 403 (the role or token scope), logs `authz_denied` and
 * writes the audit event `authz.denied` (action, reason).
 */
import { asOneRequest, asReader, isDbUnavailable, wholeJson, wholeText, type OrgTx } from '@nexgile/db'
import {
  type FlagKey,
  UNSAFE_METHODS,
  isNonJsonResponse,
  pathParamNames,
  responseKind,
  type AnyRouteDef,
  type IsAnyRoute,
  type HttpMethod,
  type RouteBody,
  type RouteParams,
  type RouteQuery,
  structuralRouteProblems,
  type RouteTable,
  type ValidationIssue,
} from '@nexgile/platform-client'
import type { Context, Hono } from 'hono'
import { timeout } from 'hono/timeout'
import { z } from 'zod'
import { AUDIT_ACTION_PATTERN, type AuditAction, type AuditEvent } from '../audit.ts'
import { isAuditAction } from '../audit/catalogue.ts'
import { routeGates, switchedOff, tokenRouteGates } from '../flags/registry.ts'
import { isAction, type Action } from '../authz/actions.ts'
import { AREA_ROUTES } from '../authz/area-routes.ts'
import { GUEST_PROJECT_ROUTES } from '../authz/guest-project-routes.ts'
import { HANDOVER_ROUTES } from '../authz/handover-routes.ts'
import { AuthzRefusal, bindAuthorizer, deniedError, isServiceToken, memberIdOf, refusalBehind, type AuthzTarget, type Denied, type OrgScope, type ResourceRef } from '../authz/authorize.ts'
import { isOAuthScope, isScope, scopesCover } from '../authz/scopes.ts'
import { studioProjectOf } from '../authz/studio-project.ts'
import { ReadersToCheck } from '../knowledge/readers/fresh.ts'
import { onceOutside, untilEnded } from '../modules/address-lists/streams.ts'
import { recordBreakGlass } from '../modules/sso/break-glass.ts'
import type { PlatformConfig } from '../config.ts'
import type { AppEnv, RequestContext } from './context.ts'
import type { AppDeps } from './deps.ts'
import { ApiError } from './errors.ts'
import { readForm } from './form.ts'
import { authenticateMiddleware, principalSatisfies } from './middleware/authenticate.ts'
import { requireLegalAcceptance } from '../legal/acceptance.ts'
import { bodyLimitMiddleware, cappedBodyStream, readBodyCapped, routeBodyLimit } from './middleware/body-limit.ts'
import { contentTypeMiddleware, mediaType } from './middleware/content-type.ts'
import { csrfMiddleware } from './middleware/csrf.ts'
import { idempotencyKeyOf, keyHash, keyScope, REPLAYED_HEADER, requestHash, takeoverSeconds, type BeginResult } from './middleware/idempotency.ts'
import { originMiddleware } from './middleware/origin.ts'
import { RATE_LIMIT_KEYS, rateLimitMiddleware, type RateLimitRule, sharedLast } from './middleware/rate-limit.ts'

export type { RateLimitRule } from './middleware/rate-limit.ts'

export type Listener = 'public' | 'internal'

export type AuthzDecision = 'allow' | 'deny' | 'not_found'

/** The authorization rule of a `user` or `none` route: a function of the request and its input. */
export type AuthzRule<Route extends AnyRouteDef = AnyRouteDef> = (ctx: RequestContext, input: RouteInput<Route>) => Promise<AuthzDecision>

/** The authorization of an organisation route (PLT-04): the binder calls `authorize()` with it. */
export interface OrgAuthz<Route extends AnyRouteDef = AnyRouteDef> {
  /** The action, or a function of the input for a route whose action depends on it (removing yourself is `member.leave`). */
  action: Action | ((input: RouteInput<Route>, ctx: RequestContext) => Action)
  /** Where the organisation comes from: always the path. */
  orgFrom: 'params.orgId'
  /** The resource the action is on, for resource grants (PLT-07 workspaces, SPC-01 spec projects). */
  resource?: (input: RouteInput<Route>) => ResourceRef | undefined
  /**
   * `handler` (default): the decision and the handler share one transaction (`ctx.org.tx`). `authz-only`: the
   * decision has its own transaction and the handler runs without one (handlers that call outside services or
   * stream, PLT-05, PLT-07); its writes then open their own `withOrg`.
   */
  transaction?: 'handler' | 'authz-only'
  /**
   * SGN-2: a guest of the organisation may call the route too, with what their grant gives on `resource` (or, without
   * one, for their own page). Left out, a guest is answered 404 like anyone who is not a member. A GET route then runs
   * in the guest's own transaction (`Db.withGuest`). `test/guest-routes.integration.ts` holds the list of these routes.
   */
  guests?: true
}

export function isOrgAuthz(value: unknown): value is OrgAuthz {
  return typeof value === 'object' && value !== null && 'orgFrom' in value
}

export interface RouteInput<Route extends AnyRouteDef = AnyRouteDef> {
  params: RouteParams<Route>
  query: RouteQuery<Route>
  body: RouteBody<Route>
  /** Webhook routes, and JSON routes with `keepRawBody`: the body exactly as received (for signature checks). */
  rawBody: Uint8Array | undefined
  /** `rawBody` routes: the unread body, cut off with 413 past the route's size limit. */
  bodyStream: ReadableStream<Uint8Array> | undefined
  /** `form` routes: the bytes of the form's file. */
  file: Uint8Array | undefined
}

/** A JSON answer with a status other than the route's default (for example /readyz answering 503). */
export class WithStatus<T> {
  constructor(
    readonly status: number,
    readonly body: T,
  ) {}
}

/** An answer that the handler has as JSON already, because most of it is kept so. Where answers are checked against their schema, it is read for that. */
export class JsonText<T> {
  declare readonly of: T
  constructor(private readonly written: string) {}
  get json(): string {
    return this.written
  }
}

/**
 * An answer that is the same for everybody who asks: written and packed once, not for each request. Its route is a GET and needs no `packed`. Its text is made only
 * where somebody reads it: one of some megabytes would else lie there twice.
 */
export class KeptJson<T> extends JsonText<T> {
  readonly plain: Buffer<ArrayBuffer>
  readonly packed: Uint8Array<ArrayBuffer>
  constructor(json: string) {
    super('')
    this.plain = Buffer.from(wholeJson(json))
    this.packed = Bun.gzipSync(this.plain)
  }
  override get json(): string {
    return this.plain.toString()
  }
}

export interface RedirectOutput {
  location: string
  /**
   * Only for routes with `dynamicRedirect`: one more origin this answer may go to, which the handler read from its own
   * records (an organisation's identity provider, PLT-18). The other rules of `isAllowedRedirect` still hold.
   */
  allowOrigin?: string
  /**
   * Only for routes with `registeredRedirect`: the URI this answer goes back to, which the handler checked against the
   * caller's registered ones (an OAuth client's redirect URI, HND-06). `location` is then this URI, or this URI with
   * query parameters added (`isRegisteredRedirect`), whatever its origin or scheme (loopback http, private-use).
   */
  allowTarget?: string
}

export interface StreamOutput {
  body: ReadableStream<Uint8Array> | Uint8Array | string
  /** One of the route's `contentTypes`. */
  contentType: string
  /** Suggested file name for a download (sent as Content-Disposition: attachment). */
  fileName?: string
  /** A status other than the route's: HND-01's `/mcp` passes on its transport's 202 and JSON-RPC errors (400, 404, 406). */
  status?: number
}

export interface SseOutput {
  body: ReadableStream<Uint8Array | string>
}

export interface HtmlOutput {
  html: string
  /** A status other than the route's (a development page's 404, PLT-16). */
  status?: 200 | 404
}

type JsonOutput<Route> = Route extends { response: infer S extends z.ZodType } ? z.input<S> | WithStatus<z.input<S>> | JsonText<z.input<S>> : never

export type RouteOutput<Route extends AnyRouteDef = AnyRouteDef> = IsAnyRoute<Route> extends true
  ? unknown
  : Route extends { response: { kind: 'redirect' } }
  ? RedirectOutput
  : Route extends { response: { kind: 'stream' } }
    ? StreamOutput
    : Route extends { response: { kind: 'sse' } }
      ? SseOutput
      : Route extends { response: { kind: 'html' } }
        ? HtmlOutput
        : Route extends { response: { kind: 'websocket' } }
          ? never
          : JsonOutput<Route>

export interface HandlerDef<Route extends AnyRouteDef = AnyRouteDef> {
  /**
   * Who may call it: `{ public: reason }` only for `auth: 'public'` routes, `OrgAuthz` for every other `org` route,
   * and a rule function for `user` and `none` routes.
   */
  authz: AuthzRule<Route> | OrgAuthz<Route> | { public: string }
  /** Every route sets its own limit; `{ exempt: reason }` only for `health.*` routes. */
  rateLimit: RateLimitRule | readonly RateLimitRule[] | { exempt: string }
  /** The audit action; `{ none: reason }` for an unsafe route that changes nothing; `null` only for GET. */
  audit: AuditAction | { none: string } | null
  handle(ctx: RequestContext, input: RouteInput<Route>): Promise<RouteOutput<Route>>
  /**
   * Only for organisation routes whose handler shares the transaction: runs `transaction`, with what has to happen before it opens or after it
   * ended. Studio waits here for a place to read a whole package, while the request holds no connection (#1544).
   */
  aroundTransaction?: <T>(ctx: RequestContext, input: RouteInput<Route>, transaction: () => Promise<T>) => Promise<T>
  /** Extra origins a redirect route may send people to (an identity provider, GitHub, a checkout page). */
  redirectOrigins?: (config: PlatformConfig) => string[]
  /**
   * Only for `auth: 'session'` GET redirect routes (a navigation back from another site, WEB-16's source callback):
   * a caller without a usable session reaches the handler as `anonymous` instead of a 401, so the handler can send
   * the person to a page that says so. A refused session cookie is still cleared. The reason is logged at startup.
   */
  signedOut?: { handler: string }
  /**
   * Only for redirect routes: the handler may name, with each answer, one origin it read from its own records
   * (`RedirectOutput.allowOrigin`), for targets that are not known at startup (PLT-18: an organisation's identity
   * provider). The reason is logged at startup.
   */
  dynamicRedirect?: { reason: string }
  /**
   * Only for redirect routes: the handler may name, with each answer, a URI registered by the caller
   * (`RedirectOutput.allowTarget`), which the answer may go to with query parameters added, even over loopback http or
   * a private-use scheme (HND-06: OAuth errors back to a client). The reason is logged at startup.
   */
  registeredRedirect?: { reason: string }
}

/** One handler for every route of the table, except WebSocket routes (bound through `registerWebSocketRoute`). */
export type Handlers<T extends RouteTable> = {
  [K in keyof T as T[K] extends { response: { kind: 'websocket' } } ? never : K]: HandlerDef<T[K]>
}

type AnyHandlerDef = HandlerDef<any>

export class RouteBindingError extends Error {
  constructor(
    readonly routeId: string,
    message: string,
  ) {
    super(`Route "${routeId}": ${message}`)
    this.name = 'RouteBindingError'
  }
}

/** A route as bound, for 405 answers, CORS preflight and the startup log. */
export interface BoundRoute {
  id: string
  method: HttpMethod
  path: string
  pattern: RegExp
  /** The route's `cors: 'any'`: its preflight answers every origin. */
  corsAny?: boolean
}

export interface BindOptions {
  listener: Listener
  deps: AppDeps
}

const ROUTE_ID = /^[a-z][a-zA-Z0-9]*(\.[a-z][a-zA-Z0-9_]*)+$/
const PATH = /^\/(?:[A-Za-z0-9._~-]+|:[a-zA-Z][a-zA-Z0-9]*)(?:\/(?:[A-Za-z0-9._~-]+|:[a-zA-Z][a-zA-Z0-9]*))*$|^\/$/
const MAX_REASON = 300
/** Bun takes no more. */
const MOST_SILENCE_SECONDS = 255

function isReason(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= MAX_REASON
}

/**
 * The listener a route belongs to: `runner` and `operator` routes, and every path under `/internal/` (the JWKS,
 * PLT-09), are internal only.
 */
export function listenerOf(route: AnyRouteDef): Listener {
  return route.auth === 'runner' || route.auth === 'operator' || route.path.startsWith('/internal/') ? 'internal' : 'public'
}

/** Split a table into the routes of each listener. */
export function splitByListener<T extends RouteTable>(routes: T): Record<Listener, RouteTable> {
  const out: Record<Listener, Record<string, AnyRouteDef>> = { public: {}, internal: {} }
  for (const [id, route] of Object.entries(routes)) out[listenerOf(route)][id] = route
  return out
}

/** `/api/v1/orgs/:orgId` → a RegExp matching the same paths as Hono (strict trailing slash). */
export function pathPattern(path: string): RegExp {
  const source = path
    .split('/')
    .map((segment) => (segment.startsWith(':') ? '[^/]+' : segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
    .join('/')
  return new RegExp(`^${source}$`)
}

export function rulesOf(routeId: string, rateLimit: AnyHandlerDef['rateLimit']): RateLimitRule[] {
  if (rateLimit === undefined || rateLimit === null) throw new RouteBindingError(routeId, 'has no rateLimit; every route sets its own')
  if (typeof rateLimit === 'object' && 'exempt' in rateLimit) {
    if (!routeId.startsWith('health.')) {
      throw new RouteBindingError(routeId, 'rateLimit { exempt } is allowed only on routes whose id starts with "health."')
    }
    if (!isReason(rateLimit.exempt)) throw new RouteBindingError(routeId, 'rateLimit { exempt } needs a reason')
    return []
  }
  const rules = (Array.isArray(rateLimit) ? rateLimit : [rateLimit]) as RateLimitRule[]
  if (rules.length === 0) throw new RouteBindingError(routeId, 'has an empty rateLimit list')
  for (const rule of rules) {
    if (!RATE_LIMIT_KEYS.includes(rule.key)) throw new RouteBindingError(routeId, `rate limit key "${String(rule.key)}" is unknown`)
    if (!Number.isInteger(rule.limit) || rule.limit < 1) throw new RouteBindingError(routeId, 'rate limit "limit" must be a whole number of at least 1')
    if (!Number.isInteger(rule.windowSeconds) || rule.windowSeconds < 1 || rule.windowSeconds > 86_400) {
      throw new RouteBindingError(routeId, 'rate limit "windowSeconds" must be a whole number from 1 to 86400')
    }
    if (rule.eachAddress !== undefined && (rule.key !== 'global' || !Number.isInteger(rule.eachAddress) || rule.eachAddress < 1 || rule.eachAddress >= rule.limit)) {
      throw new RouteBindingError(routeId, 'rate limit "eachAddress" must be a whole number below the limit, of the key "global"')
    }
  }
  return sharedLast(rules)
}

/** Check one route and its handler. Returns its rate-limit rules. */
export function validateRoute(id: string, route: AnyRouteDef, handler: AnyHandlerDef | undefined, listener: Listener): RateLimitRule[] {
  if (route.id !== id) throw new RouteBindingError(id, `is listed under a different id ("${route.id}")`)
  if (!ROUTE_ID.test(id)) throw new RouteBindingError(id, 'id must look like "area.action" (lower camel case segments)')
  if (!PATH.test(route.path)) throw new RouteBindingError(id, `path "${route.path}" is not a valid route path`)
  if (listener === 'public' && route.path.startsWith('/internal/')) {
    throw new RouteBindingError(id, 'lives under /internal/ and cannot be bound to the public listener (internal listener only)')
  }
  if (listenerOf(route) !== listener) {
    throw new RouteBindingError(
      id,
      listener === 'public'
        ? `is a "${route.auth}" route and cannot be bound to the public listener (internal listener only)`
        : 'is not a runner or operator route and not under /internal/, so it cannot be bound to the internal listener',
    )
  }
  if (route.auth === 'runner' && !route.path.startsWith('/internal/v1/runner/')) {
    throw new RouteBindingError(id, 'runner routes live under /internal/v1/runner/')
  }
  if (route.auth === 'operator' && !route.path.startsWith('/internal/v1/ops/')) {
    throw new RouteBindingError(id, 'operator routes live under /internal/v1/ops/')
  }
  // The structural route rules of packages/platform-client (scope, the organisation path, idempotency on create routes).
  const structural = structuralRouteProblems(route)
  if (structural.length > 0) throw new RouteBindingError(id, structural.map((p) => p.message).join('; '))
  if (pathParamNames(route.path).length > 0 && !route.params) throw new RouteBindingError(id, 'has path parameters but no params schema')
  if (route.method === 'GET' && (route.body || route.rawBody)) throw new RouteBindingError(id, 'a GET route cannot take a body')
  if (route.body && route.rawBody) throw new RouteBindingError(id, 'a rawBody route cannot also have a body schema')
  if (route.rawBody) {
    if (route.rawBody.contentTypes.length === 0) throw new RouteBindingError(id, 'rawBody needs at least one content type')
    if (!Number.isInteger(route.rawBody.timeoutSeconds) || route.rawBody.timeoutSeconds < 1 || route.rawBody.timeoutSeconds > 3600) {
      throw new RouteBindingError(id, 'rawBody.timeoutSeconds must be a whole number from 1 to 3600')
    }
  }
  if (route.form) {
    if (route.method !== 'POST') throw new RouteBindingError(id, 'a route with a form is a POST')
    if (route.rawBody || route.keepRawBody || !route.body) throw new RouteBindingError(id, 'a route with a form has a body schema for its other fields, and no raw body')
    if (route.auth !== 'session' && route.auth !== 'session_or_token') throw new RouteBindingError(id, 'only people and their tokens send a form')
    // the limit for JSON is far too small for most files, and nobody sees it before a customer sends one
    if (route.maxBodyBytes === undefined) throw new RouteBindingError(id, 'a route with a form says how large its file can be (maxBodyBytes)')
  }
  if (route.answerSeconds !== undefined && (!Number.isInteger(route.answerSeconds) || route.answerSeconds < 1 || route.answerSeconds > 110)) {
    throw new RouteBindingError(id, 'answerSeconds must be a whole number from 1 to 110')
  }
  if (route.packed && (route.method !== 'GET' || responseKind(route) !== 'json')) throw new RouteBindingError(id, 'only the JSON answer of a GET goes out packed')
  if (route.cors !== undefined) {
    if (route.cors !== 'any') throw new RouteBindingError(id, "cors must be 'any' when it is set")
    // A route every origin may call must not act on the caller's cookie: only public routes read none.
    if (route.auth !== 'public') throw new RouteBindingError(id, `cors 'any' is only for public routes, which read no cookie (got auth ${route.auth})`)
  }
  if (route.maxBodyBytes !== undefined && (!Number.isInteger(route.maxBodyBytes) || route.maxBodyBytes < 1)) {
    throw new RouteBindingError(id, 'maxBodyBytes must be a whole number of at least 1')
  }
  const kind = responseKind(route)
  if (kind === 'stream' && isNonJsonResponse(route.response) && route.response.kind === 'stream' && route.response.contentTypes.length === 0) {
    throw new RouteBindingError(id, 'a stream route needs at least one content type')
  }
  if (kind === 'websocket') return []

  if (!handler) throw new RouteBindingError(id, 'has no handler')
  if (typeof handler.handle !== 'function') throw new RouteBindingError(id, 'handler has no handle() function')

  // PLT-14: a route that takes API tokens names the scopes that reach it, and they must cover its action. HND-06: so
  // does an `oauth` route, with OAuth scopes only; a session_or_token route may also list OAuth scopes (an API token
  // never holds one, an OAuth token never holds an API token scope).
  if (route.auth === 'session_or_token' || route.auth === 'oauth') {
    const scopes = route.scopes ?? []
    if (scopes.length === 0) {
      throw new RouteBindingError(
        id,
        route.auth === 'oauth'
          ? 'is an oauth route without scopes; give the OAuth scopes of src/authz/scopes.ts that reach it'
          : "is a session_or_token route without scopes; give scopes from src/authz/scopes.ts, or make it auth: 'session'",
      )
    }
    for (const s of scopes) {
      if (route.auth === 'oauth' ? !isOAuthScope(s) : !isScope(s) && !isOAuthScope(s)) throw new RouteBindingError(id, `scope "${s}" is not ${route.auth === 'oauth' ? 'an OAuth scope of' : 'in'} src/authz/scopes.ts`)
    }
    const rule = handler.authz
    if (route.scope === 'org' && isOrgAuthz(rule) && typeof rule.action === 'string' && isAction(rule.action) && !scopes.some((s) => scopesCover([s], rule.action as Action))) {
      throw new RouteBindingError(id, `no scope of ${JSON.stringify(scopes)} covers its action "${rule.action}"`)
    }
  } else if (route.scopes && route.scopes.length > 0) {
    throw new RouteBindingError(id, `has scopes but auth "${route.auth}"; only session_or_token and oauth routes take tokens`)
  }
  if (route.deprecated) {
    const problem = deprecationProblem(route)
    if (problem) throw new RouteBindingError(id, problem)
  }

  // Authorization
  if (route.auth === 'public') {
    if (!(typeof handler.authz === 'object' && handler.authz !== null && 'public' in handler.authz && isReason(handler.authz.public))) {
      throw new RouteBindingError(id, 'is public; give authz { public: "<reason>" }')
    }
  } else if (route.scope === 'org') {
    const rule = handler.authz
    if (!isOrgAuthz(rule)) {
      throw new RouteBindingError(id, "is an organisation route; give authz { action, orgFrom: 'params.orgId' } so the binder calls authorize(), not a rule function or { public }")
    }
    if (rule.orgFrom !== 'params.orgId' || !pathParamNames(route.path).includes('orgId')) throw new RouteBindingError(id, "authz.orgFrom must be 'params.orgId' and the path must have :orgId")
    if (typeof rule.action !== 'function' && !isAction(rule.action)) throw new RouteBindingError(id, `authz.action "${String(rule.action)}" is not an action of authz/actions.ts`)
    if (rule.resource !== undefined && typeof rule.resource !== 'function') throw new RouteBindingError(id, 'authz.resource must be a function of the input')
    if (rule.transaction !== undefined && rule.transaction !== 'handler' && rule.transaction !== 'authz-only') {
      throw new RouteBindingError(id, "authz.transaction must be 'handler' or 'authz-only'")
    }
    if (rule.guests !== undefined && (rule.guests !== true || (route.auth !== 'session' && route.auth !== 'session_or_token'))) {
      throw new RouteBindingError(id, 'authz.guests must be true when it is set, on a route a signed-in person calls')
    }
    if (rule.transaction !== 'authz-only' && responseKind(route) !== 'json') {
      throw new RouteBindingError(id, "a redirect, stream, SSE or HTML organisation route needs authz.transaction 'authz-only'")
    }
  } else if (typeof handler.authz !== 'function') {
    throw new RouteBindingError(
      id,
      isOrgAuthz(handler.authz)
        ? `is a "${route.scope}" route; authz { action, orgFrom } is only for organisation routes, give a rule function`
        : `is a "${route.auth}" route; give an authorization rule function, not { public }`,
    )
  }

  if (handler.signedOut !== undefined) {
    if (route.auth !== 'session' || route.method !== 'GET' || responseKind(route) !== 'redirect') {
      throw new RouteBindingError(id, "signedOut is only for auth: 'session' GET redirect routes (a navigation back from another site)")
    }
    if (!isReason(handler.signedOut?.handler)) throw new RouteBindingError(id, 'signedOut { handler } needs a reason')
  }

  if (handler.registeredRedirect !== undefined) {
    if (responseKind(route) !== 'redirect') throw new RouteBindingError(id, 'registeredRedirect is only for redirect routes')
    if (!isReason(handler.registeredRedirect?.reason)) throw new RouteBindingError(id, 'registeredRedirect { reason } needs a reason')
  }
  if (handler.dynamicRedirect !== undefined) {
    if (responseKind(route) !== 'redirect') throw new RouteBindingError(id, 'dynamicRedirect is only for redirect routes')
    if (!isReason(handler.dynamicRedirect?.reason)) throw new RouteBindingError(id, 'dynamicRedirect { reason } needs a reason')
  }

  // Audit
  const unsafe = UNSAFE_METHODS.includes(route.method)
  if (handler.audit === undefined) throw new RouteBindingError(id, 'has no audit setting')
  if (handler.audit === null) {
    if (unsafe) throw new RouteBindingError(id, `is a ${route.method} route; give an audit action or audit { none: "<reason>" }, not null`)
  } else if (typeof handler.audit === 'object') {
    if (!isReason(handler.audit.none)) throw new RouteBindingError(id, 'audit { none } needs a reason')
  } else if (!AUDIT_ACTION_PATTERN.test(handler.audit)) {
    throw new RouteBindingError(id, `audit action "${handler.audit}" must look like "area.verb"`)
  } else if (!isAuditAction(handler.audit)) {
    throw new RouteBindingError(id, `audit action "${handler.audit}" is not in the audit catalogue (src/audit/catalogue.ts, PLT-10)`)
  }

  return rulesOf(id, handler.rateLimit)
}

/** A route that takes API tokens is announced at least this long before it goes (PLT-14 step 12). */
export const TOKEN_ROUTE_SUNSET_DAYS = 180

/** Why a route's `deprecated` dates cannot be used, or null. */
export function deprecationProblem(route: AnyRouteDef): string | null {
  const d = route.deprecated
  if (!d) return null
  const since = Date.parse(d.since)
  const sunset = Date.parse(d.sunset)
  if (Number.isNaN(since) || Number.isNaN(sunset)) return 'deprecated.since and deprecated.sunset must be ISO 8601 dates'
  if (sunset < since) return 'deprecated.sunset must not be before deprecated.since (RFC 9745)'
  if (route.auth === 'session_or_token' && sunset - since < TOKEN_ROUTE_SUNSET_DAYS * 86_400_000) {
    return `a route that takes API tokens is deprecated at least ${TOKEN_ROUTE_SUNSET_DAYS} days before its sunset`
  }
  if (!/^https:\/\/[^\s<>"]+$/.test(d.link)) return 'deprecated.link must be an https URL of the docs'
  return null
}

/** `Deprecation: @<unix seconds>` (RFC 9745), `Sunset: <HTTP date>` (RFC 8594), `Link: <docs>; rel="deprecation"`. */
export function deprecationHeaders(d: { since: string; sunset: string; link: string }): Array<[string, string]> {
  return [
    ['Deprecation', `@${Math.floor(Date.parse(d.since) / 1000)}`],
    ['Sunset', new Date(Date.parse(d.sunset)).toUTCString()],
    ['Link', `<${d.link}>; rel="deprecation"`],
  ]
}

/** Of a route's scopes those that a caller of this kind can have, by the names that it knows them by; all of them when it can have none. */
function scopesFor(principal: RequestContext['principal'], scopes: readonly string[]): readonly string[] {
  const own = scopes.filter(principal.kind === 'oauth' ? isOAuthScope : isScope)
  return own.length > 0 ? own : scopes
}

/** 403 for an API token without the scopes a route needs (PLT-14 step 6). */
export function insufficientScope(requiredScopes: readonly string[]): ApiError {
  return new ApiError('forbidden', 'This token does not have the scope this route needs.', {
    headers: { 'WWW-Authenticate': `Bearer error="insufficient_scope", scope="${requiredScopes.join(' ')}"` },
    details: { requiredScopes: [...requiredScopes] },
  })
}

export function issuesToDetails(location: string, error: z.ZodError): ValidationIssue[] {
  const out: ValidationIssue[] = []
  for (const issue of error.issues) {
    const base = [location, ...issue.path.map((p) => String(p))]
    if (issue.code === 'unrecognized_keys') {
      for (const key of issue.keys) out.push({ path: [...base, key].join('.'), message: `Unknown field "${key.slice(0, 64)}".` })
    } else {
      out.push({ path: base.join('.'), message: issue.message })
    }
    if (out.length >= 50) break
  }
  return out.slice(0, 50)
}

function validate<T>(schema: z.ZodType<T> | undefined, value: unknown, location: string): T {
  if (!schema) return undefined as T
  const result = schema.safeParse(value)
  if (!result.success) {
    throw new ApiError('validation_failed', undefined, { details: issuesToDetails(location, result.error) })
  }
  return result.data
}

const NO_QUERY = z.strictObject({})

function queryObject(url: string): Record<string, string | string[]> {
  const params = new URL(url).searchParams
  const out: Record<string, string | string[]> = {}
  for (const key of new Set(params.keys())) {
    const all = params.getAll(key)
    out[key] = all.length === 1 ? (all[0] as string) : all
  }
  return out
}

const utf8 = new TextDecoder('utf-8', { fatal: true })
const SURROGATE_ESCAPE = /\\u[dD][89a-fA-F]/
// nothing that can be seen: spaces, and one sign at least that `trim()` leaves, such as a zero-width space, a word
// joiner, the blank letter of Hangul or an empty Braille cell
const NOTHING_SEEN = /^\s*(?!\ufeff)[\p{Default_Ignorable_Code_Point}\u2800][\s\p{Default_Ignorable_Code_Point}\u2800]*$/u
const HOLDS_NOTHING_SEEN = /"\s*(?!\ufeff)[\p{Default_Ignorable_Code_Point}\u2800][\s\p{Default_Ignorable_Code_Point}\u2800]*"/u
const NO_JSON: ParsedJson = { value: undefined, hasOdd: false }

/**
 * Half of an emoji goes, or becomes U+FFFD (`wholeText`), in every text of the body: a client that cuts a text to a length
 * leaves such a half at its end. PostgreSQL's `jsonb` would refuse the whole value.
 *
 * A text in which nothing can be seen, such as a zero-width space that came along with what was copied, is an empty one:
 * as the name of something it would be a row in a list that nobody can read or press.
 */
function wellFormed(value: unknown): unknown {
  if (typeof value === 'string') return NOTHING_SEEN.test(value) ? '' : wholeText(value)
  if (Array.isArray(value)) return value.map(wellFormed)
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key.toWellFormed(), wellFormed(inner)]))
}

/** `hasOdd`: a text in it may hold half of an emoji, or nothing that can be seen. */
interface ParsedJson {
  value: unknown
  hasOdd: boolean
}

function parseJson(bytes: Uint8Array): ParsedJson {
  if (bytes.byteLength === 0) return NO_JSON
  let text: string
  try {
    text = utf8.decode(bytes)
  } catch {
    throw new ApiError('bad_request', 'The request body is not valid UTF-8.')
  }
  try {
    const value: unknown = JSON.parse(text)
    return { value, hasOdd: SURROGATE_ESCAPE.test(text) || HOLDS_NOTHING_SEEN.test(text) }
  } catch {
    throw new ApiError('bad_request', 'The request body is not valid JSON.')
  }
}

/**
 * The schema sees the body as it came first: one that refuses half of a character (`KnowledgeExternalId`: two such ids
 * would become the same one) must not be shown the replacement character in its place.
 */
function validateJson<T>(schema: z.ZodType<T>, { value, hasOdd }: ParsedJson): T {
  const asItCame = validate(schema, value, 'body')
  return hasOdd ? validate(schema, wellFormed(value), 'body') : asItCame
}

const PATH_ID = /^[A-Za-z0-9_-]{1,64}$/

/** `org_id` and `workspace_id` from a route's `:orgId` and `:workspaceId` (ids only; anything else is left out). */
export function pathIdFields(params: unknown): { org_id?: string; workspace_id?: string } | null {
  if (!params || typeof params !== 'object') return null
  const { orgId, workspaceId } = params as { orgId?: unknown; workspaceId?: unknown }
  const out: { org_id?: string; workspace_id?: string } = {}
  if (typeof orgId === 'string' && PATH_ID.test(orgId)) out.org_id = orgId
  if (typeof workspaceId === 'string' && PATH_ID.test(workspaceId)) out.workspace_id = workspaceId
  return out.org_id || out.workspace_id ? out : null
}

async function readInput(c: Context<AppEnv>, route: AnyRouteDef, limit: number): Promise<RouteInput> {
  const params = validate(route.params, route.params ? c.req.param() : undefined, 'params')
  // a route a person or a token calls without a query of its own refuses one, so a typo never passes silently (rest-api.md)
  if (!route.query && (route.auth === 'session' || route.auth === 'session_or_token')) validate(NO_QUERY, queryObject(c.req.url), 'query')
  // undefined without a query of its own, as before: it is part of the hash of an Idempotency-Key (requestHash), so a
  // retry sent after a deployment still finds its first answer
  const query = validate(route.query, route.query ? queryObject(c.req.url) : undefined, 'query')
  let body: unknown
  let rawBody: Uint8Array | undefined
  let bodyStream: ReadableStream<Uint8Array> | undefined
  let file: Uint8Array | undefined
  if (route.form) {
    const form = await readForm(await readBodyCapped(c.req.raw, limit), c.req.header('content-type') ?? '', route.form.file)
    body = validate(route.body, form.fields, 'body')
    file = form.file
  } else if (route.rawBody) {
    bodyStream = c.get('rawBodyStream') ?? cappedBodyStream(c.req.raw.body, limit)
  } else if (route.auth === 'webhook') {
    rawBody = await readBodyCapped(c.req.raw, limit)
    if (route.body) {
      const json = mediaType(c.req.header('content-type')) === 'application/json' ? parseJson(rawBody) : NO_JSON
      body = validateJson(route.body, json)
    }
  } else if (route.body) {
    const received = await readBodyCapped(c.req.raw, limit)
    if (route.keepRawBody) rawBody = received
    body = validateJson(route.body, parseJson(received))
  }
  return { params, query, body, rawBody, bodyStream, file } as RouteInput
}

/** Check a redirect target: a local path (one leading slash) or an https URL on an allowed origin. */
export function isAllowedRedirect(location: unknown, allowedOrigins: ReadonlySet<string>, env: PlatformConfig['env']): boolean {
  if (typeof location !== 'string' || location.length === 0 || location.length > 4096) return false
  // Control characters and backslashes: browsers strip or rewrite them, which can turn "/\x" into "//x".
  if (/[\u0000-\u001f\u007f\\]/.test(location)) return false
  if (location.startsWith('/')) return !location.startsWith('//')
  let url: URL
  try {
    url = new URL(location)
  } catch {
    return false
  }
  const httpAllowed = env === 'development' || env === 'test'
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && httpAllowed)) return false
  if (url.username || url.password) return false
  return allowedOrigins.has(url.origin)
}

/** Schemes a registered redirect URI never has (a script, inline data, a local file). */
const UNSAFE_SCHEMES = new Set(['javascript:', 'data:', 'file:', 'vbscript:', 'blob:', 'about:', 'filesystem:'])

/**
 * Check a redirect to a URI the caller registered (`registeredRedirect`): `location` is `target` itself, or `target`
 * followed by query parameters (`?` after a target without a query, `&` after one with it). Neither may hold control
 * characters, spaces, backslashes, a fragment or user information, and the target must be an absolute URI whose scheme
 * is not one of `UNSAFE_SCHEMES`.
 */
export function isRegisteredRedirect(location: unknown, target: unknown): boolean {
  if (typeof location !== 'string' || typeof target !== 'string') return false
  if (target.length === 0 || target.length > 2048 || location.length > 8192) return false
  if (/[\u0000-\u0020\u007f\\#]/.test(target) || /[\u0000-\u0020\u007f\\#]/.test(location)) return false
  let url: URL
  try {
    url = new URL(target)
  } catch {
    return false
  }
  if (UNSAFE_SCHEMES.has(url.protocol.toLowerCase()) || url.username || url.password) return false
  if (location === target) return true
  if (!location.startsWith(target)) return false
  const next = location.charAt(target.length)
  return target.includes('?') ? next === '&' || target.endsWith('?') || target.endsWith('&') : next === '?'
}

/** The origin of a URL, or null for anything that has none. */
function originOf(value: unknown): string | null {
  if (typeof value !== 'string') return null
  try {
    const origin = new URL(value).origin
    return origin === 'null' ? null : origin
  } catch {
    return null
  }
}

function redirectOriginSet(config: PlatformConfig, id: string, handler: AnyHandlerDef): Set<string> {
  const set = new Set<string>([config.publicOrigin, ...config.allowedOrigins])
  for (const value of handler.redirectOrigins?.(config) ?? []) {
    try {
      const origin = new URL(value).origin
      if (origin === 'null') throw new Error('opaque')
      set.add(origin)
    } catch {
      throw new RouteBindingError(id, `redirectOrigins entry "${value}" is not an origin`)
    }
  }
  return set
}

const HTML_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; form-action 'self'; frame-ancestors 'none'"

function mergeHeaders(target: Headers, extra: Headers): void {
  extra.forEach((value, name) => {
    if (name.toLowerCase() === 'set-cookie') target.append(name, value)
    else target.set(name, value)
  })
}

/** The JSON text of each JSON response the binder built (null for 204), for the idempotency step. */
const SENT_JSON = new WeakMap<Response, string | null>()

function sent(res: Response, json: string | null): Response {
  SENT_JSON.set(res, json)
  return res
}

/** The stored first answer of an Idempotency-Key, sent again byte for byte. */
function replayResponse(replay: Extract<BeginResult, { kind: 'replay' }>, ctx: RequestContext): Response {
  const headers = new Headers()
  mergeHeaders(headers, ctx.responseHeaders)
  headers.set(REPLAYED_HEADER, 'true')
  if (replay.bodyText === null) return new Response(null, { status: replay.status, headers })
  headers.set('Content-Type', 'application/json; charset=utf-8')
  return new Response(replay.bodyText, { status: replay.status, headers })
}

/** A short answer is not worth it. */
const PACKED_FROM = 20_000
/** Whether an `Accept-Encoding` takes gzip. `gzip;q=0` says that it does not. */
export const takesGzip = (takes: string | undefined): boolean => (takes ?? '').split(',').some((one) => {
  const [name, ...more] = one.toLowerCase().split(';').map((part) => part.trim())
  return name === 'gzip' && !more.some((part) => /^q\s*=\s*0(?:\.0*)?$/.test(part))
})

function buildResponse(
  route: AnyRouteDef,
  handler: AnyHandlerDef,
  out: unknown,
  ctx: RequestContext,
  config: PlatformConfig,
  redirectOrigins: ReadonlySet<string>,
  /** What stays open ends when its caller may not be here any more (CTL-4). */
  until: (body: ReadableStream) => ReadableStream,
  takes?: string,
): Response {
  const headers = new Headers()
  mergeHeaders(headers, ctx.responseHeaders)
  const kind = responseKind(route)
  switch (kind) {
    case 'redirect': {
      const location = (out as RedirectOutput | undefined)?.location
      const extra = handler.dynamicRedirect ? originOf((out as RedirectOutput | undefined)?.allowOrigin) : null
      const registered = handler.registeredRedirect !== undefined && isRegisteredRedirect(location, (out as RedirectOutput | undefined)?.allowTarget)
      if (!registered && !isAllowedRedirect(location, extra ? new Set([...redirectOrigins, extra]) : redirectOrigins, config.env)) {
        ctx.log.error('Redirect target refused', { event: 'redirect_blocked', route: route.id })
        throw new ApiError('internal', undefined, { cause: new Error(`Redirect target refused (${route.id})`) })
      }
      headers.set('Location', location as string)
      return new Response(null, { status: route.status ?? 302, headers })
    }
    case 'stream': {
      const o = out as StreamOutput
      const allowed = isNonJsonResponse(route.response) && route.response.kind === 'stream' ? route.response.contentTypes : []
      if (!o || !allowed.map((t) => t.toLowerCase()).includes(mediaType(o.contentType))) {
        ctx.log.error('Stream content type not declared by the route', { event: 'response_invalid', route: route.id })
        throw new ApiError('internal', undefined, { cause: new Error(`Stream content type not declared by the route (${route.id})`) })
      }
      headers.set('Content-Type', o.contentType)
      if (o.fileName) headers.set('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(o.fileName.replace(/[\\/]/g, '-').toWellFormed())}`)
      return new Response(o.body, { status: o.status ?? route.status ?? 200, headers })
    }
    case 'sse': {
      const o = out as SseOutput
      headers.set('Content-Type', 'text/event-stream; charset=utf-8')
      headers.set('Cache-Control', 'no-store')
      headers.set('X-Accel-Buffering', 'no')
      return new Response(until(o.body as ReadableStream), { status: 200, headers })
    }
    case 'html': {
      headers.set('Content-Type', 'text/html; charset=utf-8')
      headers.set('Content-Security-Policy', HTML_CSP)
      return new Response((out as HtmlOutput).html, { status: (out as HtmlOutput).status ?? route.status ?? 200, headers })
    }
    default: {
      const isText = out instanceof JsonText
      const value = isText ? (config.validateResponses ? JSON.parse(out.json) : undefined) : out instanceof WithStatus ? out.body : out
      const status = out instanceof WithStatus ? out.status : (route.status ?? 200)
      if (config.validateResponses && status !== 204) {
        const result = (route.response as z.ZodType).safeParse(value)
        if (!result.success) {
          // the paths and codes of the issues only, never a value
          const reason = result.error.issues
            .slice(0, 10)
            .map((i) => `${i.path.join('.') || '(root)'}: ${i.code}`)
            .join('; ')
          ctx.log.error('Response does not match the route schema', { event: 'response_invalid', route: route.id, reason })
          throw new ApiError('internal', undefined, { cause: new Error(`Response does not match the route schema of ${route.id}: ${reason}`) })
        }
      }
      if (status === 204) return sent(new Response(null, { status, headers }), null)
      if (out instanceof KeptJson) {
        const isPacked = takesGzip(takes)
        headers.set('Content-Type', 'application/json; charset=utf-8')
        headers.append('Vary', 'Accept-Encoding')
        if (isPacked) headers.set('Content-Encoding', 'gzip')
        return new Response(isPacked ? out.packed : out.plain, { status, headers })
      }
      let json: string
      try {
        // a name that was cut to a length for this answer may end with half of an emoji
        json = isText ? wholeJson(out.json) : value === undefined ? JSON.stringify(value) : wholeJson(JSON.stringify(value))
      } catch (err) {
        ctx.log.error('Response is not serialisable', { event: 'response_invalid', route: route.id, err })
        throw new ApiError('internal', undefined, { cause: err })
      }
      headers.set('Content-Type', 'application/json; charset=utf-8')
      if (route.packed) {
        headers.append('Vary', 'Accept-Encoding')
        if (json.length > PACKED_FROM && takesGzip(takes)) {
          headers.set('Content-Encoding', 'gzip')
          return sent(new Response(Bun.gzipSync(Buffer.from(json), { level: 1 }), { status, headers }), json)
        }
      }
      return sent(new Response(json, { status, headers }), json)
    }
  }
}

async function recordAudit(deps: AppDeps, event: AuditEvent, ctx: RequestContext): Promise<void> {
  try {
    await deps.audit.record(event)
  } catch (err) {
    ctx.log.error('Audit event could not be written', { event: 'audit_failed', route: event.routeId, err })
  }
}

/** 403 `feature_disabled` when one of `keys` is off for the organisation and person (OPS-16), unless another part that is on opens the route too (`openedBy`). */
export function checkFlags(keys: readonly FlagKey[], deps: AppDeps, ctx: RequestContext, orgId: string | null, routeId: string = ctx.route.id): void {
  if (keys.length === 0) return
  const off = switchedOff(deps.flags, routeId, keys, { orgId, userId: memberIdOf(ctx.principal) })
  if (!off) return
  ctx.log.info('Route refused: a feature flag is off', { event: 'feature_disabled', route: ctx.route.id, flag: off, org_id: orgId ?? undefined })
  throw new ApiError('feature_disabled', undefined, { details: { flag: off } })
}

function handlerStage(route: AnyRouteDef, handler: AnyHandlerDef, deps: AppDeps, redirectOrigins: ReadonlySet<string>, routeFlags: readonly FlagKey[] = [], tokenFlags: readonly FlagKey[] = []) {
  const { config } = deps
  const limit = routeBodyLimit(route, config)
  const action = typeof handler.audit === 'string' ? handler.audit : null
  // `action` is shadowed by the authorization action inside the organisation branch below.
  const auditAction = action
  const takeover = takeoverSeconds(route, config.requestTimeoutMs)
  const orgRule = isOrgAuthz(handler.authz) ? handler.authz : null
  return async (c: Context<AppEnv>): Promise<Response> => {
    const ctx: RequestContext = {
      requestId: c.get('requestId'),
      clientIp: c.get('clientIp'),
      principal: c.get('principal'),
      route,
      config,
      log: c.get('log'),
      signal: c.get('signal'),
      waited: c.get('waited'),
      headers: c.req.raw.headers,
      responseHeaders: c.get('responseHeaders'),
      traceId: c.get('traceId'),
      spanId: c.get('spanId'),
      spanAttributes: c.get('spanAttributes') ?? {},
      audit: {},
    }
    const gates = ctx.principal.kind === 'api_token' ? [...routeFlags, ...tokenFlags] : routeFlags
    if (!principalSatisfies(route.auth, ctx.principal) && !(handler.signedOut && ctx.principal.kind === 'anonymous')) {
      throw new ApiError('unauthenticated', undefined, { headers: route.auth === 'public' ? {} : { 'WWW-Authenticate': 'Bearer' } })
    }
    // PLT-14: a token needs one of the route's scopes before anything else runs (authorize() then checks the action).
    // An OAuth token (HND-06) too: its scopes are OAuth names, which reach a route only once the route lists them.
    const tokenScopes = ctx.principal.kind === 'api_token' || ctx.principal.kind === 'oauth' ? ctx.principal.scopes : null
    if (tokenScopes && !(route.scopes ?? []).some((s) => tokenScopes.includes(s))) {
      throw insufficientScope(scopesFor(ctx.principal, route.scopes ?? []))
    }
    // OPS-14: a person who has not accepted the current legal documents reaches only the routes of the acceptance
    // screen and sign-out (403 legal_not_accepted). Public routes answer everyone alike and are not checked.
    if (route.auth !== 'public') await requireLegalAcceptance(deps.legal, ctx.principal, route.id)
    // The header is checked (400) before any work; the stored answer is looked up after authorization.
    const header = idempotencyKeyOf(route, ctx)
    const input = await readInput(c, route, limit)
    // OPS-04: the handler's lines, the access line and the span carry the organisation and workspace ids of the path
    const pathIds = pathIdFields(input.params)
    if (pathIds) {
      ctx.log = ctx.log.child(pathIds)
      c.set('log', ctx.log)
      if (pathIds.org_id) ctx.spanAttributes['nexgile.org.id'] = pathIds.org_id
      if (pathIds.workspace_id) ctx.spanAttributes['nexgile.workspace.id'] = pathIds.workspace_id
    }
    const idem = header ? { ...header, scope: keyScope(route, input.params) } : undefined
    const userAgent = ctx.headers.get('user-agent')
    const routeEvent = (act: AuditAction, outcome: AuditEvent['outcome'], status: number): AuditEvent => ({
      action: act,
      outcome,
      status,
      routeId: route.id,
      requestId: ctx.requestId,
      principal: ctx.principal,
      clientIp: ctx.clientIp,
      userAgent,
      target: ctx.audit.target,
      details: ctx.audit.details,
    })
    const audit = (outcome: AuditEvent['outcome'], status: number) => (action ? recordAudit(deps, routeEvent(action, outcome, status), ctx) : Promise.resolve())

    if (typeof handler.authz === 'function') {
      const decision = await handler.authz(ctx, input)
      if (decision === 'not_found') throw new ApiError('not_found')
      if (decision !== 'allow') {
        await audit('denied', 403)
        throw new ApiError('forbidden')
      }
    }
    if (!orgRule) checkFlags(gates, deps, ctx, null)

    const stillHandled = (): ApiError => {
      deps.metrics.idempotencyConflicts.inc({ route: route.id, reason: 'idempotency_in_progress' })
      return new ApiError('conflict', 'A request with this Idempotency-Key is still being handled. Retry shortly.', {
        details: { reason: 'idempotency_in_progress' },
        headers: { 'Retry-After': '1' },
      })
    }

    let attemptId: string | undefined
    /** The answer is stored already, in the transaction of the change. */
    let kept = false
    /** Looks up the stored answer of the Idempotency-Key: the answer to replay, or null (go on; `attemptId` is set). */
    const begin = async (): Promise<Response | null> => {
      if (!idem) return null
      const begun = await deps.idempotency.begin({ ...idem, routeId: route.id, requestHash: requestHash(route.id, input), takeoverSeconds: takeover })
      const logFields = { route: route.id, principal: ctx.principal.kind, idempotency_hash: keyHash(idem.key) }
      switch (begun.kind) {
        case 'replay':
          deps.metrics.idempotencyReplays.inc({ route: route.id })
          ctx.log.info('Stored answer replayed for a repeated Idempotency-Key', { event: 'idempotency_replayed', ...logFields })
          return replayResponse(begun, ctx)
        case 'reused':
          deps.metrics.idempotencyConflicts.inc({ route: route.id, reason: 'idempotency_key_reused' })
          throw new ApiError('conflict', 'This Idempotency-Key was already used for a different request.', { details: { reason: 'idempotency_key_reused' } })
        case 'in_progress':
          throw stillHandled()
        case 'started':
          attemptId = begun.attemptId
          if (begun.tookOver) ctx.log.info('Idempotency-Key taken over from an attempt that did not finish', { event: 'idempotency_taken_over', ...logFields })
          return null
      }
    }
    /**
     * Stores the answer of the Idempotency-Key (2xx JSON) as the last statement of the change's own transaction, so that the two are
     * stored together or not at all (#1687).
     */
    const keep = async (tx: OrgTx, res: Response): Promise<void> => {
      const json = SENT_JSON.get(res)
      if (!idem || attemptId === undefined || !deps.idempotency.keepIn || res.status < 200 || res.status >= 300 || json === undefined) return
      kept = await deps.idempotency.keepIn(tx, { ...idem, attemptId, status: res.status, bodyText: json })
      if (kept) return
      // This attempt took so long that another one does the work now: what this one did is taken back.
      ctx.log.warn('Idempotency-Key was taken over while the request ran: its change is not stored', { event: 'idempotency_overtaken', route: route.id, idempotency_hash: keyHash(idem.key) })
      throw stillHandled()
    }
    /** Removes the in-progress row so the client can retry (an error, or an answer that is not 2xx). */
    const release = async () => {
      if (!idem || attemptId === undefined) return
      try {
        await deps.idempotency.release({ ...idem, attemptId })
      } catch (err) {
        ctx.log.error('Idempotency-Key could not be released', { event: 'idempotency_failed', route: route.id, err })
      }
    }
    /** Stores the answer of the Idempotency-Key (2xx JSON), or releases it. */
    const finish = async (res: Response): Promise<Response> => {
      if (idem && attemptId !== undefined && !kept) {
        const json = SENT_JSON.get(res)
        if (res.status >= 200 && res.status < 300 && json !== undefined) {
          // Stored before the answer leaves, so a retry that arrives after it always finds it. If storing fails the
          // caller still gets its answer; the row stays in progress until the takeover time.
          try {
            await deps.idempotency.complete({ ...idem, attemptId, status: res.status, bodyText: json })
          } catch (err) {
            ctx.log.error('Idempotency-Key answer could not be stored', { event: 'idempotency_failed', route: route.id, err })
          }
        } else {
          await release()
        }
      }
      return res
    }

    /** Logs `authz_denied` and writes the audit event `authz.denied` (action, reason). */
    const writeDenied = async (denial: { action: string; reason: string; status: number; orgId?: string; target?: Record<string, string>; isRepeat?: boolean }) => {
      ctx.log.info('Authorization refused', {
        event: 'authz_denied',
        action: denial.action,
        reason: denial.reason,
        user_id: memberIdOf(ctx.principal) ?? undefined,
        org_id: denial.orgId,
        route: route.id,
        status: denial.status,
      })
      if (denial.isRepeat) return
      await recordAudit(
        deps,
        {
          action: 'authz.denied',
          outcome: 'denied',
          status: denial.status,
          routeId: route.id,
          requestId: ctx.requestId,
          principal: ctx.principal,
          clientIp: ctx.clientIp,
          userAgent,
          target: denial.target,
          details: { action: denial.action, reason: denial.reason },
        },
        ctx,
      )
    }
    /** A handler's error after it started: an `AuthzRefusal`, and the refusal of an organisation that the handler asked, is audited as `authz.denied`, anything else as a failure. */
    const handlerFailed = async (err: unknown, orgId?: string) => {
      if (err instanceof AuthzRefusal) {
        const target = orgId ? { org_id: orgId, ...err.auditTarget } : err.auditTarget
        await writeDenied({ action: err.action, reason: err.reason, status: err.status, orgId, target })
        return
      }
      // the handler itself asked an organisation, which the address of the route does not name, and was refused
      const refused = refusalBehind(err)
      if (refused && refused.decision.status !== 404) {
        if (refused.decision.reason === 'sso_required') deps.sso.metrics.enforcementRefusals.inc()
        await writeDenied({ action: refused.action, reason: refused.decision.reason, status: refused.decision.status, orgId: refused.orgId, target: { org_id: refused.orgId }, isRepeat: refused.decision.isRepeat?.() === true })
      } else {
        await audit('failure', err instanceof ApiError ? err.status : 500)
      }
    }

    let handle = async (): Promise<unknown> => handler.handle(ctx, input)
    // CTL-4, LST-3: an event stream ends once a request of its caller would be refused: they signed out, or the organisation is halted, keeps their address out, or wants its own sign-in
    const streamOf = orgRule ? (input.params as { orgId: string }).orgId : null
    const until = (body: ReadableStream) => untilEnded(body, [...(streamOf ? [onceOutside(deps.addressLists, ctx.principal, streamOf)] : []), deps.openStreams.onceRefused(ctx.principal, streamOf)])
    if (orgRule) {
      const action = typeof orgRule.action === 'function' ? orgRule.action(input as never, ctx) : orgRule.action
      if (!isAction(action)) {
        ctx.log.error('Organisation route asked about an unknown action', { event: 'authz_invalid', route: route.id })
        throw new ApiError('internal', undefined, { cause: new Error(`Organisation route asked about an unknown action (${route.id})`) })
      }
      const orgId = (input.params as { orgId: string }).orgId
      // ORG-1: whatever is below a project of Studio is about that project
      const resource = orgRule.resource?.(input as never) ?? studioProjectOf(route, input.params) ?? undefined
      const target: AuthzTarget = resource ? { orgId, resource } : { orgId }
      bindAuthorizer(ctx, deps.authorizer)
      const guests = orgRule.guests ? { guests: route.method === 'GET' ? ('read' as const) : ('write' as const) } : {}
      // SGN-7: whatever the handler opens on the way reads for the caller too, so a person with a role on a part sees no more
      const readerId = isServiceToken(ctx.principal) ? null : memberIdOf(ctx.principal)
      const areas = readerId !== null && AREA_ROUTES.has(route.id) && deps.flags.isEnabled('specs.areas', { orgId, userId: readerId })
      const projectGuests = GUEST_PROJECT_ROUTES.has(route.id)
      const steps = HANDOVER_ROUTES.get(route.id)
      const handover = steps ? { handover: steps } : {}
      const door = await deps.rights.door(ctx.principal, orgId, route, action, input)
      const run = () => (door ? door.around(() => handler.handle(ctx, input)) : handler.handle(ctx, input))
      handle = () => (readerId ? asReader({ userId: readerId, areas: areas || ctx.org?.projectGuest !== undefined }, run) : run())
      const refuse = async (decision: Denied): Promise<never> => {
        // A caller outside the organisation gets a platform row (the organisation may not exist); members get theirs.
        const auditTarget: Record<string, string> =
          decision.reason === 'not_member' ? { organization_id: orgId } : resource ? { org_id: orgId, [`${resource.type}_id`]: resource.id } : { org_id: orgId }
        // CTL-5: their place in the workspace is closed, and they are told why
        const closed = decision.reason === 'not_member' ? null : await deps.rights.whyClosed(ctx.principal, orgId, input)
        await writeDenied({ action, reason: closed ? 'repository_rights' : decision.reason, status: decision.status, orgId, target: auditTarget, isRepeat: decision.isRepeat?.() === true })
        if (decision.reason === 'scope') throw insufficientScope(scopesFor(ctx.principal, route.scopes ?? []))
        if (decision.reason === 'sso_required') deps.sso.metrics.enforcementRefusals.inc()
        throw closed ?? deniedError(decision)
      }
      // CTL-5: what it names and takes of the organisation's repositories. PLT-18: an owner let in without the organisation's enforced provider is recorded once per session or token.
      let atDoor: ApiError | null = null
      const letIn = async (scope: OrgScope & { tx: OrgTx }) => {
        atDoor = null
        await door?.check(scope.tx, scope.standing).catch((err: unknown) => {
          if (err instanceof ApiError) atDoor = err
          throw err
        })
        if (!scope.breakGlass) return
        await recordBreakGlass(deps, scope.tx, ctx.principal, scope.breakGlass, { requestId: ctx.requestId, ip: ctx.clientIp, userAgent: ctx.headers.get('user-agent'), log: ctx.log })
      }

      /** What a door refused is in the audit log as every other refusal, and not in the transaction that it ended. */
      const refusedAtDoor = async (err: unknown): Promise<never> => {
        if (door && atDoor && err === atDoor) await writeDenied({ action, reason: 'repository_rights', status: atDoor.status, orgId, target: { org_id: orgId, ...door.about }, isRepeat: door.isRepeat() })
        throw err
      }

      if (orgRule.transaction === 'authz-only') {
        const decided = await deps.authorizer.inOrg(
          ctx.principal,
          action,
          target,
          async (scope) => {
            await letIn(scope)
            return { orgId: scope.orgId, standing: scope.standing, ...(scope.studioProject && { studioProject: scope.studioProject }), ...(scope.guest ? { guest: scope.guest } : {}), ...(scope.projectGuest ? { projectGuest: scope.projectGuest } : {}), ...(scope.handover ? { handover: scope.handover } : {}) }
          },
          { name: `authz.${route.id}`, ...guests, areas, projectGuests, ...handover },
        ).catch(refusedAtDoor)
        if (!decided.allowed) return refuse(decided.decision)
        ctx.org = decided.value
        checkFlags(gates, deps, ctx, orgId)
      } else {
        let started = false
        let auditedInTx = false
        let result: Awaited<ReturnType<typeof deps.authorizer.inOrg<{ res: Response; replayed: boolean }>>>
        const inOrg: typeof deps.authorizer.inOrg = (...asked) => {
          const transaction = () => (door ? door.around(() => deps.authorizer.inOrg(...asked)) : deps.authorizer.inOrg(...asked))
          return handler.aroundTransaction ? handler.aroundTransaction(ctx, input, transaction) : transaction()
        }
        try {
          result = await inOrg(
            ctx.principal,
            action,
            target,
            async (scope) => {
              started = false
              ctx.org = scope
              checkFlags(gates, deps, ctx, orgId)
              await letIn(scope)
              const replay = await begin()
              if (replay) return { res: replay, replayed: true }
              started = true
              let out: unknown
              try {
                out = await handle()
              } catch (err) {
                // SRC-6.3: `deps.db` asks the source of a file who may open it, and runs the transaction again
                if (err instanceof ReadersToCheck) await release()
                throw err
              }
              const res = buildResponse(route, handler, out, ctx, config, redirectOrigins, until, c.req.header('accept-encoding'))
              // The success row is part of the route's transaction (PLT-10): a failed audit write rolls the change back.
              if (auditAction && scope.tx) {
                await deps.audit.record(routeEvent(auditAction, 'success', route.status ?? 200), scope.tx)
                auditedInTx = true
              }
              if (scope.tx) await keep(scope.tx, res)
              return { res, replayed: false }
            },
            { name: `route.${route.id}`, ...guests, areas, projectGuests, ...handover },
          )
        } catch (err) {
          if (started) {
            await release()
            await handlerFailed(err, orgId)
          }
          return refusedAtDoor(err)
        }
        if (!result.allowed) return refuse(result.decision)
        if (result.value.replayed) return result.value.res
        if (!auditedInTx) await audit('success', route.status ?? 200)
        return finish(result.value.res)
      }
    }

    const replay = await begin()
    if (replay) return replay

    let out: unknown
    try {
      out = await handle()
    } catch (err) {
      // The change may be stored although nobody heard so: the key stays taken for now, so that nothing is done twice at once.
      if (isDbUnavailable(err) && err.maybeDone) ctx.log.warn('Idempotency-Key kept: the change may be stored', { event: 'idempotency_maybe_done', route: route.id })
      else await release()
      await handlerFailed(err, ctx.org?.orgId)
      throw err
    }
    await audit('success', route.status ?? 200)
    let res: Response
    try {
      res = buildResponse(route, handler, out, ctx, config, redirectOrigins, until, c.req.header('accept-encoding'))
    } catch (err) {
      await release()
      throw err
    }
    return finish(res)
  }
}

/**
 * Bind every route of `routes` to `app`. Throws `RouteBindingError` (naming the route) on the first problem.
 * Returns the routes as bound.
 */
export function bindRoutes(app: Hono<AppEnv>, routes: RouteTable, handlers: Record<string, AnyHandlerDef | undefined>, options: BindOptions): BoundRoute[] {
  const { deps, listener } = options
  const { config, logger } = deps
  const bound: BoundRoute[] = []
  const seen = new Set<string>()

  for (const id of Object.keys(handlers)) {
    if (!(id in routes)) throw new RouteBindingError(id, 'has a handler but is not in the route table')
  }

  const plan: Array<{ id: string; route: AnyRouteDef; handler: AnyHandlerDef; rules: RateLimitRule[] }> = []
  const flagGates = routeGates()
  const tokenGates = tokenRouteGates()
  for (const [id, route] of Object.entries(routes)) {
    const handler = handlers[id]
    const rules = validateRoute(id, route, handler, listener)
    const key = `${route.method} ${route.path.replace(/:[^/]+/g, ':')}`
    if (seen.has(key)) throw new RouteBindingError(id, `${route.method} ${route.path} is already bound by another route`)
    seen.add(key)
    if (responseKind(route) === 'websocket') continue
    plan.push({ id, route, handler: handler as AnyHandlerDef, rules })
  }

  for (const { id, route, handler, rules } of plan) {
    const reasons: Record<string, unknown> = {}
    const rule = handler.authz
    if (isOrgAuthz(rule)) reasons.authz = typeof rule.action === 'string' ? rule.action : 'action from the input'
    else if (typeof rule === 'object' && 'public' in rule) reasons.authz = `public: ${rule.public}`
    if (typeof handler.rateLimit === 'object' && 'exempt' in handler.rateLimit) reasons.rate_limit = `exempt: ${handler.rateLimit.exempt}`
    if (handler.audit && typeof handler.audit === 'object') reasons.audit = `none: ${handler.audit.none}`
    if (flagGates.has(id)) reasons.flags = flagGates.get(id)
    if (tokenGates.has(id)) reasons.token_flags = tokenGates.get(id)
    if (handler.signedOut) reasons.signed_out = `handler: ${handler.signedOut.handler}`
    if (handler.dynamicRedirect) reasons.dynamic_redirect = handler.dynamicRedirect.reason
    if (handler.registeredRedirect) reasons.registered_redirect = handler.registeredRedirect.reason
    if (route.cors === 'any') reasons.cors = 'any origin, no credentials'

    if (route.auth === 'operator' && !config.operatorToken) {
      logger.info(`Route ${id} not bound`, { event: 'route_bound', route: id, method: route.method, path: route.path, listener, reason: 'PLATFORM_OPERATOR_TOKEN is not set' })
      continue
    }
    if (responseKind(route) === 'html' && (config.env === 'staging' || config.env === 'production')) {
      logger.info(`Route ${id} not bound`, { event: 'route_bound', route: id, method: route.method, path: route.path, listener, reason: 'development-only page' })
      continue
    }

    const redirectOrigins = responseKind(route) === 'redirect' ? redirectOriginSet(config, id, handler) : new Set<string>()
    const deprecation = route.deprecated ? deprecationHeaders(route.deprecated) : null
    const limit = routeBodyLimit(route, config)
    const ownLimit = route.rawBody?.timeoutSeconds ?? route.answerSeconds
    const timeoutMs = ownLimit ? ownLimit * 1000 : config.requestTimeoutMs

    app.on(
      route.method,
      route.path,
      async (c, next) => {
        c.set('route', route)
        c.set('routeId', id)
        c.set('log', c.get('log').child({ route: id }))
        const abort = new AbortController()
        c.set('abort', abort)
        c.set('signal', AbortSignal.any([abort.signal, c.req.raw.signal]))
        c.set('responseHeaders', new Headers())
        // the server closes a connection that says nothing some seconds after the usual limit (`idleTimeoutSeconds` in server.ts). A route with more time than that would lose its answer
        if (ownLimit !== undefined && timeoutMs > config.requestTimeoutMs) c.env?.allowSilence?.(Math.min(MOST_SILENCE_SECONDS, ownLimit + 10))
        // half of its time at most is waiting for connections of the database: so it answers before whoever asked gives up
        await asOneRequest(timeoutMs / 2, next)
        if (deprecation) {
          // every answer of a deprecated route, an error too
          for (const [name, value] of deprecation) c.res.headers.set(name, value)
          deps.metrics.deprecatedCalls.inc({ route: id })
          const p = c.get('principal') as { kind?: string; tokenId?: string; orgId?: string; userId?: string; clientId?: string } | undefined
          // who still calls it, so owners can be told (a token by its id, never its value)
          c.get('log').info('Deprecated route called', {
            event: 'api_deprecated_call',
            route: id,
            ...(p?.kind === 'api_token'
              ? { actor_type: 'api_token', actor_id: p.tokenId, org_id: p.orgId }
              : p?.kind === 'user' || p?.kind === 'oauth'
                ? { actor_type: 'user', actor_id: p.userId, ...(p.kind === 'oauth' ? { client_id: p.clientId } : {}) }
                : {}),
          })
        }
      },
      bodyLimitMiddleware(limit, route.rawBody !== undefined),
      // The Origin check comes before the content type: a cross-site form or no-cors fetch can only send
      // text/plain, urlencoded or multipart bodies, and it is refused (and logged) as cross-site, 403
      // csrf_invalid, not as a wrong content type (WEB-10's browser test from another origin).
      originMiddleware(route, config),
      contentTypeMiddleware(route),
      // PLT-15: runner routes take a runner credential (modules/runners/control.ts), every other route the session or token.
      authenticateMiddleware(route, config, route.auth === 'runner' ? deps.runnerControl.authenticator : deps.authenticator, { signedOutToHandler: handler.signedOut !== undefined }),
      csrfMiddleware(route, deps.csrfVerifier),
      rateLimitMiddleware(route, rules, deps.rateLimitStore, deps.metrics.rateLimitRefusals),
      timeout(timeoutMs, (c) => {
        c.get('abort').abort(new Error('request timeout'))
        c.get('log').warn('Request timed out', { event: 'request_timeout', route: id, timeout_ms: timeoutMs })
        return new ApiError('unavailable', 'The request took too long.')
      }),
      handlerStage(route, handler, deps, redirectOrigins, flagGates.get(id) ?? [], tokenGates.get(id) ?? []),
    )
    bound.push({ id, method: route.method, path: route.path, pattern: pathPattern(route.path), ...(route.cors === 'any' ? { corsAny: true } : {}) })
    logger.info(`Route ${id} bound`, { event: 'route_bound', route: id, method: route.method, path: route.path, listener, auth: route.auth, ...reasons })
  }
  return bound
}
