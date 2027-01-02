/**
 * The protocol A2A 1.0 as somebody speaks it who is asked (OPN-4): its shapes, its errors in both of its ways, and how a request is read.
 * docs/agents/asked-by-others.md names the versions of its documents.
 */
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import type { RawJson } from '@nexgile/agent-spec/json-text'

export const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

export const VERSION = '1.0'

export const TASK_STATES = ['TASK_STATE_SUBMITTED', 'TASK_STATE_WORKING', 'TASK_STATE_INPUT_REQUIRED', 'TASK_STATE_COMPLETED', 'TASK_STATE_FAILED', 'TASK_STATE_CANCELED', 'TASK_STATE_REJECTED', 'TASK_STATE_AUTH_REQUIRED'] as const
export type TaskState = (typeof TASK_STATES)[number]
export const isOver = (state: TaskState): boolean => ['TASK_STATE_COMPLETED', 'TASK_STATE_FAILED', 'TASK_STATE_CANCELED', 'TASK_STATE_REJECTED'].includes(state)

export interface Part {
  text?: string
  /** Bytes in base64. */
  raw?: string
  url?: string
  data?: unknown
  filename?: string
  mediaType?: string
  metadata?: Record<string, unknown>
}
/** Of a question over JSON-RPC. A number with more digits than JavaScript holds stays as it was written. */
export type RpcId = string | number | RawJson

export interface Message {
  messageId: string
  contextId?: string
  taskId?: string
  role: 'ROLE_USER' | 'ROLE_AGENT'
  parts: Part[]
  metadata?: Record<string, unknown>
}
export interface Artifact {
  artifactId: string
  name?: string
  description?: string
  parts: Part[]
  metadata?: JsonObject
}
export interface TaskStatus {
  state: TaskState
  message?: Message
  timestamp: string
}
export interface Task {
  id: string
  contextId: string
  status: TaskStatus
  artifacts?: Artifact[]
}
export interface CallBackConfig {
  id: string
  taskId: string
  url: string
  token?: string
  authentication?: { scheme: string; credentials?: string }
}
/** What goes over an open line and to a call back: exactly one of them. */
export type StreamEvent =
  | { task: Task }
  /** An answer without a task, alone on its line. */
  | { message: Message }
  | { statusUpdate: { taskId: string; contextId: string; status: TaskStatus } }
  | { artifactUpdate: { taskId: string; contextId: string; artifact: Artifact; append?: boolean; lastChunk?: boolean } }

// ── what is asked ─────────────────────────────────────────────────────────

type Kind = 'text' | 'bytes' | 'yes' | 'whole' | 'time' | 'state' | 'role' | 'group' | 'any'
type Inner = 'Message' | 'Part' | 'Configuration' | 'NewCallBack' | 'Authentication'
interface Field {
  is: Kind | Inner
  many?: true
  must?: true
}
const text: Field = { is: 'text' }
const needed: Field = { is: 'text', must: true }

/** The fields that are read. What else stands in a request is passed over, as the protocol wants it (5.7). */
const SHAPES = {
  SendMessage: { message: { is: 'Message', must: true }, configuration: { is: 'Configuration' }, metadata: { is: 'group' } },
  Configuration: { acceptedOutputModes: { is: 'text', many: true }, taskPushNotificationConfig: { is: 'NewCallBack' }, historyLength: { is: 'whole' }, returnImmediately: { is: 'yes' } },
  Message: { messageId: needed, contextId: text, taskId: text, role: { is: 'role', must: true }, parts: { is: 'Part', many: true, must: true }, metadata: { is: 'group' }, referenceTaskIds: { is: 'text', many: true } },
  Part: { text, raw: { is: 'bytes' }, url: text, data: { is: 'any' }, filename: text, mediaType: text, metadata: { is: 'group' } },
  GetTask: { id: needed, historyLength: { is: 'whole' } },
  ListTasks: { contextId: text, status: { is: 'state' }, pageSize: { is: 'whole' }, pageToken: text, historyLength: { is: 'whole' }, statusTimestampAfter: { is: 'time' }, includeArtifacts: { is: 'yes' } },
  CancelTask: { id: needed },
  SubscribeToTask: { id: needed },
  CreateTaskPushNotificationConfig: { taskId: needed, id: text, url: needed, token: text, authentication: { is: 'Authentication' } },
  NewCallBack: { id: text, url: needed, token: text, authentication: { is: 'Authentication' } },
  Authentication: { scheme: needed, credentials: text },
  GetTaskPushNotificationConfig: { taskId: needed, id: needed },
  ListTaskPushNotificationConfigs: { taskId: needed, pageSize: { is: 'whole' }, pageToken: text },
  DeleteTaskPushNotificationConfig: { taskId: needed, id: needed },
  GetExtendedAgentCard: {},
} as const satisfies Record<string, Record<string, Field>>

