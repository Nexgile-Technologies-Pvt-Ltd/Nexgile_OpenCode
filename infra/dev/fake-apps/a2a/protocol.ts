/**
 * A2A 1.0 as its document and its `a2a.proto` say it (BAS-3, #1982): the shapes, the errors of both bindings, and the canonical
 * form that a signature of a card covers. The agent of another company (`agent.ts`) reads with it what an app sends, and the
 * caller of another platform (`caller.ts`) reads with it what an app answers.
 */
import { isRecord } from '../core.ts'

export const SPEC = 'https://a2a-protocol.org/v1.0.1/specification/'

// ── States ──────────────────────────────────────────────────────────────────────────────────────────────────────────

export const STATES = ['TASK_STATE_SUBMITTED', 'TASK_STATE_WORKING', 'TASK_STATE_COMPLETED', 'TASK_STATE_FAILED', 'TASK_STATE_CANCELED', 'TASK_STATE_INPUT_REQUIRED', 'TASK_STATE_REJECTED', 'TASK_STATE_AUTH_REQUIRED'] as const
export type State = (typeof STATES)[number]
/** Nothing comes after it. */
export const isOver = (state: State): boolean => ['TASK_STATE_COMPLETED', 'TASK_STATE_FAILED', 'TASK_STATE_CANCELED', 'TASK_STATE_REJECTED'].includes(state)
/** It goes on only when somebody does something. */
export const isInterrupted = (state: State): boolean => state === 'TASK_STATE_INPUT_REQUIRED' || state === 'TASK_STATE_AUTH_REQUIRED'

// ── Shapes ──────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface Part { text?: string; raw?: string; url?: string; data?: unknown; filename?: string; mediaType?: string; metadata?: Record<string, unknown> }
export interface Message { messageId: string; contextId?: string; taskId?: string; role: 'ROLE_USER' | 'ROLE_AGENT'; parts: Part[]; metadata?: Record<string, unknown>; extensions?: string[]; referenceTaskIds?: string[] }
export interface Artifact { artifactId: string; name?: string; description?: string; parts: Part[]; metadata?: Record<string, unknown>; extensions?: string[] }
export interface Task { id: string; contextId: string; status: { state: State; message?: Message; timestamp: string }; artifacts?: Artifact[]; history?: Message[]; metadata?: Record<string, unknown> }
/** Where a task is told of when nobody holds a line open. */
export interface CallBack { tenant?: string; id: string; taskId: string; url: string; token?: string; authentication?: { scheme: string; credentials?: string } }
/** Exactly one of the four. */
export interface StreamResponse {
  task?: Task
  message?: Message
  statusUpdate?: { taskId: string; contextId: string; status: Task['status']; metadata?: Record<string, unknown> }
  artifactUpdate?: { taskId: string; contextId: string; artifact: Artifact; append?: boolean; lastChunk?: boolean; metadata?: Record<string, unknown> }
}

/**
 * The messages of `a2a.proto`, in the names of the JSON form. `!`: REQUIRED. `?`: `optional`, so a value that was set counts even
 * when it is the usual one. `[]`: a list. `{}`: a map with texts as keys.
 */
