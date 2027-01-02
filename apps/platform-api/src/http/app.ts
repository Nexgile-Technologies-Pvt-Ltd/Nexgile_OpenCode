/**
 * The Hono apps of the two listeners and the app-wide middleware order:
 * request id → client IP → observe (access log, metrics, trace span) → security headers → route chain (bind-routes.ts).
 */
import type { RouteTable } from '@nexgile/platform-client'
import { Hono, type Context, type MiddlewareHandler } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { ERROR_CODES, type ErrorCode } from '@nexgile/platform-client'
import { ANONYMOUS, type AppEnv } from './context.ts'
import type { AppDeps } from './deps.ts'
import { DbDeadlockError, DbUnavailableError, isDbUnavailable, sqlState, takesNoChanges } from '@nexgile/db'
import { isKeyUnavailable } from '../modules/keys/provider.ts'
import { isPageLoad, toErrorPage } from './error-page.ts'
import { ApiError, goneMeanwhile, toErrorResponse, unstorableValue } from './errors.ts'
import { SCIM_PATH, scimErrorOf } from '../modules/directory/scim.ts'
import { bindRoutes, type BoundRoute, type Listener } from './bind-routes.ts'
import { bearerToken } from './middleware/authenticate.ts'
import { clientIpMiddleware } from './middleware/client-ip.ts'
import { constantTimeEqual } from './middleware/csrf.ts'
import { requestIdMiddleware } from './middleware/request-id.ts'
import { CORS_ALLOWED_HEADERS, CORS_ANY_ALLOWED_HEADERS, isCorsOrigin, securityHeadersMiddleware } from './middleware/security-headers.ts'
import { Waited } from './waited.ts'
import { methodLabel, PROMETHEUS_CONTENT_TYPE } from '../observability/metrics.ts'
import { DEV_OBJECTS_PATH } from '../modules/storage/dev-signing.ts'
import type { DevObjectStore } from '../modules/storage/local-stores.ts'
import { ObjectStoreUnavailableError, type ObjectStore } from '../modules/storage/object-store.ts'
import { feedbackSenderGate } from '../feedback/sender-gate.ts'
import { MCP_ROUTE_ID, mcpGate } from '../mcp/gate.ts'
import { addSealedFiles, SEALED_FILES_ROUTES } from '../modules/storage/sealed-files-route.ts'
import { addPersonGit } from '../modules/git/person/proxy.ts'
import { addPersonSourceCalls } from '../modules/person-sources/call.ts'
import { addWorkspaceGit } from '../relay/workspace-git.ts'
import { SPECS_MCP_PATH } from '@nexgile/platform-client/mcp-tools'

export interface PlatformApp {
  app: Hono<AppEnv>
  listener: Listener
  bound: BoundRoute[]
}

/** Access line, request metrics and the request span. Runs around everything after the request id and client IP. */
function observeMiddleware(deps: AppDeps, listener: Listener): MiddlewareHandler<AppEnv> {
  const { metrics, tracer, logger } = deps
  return async (c, next) => {
    const started = performance.now()
    const span = tracer.startRequestSpan(`${c.req.method}`, c.req.header('traceparent') ?? null)
    c.set('traceId', span.traceId)
    c.set('spanId', span.spanId)
    c.set('spanAttributes', {})
    const waited = new Waited(c.env?.allowSilence)
    c.set('waited', waited)
    c.set('principal', ANONYMOUS)
    c.set('log', logger.child({ request_id: c.get('requestId'), trace_id: span.traceId, span_id: span.spanId }))
    metrics.inFlight.inc()
    try {
      await next()
    } finally {
      metrics.inFlight.dec()
      const status = c.res?.status ?? 500
      const routeId = c.get('routeId') ?? 'unmatched'
      const method = methodLabel(c.req.method)
      const waitedMs = waited.ms
      const seconds = Math.max(0, performance.now() - started - waitedMs) / 1000
      metrics.requestsTotal.inc({ route: routeId, method, status: String(status) })
      metrics.requestDuration.observe({ route: routeId, method }, seconds)
      const principal = c.get('principal') ?? ANONYMOUS
      const line = {
        event: 'request',
        route: routeId,
        method,
        status,
        duration_ms: Math.round(seconds * 1000 * 100) / 100,
        ...(waitedMs > 0 ? { waited_ms: Math.round(waitedMs) } : {}),
        client_ip: c.get('clientIp'),
        listener,
        principal: principal.kind,
        ...(principal.kind === 'operator' ? { operator: principal.name } : {}),
        // OPS-04's request attributes: the account id (never an email), and a runner's organisation and workspace
        ...(principal.kind === 'user' ? { user_id: principal.userId } : {}),
        ...(principal.kind === 'runner' ? { org_id: principal.orgId, workspace_id: principal.workspaceId } : {}),
      }
      const log = c.get('log')
      if (status >= 500) log.warn(`${method} ${routeId} ${status}`, line)
      else log.info(`${method} ${routeId} ${status}`, line)
      const route = c.get('route')
      span.end({ ...c.get('spanAttributes'), 'http.request.method': method, 'http.route': route?.path ?? 'unmatched', 'nexgile.route_id': routeId }, status)
    }
  }
}

