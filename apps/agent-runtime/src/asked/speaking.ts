/**
 * How an address of ours speaks A2A 1.0 (OPN-4): JSON-RPC at it, and HTTP below it. What stands behind it is one of two: an agent for programs that
 * sign in (`routes/a2a.ts`), or an agent that is opened for everybody (`routes/a2a-visitors.ts`).
 */
import { rawJson } from '@nexgile/agent-spec/json-text'
import { type Places, readJson } from '../http/body.ts'
import { isOpenedByPerson } from '../http/error-page.ts'
import { HTTP_ERRORS, HttpError, httpError, type HttpErrorCode } from '../http/errors.ts'
import type { RouteContext } from '../http/routes.ts'
import { theirNumbers } from '../http/their-number.ts'
import { errorWords } from '../log.ts'
import { AskedError, assertVersion, isObject, MEDIA_TYPE, type Operation, type RpcId, type StreamEvent } from './protocol.ts'

export type SpokenTo = Pick<RouteContext, 'runtime' | 'request' | 'requestId' | 'params'>
/** What an operation gives: one value, or a line that stays open. */
export type Given = { value: unknown } | { line: Response }
/** How an event stands on a line. */
export type Wrap = (event: StreamEvent) => unknown
export type Method<Asking> = (asking: Asking, params: unknown, wrap: Wrap) => Promise<Given>
export type MethodName = Operation | 'SendStreamingMessage'

/** What stands behind an address. */
export interface Behind<Asking, Known extends object> {
  /** First whether the agent is there, then who asks, then whether they may. Nothing of the request is read before. `known`: what is found on the way, for `refused`. */
  enter(ctx: SpokenTo, known: Partial<Known>): Promise<Asking>
  /** One that is missing is not in the protocol. */
  methods: { [Name in MethodName]?: Method<Asking> }
  /** Bytes of a request. */
  largest(asking: Asking): number
  /** Every error, for the people of the area. */
  refused?(ctx: SpokenTo, known: Partial<Known>, error: AskedError): void
}

export interface Speaking {
  rpc(ctx: SpokenTo): Promise<Response>
  http(ctx: SpokenTo, name: MethodName, params: Record<string, unknown> | 'body'): Promise<Response>
  /** A path of the protocol that is not one: said as the protocol does, and only to whoever may ask this agent. */
  noSuchPath(ctx: SpokenTo): Promise<Response>
}

/** Somebody has opened the address of a card or of a task in a browser. */
const isPage = (request: Request): boolean => request.method !== 'POST' && isOpenedByPerson(request)

const CODES = Object.keys(HTTP_ERRORS) as HttpErrorCode[]
function asked(error: HttpError): AskedError {
  const { headers } = error.more
  switch (error.code) {
    case 'too_large': return new AskedError('TOO_LARGE', error.message)
    case 'wrong_type': return new AskedError('CONTENT_TYPE_NOT_SUPPORTED', error.message)
    case 'bad_request': return new AskedError('PARSE_ERROR', error.message)
    case 'too_many': return new AskedError('TOO_MANY', error.message, { headers })
    case 'unavailable': return new AskedError('AWAY', error.message, { headers: { 'retry-after': '5', ...headers } })
    case 'not_found': return new AskedError('NOT_THERE', error.message)
    case 'forbidden': return new AskedError('NOT_ALLOWED', error.message)
    case 'conflict': return new AskedError('UNSUPPORTED_OPERATION', error.message)
    default: return new AskedError('INTERNAL', error.message)
  }
}

/** An error of any kind as the protocol says it. What went wrong here is written down. */
function askedErrorOf({ runtime, request, requestId }: SpokenTo, err: unknown): AskedError {
  const error = err instanceof AskedError ? err : asked(httpError(err))
  if (!isPage(request) && (error.code === 'INTERNAL' || (error.code === 'AWAY' && !(err instanceof AskedError)))) runtime.log.error('request_failed', { request: requestId, ...theirNumbers(request.headers), route: 'a2a', ...errorWords(err) })
  return error
}

/** An error over HTTP. `refused`: hears of it. */
export function refusedOverHttp(ctx: SpokenTo, err: unknown, refused?: (error: AskedError) => void): Response {
  const error = askedErrorOf(ctx, err)
  refused?.(error)
  const answer = error.toHttp()
  if (!isPage(ctx.request)) return answer
  // whoever takes the requests makes the page out of it, as for every other address, and writes down what went wrong here
  if (!(err instanceof AskedError)) throw err
  throw new HttpError(CODES.find((code) => HTTP_ERRORS[code] === answer.status) ?? 'bad_request', error.message, error.more.headers && { headers: error.more.headers })
}

