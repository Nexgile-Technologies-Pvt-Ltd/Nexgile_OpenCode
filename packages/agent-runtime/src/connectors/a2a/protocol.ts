/**
 * The words of the open protocol between agents (A2A), in the versions 1.0 and 0.3, over JSON-RPC and, in 1.0, over HTTP with JSON. Whatever
 * version the other side speaks, the rest of this folder sees one form. (docs/agents/other-agents.md)
 *
 * What comes in is the word of somebody else: a field that has another form than the document says is left out, and nothing here fails on it.
 */
import type { A2aBinding, A2aVersion, CardAddress } from '@nexgile/agent-spec/a2a'
import { isObject } from '../mcp/wire.ts'
import type { Json, JsonObject } from '../../contracts/index.ts'
import type { HttpRequest } from '../http/index.ts'

export type TaskState = 'submitted' | 'working' | 'input_required' | 'auth_required' | 'completed' | 'failed' | 'canceled' | 'rejected'

export interface Part {
  text?: string
  data?: Json
  /** The bytes of a file, in base64. */
  raw?: string
  /** Where a file lies. */
  url?: string
  name: string | null
  mediaType: string | null
}
export interface Message {
  id: string
  /** Whether the other agent said it. */
  isTheirs: boolean
  parts: Part[]
  taskId: string | null
  contextId: string | null
}
export interface Artifact {
  id: string
  name: string | null
  parts: Part[]
}
export interface Task {
  id: string
  contextId: string | null
  /** One that nobody knows yet counts as work that goes on. */
  state: TaskState
  /** What it says with the state. */
  said: Message | null
  /** Tells two states with the same name apart, by their time and the number of what was said with them. Null: it gives neither. */
  mark: string | null
  artifacts: Artifact[]
  history: Message[]
}
export type StreamEvent =
  | { kind: 'task'; task: Task }
  | { kind: 'message'; message: Message }
  | { kind: 'state'; taskId: string; contextId: string | null; state: TaskState; said: Message | null; mark: string | null }
  /** `isMore`: the parts belong to an artifact that has begun. */
  | { kind: 'artifact'; taskId: string; contextId: string | null; artifact: Artifact; isMore: boolean }

/** Nothing comes after it. */
export const isOver = (state: TaskState): boolean => state === 'completed' || state === 'failed' || state === 'canceled' || state === 'rejected'
/** The work goes on over there, without us. */
export const isAtWork = (state: TaskState): boolean => state === 'submitted' || state === 'working'
/**
 * The same of a task to which we have said something. Many agents show their question until their first step with our answer is done, so `question`,
 * the mark of the one that was answered, is no new one.
 */
export const isStillAtWork = ({ state, mark }: Pick<Task, 'state' | 'mark'>, { state: ours, question }: { state: string; question: string | null }): boolean =>
  isAtWork(state) || (!isOver(state) && ours !== 'asks' && question !== null && mark === question)

export const PROBLEMS = ['task_not_found', 'not_cancelable', 'no_call_backs', 'not_supported', 'wrong_content', 'no_longer_card', 'wrong_extension', 'wrong_version', 'bad_request', 'own_failure', 'other'] as const
/** Why the other agent did not do what it was asked. `own_failure`: it does not say whether it did something. */
export type Problem = (typeof PROBLEMS)[number]
export type Answer = { ok: true; value: Json } | { ok: false; problem: Problem; words: string }

const PROBLEM_OF_CODE: Readonly<Record<number, Problem>> = {
  [-32001]: 'task_not_found', [-32002]: 'not_cancelable', [-32003]: 'no_call_backs', [-32004]: 'not_supported', [-32005]: 'wrong_content', [-32007]: 'no_longer_card', [-32008]: 'wrong_extension', [-32009]: 'wrong_version',
  [-32700]: 'bad_request', [-32600]: 'bad_request', [-32601]: 'not_supported', [-32602]: 'bad_request', [-32603]: 'own_failure', [-32006]: 'own_failure',
}
const PROBLEM_OF_REASON: Readonly<Record<string, Problem>> = {
  TASK_NOT_FOUND: 'task_not_found', TASK_NOT_CANCELABLE: 'not_cancelable', PUSH_NOTIFICATION_NOT_SUPPORTED: 'no_call_backs', UNSUPPORTED_OPERATION: 'not_supported', CONTENT_TYPE_NOT_SUPPORTED: 'wrong_content',
  EXTENDED_AGENT_CARD_NOT_CONFIGURED: 'no_longer_card', EXTENSION_SUPPORT_REQUIRED: 'wrong_extension', VERSION_NOT_SUPPORTED: 'wrong_version', INVALID_AGENT_RESPONSE: 'own_failure',
}

// --- What comes in --------------------------------------------------------------------------------------------------------------------------

const textIn = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null)
const objectsIn = (value: unknown): JsonObject[] => (Array.isArray(value) ? value.filter(isObject) : [])

