/** Answers one request: finds its route, asks who calls and whether they may, reads what was sent, and calls the route. */
import { withTextsOf } from '@nexgile/agent-runtime/classes'
import type { Json } from '@nexgile/agent-runtime/contracts'
import { dayAfter, dayOf } from '@nexgile/agent-runtime/ledger'
import { asViewer, getArea, hasLeft, noteRefusedRequest, unsaveableIn, type Viewer } from '@nexgile/agent-runtime/store'
import type { z } from 'zod'
import type { ConsoleFiles } from '../console.ts'
import { hasFeature } from '../features.ts'
import { errorWords } from '../log.ts'
import type { Runtime } from '../runtime.ts'
import { MAX_BODY, type Places, readFile, readJson, readPieces } from './body.ts'
import { authorize, type Caller, hiddenFrom, noSuchArea, notedCaller, onCaller } from './caller.ts'
import { hearsBreaks } from './downloads.ts'
import { errorPage, isOpenedByPerson } from './error-page.ts'
import { HTTP_ERRORS, HttpError, httpError } from './errors.ts'
import { inForm } from './newer-words.ts'
import { isDescribed, isDescribedType } from './openapi.ts'
import { featuresOf, type Route, type RouteTable } from './routes.ts'
import { theirNumbers } from './their-number.ts'

/** Says who calls. Throws `not_signed_in` for an access key that does not hold; a session that is over is `nobody`. */
export type Identify = (request: Request) => Promise<Caller>

const SAFE_HEADERS: Record<string, string> = {
  'cache-control': 'no-store',
  'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
  // A Runtime that can be reached from outside is no page for a search engine: neither its sign-in, which names the company, nor an address that somebody has posted
  'x-robots-tag': 'noindex',
}

/** The headers that every answer has, unless the route has set its own. `build`: only for a caller whom the Runtime knows. */
function finish(response: Response, runtime: Runtime, requestId: string, build: string | null): Response {
  const { headers } = response
  for (const [name, value] of Object.entries(SAFE_HEADERS)) if (!headers.has(name)) headers.set(name, value)
  if (runtime.settings.address.secure) headers.set('strict-transport-security', 'max-age=31536000')
  if (runtime.stopping) headers.set('connection', 'close')
  headers.set('x-request-id', requestId)
  // A page of the Console that was opened with another build sees that it is old
  if (build !== null) headers.set('x-runtime-build', build)
  return response
}

/** `value` as the schema wants it, with nothing in it that the database does not take; else 400 with each field that is wrong. */
function check(schema: z.ZodType | undefined, value: unknown, what: string, anyText = false): unknown {
  if (!schema) return undefined
  const read = schema.safeParse(value)
  const bad = read.success && !anyText ? unsaveableIn(value) : null
  if (read.success && !bad) return read.data
  const fields = bad ? [{ field: bad.join('.') || what, message: 'has a sign in it that cannot be saved' }] : read.error!.issues.slice(0, 20).map((issue) => ({ field: issue.path.map(String).join('.') || what, message: issue.message }))
  throw new HttpError('bad_request', `The ${what} of the request is wrong: ${fields.map((f) => `${f.field}: ${f.message}`).join('; ')}`, { fields })
}

export function errorResponse(error: HttpError, requestId: string): Response {
  const { fields, headers, reason, say, budget } = error.more
  return Response.json({ error: { code: error.code, message: error.message, ...(reason === undefined ? {} : { reason }), ...(say === undefined ? {} : { say }), ...(fields ? { fields } : {}), ...(budget ? { budget } : {}), requestId } }, { status: HTTP_ERRORS[error.code], headers })
}

/**
 * The same error for a route with `errorsAs: 'json-rpc'`. The request was sent back before its body was read, so the id is null: a client
 * knows which request it was by the HTTP answer. The words are in `message`, where a client looks for them, and the code that programs
 * read is in `data`.
 *
 * The number of the error is the HTTP status. JSON-RPC leaves every number outside -32768 to -32000 to the application, and the kits give
 * the numbers inside that range a meaning of their own: -32000 is "the connection was closed" and -32001 "it took too long" to the client
 * for Python. Some kits show their model the number alone and never the words. "429" says to it what happened, and "-32000" would not.
 */
