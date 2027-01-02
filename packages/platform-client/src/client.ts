/**
 * createClient: the typed fetch client of apps/platform-api. Browser-safe (fetch, URL, AbortController and
 * zod only), so apps/web bundles it; the desktop app and scripts use the same client.
 *
 * - Inputs are checked against the route's schemas before anything is sent: a bad body, query or path parameter
 *   throws `validation_failed` and `fetch` is never called. Path parameters are percent-encoded; `.` and `..` are
 *   refused so a parameter can never change the path.
 * - Cookie mode (`{ type: 'cookie' }`, the web app): `credentials: 'include'`, `X-CSRF-Token` on unsafe methods, and
 *   on 403 `csrf_invalid` one refresh of the token through `me.get` (`GET /api/v1/me`, PLT-03's `csrfToken` field)
 *   and one retry. Token mode (`{ type: 'token' }`): `Authorization: Bearer …` and `credentials: 'omit'`, so no
 *   cookie is ever sent with a token, and no token is ever sent in cookie mode.
 * - Every attempt has a timeout (`timeoutMs`, 15 s by default, more for a route that says so) and throws `timeout`; a
 *   caller's `signal` aborts the call with the signal's reason.
 * - `GET` is retried at most twice on network errors and 502, 503 and 504 (about 200 ms, then 1 s, with jitter;
 *   `retry: false` makes one attempt).
 *   `POST`, `PUT`, `PATCH` and `DELETE` are retried only with an `idempotencyKey`, sent as `Idempotency-Key` on every
 *   attempt (a 409 `idempotency_in_progress` is then waited out too), or when the route is `repeatable`: then a `DELETE` that
 *   finds nothing any more, after an attempt without an answer, is done. Timeouts are not retried.
 * - With `samePress` (the web app) every request of a route that takes a key has one, and one that nobody answered keeps it:
 *   the same request again within three minutes is somebody who presses the button once more. It makes nothing twice, whatever
 *   became of the first, and a change that names the version it was made on is not refused as if somebody else had been
 *   faster. A 409 of a route that takes no key, a 403 and a 404 say `isMaybeOwn` then. A `DELETE` that answers nothing has no key: pressed once more, it is done when nothing is there any more.
 *   Any other change in between
 *   ends that: a thing that was made, deleted and is made again is a new one.
 * - 401 calls `onUnauthorized` (the web app goes to sign-in) and throws `unauthenticated`.
 * - Responses are checked against the route's schema (`validateResponses`, on by default): a mismatch throws
 *   `invalid_response` naming the route. A field the schema does not know comes from a newer platform-api and is left
 *   out (`newer-answers.ts`); `unknownFields: 'refuse'` makes it a mismatch, for the tests of the platform itself.
 * - The client never logs and never puts request bodies in errors.
 * - `download(id, input)` serves the routes that stream a file (`response: { kind: 'stream' }`, PLT-10's
 *   `audit.export`): it resolves with the raw `Response` once a 2xx status arrives, the body unread.
 * - `events(id, input)` opens a Server-Sent Events route (`response: { kind: 'sse' }`, PLT-12's notification stream)
 *   the same way, with `Last-Event-ID` when given (WEB-15). It never retries: the caller's reconnect loop decides.
 * - A route with a raw body (`rawBody`, such as PLT-12's unsubscribe) is called with `call(id, input, { rawBody })`
 *   in one of the route's content types, as text or bytes (SAG-03's skill tar); the body is not checked here (the server
 *   parses it). Such a call may take the route's own `rawBody.timeoutSeconds` when that is longer than the client's.
 * - `redirectUrl(id, input)` serves the routes that answer a redirect (`response: { kind: 'redirect' }`, SAG-03's
 *   bundle download): it resolves with the `Location` the route answered, without following it, so the caller fetches
 *   that address itself and no token goes to another origin.
 * - It knows the routes it is given (`routes`): `createPlatformClient` (`platform-client.ts`) gives it all of them, the
 *   web app's first page the few it needs, with `moreRoutes` to load the rest at the first call that needs one.
 */
import type { z } from 'zod'
import { isNonJsonResponse, pathParamNames, responseKind, UNSAFE_METHODS, type AnyRouteDef, type RouteTable } from './define.ts'
import { ANSWERED_ON_THE_WAY, ApiErrorBodySchema, codeForStatus, isErrorCode, PlatformApiError, type ValidationIssue } from './errors.ts'
import { parseAnswer } from './newer-answers.ts'
import type { Routes } from './routes.ts'

/** `Idempotency-Key`: 1 to 255 visible ASCII characters. */
export const IDEMPOTENCY_KEY_PATTERN = /^[\x21-\x7e]{1,255}$/

/** Where cookie mode refreshes its CSRF token (PLT-03: `GET /api/v1/me` answers `{ …, csrfToken }`). */
export const CSRF_TOKEN_SOURCE = { routeId: 'me.get', method: 'GET', path: '/api/v1/me', field: 'csrfToken' } as const

/** `details.reason` of the `network` error of a call that was never sent: the file with its route did not come, for a page of an older release never again. */
export const ROUTES_NOT_LOADED = 'routes_not_loaded'
export const DEFAULT_TIMEOUT_MS = 15_000
export const DEFAULT_RETRY_DELAYS_MS: readonly number[] = [200, 1000]
/** How long a press that nobody answered is remembered (`samePress`). */
const SAME_PRESS_MS = 3 * 60_000
const RETRY_STATUSES = new Set([502, 503, 504])
/** Longest wait honoured from a `Retry-After` while waiting out `idempotency_in_progress`. */
const MAX_IN_PROGRESS_WAIT_MS = 5000