const SHAPES = {
  SendMessageRequest: { tenant: 'text', message: 'Message!', configuration: 'SendMessageConfiguration', metadata: 'struct' },
  SendMessageConfiguration: { acceptedOutputModes: 'text[]', taskPushNotificationConfig: 'TaskPushNotificationConfig', historyLength: 'int?', returnImmediately: 'bool' },
  Message: { messageId: 'text!', contextId: 'text', taskId: 'text', role: 'Role!', parts: 'Part[]!', metadata: 'struct', extensions: 'text[]', referenceTaskIds: 'text[]' },
  Part: { text: 'text', raw: 'bytes', url: 'text', data: 'any', metadata: 'struct', filename: 'text', mediaType: 'text' },
  Task: { id: 'text!', contextId: 'text', status: 'TaskStatus!', artifacts: 'Artifact[]', history: 'Message[]', metadata: 'struct' },
  TaskStatus: { state: 'TaskState!', message: 'Message', timestamp: 'time' },
  Artifact: { artifactId: 'text!', name: 'text', description: 'text', parts: 'Part[]!', metadata: 'struct', extensions: 'text[]' },
  TaskStatusUpdateEvent: { taskId: 'text!', contextId: 'text!', status: 'TaskStatus!', metadata: 'struct' },
  TaskArtifactUpdateEvent: { taskId: 'text!', contextId: 'text!', artifact: 'Artifact!', append: 'bool', lastChunk: 'bool', metadata: 'struct' },
  SendMessageResponse: { task: 'Task', message: 'Message' },
  StreamResponse: { task: 'Task', message: 'Message', statusUpdate: 'TaskStatusUpdateEvent', artifactUpdate: 'TaskArtifactUpdateEvent' },
  GetTaskRequest: { tenant: 'text', id: 'text!', historyLength: 'int?' },
  ListTasksRequest: { tenant: 'text', contextId: 'text', status: 'TaskState', pageSize: 'int?', pageToken: 'text', historyLength: 'int?', statusTimestampAfter: 'time', includeArtifacts: 'bool?' },
  ListTasksResponse: { tasks: 'Task[]', nextPageToken: 'text', pageSize: 'int', totalSize: 'int' },
  CancelTaskRequest: { tenant: 'text', id: 'text!', metadata: 'struct' },
  SubscribeToTaskRequest: { tenant: 'text', id: 'text!' },
  TaskPushNotificationConfig: { tenant: 'text', id: 'text', taskId: 'text', url: 'text!', token: 'text', authentication: 'AuthenticationInfo' },
  AuthenticationInfo: { scheme: 'text!', credentials: 'text' },
  GetTaskPushNotificationConfigRequest: { tenant: 'text', taskId: 'text!', id: 'text!' },
  DeleteTaskPushNotificationConfigRequest: { tenant: 'text', taskId: 'text!', id: 'text!' },
  ListTaskPushNotificationConfigsRequest: { tenant: 'text', taskId: 'text!', pageSize: 'int', pageToken: 'text' },
  ListTaskPushNotificationConfigsResponse: { configs: 'TaskPushNotificationConfig[]', nextPageToken: 'text' },
  GetExtendedAgentCardRequest: { tenant: 'text' },
  AgentCard: { name: 'text!', description: 'text!', supportedInterfaces: 'AgentInterface[]!', provider: 'AgentProvider', version: 'text!', documentationUrl: 'text?', capabilities: 'AgentCapabilities!', securitySchemes: 'SecurityScheme{}', securityRequirements: 'SecurityRequirement[]', defaultInputModes: 'text[]!', defaultOutputModes: 'text[]!', skills: 'AgentSkill[]!', signatures: 'AgentCardSignature[]', iconUrl: 'text?' },
  AgentInterface: { url: 'text!', protocolBinding: 'text!', tenant: 'text', protocolVersion: 'text!' },
  AgentProvider: { url: 'text!', organization: 'text!' },
  AgentCapabilities: { streaming: 'bool?', pushNotifications: 'bool?', extensions: 'AgentExtension[]', extendedAgentCard: 'bool?' },
  AgentExtension: { uri: 'text', description: 'text', required: 'bool', params: 'struct' },
  AgentSkill: { id: 'text!', name: 'text!', description: 'text!', tags: 'text[]!', examples: 'text[]', inputModes: 'text[]', outputModes: 'text[]', securityRequirements: 'SecurityRequirement[]' },
  AgentCardSignature: { protected: 'text!', signature: 'text!', header: 'struct' },
  SecurityRequirement: { schemes: 'StringList{}' },
  StringList: { list: 'text[]' },
  SecurityScheme: { apiKeySecurityScheme: 'APIKeySecurityScheme', httpAuthSecurityScheme: 'HTTPAuthSecurityScheme', oauth2SecurityScheme: 'OAuth2SecurityScheme', openIdConnectSecurityScheme: 'OpenIdConnectSecurityScheme', mtlsSecurityScheme: 'MutualTlsSecurityScheme' },
  APIKeySecurityScheme: { description: 'text', location: 'text!', name: 'text!' },
  HTTPAuthSecurityScheme: { description: 'text', scheme: 'text!', bearerFormat: 'text' },
  OAuth2SecurityScheme: { description: 'text', flows: 'OAuthFlows!', oauth2MetadataUrl: 'text' },
  OpenIdConnectSecurityScheme: { description: 'text', openIdConnectUrl: 'text!' },
  MutualTlsSecurityScheme: { description: 'text' },
  OAuthFlows: { authorizationCode: 'AuthorizationCodeOAuthFlow', clientCredentials: 'ClientCredentialsOAuthFlow', implicit: 'OldOAuthFlow', password: 'OldOAuthFlow', deviceCode: 'DeviceCodeOAuthFlow' },
  AuthorizationCodeOAuthFlow: { authorizationUrl: 'text!', tokenUrl: 'text!', refreshUrl: 'text', scopes: 'text{}!', pkceRequired: 'bool' },
  ClientCredentialsOAuthFlow: { tokenUrl: 'text!', refreshUrl: 'text', scopes: 'text{}!' },
  DeviceCodeOAuthFlow: { deviceAuthorizationUrl: 'text!', tokenUrl: 'text!', refreshUrl: 'text', scopes: 'text{}!' },
  OldOAuthFlow: { authorizationUrl: 'text', tokenUrl: 'text', refreshUrl: 'text', scopes: 'text{}' },
} as const satisfies Record<string, Record<string, string>>
export type Shape = keyof typeof SHAPES
/** Of these fields a message has exactly one. */
const ONE_OF: Partial<Record<Shape, readonly string[]>> = {
  Part: ['text', 'raw', 'url', 'data'],
  SendMessageResponse: ['task', 'message'],
  StreamResponse: ['task', 'message', 'statusUpdate', 'artifactUpdate'],
  SecurityScheme: Object.keys(SHAPES.SecurityScheme),
  OAuthFlows: Object.keys(SHAPES.OAuthFlows),
}

