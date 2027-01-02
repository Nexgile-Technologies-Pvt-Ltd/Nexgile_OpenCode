/**
 * Where agents of other platforms ask ours (OPN-4), over the protocol A2A 1.0 in both of its ways: JSON-RPC at the address of an agent, and HTTP
 * below it. An agent that is not switched on is not there. docs/agents/asked-by-others.md is the page for whoever connects one.
 */
import { isBelowTaskOf, isSaveable, listOffersFor } from '@nexgile/agent-runtime/store'
import { addCallBack, callBacksOf, dropCallBack, oneCallBack, readCallBack } from '../asked/call-backs.ts'
import { cardUrlOf, notThere, openOffer, type OpenOffer, signedCardOf, whyNot } from '../asked/offers.ts'
import { type Asking, getTask, listTasks, longCard, takeMessage, taskRow } from '../asked/operations.ts'
import { z } from 'zod'
import { ANSWER_TYPES, AskedError, type CallBackAsked, readRequest } from '../asked/protocol.ts'
import { CARD_SECONDS, cardAnswer, type Method, type MethodName, queryOf, refusedOverHttp, speaking, type SpokenTo, taskAndVerb } from '../asked/speaking.ts'
import { canceled, streamOf, whenSettled } from '../asked/stream.ts'
import { ownerOf, readerOf } from '../asked/tasks.ts'
import { type Asker, askerOf } from '../asked/who.ts'
import { hasFeature } from '../features.ts'
import { MAX_BODY } from '../http/body.ts'
import { HttpError } from '../http/errors.ts'
import { route } from '../http/routes.ts'
import { givenFile } from '../inbox/given-file.ts'
import { fileAnswer } from './files.ts'

/** With files in it. As JSON it takes many times its size while it is read. */
const MAX_WITH_FILES = 20 * 1024 * 1024

const WHY = 'agents of other platforms sign in as the card says, and the route looks who it is before it reads anything'

// ── who asks what ─────────────────────────────────────────────────────────

const METHODS: { [Name in MethodName]: Method<Asking> } = {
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
  async SendStreamingMessage(asking, params, wrap) {
    const { message, configuration } = readRequest('SendMessage', params)
    const { row } = await takeMessage(asking, message, await wantedCall(asking, configuration?.taskPushNotificationConfig))
    return { line: await streamOf(asking, row, { isAnswer: true, wrap }) }
  },
}
const wantedCall = async (asking: Asking, asked: CallBackAsked | undefined) => (asked === undefined ? undefined : (await readCallBack(asking, asked, 'configuration.taskPushNotificationConfig.')).write)

/** Who and what stands behind a request, as far as it is known. */
interface Known {
  offer: OpenOffer
  asker: Asker
}

async function enter({ runtime, request, params: { place = '', offer: address = '' } }: SpokenTo, known: Partial<Known>): Promise<Asking> {
  const offer = await openOffer(runtime, place, address)
  known.offer = offer
  const asker = await askerOf(runtime, request, offer.area)
  known.asker = asker
  const words = await whyNot(runtime, offer, asker)
  if (words !== null) throw new AskedError('NOT_ALLOWED', words)
  return { runtime, offer, asker, request }
}

/** A program brings files with the input of a workflow alone. A person can answer a question with one, and give one to an agent. */
const largest = ({ runtime, offer: { area, offered }, asker }: Asking): number =>
  asker.person !== null || (runtime.files.isOn(area) && offered.kind === 'workflow' && JSON.stringify(offered.pkg.workflows[offered.id]!.input).includes('"file"')) ? MAX_WITH_FILES : MAX_BODY

/** Counted for the people of the area. */
function refused({ runtime }: Pick<SpokenTo, 'runtime'>, { offer, asker }: Partial<Known>, error: AskedError): void {
  if (!offer) return
  // what somebody sent can stand in the sentence about it
  const message = error.more.violations || error.code === 'INVALID_PARAMS' ? 'What was sent does not fit what this agent takes.' : error.message
  runtime.asked.noteRefusal(offer.area, { address: offer.row.address, key: asker?.key.id ?? null, code: error.code, message })
}
const { rpc, http: overHttp, noSuchPath } = speaking<Asking, Known>({ enter, methods: METHODS, largest, refused })