/** A part may be left out when its schema accepts `undefined`, and a query also when every field is optional. */
type InputPart<R, K extends 'params' | 'query' | 'body'> = [R] extends [{ [P in K]: infer S extends z.ZodType }]
  ? undefined extends z.input<S>
    ? { [P in K]?: z.input<S> }
    : K extends 'query'
      ? {} extends z.input<S>
        ? { [P in K]?: z.input<S> }
        : { [P in K]: z.input<S> }
      : { [P in K]: z.input<S> }
  : { [P in K]?: undefined }

/**
 * What `call` takes for a route: `params`, `query` and `body` as the route's schemas accept them. For a union of routes
 * it is the union of each route's input, built route by route (`R extends unknown`, with parts that do not distribute
 * themselves): while `call` infers its route the compiler reads the input against every route at once, and parts
 * distributed over the whole table would be intersected into their product, which grows past what it can represent
 * (TS2590) once the table holds enough routes.
 */
export type RouteInput<R> = R extends unknown ? InputPart<R, 'params'> & InputPart<R, 'query'> & InputPart<R, 'body'> : never

/** What `call` resolves with: the parsed JSON response (undefined for 204 routes). */
export type RouteOutput<R> = R extends { status: 204 } ? undefined : R extends { response: infer S extends z.ZodType } ? z.output<S> : never

/** The ids of a table's routes that answer one JSON body (the routes `call` serves). */
export type JsonRouteId<T extends RouteTable> = {
  [K in keyof T]: T[K] extends { response: z.ZodType } ? K : never
}[keyof T] &
  string

/** The ids of a table's routes that stream a file (`response: { kind: 'stream' }`, the routes `download` serves). */
export type StreamRouteId<T extends RouteTable> = {
  [K in keyof T]: T[K] extends { response: { kind: 'stream' } } ? K : never
}[keyof T] &
  string

/** The ids of a table's `GET` routes that answer a redirect (`response: { kind: 'redirect' }`, the routes `redirectUrl` serves). */
export type RedirectRouteId<T extends RouteTable> = {
  [K in keyof T]: T[K] extends { response: { kind: 'redirect' }; method: 'GET' } ? K : never
}[keyof T] &
  string

/** The ids of a table's Server-Sent Events routes (`response: { kind: 'sse' }`, the routes `events` serves). */
export type EventStreamRouteId<T extends RouteTable> = {
  [K in keyof T]: T[K] extends { response: { kind: 'sse' } } ? K : never
}[keyof T] &
  string

export type ClientAuth = { type: 'cookie' } | { type: 'token'; token: string | (() => Promise<string>) }

export interface PlatformClientOptions<T extends RouteTable = Routes> {
  /** Origin (and optional path prefix) of platform-api; `''` for the same origin in the web app. */
  baseUrl: string
  auth: ClientAuth
  fetch?: typeof fetch
  /** Per attempt; default 15000. */
  timeoutMs?: number
  /** Check every response against its route schema (default true). */
  validateResponses?: boolean
  /** What a field that the route schema does not have does to a response: left out (default), or refused as `invalid_response`. */
  unknownFields?: 'leave_out' | 'refuse'
  /** Called on every 401 (the web app goes to sign-in). */
  onUnauthorized?: () => void
  /**
   * Cookie mode: whether `me.get`'s answer is still that of the person who made the request, asked before the request goes
   * out again with the token in it. False when somebody else has signed in in this browser meanwhile: what one person
   * pressed is never done in the name of another, so the refusal stands.
   */
  isSamePerson?: (me: unknown) => boolean
  /** Sent as `X-Nexgile-Client` (printable ASCII, at most 64 characters), for example `web/1.4.0`. */
  clientName?: string
  /** The route table (`createPlatformClient`: `ROUTES` when absent); tests pass their own. */
  routes?: T
  /** Waits before the retries (default 200 ms and 1000 ms, each with ±25% jitter). */
  retryDelaysMs?: readonly number[]
}

/** By what the ids of the routes begin with, longer ones first: what loads the part of the table that has them. */
export type RouteParts<T extends RouteTable> = Readonly<Record<string, () => Promise<Partial<T>>>>

/** `createClient`'s options: `routes` may hold a part of the table when `moreRoutes` loads all of it. */
export interface ClientOptions<T extends RouteTable> extends Omit<PlatformClientOptions<T>, 'routes'> {
  routes: T | Partial<T>
  /**
   * Loads the whole table, asked once, at the first call of a route that `routes` does not hold. A load that fails
   * makes that call fail as `network`, and the next one tries again.
   */
  moreRoutes?: () => Promise<T>
  /**
   * Parts of the table that load alone, by what the ids of their routes begin with (`studio.`): at the first call of such a route its part is
   * loaded, and the whole table only when the route is not in it.
   */
  routesOf?: RouteParts<T>
  /**
   * Loads the parts of every other route, which are many: asked once, at the first call of a route that no part of `routesOf` has. Only what
   * is in none of them loads the whole table.
   */
  otherRoutesOf?: () => Promise<RouteParts<T>>
  /** For a client whose buttons people press: the same request again, after one without an answer, is the same press. */
  samePress?: boolean
}