export interface Violation { field: string; description: string }

interface Kind { of: string; many: '' | '[]' | '{}'; required: boolean; optional: boolean }
const kindOf = (written: string): Kind => {
  const [, of, many, mark] = /^([A-Za-z0-9]+)(\[\]|\{\})?([!?])?$/.exec(written)!
  return { of: of!, many: (many ?? '') as Kind['many'], required: mark === '!', optional: mark === '?' }
}
export const TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,9})?Z$/
const isWhole = (value: unknown) => (typeof value === 'number' && Number.isInteger(value)) || (typeof value === 'string' && /^-?\d{1,10}$/.test(value))

function wrongValue(of: string, value: unknown): string | null {
  switch (of) {
    case 'text':
      return typeof value === 'string' ? null : 'is a text'
    case 'bool':
      return typeof value === 'boolean' ? null : 'is true or false'
    case 'int':
      return isWhole(value) ? null : 'is a whole number'
    case 'time':
      return typeof value === 'string' && TIME.test(value) && !Number.isNaN(Date.parse(value)) ? null : 'is a time in UTC such as 2027-01-15T10:00:00.000Z'
    case 'bytes':
      return typeof value === 'string' && /^[A-Za-z0-9+/_-]*={0,2}$/.test(value) ? null : 'is bytes in base64'
    case 'struct':
      return isRecord(value) ? null : 'is an object'
    case 'any':
      return null
    case 'TaskState':
      return STATES.includes(value as State) ? null : `is one of ${STATES.join(', ')}`
    case 'Role':
      return value === 'ROLE_USER' || value === 'ROLE_AGENT' ? null : 'is ROLE_USER or ROLE_AGENT'
    default:
      return null
  }
}

/** What does not fit the shape, each with the place of the field. A field that the shape does not know is no fault (5.7), `unknownIn` finds those. */
export function wrongIn(shape: Shape, value: unknown, at = ''): Violation[] {
  if (!isRecord(value)) return [{ field: at || shape, description: 'is an object' }]
  const found: Violation[] = []
  const place = (name: string) => (at ? `${at}.${name}` : name)
  for (const [name, written] of Object.entries(SHAPES[shape])) {
    const kind = kindOf(written)
    const given = value[name]
    // null is the same as a field that is not there (ProtoJSON), but a value of any kind may be null
    if (given === undefined || (given === null && kind.of !== 'any')) {
      if (kind.required) found.push({ field: place(name), description: 'is required' })
      continue
    }
    const one = (item: unknown, field: string) => {
      if (kind.of in SHAPES) return found.push(...wrongIn(kind.of as Shape, item, field))
      const wrong = wrongValue(kind.of, item)
      if (wrong) found.push({ field, description: wrong })
    }
    if (kind.many === '[]') {
      if (!Array.isArray(given)) found.push({ field: place(name), description: 'is a list' })
      else if (given.length === 0 && kind.required) found.push({ field: place(name), description: 'has at least one entry' })
      else given.forEach((item, i) => one(item, `${place(name)}[${i}]`))
    } else if (kind.many === '{}') {
      if (!isRecord(given)) found.push({ field: place(name), description: 'is an object' })
      else for (const [key, item] of Object.entries(given)) one(item, `${place(name)}.${key}`)
    } else if (kind.required && given === '') found.push({ field: place(name), description: 'is required' })
    else one(given, place(name))
  }
  const several = ONE_OF[shape]
  if (several) {
    const set = several.filter(name => value[name] !== undefined && (value[name] !== null || name === 'data'))
    if (set.length !== 1) found.push({ field: at || shape, description: `has exactly one of ${several.join(', ')}${set.length > 1 ? `, not ${set.join(' and ')}` : ''}` })
  }
  return found
}

