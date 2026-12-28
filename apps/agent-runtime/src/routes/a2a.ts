/**
 * Where agents of other platforms ask ours (OPN-4), over the protocol A2A 1.0 in both of its ways: JSON-RPC at the address of an agent, and HTTP
 * below it. An agent that is not switched on is not there. docs/agents/asked-by-others.md is the page for whoever connects one.
 */
import { isBelowTaskOf, isSaveable, listOffersFor } from '@nexgile/agent-runtime/store'
import { hasFeature } from '../features.ts'
import { type Places, readJson, MAX_BODY } from '../http/body.ts'
import { isOpenedByPerson } from '../http/error-page.ts'
import { HTTP_ERRORS, HttpError, httpError, type HttpErrorCode } from '../http/errors.ts'
import { route, type RouteContext } from '../http/routes.ts'
import { givenFile } from '../inbox/given-file.ts'
import { errorWords } from '../log.ts'
import { addCallBack, callBacksOf, dropCallBack, oneCallBack, readCallBack } from '../asked/call-backs.ts'
import { cardUrlOf, notThere, openOffer, type OpenOffer, signedCardOf, whyNot } from '../asked/offers.ts'
import { type Asking, getTask, listTasks, longCard, takeMessage, taskRow } from '../asked/operations.ts'
import { AskedError, assertVersion, type CallBackAsked, isObject, MEDIA_TYPE, type Operation, readRequest, type StreamEvent } from '../asked/protocol.ts'
import { canceled, streamOf, whenSettled } from '../asked/stream.ts'
import { ownerOf, readerOf } from '../asked/tasks.ts'
import { type Asker, askerOf } from '../asked/who.ts'
import { fileAnswer } from './files.ts'

type Ctx = Pick<RouteContext, 'runtime' | 'request' | 'requestId' | 'params'>
/** What an operation gives: one value, or a line that stays open. */
type Given = { value: unknown } | { line: Response }
/** How an event stands on a line. */
type Wrap = (event: StreamEvent) => unknown

/** With files in it. As JSON it takes many times its size while it is read. */
const MAX_WITH_FILES = 20 * 1024 * 1024
/** Whoever asks for the card again and again gets the same one for so long, from a cache on the way. */
const CARD_SECONDS = 300

const WHY = 'agents of other platforms sign in as the card says, and the route looks who it is before it reads anything'

// ── who asks what ─────────────────────────────────────────────────────────

const OPERATIONS: { [Name in Operation]?: (asking: Asking, params: unknown, wrap: Wrap) => Promise<Given> } = {
  async SendMessage(asking, params) {
    const { message, configuration } = readRequest('SendMessage', params)
    const { row } = await takeMessage(asking, message, await wantedCall(asking, configuration?.taskPushNotificationConfig))
    return { value: { task: (configuration?.returnImmediately ? { task: await getTask(asking, { id: row.runId }) } : await whenSettled(asking, row)).task } }
  },
  async GetTask(asking, params) {
    return { value: await getTask(asking, readRequest('GetTask', params)) }
  },
  async ListTasks(asking, params) {
    return { value: await listTasks(asking, readRequest('ListTasks', params)) }
  },
  async CancelTask(asking, params) {
    return { value: await canceled(asking, readRequest('CancelTask', params).id) }
  },
  async SubscribeToTask(asking, params, wrap) {
    return { line: await streamOf(asking, await taskRow(asking, readRequest('SubscribeToTask', params).id), { isAnswer: false, wrap }) }
  },
  async GetExtendedAgentCard(asking, params) {
    readRequest('GetExtendedAgentCard', params)
    return { value: await longCard(asking) }
  },
  async CreateTaskPushNotificationConfig(asking, params) {
    return { value: await addCallBack(asking, readRequest('CreateTaskPushNotificationConfig', params)) }
  },
  async GetTaskPushNotificationConfig(asking, params) {
    return { value: await oneCallBack(asking, readRequest('GetTaskPushNotificationConfig', params)) }
  },
  async ListTaskPushNotificationConfigs(asking, params) {
    return { value: await callBacksOf(asking, readRequest('ListTaskPushNotificationConfigs', params)) }
  },
  async DeleteTaskPushNotificationConfig(asking, params) {
    return { value: await dropCallBack(asking, readRequest('DeleteTaskPushNotificationConfig', params)) }
  },
}
async function sendStreaming(asking: Asking, params: unknown, wrap: Wrap): Promise<Given> {
  const { message, configuration } = readRequest('SendMessage', params)
  const { row } = await takeMessage(asking, message, await wantedCall(asking, configuration?.taskPushNotificationConfig))
  return { line: await streamOf(asking, row, { isAnswer: true, wrap }) }
}
const wantedCall = async (asking: Asking, asked: CallBackAsked | undefined) => (asked === undefined ? undefined : (await readCallBack(asking, asked, 'configuration.taskPushNotificationConfig.')).write)