export function rpcErrorResponse(error: HttpError, requestId: string): Response {
  const { fields, headers, reason } = error.more
  const status = HTTP_ERRORS[error.code]
  const data = { code: error.code, ...(reason === undefined ? {} : { reason }), ...(fields ? { fields } : {}), requestId }
  return Response.json({ jsonrpc: '2.0', id: null, error: { code: status, message: error.message, data } }, { status, headers })
}

/** The path below the address of this Runtime. A proxy in front may have cut its own part of the path off, or not. */
function pathBelow(pathname: string, base: string): string {
  if (base === '') return pathname
  if (pathname === base) return '/'
  return pathname.startsWith(`${base}/`) ? pathname.slice(base.length) : pathname
}

/**
 * How the clients of a protocol write the same address: with a slash at its end, or with a sign of the path in its other form. Only below /a2a
 * and where an agent for everybody speaks it, because there the protocol says what the addresses are.
 */
const OF_PROTOCOL = /^\/a2a\/|^\/talk\/[^/]+\/[^/]+\/a2a(?:\/|$)/
const asOfProtocol = (path: string): string => (OF_PROTOCOL.test(path) ? path.replace(/%3a/gi, ':').replace(/(.)\/$/, '$1') : path)

/**
 * A browser sends the session with requests that another site has made, too. So a request that changes something with a session
 * has to come from a page of this Runtime. Programs with an access key are no browser.
 */
export function isOwnPage(request: Request, runtime: Runtime): boolean {
  const origin = request.headers.get('origin')
  return origin === null ? request.headers.get('sec-fetch-site') === 'same-origin' : origin === runtime.settings.address.origin
}

function assertOwnPage(request: Request, runtime: Runtime): void {
  if (!isOwnPage(request, runtime)) {
    throw new HttpError('forbidden', 'This request came from another site, or the address in the settings is not the one that the browser shows.')
  }
}

/** In a request of a page of the Console: for whom it was drawn, written as in an address (`encodeURIComponent`), because a header takes no letters of other scripts. */
const FOR_PERSON = 'x-runtime-person'

/**
 * Two windows of a browser have one session. When somebody else signs in in one of them, the other still shows the pages of the person before,
 * and what is pressed there would be done and noted in the name of the new one. For such a page the session is over: it asks who is signed in
 * (`me.get` says it to every page), and is drawn anew.
 */
function assertSamePerson(request: Request, route: Route, caller: Caller): void {
  const drawnFor = request.headers.get(FOR_PERSON)
  if (caller.kind !== 'person' || drawnFor === null || drawnFor === encodeURIComponent(caller.id) || route.id === 'me.get') return
  throw new HttpError('not_signed_in', 'Somebody else has signed in in this browser. Load the page again.', { reason: 'other_person' })
}

const nothingHere = () => new HttpError('not_found', 'There is nothing at this address.')

/**
 * Who may call this route now. Where the area has the part switched off that the route belongs to, its address is like one that was never
 * there. Only people of the area learn that: everybody else gets the same answer as when the part is on, which says nothing about it.
 */