export interface CallBackAsked extends Omit<CallBackConfig, 'id' | 'taskId'> {
  id?: string
}
export interface Requests {
  SendMessage: { message: Message; configuration?: { acceptedOutputModes?: string[]; taskPushNotificationConfig?: CallBackAsked; historyLength?: number; returnImmediately?: boolean } }
  GetTask: { id: string; historyLength?: number }
  ListTasks: { contextId?: string; status?: TaskState; pageSize?: number; pageToken?: string; historyLength?: number; statusTimestampAfter?: string; includeArtifacts?: boolean }
  CancelTask: { id: string }
  SubscribeToTask: { id: string }
  CreateTaskPushNotificationConfig: CallBackAsked & { taskId: string }
  GetTaskPushNotificationConfig: { taskId: string; id: string }
  ListTaskPushNotificationConfigs: { taskId: string; pageSize?: number; pageToken?: string }
  DeleteTaskPushNotificationConfig: { taskId: string; id: string }
  GetExtendedAgentCard: Record<string, never>
}
export type Operation = keyof Requests

export interface Violation {
  field: string
  description: string
}

const TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,9})?(Z|[+-]\d\d:\d\d)$/
const BASE64 = /^[A-Za-z0-9+/_-]*={0,2}$/
/** Some kits write the names of the fields as the file of the protocol has them. */
const inOneWord = (name: string): string => name.replace(/_([a-z0-9])/g, (_, letter: string) => letter.toUpperCase())

/** A value of one kind, or what is wrong with it. Whole numbers and yes or no can come as texts, as they do in an address. */
function valueOf(kind: Kind, given: unknown): { value: unknown } | { wrong: string } {
  const wrong = (words: string) => ({ wrong: words })
  switch (kind) {
    case 'text': return typeof given === 'string' ? { value: given } : wrong('is not a text')
    case 'bytes': return typeof given === 'string' && BASE64.test(given) ? { value: given } : wrong('is not base64')
    case 'yes': return typeof given === 'boolean' ? { value: given } : given === 'true' || given === 'false' ? { value: given === 'true' } : wrong('is not true or false')
    case 'whole': {
      const number = typeof given === 'string' && /^-?\d{1,10}$/.test(given) ? Number(given) : given
      return typeof number === 'number' && Number.isInteger(number) && Math.abs(number) < 2 ** 31 ? { value: number } : wrong('is not a whole number')
    }
    case 'time': return typeof given === 'string' && TIME.test(given) && !Number.isNaN(Date.parse(given)) ? { value: given } : wrong('is not a time such as 2027-01-15T10:00:00.000Z')
    case 'state': return TASK_STATES.includes(given as TaskState) ? { value: given } : wrong(`is not one of ${TASK_STATES.join(', ')}`)
    case 'role': return given === 'ROLE_USER' ? { value: given } : given === 'ROLE_AGENT' ? wrong('is ROLE_AGENT, and only the agent that is asked speaks so. Write ROLE_USER') : wrong('is not ROLE_USER')
    case 'group': return isObject(given) ? { value: given } : wrong('is not an object')
    default: return { value: given }
  }
}