const STATES: Readonly<Record<string, TaskState>> = {
  submitted: 'submitted', working: 'working', input_required: 'input_required', auth_required: 'auth_required', completed: 'completed', failed: 'failed', canceled: 'canceled', rejected: 'rejected',
}
/** `TASK_STATE_INPUT_REQUIRED`, and `input-required` in 0.3. */
const stateIn = (value: unknown): TaskState => STATES[String(value).toLowerCase().replace(/^task_state_/, '').replaceAll('-', '_')] ?? 'working'

function partIn(part: JsonObject): Part[] {
  const old = isObject(part.file) ? part.file : null
  const [name, mediaType] = old ? [textIn(old.name), textIn(old.mimeType)] : [textIn(part.filename), textIn(part.mediaType)]
  const [raw, url] = old ? [old.bytes, old.uri] : [part.raw, part.url]
  if (typeof part.text === 'string') return [{ text: part.text, name, mediaType }]
  if (part.data !== undefined) return [{ data: part.data, name, mediaType }]
  if (typeof raw === 'string') return [{ raw, name, mediaType }]
  return typeof url === 'string' ? [{ url, name, mediaType }] : []
}
const messageIn = (value: unknown): Message | null =>
  isObject(value) && Array.isArray(value.parts)
    ? { id: textIn(value.messageId) ?? '', isTheirs: !/user$/i.test(String(value.role)), parts: objectsIn(value.parts).flatMap(partIn), taskId: textIn(value.taskId), contextId: textIn(value.contextId) }
    : null
function markIn({ timestamp, message }: JsonObject): string | null {
  const marks = [textIn(timestamp), isObject(message) ? textIn(message.messageId) : null]
  return marks.every((one) => one === null) ? null : new Bun.CryptoHasher('sha256').update(JSON.stringify(marks)).digest('hex')
}
const messagesIn = (value: unknown): Message[] => objectsIn(value).flatMap((one) => messageIn(one) ?? [])
const artifactIn = (value: JsonObject): Artifact => ({ id: textIn(value.artifactId) ?? '', name: textIn(value.name), parts: objectsIn(value.parts).flatMap(partIn) })

export function taskIn(value: unknown): Task | null {
  if (!isObject(value) || !isObject(value.status)) return null
  const id = textIn(value.id)
  return id === null ? null : { id, contextId: textIn(value.contextId), state: stateIn(value.status.state), said: messageIn(value.status.message), mark: markIn(value.status), artifacts: objectsIn(value.artifacts).map(artifactIn), history: messagesIn(value.history) }
}

/** What an answer to a message or one event of a stream says. In 1.0 its name stands around it, in 0.3 in its field "kind". Null: nothing that is known here. */
export function eventIn(value: Json): StreamEvent | null {
  if (!isObject(value)) return null
  const { kind } = value
  const own = (now: string, before: string): JsonObject | null => (isObject(value[now]) ? value[now] : kind === before ? value : null)
  const message = messageIn(own('message', 'message'))
  if (message) return { kind: 'message', message }
  const task = taskIn(own('task', 'task'))
  if (task) return { kind: 'task', task }
  const change = own('statusUpdate', 'status-update')
  if (change && isObject(change.status)) return { kind: 'state', taskId: textIn(change.taskId) ?? '', contextId: textIn(change.contextId), state: stateIn(change.status.state), said: messageIn(change.status.message), mark: markIn(change.status) }
  const more = own('artifactUpdate', 'artifact-update')
  if (more && isObject(more.artifact)) return { kind: 'artifact', taskId: textIn(more.taskId) ?? '', contextId: textIn(more.contextId), artifact: artifactIn(more.artifact), isMore: more.append === true }
  return null
}

/** The task after one more event of its stream. */
export function withEvent(task: Task, event: Exclude<StreamEvent, { kind: 'message' }>): Task {
  if (event.kind === 'task') return event.task
  if (event.kind === 'state') return { ...task, contextId: event.contextId ?? task.contextId, state: event.state, said: event.said, mark: event.mark }
  const { artifact, isMore } = event
  const at = task.artifacts.findIndex(({ id }) => id === artifact.id)
  if (at < 0) return { ...task, artifacts: [...task.artifacts, artifact] }
  const before = task.artifacts[at]!
  return { ...task, artifacts: task.artifacts.with(at, isMore ? { ...before, parts: [...before.parts, ...artifact.parts] } : artifact) }
}

/** What stands in the body of an answer over this binding. `status`: that of HTTP. */
export function answerIn(binding: A2aBinding, value: Json | undefined, status: number): Answer {
  const said = isObject(value) ? value : null
  const error = said && isObject(said.error) ? said.error : null
  const words = textIn(error?.message) ?? ''
  if (binding === 'JSONRPC') {
    if (error) return { ok: false, problem: (typeof error.code === 'number' && PROBLEM_OF_CODE[error.code]) || 'other', words }
    if (said?.result !== undefined) return { ok: true, value: said.result }
    return { ok: false, problem: status < 400 ? 'own_failure' : 'other', words: '' }
  }
  if (status < 400 && value !== undefined) return { ok: true, value }
  const reason = objectsIn(error?.details).map(({ reason }) => textIn(reason)).find((one) => one !== null)
  return { ok: false, problem: (reason && PROBLEM_OF_REASON[reason]) || (status === 404 ? 'task_not_found' : status < 400 ? 'own_failure' : 'bad_request'), words }
}