export function speaking<Asking, Known extends object>({ enter, methods, largest, refused }: Behind<Asking, Known>): Speaking {
  const methodNamed = (name: string): Method<Asking> | null => (Object.hasOwn(methods, name) ? methods[name as MethodName]! : null)

  return {
    async rpc(ctx) {
      const known: Partial<Known> = {}
      const places: Places = []
      let id: RpcId | null = null
      try {
        const asking = await enter(ctx, known)
        // a caller knows its question by the id, so one with 19 digits goes back with all of them
        const longIds = new Set<unknown>()
        const body = await readJson(ctx.request, largest(asking), places, ['application/json', MEDIA_TYPE], (digits, name) => {
          if (name === 'id' && /^-?\d+$/.test(digits)) longIds.add(digits)
          return digits
        })
        if (isObject(body) && (typeof body.id === 'string' || Number.isInteger(body.id))) id = longIds.has(body.id) ? rawJson(body.id as string) : (body.id as string | number)
        if (!isObject(body) || body.jsonrpc !== '2.0' || typeof body.method !== 'string' || id === null || (body.params !== undefined && body.params !== null && !isObject(body.params))) {
          throw new AskedError('INVALID_REQUEST', 'A request has "jsonrpc": "2.0", an "id" that is a text or a whole number, a "method", and "params" that are an object. One request comes at a time.')
        }
        assertVersion(ctx.request)
        const method = methodNamed(body.method)
        if (!method) throw new AskedError('METHOD_NOT_FOUND', 'There is no such method in A2A 1.0.')
        const given = await method(asking, body.params, (event) => ({ jsonrpc: '2.0', id, result: event }))
        return 'line' in given ? given.line : Response.json({ jsonrpc: '2.0', id, result: given.value })
      } catch (err) {
        const error = askedErrorOf(ctx, err)
        refused?.(ctx, known, error)
        return error.toRpc(id)
      } finally {
        for (const end of places) end()
      }
    },

    async http(ctx, name, params) {
      const known: Partial<Known> = {}
      const places: Places = []
      try {
        const asking = await enter(ctx, known)
        assertVersion(ctx.request)
        // what stands in the path counts, whatever the body says
        const body = params === 'body' ? await readJson(ctx.request, largest(asking), places, ['application/json', MEDIA_TYPE]) : params
        const sent = isObject(body) && ctx.params.task !== undefined && params === 'body' ? { ...body, taskId: ctx.params.task } : body
        const given = await methodNamed(name)!(asking, sent, (event) => event)
        return 'line' in given ? given.line : new Response(JSON.stringify(given.value), { headers: { 'content-type': MEDIA_TYPE } })
      } catch (err) {
        return refusedOverHttp(ctx, err, (error) => refused?.(ctx, known, error))
      } finally {
        for (const end of places) end()
      }
    },

    async noSuchPath(ctx) {
      const known: Partial<Known> = {}
      try {
        await enter(ctx, known)
        throw new AskedError('METHOD_NOT_FOUND', 'There is no such address in A2A 1.0.')
      } catch (err) {
        return refusedOverHttp(ctx, err, (error) => refused?.(ctx, known, error))
      }
    },
  }
}

/** The number of a task, and what is done with it: `/tasks/<id>:cancel`. */
export function taskAndVerb(given: string): { id: string; verb: string | null } {
  const at = given.lastIndexOf(':')
  return at === -1 ? { id: given, verb: null } : { id: given.slice(0, at), verb: given.slice(at + 1) }
}
export const queryOf = ({ request }: Pick<SpokenTo, 'request'>): Record<string, unknown> => Object.fromEntries([...new URL(request.url).searchParams].filter(([name]) => name.toLowerCase() !== 'a2a-version'))

/** Whoever asks for the card again and again gets the same one for so long, from a cache on the way. */
export const CARD_SECONDS = 300
/** The card, or that it is still the one that the caller has. `vary`: what of a request makes it another one. */
export function cardAnswer(request: Request, { card, etag }: { card: unknown; etag: string }, vary?: string): Response {
  const headers = { etag, 'cache-control': `public, max-age=${CARD_SECONDS}`, 'access-control-allow-origin': '*', ...(vary !== undefined && { vary }) }
  const known = (request.headers.get('if-none-match') ?? '').split(',').map((one) => one.trim().replace(/^W\//, ''))
  if (known.includes('*') || known.includes(etag.replace(/^W\//, ''))) return new Response(null, { status: 304, headers })
  return Response.json(card, { headers })
}
