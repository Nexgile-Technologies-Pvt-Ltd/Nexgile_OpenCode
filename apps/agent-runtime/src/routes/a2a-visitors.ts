/**
 * Where programs of others talk with an agent that an administrator has opened for everybody (#2177), over A2A 1.0 and without a key. Its addresses
 * stand below the one that people open, so a proxy that lets those through needs nothing new. docs/agents/public-agents.md is the page.
 */
import { ANSWER_TYPES, readRequest } from '../asked/protocol.ts'
import { CARD_SECONDS, cardAnswer, type Method, type MethodName, queryOf, refusedOverHttp, speaking, type SpokenTo, taskAndVerb } from '../asked/speaking.ts'
import {
  cancelWithoutKey, followWithoutKey, noCalls, nobodyHere, noLongCard, sendWithoutKey, streamWithoutKey, tasksWithoutKey, taskWithoutKey, type VisitorAsking, visitorsCardOf,
} from '../asked/without-key.ts'
import { route } from '../http/routes.ts'
import type { Runtime } from '../runtime.ts'
import { assertHere, visitOf } from './visitors.ts'

const HERE = '/talk/:place/:name/a2a'
const WHY = 'an administrator has opened this one agent for everybody, also for programs, and nothing else can be reached here'
/** A message has at most 2,000 letters. */
const MAX_BODY = 65_536

const METHODS: { [Name in MethodName]: Method<VisitorAsking> } = {
  SendMessage: async (asking, params) => ({ value: await sendWithoutKey(asking, readRequest('SendMessage', params)) }),
  SendStreamingMessage: async (asking, params, wrap) => ({ line: await streamWithoutKey(asking, readRequest('SendMessage', params), wrap) }),
  GetTask: async (asking, params) => ({ value: await taskWithoutKey(asking, readRequest('GetTask', params)) }),
  ListTasks: async (asking, params) => ({ value: await tasksWithoutKey(asking, readRequest('ListTasks', params)) }),
  CancelTask: async (asking, params) => ({ value: await cancelWithoutKey(asking, readRequest('CancelTask', params)) }),
  SubscribeToTask: async (asking, params, wrap) => ({ line: await followWithoutKey(asking, readRequest('SubscribeToTask', params), wrap) }),
  GetExtendedAgentCard: () => Promise.reject(noLongCard()),
  CreateTaskPushNotificationConfig: () => Promise.reject(noCalls()),
  GetTaskPushNotificationConfig: () => Promise.reject(noCalls()),
  ListTaskPushNotificationConfigs: () => Promise.reject(noCalls()),
  DeleteTaskPushNotificationConfig: () => Promise.reject(noCalls()),
}

async function enter({ runtime, request, params: { place = '', name = '' } }: SpokenTo): Promise<VisitorAsking & { version: string }> {
  if (request.method !== 'GET') assertHere({ runtime, request })
  // whoever asks is counted first, so names cannot be tried out faster here than elsewhere
  const visit = { ...visitOf({ runtime, request, params: { place, name }, query: { door: 'a2a' } }), secret: null }
  const found = await runtime.publicAgents.visits.face(visit)
  if (!found) throw nobodyHere()
  return { runtime, request, visit, face: found.face, version: found.version }
}
const { rpc, http: overHttp, noSuchPath } = speaking<VisitorAsking, object>({ enter, methods: METHODS, largest: () => MAX_BODY })

const urlOf = ({ address: { origin, path } }: Runtime['settings'], { place = '', name = '' }: SpokenTo['params']): string => `${origin}${path}/talk/${encodeURIComponent(place)}/${encodeURIComponent(name)}/a2a`

const OR = {
  400: 'The error of the protocol, as google.rpc.Status: what does not fit, with each field; or the riddle before a talk begins', 404: 'There is no such agent, or no such task', 413: 'The message is too large',
  429: 'Too many messages, or a budget is used up', 500: 'Something went wrong here', 503: 'The agent cannot answer now: `retry-after` says when to come again',
}
const http = (line: { id: string; method: 'GET' | 'POST'; path: string; summary: string; gives: string; /** It can answer with a line that stays open. */ isLine?: true; handle(ctx: SpokenTo): Promise<Response> }) =>
  route({ id: line.id, method: line.method, path: `${HERE}${line.path}`, who: { kind: 'anyone', why: WHY }, summary: line.summary, answer: { own: line.gives, type: line.isLine ? ANSWER_TYPES.line : ANSWER_TYPES.one, or: OR }, handle: (ctx) => line.handle(ctx) })