function read(shape: keyof typeof SHAPES, value: unknown, at: string, wrong: Violation[]): Record<string, unknown> {
  if (!isObject(value)) {
    wrong.push({ field: at || 'params', description: 'is not an object' })
    return {}
  }
  const place = (name: string): string => (at === '' ? name : `${at}.${name}`)
  const given = new Map(Object.entries(value).map(([name, one]) => [inOneWord(name), one] as const))
  const result: Record<string, unknown> = {}
  for (const [name, { is, many, must }] of Object.entries(SHAPES[shape]) as Array<[string, Field]>) {
    const one = given.get(name)
    // nothing and null are the same, except for a value that may be anything
    if (one === undefined || (one === null && is !== 'any')) {
      if (must) wrong.push({ field: place(name), description: 'is missing' })
      continue
    }
    const readOne = (item: unknown, field: string): unknown => {
      if (is in SHAPES) return read(is as keyof typeof SHAPES, item, field, wrong)
      const found = valueOf(is as Kind, item)
      if ('value' in found) return found.value
      wrong.push({ field, description: found.wrong })
      return undefined
    }
    if (many) {
      if (!Array.isArray(one)) wrong.push({ field: place(name), description: 'is not a list' })
      else if (one.length === 0 && must) wrong.push({ field: place(name), description: 'is empty' })
      else result[name] = one.map((item, index) => readOne(item, `${place(name)}[${index}]`))
    } else if ((one === '' && (is === 'text' || is === 'time' || is === 'state')) || (is === 'state' && one === 'TASK_STATE_UNSPECIFIED')) {
      // the usual value in the file of the protocol: the same as none
      if (must) wrong.push({ field: place(name), description: 'is missing' })
    } else result[name] = readOne(one, place(name))
  }
  if (shape === 'Part') {
    const holds = ['text', 'raw', 'url', 'data'].filter((name) => given.get(name) !== undefined && (given.get(name) !== null || name === 'data'))
    // an empty text is a text
    if (holds.length === 1 && holds[0] === 'text' && given.get('text') === '') result.text = ''
    if (holds.length !== 1) wrong.push({ field: at, description: holds.length === 0 ? 'holds none of text, raw, url and data' : `holds ${holds.join(' and ')}, and only one of them is possible` })
  }
  return result
}

/** A request in its shape. Throws with each field that does not fit. */
export function readRequest<Name extends Operation>(name: Name, given: unknown): Requests[Name] {
  const wrong: Violation[] = []
  const request = read(name, given ?? {}, '', wrong)
  if (wrong.length > 0) throw invalid(wrong)
  return request as unknown as Requests[Name]
}

// ── errors ────────────────────────────────────────────────────────────────

/** The number in JSON-RPC, the status over HTTP and its name (5.4). */
const OF_PROTOCOL = {
  TASK_NOT_FOUND: [-32001, 404, 'NOT_FOUND'],
  TASK_NOT_CANCELABLE: [-32002, 400, 'FAILED_PRECONDITION'],
  PUSH_NOTIFICATION_NOT_SUPPORTED: [-32003, 400, 'FAILED_PRECONDITION'],
  UNSUPPORTED_OPERATION: [-32004, 400, 'FAILED_PRECONDITION'],
  CONTENT_TYPE_NOT_SUPPORTED: [-32005, 400, 'INVALID_ARGUMENT'],
  EXTENSION_SUPPORT_REQUIRED: [-32008, 400, 'FAILED_PRECONDITION'],
  VERSION_NOT_SUPPORTED: [-32009, 400, 'FAILED_PRECONDITION'],
  PARSE_ERROR: [-32700, 400, 'INVALID_ARGUMENT'],
  INVALID_REQUEST: [-32600, 400, 'INVALID_ARGUMENT'],
  METHOD_NOT_FOUND: [-32601, 404, 'NOT_FOUND'],
  INVALID_PARAMS: [-32602, 400, 'INVALID_ARGUMENT'],
} as const
/**
 * What HTTP itself says, in both ways with the same status: the kits and the proxies on the way know it by that. JSON-RPC leaves the number to
 * the server.
 */