function codeForStatus(status: number): ErrorCode {
  const entry = (Object.entries(ERROR_CODES) as Array<[ErrorCode, { status: number }]>).find(([, info]) => info.status === status)
  return entry ? entry[0] : status >= 500 ? 'internal' : 'bad_request'
}

/** True when the request ended because its connection closed: reading its body, or what it was waiting for, was cut off. */
function callerGone(err: Error, c: Context<AppEnv>): boolean {
  return err.name === 'AbortError' && c.req.raw.signal.aborted
}

/** What a folder of files says when its disk is full, or what its user may have of it. */
const ROOM_GONE: ReadonlySet<string> = new Set(['ENOSPC', 'EDQUOT'])

/** The disk of the database or of the files is full. A page says so by the reason (`disk_full` in `refusal-words.ts` of the web app). */
const noRoom = () =>
  new ApiError('unavailable', 'There is no room left to save this. Everything can still be read. The people who run this service have to make room.', {
    details: { reason: 'disk_full' },
    headers: { 'Retry-After': '60' },
  })

/** The database can be read and takes no changes (`asUpkeep`): a moment while another server takes its place, or longer when its provider stopped it. */
const noChanges = () =>
  new ApiError('unavailable', 'Nothing can be changed or saved at the moment. Everything can still be read. Try again shortly.', {
    details: { reason: 'no_changes' },
    headers: { 'Retry-After': '5' },
  })

function onError(deps: AppDeps) {
  return (err: Error, c: Context<AppEnv>): Response => {
    const requestId = c.get('requestId') ?? Bun.randomUUIDv7()
    const log = c.get('log') ?? deps.logger
    const unstorable = unstorableValue(err)
    const gone = goneMeanwhile(err)
    let apiError: ApiError
    if (err instanceof ApiError) {
      apiError = err
      if (err.unknownCode) log.error('Error code is not in ERROR_CODES', { event: 'request_failed', reason: 'unknown_error_code', code: err.unknownCode, err })
    } else if (err instanceof HTTPException) {
      apiError = new ApiError(codeForStatus(err.status))
    } else if (isKeyUnavailable(err)) {
      // A key or value that cannot be opened (PLT-09): logged as secret_decrypt_failed where it failed; never retried with another key.
      // With a KMS provider (PLT-20), provider_unavailable carries the key id and the service's short code.
      log.warn('A key needed by this request is unavailable', {
        event: 'key_unavailable',
        route: c.get('routeId') ?? 'unmatched',
        reason: err.reason,
        ...(err.kekId ? { kek_id: err.kekId } : {}),
        ...(err.code ? { code: err.code } : {}),
      })
      apiError =
        // CTL-9: nothing is wrong with the platform; the organisation itself can change it
        err.reason === 'own_key_refused' || err.reason === 'own_key_no_answer'
          ? new ApiError('own_key_refused')
        : err.reason === 'provider_unavailable'
          ? new ApiError('unavailable', 'The key service is unavailable. Try again shortly.', { headers: { 'Retry-After': '5' } })
          : new ApiError('unavailable')
    } else if (err instanceof ObjectStoreUnavailableError) {
      // Object storage did not answer or refused (PLT-17): 503, so a client offers Retry (WEB-14's upload toast).
      log.warn('Object storage is unavailable', { event: 'storage_unavailable', route: c.get('routeId') ?? 'unmatched', op: err.op, code: err.reason })
      apiError = ROOM_GONE.has(err.reason) ? noRoom() : new ApiError('unavailable', 'Object storage is unavailable. Try again shortly.', { headers: { 'Retry-After': '5' } })
    } else if (isDbUnavailable(err)) {
      // A busy pool, a cancelled statement, a lost connection, a full disk, a deadlock or a table with a new column: 503, never a 500 (PLT-02).
      const event = err.reason === 'pool_timeout' ? 'db_pool_timeout' : err.reason === 'statement_timeout' ? 'db_statement_timeout' : err.reason === 'disk_full' ? 'db_disk_full' : err.reason === 'deadlock' ? 'db_deadlock' : err.reason === 'new_shape' ? 'db_new_shape' : takesNoChanges(err) ? 'db_no_changes' : 'db_unavailable'
      log.warn(err.message, { event, route: c.get('routeId') ?? 'unmatched', query: err.queryName, ...(err instanceof DbDeadlockError ? { waited_at: err.waitedAt } : {}) })
      apiError = err.reason === 'disk_full' ? noRoom() : takesNoChanges(err) ? noChanges() : new ApiError('unavailable', undefined, { headers: { 'Retry-After': String(Math.round((err instanceof DbUnavailableError ? err.againMs : 1_000) / 1_000)) } })
    } else if (callerGone(err, c)) {
      // a closed tab, a lost network, a sender that gave up: no failure of the service, and nobody reads the answer
      log.info('The caller went away before the request was answered', { event: 'caller_gone', route: c.get('routeId') ?? 'unmatched' })
      apiError = new ApiError('bad_request', 'The connection was closed before the request was complete.')
    } else if (unstorable) {
      log.warn('A value of the request cannot be kept', { event: 'value_not_storable', route: c.get('routeId') ?? 'unmatched', state: sqlState(err) })
      apiError = unstorable
    } else if (gone) {
      log.warn('A row that a change names was deleted in the same moment', { event: 'row_gone', route: c.get('routeId') ?? 'unmatched', constraint: (err as { constraint?: unknown }).constraint })
      apiError = gone
    } else {
      log.error('Request failed', { event: 'request_failed', route: c.get('routeId') ?? 'unmatched', err })
      apiError = new ApiError('internal')
    }
    // OPS-04 step 7: every 500 `internal` answer goes to the error tracker, the exception or an ApiError('internal')
    // a handler or the binder threw (an invalid response, a refused redirect, an unknown action: bugs the tracker
    // must see), with its request (scrubbed by beforeSend) and the person's account id only
    if (apiError.code === 'internal') {
      const principal = c.get('principal')
      deps.errorReporter.capture(err, {
        request: { method: c.req.method, url: c.req.url, headers: c.req.raw.headers },
        userId: principal && 'userId' in principal ? principal.userId : undefined,
        route: c.get('routeId') ?? 'unmatched',
        requestId,
      })
    }
    return refused(c, apiError, requestId)
  }
}