export interface CallOptions {
  signal?: AbortSignal
  /** For routes with `idempotency: 'supported'`: sent as `Idempotency-Key`, and makes the call safe to retry. */
  idempotencyKey?: string
  /**
   * For `PUT` routes that create or replace (secrets, PLT-09): `'*'` sends `If-None-Match: *`, so the call only creates
   * and fails with 412 `precondition_failed` when the resource exists.
   */
  ifNoneMatch?: '*'
  /**
   * For routes with a raw body (`rawBody`): the text sent, in one of the route's content types (WEB-15 sends PLT-12's
   * unsubscribe token as `application/json`, so it never travels in a URL). A `file` is read by the browser itself while
   * it is sent, so a part of a large one is never in the page's memory (SHW-8).
   */
  rawBody?: { contentType: string; text: string } | { contentType: string; bytes: Uint8Array } | { contentType: string; file: Blob }
  /**
   * `false`: one attempt, never retried. SPC-14's search box: a search stopped at 3 s answers 503, and retrying it
   * would make the person wait three times as long for "Search took too long"; the next key press searches again.
   */
  retry?: boolean
}

export interface DownloadOptions {
  /** Aborts the request, and the body while it is being read. */
  signal?: AbortSignal
}

export interface EventStreamOptions {
  /** Aborts the request, and the stream while it is being read. */
  signal?: AbortSignal
  /** The id of the last event read, sent as `Last-Event-ID` so the server sends what was missed. */
  lastEventId?: string
}

export interface PlatformClient<T extends RouteTable = Routes> {
  call<R extends JsonRouteId<T>>(id: R, input: RouteInput<T[R]>, opts?: CallOptions): Promise<RouteOutput<T[R]>>
  /**
   * A route that streams a file (`response: { kind: 'stream' }`, such as `audit.export`): resolves with the raw
   * `Response` once a 2xx status arrives, its body unread (`res.body`, `res.text()`, or saved to disk). Inputs are
   * checked and errors thrown as for `call`, with the CSRF refresh of cookie mode; `GET` is retried as `call` retries
   * it, other methods are not. The timeout covers the wait for the response headers only, so a long download is never
   * cut off; `signal` aborts the request and the body. A JSON route does not compile here (use `call`).
   */
  download<R extends StreamRouteId<T>>(id: R, input: RouteInput<T[R]>, opts?: DownloadOptions): Promise<Response>
  /**
   * A Server-Sent Events route (`response: { kind: 'sse' }`, such as `me.notifications.stream`): resolves with the raw
   * `Response` once a 2xx `text/event-stream` answer arrives, its body unread. Errors are thrown as for `call` (a 429
   * carries `retryAfterSeconds`), and it is never retried, so a reconnect loop keeps its own pace. The timeout covers
   * the response headers only; `signal` aborts the request and the stream.
   */
  events<R extends EventStreamRouteId<T>>(id: R, input: RouteInput<T[R]>, opts?: EventStreamOptions): Promise<Response>
  /**
   * A `GET` route that answers a redirect (`response: { kind: 'redirect' }`, such as `skills.library.bundle`): resolves
   * with the absolute `Location` it answered, never followed. Errors are thrown and `GET` retried as for `call`.
   */
  redirectUrl<R extends RedirectRouteId<T>>(id: R, input: RouteInput<T[R]>, opts?: DownloadOptions): Promise<string>
  /** The CSRF token of cookie mode (from `me.get`); null forgets it. */
  setCsrfToken(token: string | null): void
  /** The routes it knows: what it was given, the parts that `routesOf` has loaded, and the whole table once `moreRoutes` has. */
  readonly routes: T
}

/** A fresh key for `idempotencyKey` (a random UUID). Keep it for every retry of the same request. */
export function createIdempotencyKey(): string {
  return globalThis.crypto.randomUUID()
}

function issues(location: string, error: z.ZodError): ValidationIssue[] {
  return error.issues.slice(0, 50).map((i) => ({ path: [location, ...i.path.map((p) => String(p))].join('.'), message: i.message }))
}

function refuse(routeId: string, message: string, details?: unknown): PlatformApiError {
  return new PlatformApiError({ status: 0, code: 'validation_failed', message: `${routeId}: ${message}`, details, routeId })
}

function checkPart(route: AnyRouteDef, part: 'params' | 'query' | 'body', value: unknown): void {
  const schema = route[part] as z.ZodType | undefined
  if (!schema) {
    if (value !== undefined) throw refuse(route.id, `the route takes no ${part}`)
    return
  }
  // A left-out query is checked as an empty one (its fields are then all optional).
  const result = schema.safeParse(part === 'query' && value === undefined && !schema.safeParse(undefined).success ? {} : value)
  if (!result.success) throw refuse(route.id, `the ${part} does not match the route schema`, issues(part, result.error))
}

function buildPath(route: AnyRouteDef, params: unknown): string {
  const names = pathParamNames(route.path)
  if (names.length === 0) return route.path
  const values = (params ?? {}) as Record<string, unknown>
  const segments = route.path.split('/').map((segment) => {
    if (!segment.startsWith(':')) return segment
    const value = values[segment.slice(1)]
    if (typeof value !== 'string' && typeof value !== 'number') throw refuse(route.id, `path parameter "${segment.slice(1)}" is missing`)
    const text = String(value)
    if (text === '' || text === '.' || text === '..') throw refuse(route.id, `path parameter "${segment.slice(1)}" cannot be "${text}"`)
    return encodeURIComponent(text)
  })
  return segments.join('/')
}