const OR = {
  400: 'The error of the protocol, as google.rpc.Status: what does not fit, with each field', 401: 'Nobody has signed in, or the key does not hold', 403: 'This program may not ask this agent', 404: 'There is no such agent, or no such task of this caller',
  413: 'The message is too large', 429: 'Too many at the moment, or a budget is used up: `retry-after` says when to come again', 500: 'Something went wrong here', 503: 'The Runtime cannot take it now: `retry-after` says when to come again',
}
/** What stands in the path, as somebody wrote it: the protocol says how an agent, a task or a file is answered that nobody has, and a name that cannot be saved is one of these. */
const named = (path: string) => ({
  params: z.object(Object.fromEntries([...path.matchAll(/\/:(\w+)/g)].map(([, name]) => [name!, z.string()]))),
  anyText: 'a name that cannot be saved is one that nobody has, and is answered in the form of the protocol',
})
const http = (line: { id: string; method: 'GET' | 'POST' | 'DELETE'; path: string; summary: string; gives: string; /** It can answer with a line that stays open. */ isLine?: true; /** With a file, which has a type of its own. */ isFile?: true; handle(ctx: SpokenTo): Promise<Response> }) =>
  route({ id: line.id, method: line.method, path: `/a2a/:place/:offer${line.path}`, who: { kind: 'anyone', why: WHY }, summary: line.summary, answer: { own: line.gives, type: line.isFile ? '*/*' : line.isLine ? ANSWER_TYPES.line : ANSWER_TYPES.one, or: OR }, ...named(`/a2a/:place/:offer${line.path}`), handle: (ctx) => line.handle(ctx) })