/** The JSON of an error, or a page with words when a person's browser shows the answer in its tab. A company's directory reads SCIM's own form. */
function refused(c: Context<AppEnv>, err: ApiError, requestId: string): Response {
  if (SCIM_PATH.test(c.req.path)) return scimErrorOf(err)
  return isPageLoad(c.req.method, c.req.raw.headers) ? toErrorPage(err, requestId) : toErrorResponse(err, requestId)
}

/** 404 or, when another method of the same path exists, 405 with `Allow`. */
function notFound(bound: BoundRoute[]) {
  return (c: Context<AppEnv>): Response => {
    const path = c.req.path
    const methods: string[] = [...new Set(bound.filter((r) => r.pattern.test(path)).map((r) => r.method))]
    const requestId = c.get('requestId') ?? Bun.randomUUIDv7()
    if (methods.length > 0) {
      if (methods.includes('GET')) methods.push('HEAD')
      return refused(c, new ApiError('method_not_allowed', undefined, { headers: { Allow: methods.join(', ') } }), requestId)
    }
    return refused(c, new ApiError('not_found'), requestId)
  }
}

/** CORS preflight for the allowed origins that differ from the public origin, and for any origin on `cors: 'any'` routes. */
function preflight(deps: AppDeps, bound: BoundRoute[]) {
  return (c: Context<AppEnv>): Response => {
    const matched = bound.filter((r) => r.pattern.test(c.req.path))
    const methods = [...new Set(matched.map((r) => r.method))]
    if (methods.length === 0) return toErrorResponse(new ApiError('not_found'), c.get('requestId'))
    const origin = c.req.header('origin')
    const headers = new Headers({ Allow: [...methods, 'OPTIONS'].join(', ') })
    const anyOrigin = [...new Set(matched.filter((r) => r.corsAny).map((r) => r.method))]
    if (anyOrigin.length > 0) {
      // No credentials: these routes read no cookie, so a page on any origin learns nothing it could not fetch itself.
      c.set('corsAny', true)
      headers.set('Access-Control-Allow-Origin', '*')
      headers.set('Access-Control-Allow-Methods', anyOrigin.join(', '))
      headers.set('Access-Control-Allow-Headers', CORS_ANY_ALLOWED_HEADERS)
      headers.set('Access-Control-Max-Age', '600')
    } else if (isCorsOrigin(deps.config, origin)) {
      headers.set('Access-Control-Allow-Methods', methods.join(', '))
      headers.set('Access-Control-Allow-Headers', CORS_ALLOWED_HEADERS)
      headers.set('Access-Control-Max-Age', '600')
    }
    return new Response(null, { status: 204, headers })
  }
}