const OF_HTTP = {
  NOT_SIGNED_IN: [401, 'UNAUTHENTICATED'],
  NOT_ALLOWED: [403, 'PERMISSION_DENIED'],
  NOT_THERE: [404, 'NOT_FOUND'],
  TOO_LARGE: [413, 'INVALID_ARGUMENT'],
  TOO_MANY: [429, 'RESOURCE_EXHAUSTED'],
  INTERNAL: [500, 'INTERNAL'],
  AWAY: [503, 'UNAVAILABLE'],
} as const
export type AskedCode = keyof typeof OF_PROTOCOL | keyof typeof OF_HTTP
const RPC_OF_HTTP = -32000
const isOfProtocol = (code: AskedCode): code is keyof typeof OF_PROTOCOL => Object.hasOwn(OF_PROTOCOL, code)

export class AskedError extends Error {
  override readonly name = 'AskedError'
  constructor(
    readonly code: AskedCode,
    message: string,
    /** `about`: for programs, such as the number of a task. Never a content. */
    readonly more: { violations?: readonly Violation[]; about?: Record<string, string>; headers?: Record<string, string> } = {},
  ) {
    super(message)
  }

  private details(): JsonObject[] {
    const { violations, about } = this.more
    // the names of the protocol are its own. It has none for the errors of JSON-RPC and of HTTP: there it is ours. Over HTTP the kits tell the
    // errors apart by this name alone, and an error without one loses its words on the way
    const isTheirs = isOfProtocol(this.code) && OF_PROTOCOL[this.code][0] > -32100
    return [
      { '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: this.code, domain: isTheirs ? 'a2a-protocol.org' : 'nexgile.agent-runtime', ...(about && { metadata: about }) },
      ...(violations && violations.length > 0 ? [{ '@type': 'type.googleapis.com/google.rpc.BadRequest', fieldViolations: violations.map(({ field, description }) => ({ field, description })) }] : []),
    ]
  }

  /** As JSON-RPC says it (9.5). */
  toRpc(id: RpcId | null): Response {
    const code = isOfProtocol(this.code) ? OF_PROTOCOL[this.code][0] : RPC_OF_HTTP
    const status = isOfProtocol(this.code) ? 200 : OF_HTTP[this.code][0]
    return Response.json({ jsonrpc: '2.0', id, error: { code, message: this.message, data: this.details() } }, { status, headers: this.more.headers })
  }

  /** As HTTP says it (11.6). */
  toHttp(): Response {
    const [code, status] = isOfProtocol(this.code) ? [OF_PROTOCOL[this.code][1], OF_PROTOCOL[this.code][2]] : OF_HTTP[this.code]
    return Response.json({ error: { code, status, message: this.message, details: this.details() } }, { status: code, headers: { 'content-type': MEDIA_TYPE, ...this.more.headers } })
  }
}

/** The type of a body over HTTP (14.1). */
export const MEDIA_TYPE = 'application/a2a+json'
/** What an answer is: one text, or for some methods also a line that stays open. */
export const ANSWER_TYPES: { one: string; line: readonly string[]; rpc: readonly string[] } = { one: MEDIA_TYPE, line: [MEDIA_TYPE, 'text/event-stream'], rpc: ['application/json', 'text/event-stream'] }

/** Refused, with each field that does not fit. */
export const invalid = (violations: readonly Violation[], words?: string): AskedError =>
  new AskedError('INVALID_PARAMS', words ?? `The request is wrong: ${violations.slice(0, 20).map(({ field, description }) => `${field} ${description}`).join('; ')}`, { violations: violations.slice(0, 20) })
export const noSuchTask = (id: string, words = 'There is no such task.'): AskedError => new AskedError('TASK_NOT_FOUND', words, { about: { taskId: id.slice(0, 200) } })

/** The version that somebody speaks: in a header, or in the address (3.6.1). Who names none speaks 0.3. */
export function assertVersion(request: Request): void {
  const said = request.headers.get('a2a-version') || new URL(request.url).searchParams.get('A2A-Version') || ''
  // only the first two numbers say how somebody speaks
  if (/^1\.0(\.\d+)?$/.test(said.trim())) return
  throw new AskedError('VERSION_NOT_SUPPORTED', said === '' ? `This address speaks version ${VERSION}. Without the header A2A-Version it would be version 0.3. Send "A2A-Version: ${VERSION}".` : `This address speaks version ${VERSION} and no other. The header A2A-Version names another one.`)
}