export const a2aRoutes = [
  route({
    id: 'a2a.keys',
    method: 'GET',
    path: '/a2a/keys',
    who: { kind: 'anyone', why: 'the public halves of the keys with which the cards of agents are signed' },
    summary: 'The keys (JWKS) with which somebody checks the signature of a card. Those of before stay, for cards that somebody has kept.',
    answer: { own: 'A JSON Web Key Set.', type: 'application/jwk-set+json' },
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
    answer: { own: '`{ "agents": [{ "url", "card" }] }`, in the order of their addresses.', type: 'application/json', or: OR },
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
        return refusedOverHttp(ctx, err)
      }
    },
  }),
  route({
    id: 'a2a.card',
    method: 'GET',
    path: '/a2a/:place/:offer/.well-known/agent-card.json',
    ...named('/a2a/:place/:offer/.well-known/agent-card.json'),
    who: { kind: 'anyone', why: 'the card says what the agent does and how somebody signs in, and an administrator has switched it on' },
    summary: 'The card of an agent, made from its active release and signed. Whoever may ask the agent gets a longer one with the fields as JSON Schema.',
    answer: { own: 'The card (A2A 1.0).', type: 'application/json', or: { 304: 'It is still the one of `if-none-match`', 404: 'There is no agent at this address' } },
    handle: async (ctx) => {
      const { runtime, request, params: { place = '', offer: address = '' } } = ctx
      try {
        const { offered } = await openOffer(runtime, place, address)
        return cardAnswer(request, await signedCardOf(runtime, place, address, offered, { isLong: false }))
      } catch (err) {
        return refusedOverHttp(ctx, err)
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
    answer: { own: 'An answer of JSON-RPC, also for every error of the protocol; or a line that stays open (`text/event-stream`).', type: ANSWER_TYPES.rpc, or: OR },
    ...named('/a2a/:place/:offer'),
    handle: (ctx) => rpc(ctx),
  }),
  http({ id: 'a2a.send', method: 'POST', path: '/message:send', summary: 'Hands a message to the agent: a new task, or an answer to one that asks something.', gives: '`{ "task" }`, when the task is over or asks something, or after 50 seconds; at once with `returnImmediately`.', handle: (ctx) => overHttp(ctx, 'SendMessage', 'body') }),
  http({ id: 'a2a.stream', method: 'POST', path: '/message:stream', summary: 'The same, over a line that stays open until the task is over or asks something.', gives: 'A stream (`text/event-stream`): first the task, then each change.', isLine: true, handle: (ctx) => overHttp(ctx, 'SendStreamingMessage', 'body') }),
  http({ id: 'a2a.tasks', method: 'GET', path: '/tasks', summary: 'The tasks of this caller, the one that changed last first.', gives: '`{ "tasks", "nextPageToken", "pageSize", "totalSize" }`', handle: (ctx) => overHttp(ctx, 'ListTasks', queryOf(ctx)) }),
  http({
    id: 'a2a.task', method: 'GET', path: '/tasks/:task', summary: 'A task as it is now. With `:subscribe` after its number: a line that stays open.', gives: 'The task, or a stream.', isLine: true,
    handle: async (ctx) => {
      const { id, verb } = taskAndVerb(ctx.params.task!)
      return verb === null ? await overHttp(ctx, 'GetTask', { ...queryOf(ctx), id }) : verb === 'subscribe' ? await overHttp(ctx, 'SubscribeToTask', { id }) : await noSuchPath(ctx)
    },
  }),
  http({
    id: 'a2a.change_task', method: 'POST', path: '/tasks/:task', summary: 'With `:cancel` after the number of a task: breaks it off between two of its steps. With `:subscribe`: a line that stays open.', gives: 'The task, or a stream.', isLine: true,
    handle: async (ctx) => {
      const { id, verb } = taskAndVerb(ctx.params.task!)
      return verb === 'cancel' ? await overHttp(ctx, 'CancelTask', { id }) : verb === 'subscribe' ? await overHttp(ctx, 'SubscribeToTask', { id }) : await noSuchPath(ctx)
    },
  }),
  http({ id: 'a2a.call_backs', method: 'GET', path: '/tasks/:task/pushNotificationConfigs', summary: 'Where the caller wants to hear of a task.', gives: '`{ "configs", "nextPageToken" }`', handle: (ctx) => overHttp(ctx, 'ListTaskPushNotificationConfigs', { ...queryOf(ctx), taskId: ctx.params.task }) }),
  http({ id: 'a2a.add_call_back', method: 'POST', path: '/tasks/:task/pushNotificationConfigs', summary: 'Names an address that hears of each change of a task. Its host is one that an administrator of the area has allowed.', gives: 'The address with its number.', handle: (ctx) => overHttp(ctx, 'CreateTaskPushNotificationConfig', 'body') }),
  http({ id: 'a2a.call_back', method: 'GET', path: '/tasks/:task/pushNotificationConfigs/:config', summary: 'One of these addresses.', gives: 'The address with its number.', handle: (ctx) => overHttp(ctx, 'GetTaskPushNotificationConfig', { taskId: ctx.params.task, id: ctx.params.config }) }),
  http({ id: 'a2a.delete_call_back', method: 'DELETE', path: '/tasks/:task/pushNotificationConfigs/:config', summary: 'Takes one away. It hears nothing any more.', gives: '`{}`', handle: (ctx) => overHttp(ctx, 'DeleteTaskPushNotificationConfig', { taskId: ctx.params.task, id: ctx.params.config }) }),
  http({ id: 'a2a.long_card', method: 'GET', path: '/extendedAgentCard', summary: 'The longer card, for whoever may ask the agent: with the fields of its input and of its result as JSON Schema.', gives: 'The card (A2A 1.0), signed.', handle: (ctx) => overHttp(ctx, 'GetExtendedAgentCard', {}) }),
  http({
    id: 'a2a.file', method: 'GET', path: '/files/:file', summary: 'A file that a task of this caller has brought out. The task names its address.', gives: 'The bytes of the file.', isFile: true,
    handle: async (ctx) => {
      const known: Partial<Known> = {}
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
        return refusedOverHttp(ctx, err, (error) => refused(ctx, known, error))
      }
    },
  }),
]