function baseApp(deps: AppDeps, listener: Listener): Hono<AppEnv> {
  const app = new Hono<AppEnv>()
  app.use('*', requestIdMiddleware())
  app.use('*', clientIpMiddleware(deps.config.trustProxyHops))
  app.use('*', observeMiddleware(deps, listener))
  app.use('*', securityHeadersMiddleware(deps.config))
  app.onError(onError(deps))
  return app
}

/** The public listener's app: every public route of the table, health first. */
/**
 * The development route of the `fs` and `memory` object stores (PLT-17 step 3): `GET` and `PUT
 * /api/v1/dev/objects/:token`, answering their signed URLs (`dev-signing.ts`). Mounted only in development and test,
 * for those drivers; the signature in the token is the whole permission, as with an S3 signed URL. Refused at
 * startup in staging and production (the config refuses those drivers there too).
 */
function devObjectsRoute(app: Hono<AppEnv>, deps: AppDeps): BoundRoute[] {
  const store = deps.objectStore as ObjectStore & Partial<Pick<DevObjectStore, 'handleSigned'>>
  if (typeof store.handleSigned !== 'function') return []
  if (deps.config.env !== 'development' && deps.config.env !== 'test') {
    throw new Error(`The development objects route ${DEV_OBJECTS_PATH}:token is refused in ${deps.config.env} (OBJECT_STORAGE_DRIVER must be s3 there)`)
  }
  const handleSigned = store.handleSigned.bind(store)
  app.on(['GET', 'PUT'], `${DEV_OBJECTS_PATH}:token`, (c) => {
    c.set('routeId', 'dev.objects')
    return handleSigned(c.req.raw)
  })
  const pattern = /^\/api\/v1\/dev\/objects\/[^/]+$/
  return (['GET', 'PUT'] as const).map((method) => ({ id: 'dev.objects', method, path: `${DEV_OBJECTS_PATH}:token`, pattern }))
}

export function createPublicApp(deps: AppDeps, routes: RouteTable, handlers: Record<string, unknown>): PlatformApp {
  const app = baseApp(deps, 'public')
  // HND-01: the MCP endpoint's preflight, Origin check, per-address limit and kill switch come before its token check.
  if (MCP_ROUTE_ID in routes) app.use(SPECS_MCP_PATH, mcpGate(deps))
  // BTN-1: the flood guard and the CORS of a feedback sender's key, answered to the addresses it allows only.
  if ('specs.feedback.send' in routes) app.use('/api/v1/feedback/*', feedbackSenderGate(deps))
  const devObjects = devObjectsRoute(app, deps)
  // RPO-9: the Git servers behind a relay, for the runners of a workspace
  addWorkspaceGit(app, deps)
  // PRQ-6: where the same runners push in the name of the person who works there
  addPersonGit(app, deps)
  // CTL-9: links to the files that only the platform can open
  addSealedFiles(app, deps)
  const bound = [...bindRoutes(app, routes, handlers as never, { listener: 'public', deps }), ...devObjects, ...SEALED_FILES_ROUTES]
  app.options('*', preflight(deps, bound))
  app.notFound(notFound(bound))
  return { app, listener: 'public', bound }
}

/** The internal listener's app: GET /metrics, runner routes (PLT-15) and operator routes. Never exposed publicly. */
export function createInternalApp(deps: AppDeps, routes: RouteTable, handlers: Record<string, unknown>): PlatformApp {
  const app = baseApp(deps, 'internal')
  const metricsRoute = { id: 'metrics.scrape', method: 'GET', path: '/metrics' } as const
  app.get('/metrics', (c) => {
    c.set('routeId', metricsRoute.id)
    const expected = deps.config.metricsToken
    if (expected) {
      const token = bearerToken(c.req.header('authorization'))
      if (!token || !constantTimeEqual(token, expected)) {
        throw new ApiError('unauthenticated', 'A metrics token is required.', { headers: { 'WWW-Authenticate': 'Bearer' } })
      }
    }
    return new Response(deps.metrics.registry.render(), { status: 200, headers: { 'Content-Type': PROMETHEUS_CONTENT_TYPE } })
  })
  // CTL-7: calls to sources with a person's own sign-in, whose answers are the sources' own
  addPersonSourceCalls(app, deps)
  const bound = bindRoutes(app, routes, handlers as never, { listener: 'internal', deps })
  const all: BoundRoute[] = [...bound, { id: metricsRoute.id, method: 'GET', path: '/metrics', pattern: /^\/metrics$/ }]
  app.notFound(notFound(all))
  return { app, listener: 'internal', bound: all }
}