const methodNamed = (name: string) => (name === 'SendStreamingMessage' ? sendStreaming : Object.hasOwn(OPERATIONS, name) ? OPERATIONS[name as Operation]! : null)

/** Who and what stands behind a request, as far as it is known. */
interface Known {
  offer?: OpenOffer
  asker?: Asker
}

/** First whether the agent is there, then who asks, then whether they may. Nothing of the request is read before. */
async function enter({ runtime, request, params: { place = '', offer: address = '' } }: Ctx, known: Known): Promise<Asking> {
  const offer = await openOffer(runtime, place, address)
  known.offer = offer
  const asker = await askerOf(runtime, request, offer.area)
  known.asker = asker
  const words = await whyNot(runtime, offer, asker)
  if (words !== null) throw new AskedError('NOT_ALLOWED', words)
  return { runtime, offer, asker, request }
}

/** An error of any kind as the protocol says it, and counted for the people of the area. */
function refusalOf({ runtime, request, requestId }: Ctx, { offer, asker }: Known, err: unknown): AskedError {
  const error = err instanceof AskedError ? err : asked(httpError(err))
  if (!isPage(request) && (error.code === 'INTERNAL' || (error.code === 'AWAY' && !(err instanceof AskedError)))) runtime.log.error('request_failed', { request: requestId, route: 'a2a', ...errorWords(err) })
  if (offer) {
    // what somebody sent can stand in the sentence about it
    const message = error.more.violations || error.code === 'INVALID_PARAMS' ? 'What was sent does not fit what this agent takes.' : error.message
    runtime.asked.noteRefusal(offer.area, { address: offer.row.address, key: asker?.key.id ?? null, code: error.code, message })
  }
  return error
}
/** Somebody has opened the address of a card or of a task in a browser. */
const isPage = (request: Request): boolean => request.method !== 'POST' && isOpenedByPerson(request)
function refusedOverHttp(ctx: Ctx, known: Known, err: unknown): Response {
  const error = refusalOf(ctx, known, err)
  const answer = error.toHttp()
  if (!isPage(ctx.request)) return answer
  // whoever takes the requests makes the page out of it, as for every other address, and writes down what went wrong here
  if (!(err instanceof AskedError)) throw err
  throw new HttpError(CODES.find((code) => HTTP_ERRORS[code] === answer.status) ?? 'bad_request', error.message, error.more.headers && { headers: error.more.headers })
}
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

/** A program brings files with the input of a workflow alone. A person can answer a question with one, and give one to an agent. */
const largest = ({ runtime, offer: { area, offered }, asker }: Asking): number =>
  asker.person !== null || (runtime.files.isOn(area) && offered.kind === 'workflow' && JSON.stringify(offered.pkg.workflows[offered.id]!.input).includes('"file"')) ? MAX_WITH_FILES : MAX_BODY

// ── JSON-RPC ──────────────────────────────────────────────────────────────