/** The fields that the shape does not know: a reader passes over them, whoever writes them made a mistake. */
export function unknownIn(shape: Shape, value: unknown, at = ''): string[] {
  if (!isRecord(value)) return []
  const known: Record<string, string> = SHAPES[shape]
  return Object.entries(value).flatMap(([name, given]) => {
    const field = at ? `${at}.${name}` : name
    if (!Object.hasOwn(known, name)) return [field]
    const kind = kindOf(known[name]!)
    if (!(kind.of in SHAPES)) return []
    const items = kind.many === '[]' && Array.isArray(given) ? given.map((item, i) => [`${field}[${i}]`, item] as const) : kind.many === '{}' && isRecord(given) ? Object.entries(given).map(([key, item]) => [`${field}.${key}`, item] as const) : [[field, given] as const]
    return items.flatMap(([place, item]) => unknownIn(kind.of as Shape, item, place))
  })
}

// ── The canonical form of a card ────────────────────────────────────────────────────────────────────────────────────

/** RFC 8785: keys in the order of their UTF-16 units, numbers and texts as JavaScript writes them, no space between. */
export function inOrder(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(inOrder).join(',')}]`
  if (isRecord(value)) return `{${Object.keys(value).sort().filter(key => value[key] !== undefined).map(key => `${JSON.stringify(key)}:${inOrder(value[key])}`).join(',')}}`
  return JSON.stringify(value)
}

/** Without the values that are the usual ones, unless the field is required or `optional` (8.4.1). */
function withoutUsual(shape: Shape, value: Record<string, unknown>): Record<string, unknown> {
  const known: Record<string, string> = SHAPES[shape]
  return Object.fromEntries(Object.entries(value).flatMap(([name, given]) => {
    if (!Object.hasOwn(known, name)) return [[name, given]]
    const kind = kindOf(known[name]!)
    const deep = (item: unknown) => (kind.of in SHAPES && isRecord(item) ? withoutUsual(kind.of as Shape, item) : item)
    const kept = kind.many === '[]' && Array.isArray(given) ? given.map(deep) : kind.many === '{}' && isRecord(given) ? Object.fromEntries(Object.entries(given).map(([key, item]) => [key, deep(item)])) : deep(given)
    const usual = kept === null || kept === '' || kept === false || kept === 0 || (Array.isArray(kept) && kept.length === 0) || (kind.many === '{}' && isRecord(kept) && Object.keys(kept).length === 0)
    return usual && !kind.required && !kind.optional ? [] : [[name, kept]]
  }))
}
/** What a signature of a card covers, as the document of the protocol says it. */
export function canonicalCard(card: Record<string, unknown>): string {
  const { signatures: _, ...rest } = card
  return inOrder(withoutUsual('AgentCard', rest))
}
/**
 * What it covers in the two kits of the protocol for Python (1.4.1) and JavaScript (1.3.0): they take out every empty text, list and
 * object, required or not. The two forms differ for a card that has one, such as the empty list of rights of an access key.
 */
export function canonicalCardOfKits(card: Record<string, unknown>): string {
  const { signatures: _, ...rest } = card
  const clean = (value: unknown): unknown => {
    if (Array.isArray(value)) {
      const kept = value.map(clean).filter(item => item !== undefined)
      return kept.length > 0 ? kept : undefined
    }
    if (isRecord(value)) {
      const kept = Object.entries(value).map(([key, item]) => [key, clean(item)] as const).filter(([, item]) => item !== undefined)
      return kept.length > 0 ? Object.fromEntries(kept) : undefined
    }
    return value === '' || value === null ? undefined : value
  }
  return inOrder(clean(rest) ?? {})
}

// ── Errors ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The number in JSON-RPC, the status in HTTP, the name of the status, and the usual sentence (5.4 and 9.5). */
export const ERRORS = {
  TASK_NOT_FOUND: [-32001, 404, 'NOT_FOUND', 'Task not found'],
  TASK_NOT_CANCELABLE: [-32002, 400, 'FAILED_PRECONDITION', 'Task cannot be canceled'],
  PUSH_NOTIFICATION_NOT_SUPPORTED: [-32003, 400, 'FAILED_PRECONDITION', 'Push Notification is not supported'],
  UNSUPPORTED_OPERATION: [-32004, 400, 'FAILED_PRECONDITION', 'This operation is not supported'],
  CONTENT_TYPE_NOT_SUPPORTED: [-32005, 400, 'INVALID_ARGUMENT', 'Incompatible content types'],
  INVALID_AGENT_RESPONSE: [-32006, 500, 'INTERNAL', 'Invalid agent response'],
  EXTENDED_AGENT_CARD_NOT_CONFIGURED: [-32007, 400, 'FAILED_PRECONDITION', 'Extended Agent Card not configured'],
  EXTENSION_SUPPORT_REQUIRED: [-32008, 400, 'FAILED_PRECONDITION', 'Extension support required'],
  VERSION_NOT_SUPPORTED: [-32009, 400, 'FAILED_PRECONDITION', 'Version not supported'],
  PARSE: [-32700, 400, 'INVALID_ARGUMENT', 'Invalid JSON payload'],
  INVALID_REQUEST: [-32600, 400, 'INVALID_ARGUMENT', 'Request payload validation error'],
  METHOD_NOT_FOUND: [-32601, 404, 'NOT_FOUND', 'Method not found'],
  INVALID_PARAMS: [-32602, 400, 'INVALID_ARGUMENT', 'Invalid parameters'],
  INTERNAL: [-32603, 500, 'INTERNAL', 'Internal error'],
} as const
export type Reason = keyof typeof ERRORS
const OF_THE_PROTOCOL = (reason: Reason): boolean => ERRORS[reason][0] > -32100

export class A2aError extends Error {
  constructor(readonly reason: Reason, message: string = ERRORS[reason][3], readonly more: { metadata?: Record<string, string>; violations?: Violation[] } = {}) {
    super(message)
  }

  details(): Record<string, unknown>[] {
    return [
      ...(OF_THE_PROTOCOL(this.reason) ? [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: this.reason, domain: 'a2a-protocol.org', ...(this.more.metadata ? { metadata: this.more.metadata } : {}) }] : []),
      ...(this.more.violations ? [{ '@type': 'type.googleapis.com/google.rpc.BadRequest', fieldViolations: this.more.violations }] : []),
    ]
  }
  /** As JSON-RPC says it (9.5). */
  toRpc(): Record<string, unknown> {
    const details = this.details()
    return { code: ERRORS[this.reason][0], message: this.message, ...(details.length > 0 ? { data: details } : {}) }
  }
  /** As HTTP says it (11.6). */
  toHttp(): { status: number; body: Record<string, unknown> } {
    const [, code, status] = ERRORS[this.reason]
    return { status: code, body: { error: { code, status, message: this.message, details: this.details() } } }
  }
}
/** Refused with every field that does not fit. */
export const invalid = (...violations: Violation[]): A2aError => new A2aError('INVALID_PARAMS', undefined, { violations })

/** Without the fields that the shape does not know, and without those that are null. */
function knownOnly(shape: Shape, value: Record<string, unknown>): Record<string, unknown> {
  const known: Record<string, string> = SHAPES[shape]
  return Object.fromEntries(Object.entries(value).flatMap(([name, given]) => {
    if (!Object.hasOwn(known, name)) return []
    const kind = kindOf(known[name]!)
    if (given === null && kind.of !== 'any') return []
    const deep = (item: unknown) => (kind.of in SHAPES && isRecord(item) ? knownOnly(kind.of as Shape, item) : item)
    return [[name, kind.many === '[]' && Array.isArray(given) ? given.map(deep) : kind.many === '{}' && isRecord(given) ? Object.fromEntries(Object.entries(given).map(([key, item]) => [key, deep(item)])) : deep(given)]]
  }))
}
/** A request in the shape that it must have. What the shape does not know is passed over (5.7), and does not come back in an answer. */
export function readAs<T>(shape: Shape, value: unknown): T {
  const wrong = wrongIn(shape, value ?? {})
  if (wrong.length > 0) throw invalid(...wrong)
  return knownOnly(shape, (value ?? {}) as Record<string, unknown>) as T
}