// --- What goes out --------------------------------------------------------------------------------------------------------------------------

export interface Sent {
  /** Our number of the message. The document says that an agent may know a repeat by it, and not that it does. */
  id: string
  text: string | null
  data: JsonObject | null
  /** The task that it goes on with, and its conversation. */
  taskId: string | null
  contextId: string | null
}
export interface CallBack {
  url: string
  token: string
}

/** The requests of one address of an agent. */
export class Talk {
  constructor(private readonly at: Pick<CardAddress, 'url' | 'tenant'> & { binding: A2aBinding; version: A2aVersion }) {}

  get binding(): A2aBinding {
    return this.at.binding
  }
  private get isOld(): boolean {
    return this.at.version === '0.3'
  }

  /** `inStream`: each change comes on an open line. Else the answer is the task as it is right after the message was taken. */
  send(message: Sent, { inStream, callBack }: { inStream: boolean; callBack: CallBack | null }): HttpRequest {
    const { isOld } = this
    const parts: JsonObject[] = [
      ...(message.text === null ? [] : [isOld ? { kind: 'text', text: message.text } : { text: message.text, mediaType: 'text/plain' }]),
      ...(message.data === null ? [] : [isOld ? { kind: 'data', data: message.data } : { data: message.data, mediaType: 'application/json' }]),
    ]
    const own = { messageId: message.id, ...(message.taskId !== null && { taskId: message.taskId }), ...(message.contextId !== null && { contextId: message.contextId }), parts }
    const back = callBack && { url: callBack.url, token: callBack.token, ...(isOld ? { authentication: { schemes: ['Bearer'], credentials: callBack.token } } : { authentication: { scheme: 'Bearer', credentials: callBack.token } }) }
    const configuration: JsonObject = {
      acceptedOutputModes: ['text/plain', 'application/json', '*/*'],
      ...(isOld ? { blocking: false } : { returnImmediately: true }),
      ...(back && { [isOld ? 'pushNotificationConfig' : 'taskPushNotificationConfig']: back }),
    }
    const params = { message: isOld ? { kind: 'message', role: 'user', ...own } : { role: 'ROLE_USER', ...own }, configuration }
    const method = inStream ? (isOld ? 'message/stream' : 'SendStreamingMessage') : isOld ? 'message/send' : 'SendMessage'
    return this.request(method, params, { method: 'POST', path: inStream ? '/message:stream' : '/message:send', body: params }, inStream)
  }

  get(taskId: string): HttpRequest {
    return this.request(this.isOld ? 'tasks/get' : 'GetTask', { id: taskId }, { method: 'GET', path: `/tasks/${encodeURIComponent(taskId)}` })
  }

  cancel(taskId: string): HttpRequest {
    return this.request(this.isOld ? 'tasks/cancel' : 'CancelTask', { id: taskId }, { method: 'POST', path: `/tasks/${encodeURIComponent(taskId)}:cancel`, body: {} })
  }

  /** The newest tasks with what was said in them. Null: 0.3 has no such list. */
  list(): HttpRequest | null {
    if (this.isOld) return null
    return this.request('ListTasks', { pageSize: 50, historyLength: 20 }, { method: 'GET', path: '/tasks?pageSize=50&historyLength=20' })
  }

  /** What the agent says to whoever signed in. */
  longerCard(): HttpRequest {
    return this.request(this.isOld ? 'agent/getAuthenticatedExtendedCard' : 'GetExtendedAgentCard', {}, { method: 'GET', path: '/extendedAgentCard' })
  }

  private request(method: string, params: JsonObject, rest: { method: 'GET' | 'POST'; path: string; body?: JsonObject }, inStream = false): HttpRequest {
    const { url, tenant, binding } = this.at
    // whoever says nothing speaks 0.3, and an agent of that time does not know the header
    const headers = new Headers({ 'user-agent': 'Nexgile-Agents', accept: inStream ? 'text/event-stream, application/json, application/a2a+json' : 'application/json, application/a2a+json', ...(this.isOld ? {} : { 'a2a-version': '1.0' }) })
    if (binding === 'JSONRPC') {
      headers.set('content-type', 'application/json')
      return { method: 'POST', url, headers, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: tenant === null ? params : { tenant, ...params } }) }
    }
    if (rest.body) headers.set('content-type', 'application/a2a+json')
    const { origin, pathname, search } = new URL(url)
    const below = `${pathname.replace(/\/+$/, '')}${tenant === null ? '' : `/${encodeURIComponent(tenant)}`}${rest.path}`
    return { method: rest.method, url: `${origin}${below}${search === '' ? '' : `${below.includes('?') ? '&' : '?'}${search.slice(1)}`}`, headers, body: rest.body ? JSON.stringify(rest.body) : null }
  }
}