function queryString(routeId: string, query: unknown): string {
  if (query === undefined || query === null) return ''
  const out = new URLSearchParams()
  for (const [key, value] of Object.entries(query as Record<string, unknown>)) {
    for (const item of Array.isArray(value) ? value : [value]) {
      if (item === undefined || item === null) continue
      if (item instanceof Date) out.append(key, item.toISOString())
      else if (typeof item === 'string' || typeof item === 'number' || typeof item === 'boolean' || typeof item === 'bigint') out.append(key, String(item))
      else throw refuse(routeId, `query field "${key}" must be a string, number, boolean or date`)
    }
  }
  const text = out.toString()
  return text ? `?${text}` : ''
}

function retryAfterSeconds(header: string | null, now: number): number | undefined {
  if (!header) return undefined
  if (/^\d{1,9}$/.test(header.trim())) return Number(header.trim())
  const at = Date.parse(header)
  return Number.isNaN(at) ? undefined : Math.max(0, Math.ceil((at - now) / 1000))
}

function abortReason(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException('The operation was aborted.', 'AbortError')
}

function sleep(ms: number, signal: AbortSignal | undefined): Promise<void> {
  if (ms <= 0) return signal?.aborted ? Promise.reject(abortReason(signal)) : Promise.resolve()
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(abortReason(signal as AbortSignal))
    }
    if (signal?.aborted) onAbort()
    else signal?.addEventListener('abort', onAbort, { once: true })
  })
}

function jitter(ms: number): number {
  return Math.round(ms * (0.75 + Math.random() * 0.5))
}

/** The response of one attempt: either the parsed outcome or a failure that may be retried. */
type Attempt = { kind: 'response'; res: Response; text: string } | { kind: 'network'; error: unknown } | { kind: 'timeout' }