async function answerRpc(ctx: Ctx): Promise<Response> {
  const known: Known = {}
  const places: Places = []
  let id: string | number | null = null
  try {
    const asking = await enter(ctx, known)
    const body = await readJson(ctx.request, largest(asking), places, ['application/json', MEDIA_TYPE])
    if (isObject(body) && (typeof body.id === 'string' || Number.isInteger(body.id))) id = body.id as string | number
    if (!isObject(body) || body.jsonrpc !== '2.0' || typeof body.method !== 'string' || id === null || (body.params !== undefined && body.params !== null && !isObject(body.params))) {
      throw new AskedError('INVALID_REQUEST', 'A request has "jsonrpc": "2.0", an "id" that is a text or a whole number, a "method", and "params" that are an object. One request comes at a time.')
    }
    assertVersion(ctx.request)
    const operation = methodNamed(body.method)
    if (!operation) throw new AskedError('METHOD_NOT_FOUND', 'There is no such method in A2A 1.0.')
    const given = await operation(asking, body.params, (event) => ({ jsonrpc: '2.0', id, result: event }))
    return 'line' in given ? given.line : Response.json({ jsonrpc: '2.0', id, result: given.value })
  } catch (err) {
    return refusalOf(ctx, known, err).toRpc(id)
  } finally {
    for (const end of places) end()
  }
}

// ── HTTP ──────────────────────────────────────────────────────────────────

async function answerHttp(ctx: Ctx, name: Operation | 'SendStreamingMessage', params: Record<string, unknown> | 'body'): Promise<Response> {
  const known: Known = {}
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
    return refusedOverHttp(ctx, known, err)
  } finally {
    for (const end of places) end()
  }
}

/** The number of a task, and what is done with it: `/tasks/<id>:cancel`. */
function taskOf(given: string): { id: string; verb: string | null } {
  const at = given.lastIndexOf(':')
  return at === -1 ? { id: given, verb: null } : { id: given.slice(0, at), verb: given.slice(at + 1) }
}
const queryOf = ({ request }: Ctx): Record<string, unknown> => Object.fromEntries([...new URL(request.url).searchParams].filter(([name]) => name.toLowerCase() !== 'a2a-version'))

/** A path of the protocol that is not one: said as the protocol does, and only to whoever may ask this agent. */
async function noSuchPath(ctx: Ctx): Promise<Response> {
  const known: Known = {}
  try {
    await enter(ctx, known)
    throw new AskedError('METHOD_NOT_FOUND', 'There is no such address in A2A 1.0.')
  } catch (err) {
    return refusedOverHttp(ctx, known, err)
  }
}

const OR = {
  400: 'The error of the protocol, as google.rpc.Status: what does not fit, with each field', 401: 'Nobody has signed in, or the key does not hold', 403: 'This program may not ask this agent', 404: 'There is no such agent, or no such task of this caller',
  413: 'The message is too large', 429: 'Too many at the moment, or a budget is used up: `retry-after` says when to come again', 500: 'Something went wrong here', 503: 'The Runtime cannot take it now: `retry-after` says when to come again',
}
const own = (words: string) => ({ own: words, or: OR })
const http = (line: { id: string; method: 'GET' | 'POST' | 'DELETE'; path: string; summary: string; gives: string; handle(ctx: Ctx): Promise<Response> }) =>
  route({ id: line.id, method: line.method, path: `/a2a/:place/:offer${line.path}`, who: { kind: 'anyone', why: WHY }, summary: line.summary, answer: own(line.gives), handle: (ctx) => line.handle(ctx) })