async function admit(route: Route, runtime: Runtime, caller: Caller, area: string): Promise<void> {
  try {
    await admitted(route, runtime, caller, area)
  } catch (error) {
    if (error instanceof HttpError && error.code === 'forbidden') await countRefusal(runtime, caller, area)
    throw error
  }
}
async function admitted(route: Route, runtime: Runtime, caller: Caller, area: string): Promise<void> {
  const isOn = (): boolean => route.feature === undefined || featuresOf(route).some((feature) => hasFeature(runtime.settings, area, feature))
  // another copy of this program may have turned the part on a moment ago, and the next click of that person comes here
  if (!isOn() && runtime.settings.areas.some(({ id }) => id === area)) await runtime.areaSettings.look().catch(() => {})
  if (isOn()) {
    authorize(route, caller, area)
    if (route.who.kind !== 'own') return
    if (!runtime.settings.areas.some(({ id }) => id === area)) throw noSuchArea()
    // somebody whose role has ended still reads what is theirs. Somebody of whom an administrator has said that they have left does not
    if (caller.kind === 'person' && !caller.areas.has(area) && (await runtime.store.asAdministrator((tx) => hasLeft(tx, area, caller.id), 'request.has_left'))) throw noSuchArea()
    return
  }
  authorize(route.who.kind === 'memory' && caller.kind === 'access_key' ? route : { ...route, who: { kind: 'any_role', ...('costsKey' in route.who && { costsKey: route.who.costsKey }), ...('guardKey' in route.who && { guardKey: route.who.guardKey }), ...('programKey' in route.who && { programKey: route.who.programKey }) } }, caller, area)
  throw nothingHere()
}
/** For "Worth a look" (SEE-6): how often somebody asked for what they may not do, and never what it was. Without it the answer is the same. */
async function countRefusal({ store, clock, settings, log }: Runtime, caller: Caller, asked: string): Promise<void> {
  const area = caller.kind === 'access_key' ? caller.area : asked
  if (caller.kind === 'nobody' || !hasFeature(settings, area, 'changes_overview')) return
  const now = clock.now()
  try {
    await store.inArea(area, async (tx) => {
      const day = dayOf(now, (await getArea(tx))!.timeZone)
      await noteRefusedRequest(tx, { kind: caller.kind, id: caller.id }, { day, at: now, before: dayAfter(day, -KEPT_REFUSALS_DAYS) })
    }, 'refused_request')
  } catch (err) {
    log.error('refusal_not_counted', { area, ...errorWords(err) })
  }
}
/** The page looks at the last quarter, beside the four weeks before it. */
const KEPT_REFUSALS_DAYS = 400
/** What the log says of an answer that the description of the API does not have. */
export const NOT_DESCRIBED = 'answer_not_described'
const NO_PIECES: AsyncIterable<Uint8Array> = { [Symbol.asyncIterator]: async function* () {} }

/** Null: a percent sign with no sign behind it. */
function decodedOf(raw: Record<string, string>): Record<string, string> | null {
  try {
    return Object.fromEntries(Object.entries(raw).map(([name, value]) => [name, decodeURIComponent(value)]))
  } catch {
    return null
  }
}

async function answerRoute(route: Route, request: Request, runtime: Runtime, requestId: string, caller: Caller, rawParams: Record<string, string>, url: URL): Promise<Response> {
  const decoded = decodedOf(rawParams)
  // a route without a schema for them hands them on as they came, and no database takes every sign
  if (!decoded || (!route.params && unsaveableIn(decoded))) throw new HttpError('bad_request', 'The path of the request is not valid.')
  const area = decoded.area ?? ''
  await admit(route, runtime, caller, area)
  if (caller.kind === 'person' && route.method !== 'GET') assertOwnPage(request, runtime)
  const places: Places = []
  try {
    const read = async () => ({
      runtime,
      request,
      requestId,
      caller,
      area,
      params: route.params ? check(route.params, decoded, 'path', route.anyText !== undefined) : decoded,
      query: check(route.query, Object.fromEntries(url.searchParams), 'query'),
      body: route.body ? check(route.body, await readJson(request, route.maxBody ?? MAX_BODY, places), 'body', route.anyText !== undefined) : undefined,
      file: route.file ? await readFile(request, { type: route.file.anyTypeHere?.(runtime, decoded) ? null : route.file.type, max: route.file.maxHere?.(runtime, decoded) ?? route.file.max }, places) : new Uint8Array(),
      pieces: route.pieces ? readPieces(request, route.pieces, places) : NO_PIECES,
    })
    const ctx = await read().catch((error: unknown) => {
      // a request that is not right would say to whoever has no role here that there is such an area
      throw route.who.kind === 'own' && error instanceof HttpError && caller.kind === 'person' && !caller.areas.has(area) ? noSuchArea() : error
    })
    const handle = (): Promise<unknown> => route.handle(ctx as Parameters<Route['handle']>[0])
    const result = await (route.asks ? withTextsOf(await runtime.classes.ofText(area, { query: ctx.query, body: ctx.body ?? null } as Json), handle) : handle())
    if (route.answer === null) return new Response(null, { status: 204 })
    if ('own' in route.answer) return result as Response
    // through the schema: a field that it does not name does not leave
    return Response.json(await inForm(route.answer, result, runtime, { route: route.id, request: requestId }), { status: route.status ?? 200 })
  } finally {
    for (const end of places) end()
  }
}