export function createClient<T extends RouteTable = Routes>(options: ClientOptions<T>): PlatformClient<T> {
  let routes = options.routes as T
  const doFetch: (url: string, init: RequestInit) => Promise<Response> = options.fetch ?? ((url, init) => globalThis.fetch(url, init))
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const validateResponses = options.validateResponses ?? true
  const refuseUnknown = options.unknownFields === 'refuse'
  const delays = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS
  /** The keys of requests that nobody answered, by what they asked for. */
  const unanswered = new Map<string, { key: string | undefined; until: number }>()
  const base = options.baseUrl.replace(/\/+$/, '')
  if (base !== '') {
    let url: URL
    try {
      url = new URL(base)
    } catch {
      throw new TypeError('createPlatformClient: baseUrl must be an http(s) URL or empty')
    }
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password || url.search || url.hash) {
      throw new TypeError('createPlatformClient: baseUrl must be an http(s) URL without credentials, query or fragment')
    }
  }
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new TypeError('createPlatformClient: timeoutMs must be a positive number')
  if (options.clientName !== undefined && !/^[\x20-\x7e]{1,64}$/.test(options.clientName)) {
    throw new TypeError('createPlatformClient: clientName must be 1 to 64 printable ASCII characters')
  }
  let csrfToken: string | null = null

  async function headersFor(route: AnyRouteDef, hasBody: boolean, idempotencyKey: string | undefined, ifNoneMatch?: '*'): Promise<Headers> {
    const headers = new Headers({ Accept: 'application/json' })
    if (hasBody) headers.set('Content-Type', 'application/json')
    if (options.clientName) headers.set('X-Nexgile-Client', options.clientName)
    if (idempotencyKey !== undefined) headers.set('Idempotency-Key', idempotencyKey)
    if (ifNoneMatch !== undefined) headers.set('If-None-Match', ifNoneMatch)
    if (options.auth.type === 'token') {
      const token = typeof options.auth.token === 'function' ? await options.auth.token() : options.auth.token
      if (!token || /[\s]/.test(token)) throw new PlatformApiError({ status: 0, code: 'unauthenticated', message: `${route.id}: no API token`, routeId: route.id })
      headers.set('Authorization', `Bearer ${token}`)
    } else if (csrfToken && UNSAFE_METHODS.includes(route.method)) {
      headers.set('X-CSRF-Token', csrfToken)
    }
    return headers
  }

  /** One request with its own timeout. Never throws for HTTP statuses. */
  async function attempt(url: string, init: RequestInit, signal: AbortSignal | undefined, limitMs: number = timeoutMs): Promise<Attempt> {
    const controller = new AbortController()
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      controller.abort(new DOMException('The request timed out.', 'TimeoutError'))
    }, limitMs)
    const onAbort = () => controller.abort(abortReason(signal as AbortSignal))
    if (signal?.aborted) onAbort()
    else signal?.addEventListener('abort', onAbort, { once: true })
    try {
      const res = await doFetch(url, { ...init, signal: controller.signal })
      const text = res.status === 204 || res.status === 205 ? '' : await res.text()
      return { kind: 'response', res, text }
    } catch (error) {
      if (signal?.aborted) throw abortReason(signal)
      if (timedOut) return { kind: 'timeout' }
      return { kind: 'network', error }
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }
  }

  /**
   * A page in the place of an answer: the service never sends one. It comes from something on the way, such as a filter of a company's network or its
   * sign-in, and the status is theirs too: 403 says nothing about a role, and 404 nothing about what was asked for. 401, 413, 429 and 5xx mean the same from both.
   */
  function onTheWay(route: AnyRouteDef, res: Response, method?: string): PlatformApiError | null {
    if (!/^text\/html\b/i.test(res.headers.get('content-type') ?? '') || [401, 413, 429].includes(res.status) || res.status >= 500) return null
    return new PlatformApiError({
      status: 0, code: 'network', message: `${route.id}: something on the way answered, with HTTP ${res.status}`, details: { reason: ANSWERED_ON_THE_WAY }, routeId: route.id, ...(method && { method }),
    })
  }

  function errorFrom(route: AnyRouteDef, res: Response, text: string, method?: string): PlatformApiError {
    let body: unknown
    try {
      body = text ? JSON.parse(text) : undefined
    } catch {
      body = undefined
    }
    const parsed = ApiErrorBodySchema.safeParse(body)
    const retryAfter = retryAfterSeconds(res.headers.get('retry-after'), Date.now())
    const headerRequestId = res.headers.get('x-request-id') ?? undefined
    if (parsed.success) {
      const e = parsed.data.error
      return new PlatformApiError({
        status: res.status,
        code: isErrorCode(e.code) ? e.code : codeForStatus(res.status),
        message: `${route.id}: ${e.message}`,
        requestId: e.requestId || headerRequestId,
        details: e.details,
        retryAfterSeconds: retryAfter,
        routeId: route.id,
        ...(method && { method }),
      })
    }
    return onTheWay(route, res, method) ?? new PlatformApiError({
      status: res.status,
      code: codeForStatus(res.status),
      message: `${route.id}: HTTP ${res.status}`,
      requestId: headerRequestId,
      retryAfterSeconds: retryAfter,
      routeId: route.id,
      ...(method && { method }),
    })
  }

  function success(route: AnyRouteDef, res: Response, text: string): unknown {
    if (res.status === 204 || route.status === 204) return undefined
    let json: unknown
    try {
      json = JSON.parse(text)
    } catch {
      throw onTheWay(route, res) ?? new PlatformApiError({ status: res.status, code: 'invalid_response', message: `${route.id}: the response is not JSON`, routeId: route.id, method: route.method })
    }
    if (!validateResponses) return json
    const schema = route.response as z.ZodType
    const result = refuseUnknown ? schema.safeParse(json) : parseAnswer(schema, json)
    if (!result.success) {
      const where = result.error.issues
        .slice(0, 5)
        .map((i) => `${i.path.join('.') || '(root)'}: ${i.code}`)
        .join('; ')
      throw new PlatformApiError({ status: res.status, code: 'invalid_response', message: `${route.id}: the response does not match the route schema (${where})`, routeId: route.id, method: route.method })
    }
    return result.data
  }

  /** Cookie mode: fetch a fresh CSRF token from `me.get`. Returns false when none could be read. */
  async function refreshCsrfToken(signal: AbortSignal | undefined): Promise<boolean> {
    const me = (routes as RouteTable)[CSRF_TOKEN_SOURCE.routeId]
    const path = me && me.method === 'GET' && !me.params ? me.path : CSRF_TOKEN_SOURCE.path
    const outcome = await attempt(`${base}${path}`, { method: 'GET', credentials: 'include', headers: { Accept: 'application/json' } }, signal)
    if (outcome.kind !== 'response' || !outcome.res.ok) {
      if (outcome.kind === 'response' && outcome.res.status === 401) options.onUnauthorized?.()
      return false
    }
    try {
      const answer = JSON.parse(outcome.text) as Record<string, unknown>
      const token = answer[CSRF_TOKEN_SOURCE.field]
      if (typeof token !== 'string' || token.length === 0 || token.length > 512) return false
      if (options.isSamePerson?.(answer) === false) return false
      csrfToken = token
      return true
    } catch {
      return false
    }
  }

  const loading = new Map<string, Promise<void>>()
  /** One load for all who wait for it. It is tried as often as a request, since its file may be lost on the way like any; one that fails to the end is tried again by the next call. */
  function loadOnce(name: string, load: () => Promise<void>): Promise<void> {
    const before = loading.get(name)
    if (before) return before
    const tries = async () => {
      for (const delay of delays) {
        try {
          return await load()
        } catch {
          await sleep(jitter(delay), undefined)
        }
      }
      return load()
    }
    const now = tries().catch((error: unknown) => {
      loading.delete(name)
      throw error
    })
    loading.set(name, now)
    return now
  }
  let hasAll = false
  let others: RouteParts<T> = {}
  /** Loads the first part that says it has the route, if one does. */
  async function loadPart(id: string, kind: string, parts: RouteParts<T> | undefined): Promise<void> {
    const [name, part] = Object.entries(parts ?? {}).find(([start]) => id.startsWith(start)) ?? []
    if (part) await loadOnce(`${kind} ${name}`, async () => {
      const some = await part()
      // The whole table has them too, and may have come first
      if (!hasAll) routes = { ...routes, ...some }
    })
  }
  /** Before a call of a route the table does not hold yet: loads the part that has it, or the whole table. */
  async function loadMoreRoutes(id: string): Promise<void> {
    try {
      await loadPart(id, 'part', options.routesOf)
      if (!Object.hasOwn(routes, id) && options.otherRoutesOf) {
        await loadOnce('others', async () => {
          others = await options.otherRoutesOf!()
        })
        await loadPart(id, 'other', others)
      }
      if (!Object.hasOwn(routes, id)) await loadOnce('all', async () => {
        routes = await (options.moreRoutes as () => Promise<T>)()
        hasAll = true
      })
    } catch (error) {
      throw new PlatformApiError({ status: 0, code: 'network', message: `${id}: the route table did not load (${error instanceof Error ? error.message : 'network error'})`, details: { reason: ROUTES_NOT_LOADED }, routeId: id })
    }
  }
  const notHere = (id: string) => options.moreRoutes !== undefined && !Object.hasOwn(routes, id)

  /** The route of `id` once `wrong(route)` finds nothing wrong with it, and the input checked against its schemas. */
  function checked(id: string, input: Record<string, unknown> | undefined, wrong: (route: AnyRouteDef) => string | null): { route: AnyRouteDef; given: Record<string, unknown> } {
    const route = (routes as RouteTable)[id]
    if (!route) throw new PlatformApiError({ status: 0, code: 'not_found', message: `${id}: no such route in the route table`, routeId: id })
    const problem = wrong(route)
    if (problem) throw new PlatformApiError({ status: 0, code: 'bad_request', message: `${id}: ${problem}`, routeId: id })
    const given = input ?? {}
    for (const key of Object.keys(given)) {
      if (key !== 'params' && key !== 'query' && key !== 'body') throw refuse(id, `unknown input field "${key}" (use params, query and body)`)
    }
    checkPart(route, 'params', given.params)
    checkPart(route, 'query', given.query)
    checkPart(route, 'body', given.body)
    return { route, given }
  }

  async function call(id: string, input: Record<string, unknown> | undefined, opts: CallOptions = {}): Promise<unknown> {
    if (notHere(id)) await loadMoreRoutes(id)
    const { route, given } = checked(id, input, (r) => (isNonJsonResponse(r.response) ? 'call() serves JSON routes only' : null))
    if (!route.rawBody !== !opts.rawBody || (opts.rawBody && !route.rawBody?.contentTypes.includes(opts.rawBody.contentType))) throw refuse(id, 'rawBody does not fit the route')
    if (route.form) throw refuse(id, 'the route takes a form with a file, which call() does not send')
    let key = opts.idempotencyKey
    if (key !== undefined) {
      if (route.idempotency !== 'supported') throw refuse(id, 'the route does not accept an idempotency key')
      if (!IDEMPOTENCY_KEY_PATTERN.test(key)) throw refuse(id, 'an idempotency key is 1 to 255 visible ASCII characters')
    }
    let press = ''
    /** An earlier attempt of this call, or an earlier press, may have been carried out. */
    let isMaybeDone = false
    if (options.samePress && UNSAFE_METHODS.includes(route.method) && !opts.rawBody) {
      press = JSON.stringify([id, given])
      const before = unanswered.get(press)
      isMaybeDone = before !== undefined && before.until > Date.now()
      if (route.idempotency === 'supported') key = isMaybeDone ? before!.key : (key ?? createIdempotencyKey())
    }
    if (opts.ifNoneMatch !== undefined && (opts.ifNoneMatch !== '*' || route.method !== 'PUT')) throw refuse(id, "ifNoneMatch is '*' and only for PUT routes")
    if (opts.signal?.aborted) throw abortReason(opts.signal)

    const url = `${base}${buildPath(route, given.params)}${queryString(id, given.query)}`
    const hasBody = route.body !== undefined && given.body !== undefined
    const bodyText: string | Blob | Uint8Array<ArrayBuffer> | undefined = opts.rawBody ? ('bytes' in opts.rawBody ? (opts.rawBody.bytes as Uint8Array<ArrayBuffer>) : 'file' in opts.rawBody ? opts.rawBody.file : opts.rawBody.text) : hasBody ? JSON.stringify(given.body) : undefined
    // A raw body may take as long as its route allows to send (a 10 MB skill tar: 60 s), and an answer that long to come
    const limitMs = Math.max(timeoutMs, (route.rawBody?.timeoutSeconds ?? 0) * 1000, route.answerSeconds ? (route.answerSeconds + 5) * 1000 : 0)
    const unsafe = UNSAFE_METHODS.includes(route.method)
    const retryable = opts.retry !== false && (!unsafe || opts.idempotencyKey !== undefined || route.repeatable === true)
    const credentials: NonNullable<RequestInit['credentials']> = options.auth.type === 'cookie' ? 'include' : 'omit'
    let csrfRefreshed = false
    /** Nobody said what became of this press. */
    const noAnswer = () => {
      isMaybeDone = true
      if (press) unanswered.set(press, { key, until: Date.now() + SAME_PRESS_MS })
    }

    for (let tryNo = 0; ; tryNo++) {
      const headers = await headersFor(route, hasBody, key, opts.ifNoneMatch)
      if (opts.rawBody) headers.set('Content-Type', opts.rawBody.contentType)
      const init: RequestInit = { method: route.method, headers, credentials }
      if (bodyText !== undefined) init.body = bodyText
      const outcome = await attempt(url, init, opts.signal, limitMs)
      const canRetry = retryable && tryNo < delays.length
      if (outcome.kind === 'timeout') {
        noAnswer()
        throw new PlatformApiError({ status: 0, code: 'timeout', message: `${id}: no answer within ${limitMs} ms`, routeId: id, method: route.method })
      }
      if (outcome.kind === 'network') {
        noAnswer()
        if (canRetry) {
          await sleep(jitter(delays[tryNo] as number), opts.signal)
          continue
        }
        throw new PlatformApiError({ status: 0, code: 'network', message: `${id}: the request failed (${outcome.error instanceof Error ? outcome.error.message : 'network error'})`, routeId: id, method: route.method })
      }
      const { res, text } = outcome
      const error = res.ok ? null : errorFrom(route, res, text, route.method)
      const isBusy = res.status === 409 && error?.reason === 'idempotency_in_progress'
      if (isBusy || RETRY_STATUSES.has(res.status)) noAnswer()
      else if (unsafe) unanswered.clear()
      if (!error) return success(route, res, text)
      // what was changed may have taken the right to change it, or the thing itself, away: that is asked before a key is looked at
      if (isMaybeDone && press && (res.status === 403 || res.status === 404 || (res.status === 409 && key === undefined))) error.isMaybeOwn = true
      if (isMaybeDone && (route.repeatable || press) && route.method === 'DELETE' && error.code === 'not_found') {
        // where a deletion answers with something, that is an empty object
        if (route.status === 204) return undefined
        if ((route.response as z.ZodType).safeParse({}).success) return {}
      }
      if (canRetry && RETRY_STATUSES.has(res.status)) {
        await sleep(jitter(delays[tryNo] as number), opts.signal)
        continue
      }
      if (isBusy && key !== undefined && opts.retry !== false && tryNo < delays.length) {
        const wait = Math.min(MAX_IN_PROGRESS_WAIT_MS, Math.max(delays[tryNo] as number, (error.retryAfterSeconds ?? 1) * 1000))
        await sleep(jitter(wait), opts.signal)
        continue
      }
      if (res.status === 403 && error.code === 'csrf_invalid' && options.auth.type === 'cookie' && unsafe && !csrfRefreshed) {
        csrfRefreshed = true
        if (await refreshCsrfToken(opts.signal)) {
          tryNo -= 1 // the retry after a refresh does not use up a network retry
          continue
        }
      }
      if (res.status === 401) options.onUnauthorized?.()
      throw error
    }
  }

  /**
   * One request of `download`: the timeout runs until the response headers arrive; the caller's signal stays linked
   * so it can abort the body later. An error status's body is read (it is a small JSON error).
   */
  async function attemptStream(url: string, init: RequestInit, signal: AbortSignal | undefined, limitMs = timeoutMs): Promise<Attempt> {
    const controller = new AbortController()
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      controller.abort(new DOMException('The request timed out.', 'TimeoutError'))
    }, limitMs)
    const onAbort = () => controller.abort(abortReason(signal as AbortSignal))
    if (signal?.aborted) onAbort()
    else signal?.addEventListener('abort', onAbort, { once: true })
    try {
      const res = await doFetch(url, { ...init, signal: controller.signal })
      clearTimeout(timer)
      if (res.ok) return { kind: 'response', res, text: '' }
      signal?.removeEventListener('abort', onAbort)
      return { kind: 'response', res, text: await res.text() }
    } catch (error) {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      if (signal?.aborted) throw abortReason(signal)
      if (timedOut) return { kind: 'timeout' }
      return { kind: 'network', error }
    }
  }

  async function download(id: string, input: Record<string, unknown> | undefined, opts: DownloadOptions = {}): Promise<Response> {
    if (notHere(id)) await loadMoreRoutes(id)
    const { route, given } = checked(id, input, (r) => (responseKind(r) === 'stream' ? null : 'download() serves stream routes only (use call())'))
    const response = route.response as { kind: 'stream'; contentTypes: readonly string[] }
    if (opts.signal?.aborted) throw abortReason(opts.signal)

    const url = `${base}${buildPath(route, given.params)}${queryString(id, given.query)}`
    const hasBody = route.body !== undefined && given.body !== undefined
    const bodyText = hasBody ? JSON.stringify(given.body) : undefined
    const unsafe = UNSAFE_METHODS.includes(route.method)
    const credentials: NonNullable<RequestInit['credentials']> = options.auth.type === 'cookie' ? 'include' : 'omit'
    const allowed = response.contentTypes.map((t) => t.toLowerCase())
    const limitMs = Math.max(timeoutMs, route.answerSeconds ? (route.answerSeconds + 5) * 1000 : 0)
    let csrfRefreshed = false

    for (let tryNo = 0; ; tryNo++) {
      const headers = await headersFor(route, hasBody, undefined)
      headers.set('Accept', [...allowed, 'application/json'].join(', '))
      const init: RequestInit = { method: route.method, headers, credentials }
      if (bodyText !== undefined) init.body = bodyText
      const outcome = await attemptStream(url, init, opts.signal, limitMs)
      const canRetry = !unsafe && tryNo < delays.length
      if (outcome.kind === 'timeout') {
        throw new PlatformApiError({ status: 0, code: 'timeout', message: `${id}: no answer within ${limitMs} ms`, routeId: id })
      }
      if (outcome.kind === 'network') {
        if (canRetry) {
          await sleep(jitter(delays[tryNo] as number), opts.signal)
          continue
        }
        throw new PlatformApiError({ status: 0, code: 'network', message: `${id}: the request failed (${outcome.error instanceof Error ? outcome.error.message : 'network error'})`, routeId: id })
      }
      const { res, text } = outcome
      if (res.ok) {
        const type = (res.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase() ?? ''
        if (validateResponses && !allowed.includes(type)) {
          await res.body?.cancel().catch(() => undefined)
          throw new PlatformApiError({ status: res.status, code: 'invalid_response', message: `${id}: the response type is not one the route declares`, routeId: id })
        }
        return res
      }
      const error = errorFrom(route, res, text)
      if (canRetry && RETRY_STATUSES.has(res.status)) {
        await sleep(jitter(delays[tryNo] as number), opts.signal)
        continue
      }
      if (res.status === 403 && error.code === 'csrf_invalid' && options.auth.type === 'cookie' && unsafe && !csrfRefreshed) {
        csrfRefreshed = true
        if (await refreshCsrfToken(opts.signal)) {
          tryNo -= 1
          continue
        }
      }
      if (res.status === 401) options.onUnauthorized?.()
      throw error
    }
  }

  async function events(id: string, input: Record<string, unknown> | undefined, opts: EventStreamOptions = {}): Promise<Response> {
    if (notHere(id)) await loadMoreRoutes(id)
    const { route, given } = checked(id, input, (r) => (responseKind(r) === 'sse' && r.method === 'GET' ? null : 'events() serves event-stream routes only'))
    if (opts.signal?.aborted) throw abortReason(opts.signal)

    const url = `${base}${buildPath(route, given.params)}${queryString(id, given.query)}`
    const headers = await headersFor(route, false, undefined)
    headers.set('Accept', 'text/event-stream')
    if (opts.lastEventId) headers.set('Last-Event-ID', opts.lastEventId)
    const credentials: NonNullable<RequestInit['credentials']> = options.auth.type === 'cookie' ? 'include' : 'omit'
    // Firefox holds back a request while another tab still reads from the same address, because that answer may go into its cache.
    // A stream does not end, so the second tab would wait for good: neither ask the cache nor write into it
    const outcome = await attemptStream(url, { method: 'GET', headers, credentials, cache: 'no-store' }, opts.signal)
    if (outcome.kind !== 'response') throw new PlatformApiError({ status: 0, code: outcome.kind, message: `${id}: ${outcome.kind === 'timeout' ? `no answer within ${timeoutMs} ms` : 'the request failed'}`, routeId: id })
    const { res, text } = outcome
    if (res.ok) {
      if (validateResponses && !/^text\/event-stream\s*(;|$)/i.test(res.headers.get('content-type') ?? '')) {
        await res.body?.cancel().catch(() => undefined)
        throw new PlatformApiError({ status: res.status, code: 'invalid_response', message: `${id}: the response type is not one the route declares`, routeId: id })
      }
      return res
    }
    if (res.status === 401) options.onUnauthorized?.()
    throw errorFrom(route, res, text)
  }

  async function redirectUrl(id: string, input: Record<string, unknown> | undefined, opts: DownloadOptions = {}): Promise<string> {
    if (notHere(id)) await loadMoreRoutes(id)
    const { route, given } = checked(id, input, (r) => (responseKind(r) === 'redirect' && r.method === 'GET' ? null : 'redirectUrl() serves GET redirect routes only'))
    if (opts.signal?.aborted) throw abortReason(opts.signal)
    const url = `${base}${buildPath(route, given.params)}${queryString(id, given.query)}`
    const credentials: NonNullable<RequestInit['credentials']> = options.auth.type === 'cookie' ? 'include' : 'omit'
    for (let tryNo = 0; ; tryNo++) {
      const headers = await headersFor(route, false, undefined)
      const outcome = await attempt(url, { method: 'GET', headers, credentials, redirect: 'manual' }, opts.signal)
      const canRetry = tryNo < delays.length
      if (outcome.kind === 'timeout') throw new PlatformApiError({ status: 0, code: 'timeout', message: `${id}: no answer within ${timeoutMs} ms`, routeId: id })
      if (outcome.kind === 'network') {
        if (canRetry) {
          await sleep(jitter(delays[tryNo] as number), opts.signal)
          continue
        }
        throw new PlatformApiError({ status: 0, code: 'network', message: `${id}: the request failed (${outcome.error instanceof Error ? outcome.error.message : 'network error'})`, routeId: id })
      }
      const { res, text } = outcome
      const location = res.headers.get('location')
      if (res.status >= 300 && res.status < 400 && location) {
        let target: URL
        try {
          target = new URL(location, base === '' ? (globalThis as { location?: { href?: string } }).location?.href : `${base}/`)
        } catch {
          throw new PlatformApiError({ status: res.status, code: 'invalid_response', message: `${id}: the redirect has no valid location`, routeId: id })
        }
        if (validateResponses && target.protocol !== 'https:' && target.protocol !== 'http:') {
          throw new PlatformApiError({ status: res.status, code: 'invalid_response', message: `${id}: the redirect is not to an http(s) address`, routeId: id })
        }
        return target.href
      }
      if (res.ok) throw new PlatformApiError({ status: res.status, code: 'invalid_response', message: `${id}: the route answered no redirect`, routeId: id })
      const error = errorFrom(route, res, text)
      if (canRetry && RETRY_STATUSES.has(res.status)) {
        await sleep(jitter(delays[tryNo] as number), opts.signal)
        continue
      }
      if (res.status === 401) options.onUnauthorized?.()
      throw error
    }
  }

  return {
    call: call as PlatformClient<T>['call'],
    download: download as PlatformClient<T>['download'],
    events: events as PlatformClient<T>['events'],
    redirectUrl: redirectUrl as PlatformClient<T>['redirectUrl'],
    setCsrfToken(token: string | null) {
      if (token !== null && (typeof token !== 'string' || token.length === 0 || token.length > 512)) throw new TypeError('setCsrfToken: 1 to 512 characters, or null')
      csrfToken = token
    },
    get routes() {
      return routes
    },
  }
}