export const a2aVisitorRoutes = [
  route({
    id: 'a2a_visitors.card',
    method: 'GET',
    path: `${HERE}/.well-known/agent-card.json`,
    who: { kind: 'anyone', why: WHY },
    summary: 'The card of an agent that is opened for everybody, signed, in the language of `accept-language`. It names no way to sign in, because there is none.',
    answer: { own: 'The card (A2A 1.0).', type: 'application/json', or: { 304: 'It is still the one of `if-none-match`', 404: 'There is no agent at this address', 429: 'Too many requests from this network' } },
    handle: async (ctx) => {
      try {
        const { face, version } = await enter(ctx)
        const url = urlOf(ctx.runtime.settings, ctx.params)
        return cardAnswer(ctx.request, ctx.runtime.asked.cards.sign(visitorsCardOf({ url, version, face }), `${url}/keys`), 'accept-language')
      } catch (err) {
        return refusedOverHttp(ctx, err)
      }
    },
  }),
  route({
    id: 'a2a_visitors.keys',
    method: 'GET',
    path: `${HERE}/keys`,
    who: { kind: 'anyone', why: 'the public halves of the keys with which the cards of agents are signed' },
    summary: 'The keys (JWKS) with which somebody checks the signature of this card. They are those of `/a2a/keys`, which people outside may not reach.',
    answer: { own: 'A JSON Web Key Set.', type: 'application/jwk-set+json', or: { 404: 'There is no agent at this address', 429: 'Too many requests from this network' } },
    handle: async (ctx) => {
      try {
        await enter(ctx)
        return Response.json(ctx.runtime.asked.cards.publicKeys(), { headers: { 'content-type': 'application/jwk-set+json', 'cache-control': `public, max-age=${CARD_SECONDS}` } })
      } catch (err) {
        return refusedOverHttp(ctx, err)
      }
    },
  }),
  route({
    id: 'a2a_visitors.call',
    method: 'POST',
    path: HERE,
    who: { kind: 'anyone', why: WHY },
    summary: 'Talks with an opened agent over JSON-RPC, as A2A 1.0 says: SendMessage, SendStreamingMessage, GetTask, ListTasks of one context, CancelTask and SubscribeToTask. Nobody signs in: the `contextId` of the first answer says who goes on.',
    errorsAs: 'json-rpc',
    answer: { own: 'An answer of JSON-RPC, also for every error of the protocol; or a line that stays open (`text/event-stream`).', type: ANSWER_TYPES.line, or: OR },
    handle: (ctx) => rpc(ctx),
  }),
  http({ id: 'a2a_visitors.send', method: 'POST', path: '/message:send', summary: 'Says something to the agent, proves who the visitor is, or leaves a message for a person of the company.', gives: '`{ "task" }` when the answer is there, or after 50 seconds, at once with `returnImmediately`; or `{ "message" }` when nothing has to be waited for.', handle: (ctx) => overHttp(ctx, 'SendMessage', 'body') }),
  http({ id: 'a2a_visitors.stream', method: 'POST', path: '/message:stream', summary: 'The same, over a line that stays open until the answer is there.', gives: 'A stream (`text/event-stream`): first the task, then the answer as it is written.', isLine: true, handle: (ctx) => overHttp(ctx, 'SendStreamingMessage', 'body') }),
  http({ id: 'a2a_visitors.tasks', method: 'GET', path: '/tasks', summary: 'The messages of one talk, the newest first. `contextId` has to be there.', gives: '`{ "tasks", "nextPageToken", "pageSize", "totalSize" }`', handle: (ctx) => overHttp(ctx, 'ListTasks', queryOf(ctx)) }),
  http({
    id: 'a2a_visitors.task', method: 'GET', path: '/tasks/:task', summary: 'A message and its answer as they are now. With `:subscribe` after its number: a line that stays open.', gives: 'The task, or a stream.', isLine: true,
    handle: async (ctx) => {
      const { id, verb } = taskAndVerb(ctx.params.task!)
      return verb === null ? await overHttp(ctx, 'GetTask', { ...queryOf(ctx), id }) : verb === 'subscribe' ? await overHttp(ctx, 'SubscribeToTask', { id }) : await noSuchPath(ctx)
    },
  }),
  http({
    id: 'a2a_visitors.change_task', method: 'POST', path: '/tasks/:task', summary: 'With `:cancel` after the number of a task: ends the answer that is being written. With `:subscribe`: a line that stays open.', gives: 'The task, or a stream.', isLine: true,
    handle: async (ctx) => {
      const { id, verb } = taskAndVerb(ctx.params.task!)
      return verb === 'cancel' ? await overHttp(ctx, 'CancelTask', { id }) : verb === 'subscribe' ? await overHttp(ctx, 'SubscribeToTask', { id }) : await noSuchPath(ctx)
    },
  }),
]