export const a2aRoutes = [
  route({
    id: 'a2a.keys',
    method: 'GET',
    path: '/a2a/keys',
    who: { kind: 'anyone', why: 'the public halves of the keys with which the cards of agents are signed' },
    summary: 'The keys (JWKS) with which somebody checks the signature of a card. Those of before stay, for cards that somebody has kept.',
    answer: { own: 'A JSON Web Key Set.' },
    errors: ['not_found'],
    handle: async ({ runtime }) => {
      if (!runtime.settings.areas.some(({ id }) => hasFeature(runtime.settings, id, 'a2a'))) throw new HttpError('not_found', 'There is nothing at this address.')
      return Response.json(runtime.asked.cards.publicKeys(), { headers: { 'content-type': 'application/jwk-set+json', 'cache-control': `public, max-age=${CARD_SECONDS}` } })
    },
  }),
  route({
    id: 'a2a.agents',
    method: 'GET',
    path: '/a2a/:place/agents',
    who: { kind: 'anyone', why: WHY },
    summary: 'The agents of an area that this caller may ask, each with its card and the address of the card.',
    answer: own('`{ "agents": [{ "url", "card" }] }`, in the order of their addresses.'),
    handle: async (ctx) => {
      const { runtime, request, params: { place = '' } } = ctx
      try {
        if (!hasFeature(runtime.settings, place, 'a2a')) throw notThere()
        const asker = await askerOf(runtime, request, place)
        const rows = await runtime.store.inArea(place, (tx) => listOffersFor(tx, asker.key.id), 'a2a.offers')
        const agents: Array<{ url: string; card: unknown }> = []
        for (const { address } of rows) {
          // one whose release has gone since is not there
          const offer = await openOffer(runtime, place, address).catch((err: unknown) => {
            if (err instanceof AskedError && err.code === 'NOT_THERE') return null
            throw err
          })
          if (offer && (await whyNot(runtime, offer, asker)) === null) agents.push({ url: cardUrlOf(runtime.settings, place, address), card: (await signedCardOf(runtime, place, address, offer.offered, { isLong: false })).card })
        }
        return Response.json({ agents })
      } catch (err) {
        return refusedOverHttp(ctx, {}, err)
      }
    },
  }),
  route({
    id: 'a2a.card',
    method: 'GET',
    path: '/a2a/:place/:offer/.well-known/agent-card.json',
    who: { kind: 'anyone', why: 'the card says what the agent does and how somebody signs in, and an administrator has switched it on' },
    summary: 'The card of an agent, made from its active release and signed. Whoever may ask the agent gets a longer one with the fields as JSON Schema.',
    answer: { own: 'The card (A2A 1.0).', or: { 304: 'It is still the one of `if-none-match`', 404: 'There is no agent at this address' } },
    handle: async (ctx) => {
      const { runtime, request, params: { place = '', offer: address = '' } } = ctx
      try {
        const { offered } = await openOffer(runtime, place, address)
        const { card, etag } = await signedCardOf(runtime, place, address, offered, { isLong: false })
        const headers = { etag, 'cache-control': `public, max-age=${CARD_SECONDS}`, 'access-control-allow-origin': '*' }
        const known = (request.headers.get('if-none-match') ?? '').split(',').map((one) => one.trim().replace(/^W\//, ''))
        if (known.includes('*') || known.includes(etag.replace(/^W\//, ''))) return new Response(null, { status: 304, headers })
        return Response.json(card, { headers })
      } catch (err) {
        return refusedOverHttp(ctx, {}, err)
      }
    },
  }),
  route({
    id: 'a2a.call',
    method: 'POST',
    path: '/a2a/:place/:offer',
    who: { kind: 'anyone', why: WHY },
    summary: 'Asks an agent over JSON-RPC, as A2A 1.0 says: SendMessage, SendStreamingMessage, GetTask, ListTasks, CancelTask, SubscribeToTask, GetExtendedAgentCard, and those for the addresses that are called back.',
    errorsAs: 'json-rpc',
    answer: { own: 'An answer of JSON-RPC, also for every error of the protocol; or a line that stays open (`text/event-stream`).', or: OR },
    handle: (ctx) => answerRpc(ctx),
  }),
  http({ id: 'a2a.send', method: 'POST', path: '/message:send', summary: 'Hands a message to the agent: a new task, or an answer to one that asks something.', gives: '`{ "task" }`, when the task is over or asks something, or after 50 seconds; at once with `returnImmediately`.', handle: (ctx) => answerHttp(ctx, 'SendMessage', 'body') }),
  http({ id: 'a2a.stream', method: 'POST', path: '/message:stream', summary: 'The same, over a line that stays open until the task is over or asks something.', gives: 'A stream (`text/event-stream`): first the task, then each change.', handle: (ctx) => answerHttp(ctx, 'SendStreamingMessage', 'body') }),
  http({ id: 'a2a.tasks', method: 'GET', path: '/tasks', summary: 'The tasks of this caller, the one that changed last first.', gives: '`{ "tasks", "nextPageToken", "pageSize", "totalSize" }`', handle: (ctx) => answerHttp(ctx, 'ListTasks', queryOf(ctx)) }),
  http({
    id: 'a2a.task', method: 'GET', path: '/tasks/:task', summary: 'A task as it is now. With `:subscribe` after its number: a line that stays open.', gives: 'The task, or a stream.',
    handle: async (ctx) => {
      const { id, verb } = taskOf(ctx.params.task!)
      return verb === null ? await answerHttp(ctx, 'GetTask', { ...queryOf(ctx), id }) : verb === 'subscribe' ? await answerHttp(ctx, 'SubscribeToTask', { id }) : await noSuchPath(ctx)
    },
  }),
  http({
    id: 'a2a.change_task', method: 'POST', path: '/tasks/:task', summary: 'With `:cancel` after the number of a task: breaks it off between two of its steps. With `:subscribe`: a line that stays open.', gives: 'The task, or a stream.',
    handle: async (ctx) => {
      const { id, verb } = taskOf(ctx.params.task!)
      return verb === 'cancel' ? await answerHttp(ctx, 'CancelTask', { id }) : verb === 'subscribe' ? await answerHttp(ctx, 'SubscribeToTask', { id }) : await noSuchPath(ctx)
    },
  }),
  http({ id: 'a2a.call_backs', method: 'GET', path: '/tasks/:task/pushNotificationConfigs', summary: 'Where the caller wants to hear of a task.', gives: '`{ "configs", "nextPageToken" }`', handle: (ctx) => answerHttp(ctx, 'ListTaskPushNotificationConfigs', { ...queryOf(ctx), taskId: ctx.params.task }) }),
  http({ id: 'a2a.add_call_back', method: 'POST', path: '/tasks/:task/pushNotificationConfigs', summary: 'Names an address that hears of each change of a task. Its host is one that an administrator of the area has allowed.', gives: 'The address with its number.', handle: (ctx) => answerHttp(ctx, 'CreateTaskPushNotificationConfig', 'body') }),
  http({ id: 'a2a.call_back', method: 'GET', path: '/tasks/:task/pushNotificationConfigs/:config', summary: 'One of these addresses.', gives: 'The address with its number.', handle: (ctx) => answerHttp(ctx, 'GetTaskPushNotificationConfig', { taskId: ctx.params.task, id: ctx.params.config }) }),
  http({ id: 'a2a.delete_call_back', method: 'DELETE', path: '/tasks/:task/pushNotificationConfigs/:config', summary: 'Takes one away. It hears nothing any more.', gives: '`{}`', handle: (ctx) => answerHttp(ctx, 'DeleteTaskPushNotificationConfig', { taskId: ctx.params.task, id: ctx.params.config }) }),
  http({ id: 'a2a.long_card', method: 'GET', path: '/extendedAgentCard', summary: 'The longer card, for whoever may ask the agent: with the fields of its input and of its result as JSON Schema.', gives: 'The card (A2A 1.0), signed.', handle: (ctx) => answerHttp(ctx, 'GetExtendedAgentCard', {}) }),
  http({
    id: 'a2a.file', method: 'GET', path: '/files/:file', summary: 'A file that a task of this caller has brought out. The task names its address.', gives: 'The bytes of the file.',
    handle: async (ctx) => {
      const known: Known = {}
      try {
        const asking = await enter(ctx, known)
        const { runtime, offer: { area, row: { address } }, asker } = asking
        const id = ctx.params.file!
        const found = isSaveable(id) ? await givenFile(runtime, area, readerOf(asker), id) : null
        const run = found?.kind === 'start' ? found.file.runId : null
        const isTheirs = run !== null && (await runtime.store.inArea(area, (tx) => isBelowTaskOf(tx, run, ownerOf(asker, address)), 'a2a.file'))
        if (!found || !isTheirs) throw new AskedError('NOT_THERE', 'There is no such file.')
        return await fileAnswer(runtime, area, found)
      } catch (err) {
        return refusedOverHttp(ctx, known, err)
      }
    },
  }),
]