export function requestHandler(runtime: Runtime, table: RouteTable, identify: Identify, consoleFiles: ConsoleFiles | null = null, { over }: { /** The other interface through which its requests come, for the log. */ over?: 'grpc' } = {}): (request: Request) => Promise<Response> {
  const build = consoleFiles?.build ?? runtime.version
  return async (request) => {
    const began = performance.now()
    const requestId = Bun.randomUUIDv7()
    /** What each line of the log about this request begins with. */
    const numbers = { request: requestId, ...theirNumbers(request.headers) }
    let routeId = 'none'
    let caller: Caller = { kind: 'nobody' }
    // what the database shows to whoever asks. An answer in JSON is complete when it goes out; what still works then works for the Runtime
    const viewer: Viewer = { hidden: '' }
    let response: Response
    let asked: Route | null = null
    const base = runtime.settings.address.path
    let wanted = '/'
    try {
      const url = new URL(request.url)
      const path = asOfProtocol(pathBelow(url.pathname, base))
      wanted = `${path}${url.search}`
      const method = request.method === 'HEAD' ? 'GET' : request.method
      const found = table.find(method, path)
      const page = found === null && method === 'GET' ? (consoleFiles?.answer(request, path) ?? (await consoleFiles?.answerOfOther(request, path)) ?? null) : null
      if (page) return finish(page, runtime, requestId, null)
      if (!found) throw nothingHere()
      if ('allow' in found) throw new HttpError('method_not_allowed', `This address takes ${found.allow.join(', ')}.`, { headers: { allow: found.allow.join(', ') } })
      const { route, params } = found
      routeId = route.id
      asked = route
      if (route.who.kind !== 'anyone') caller = await identify(request)
      viewer.hidden = hiddenFrom(runtime, caller)
      onCaller(request, (who) => void (viewer.hidden = hiddenFrom(runtime, who)))
      assertSamePerson(request, route, caller)
      // whoever leaves in the middle breaks it off too, and nobody has to hear of that
      const told = (err: unknown): void => void (request.signal.aborted || runtime.log.error('answer_broke_off', { ...numbers, route: route.id, ...errorWords(err) }))
      response = await hearsBreaks(told, () => asViewer(viewer, () => answerRoute(route, request, runtime, requestId, caller, params, url)))
      if (route.answer === null || !('own' in route.answer)) viewer.isOver = true
    } catch (err) {
      // a closed tab, a lost network: what was under way for this request was ended. Nothing of ours has failed, and nobody reads the answer
      const hasLeft = request.signal.aborted && (err === request.signal.reason || (err instanceof Error && err.name === 'AbortError'))
      const error = hasLeft ? new HttpError('bad_request', 'The connection was closed before the request was complete.') : httpError(err)
      if (hasLeft) runtime.log.info('caller_gone', { ...numbers, route: routeId })
      if (error.code === 'internal' || error.code === 'unavailable' || error.more.reason === 'key_lost') runtime.log.error('request_failed', { ...numbers, route: routeId, ...errorWords(err) })
      if (asked?.errorsAs === 'json-rpc') response = rpcErrorResponse(error, requestId)
      else response = isOpenedByPerson(request) ? errorPage(error, { request, requestId, base, wanted }) : errorResponse(error, requestId)
    }
    // a defect of ours: the route lacks an error in `errors`. In the tests it is a mistake
    if (asked !== null && !isDescribed(asked, response.status)) runtime.log.warn(NOT_DESCRIBED, { request: requestId, route: routeId, status: response.status })
    else if (asked !== null && !isDescribedType(asked, response.status, response.headers.get('content-type'))) runtime.log.warn(NOT_DESCRIBED, { request: requestId, route: routeId, status: response.status, type: response.headers.get('content-type') })
    // a health check comes every few seconds, and says itself when it is bad
    if (!routeId.startsWith('health.')) {
      const who = notedCaller(request) ?? caller
      runtime.log.info('request', { ...numbers, route: routeId, method: request.method, ...(over && { over }), status: response.status, ms: Math.round(performance.now() - began), caller: who.kind, ...(who.kind === 'nobody' ? {} : { callerId: who.id }) })
    }
    return finish(response, runtime, requestId, caller.kind === 'nobody' ? null : build)
  }
}
