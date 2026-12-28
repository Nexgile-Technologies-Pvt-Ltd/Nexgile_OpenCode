/**
 * Version 0.3 of A2A (BAS-3, #1982), for agents that know only that: other names of methods, of states and of roles, a `kind` in
 * each object, and another card. Inside, everything has the form of version 1.0.
 */
import { isRecord } from '../core.ts'
import { invalid, type Artifact, type CallBack, type Message, type Part, type State, type StreamResponse, type Task, type Violation } from './protocol.ts'

export const OLD_SPEC = 'https://a2a-protocol.org/v0.3.0/specification/'

type Fields = Record<string, unknown>

const oldState = (state: State): string => state.replace('TASK_STATE_', '').toLowerCase().replaceAll('_', '-')

const oldPart = (part: Part): Fields => {
  const metadata = part.metadata ? { metadata: part.metadata } : {}
  const file = { ...(part.filename ? { name: part.filename } : {}), ...(part.mediaType ? { mimeType: part.mediaType } : {}) }
  if (part.raw !== undefined) return { kind: 'file', file: { ...file, bytes: part.raw }, ...metadata }
  if (part.url !== undefined) return { kind: 'file', file: { ...file, uri: part.url }, ...metadata }
  // Data was an object in 0.3, and is any value in 1.0
  if (part.data !== undefined) return { kind: 'data', data: isRecord(part.data) ? part.data : { value: part.data }, ...metadata }
  return { kind: 'text', text: part.text ?? '', ...metadata }
}
export const oldMessage = (message: Message): Fields => ({ kind: 'message', ...message, role: message.role === 'ROLE_USER' ? 'user' : 'agent', parts: message.parts.map(oldPart) })
const oldArtifact = (artifact: Artifact): Fields => ({ ...artifact, parts: artifact.parts.map(oldPart) })
const oldStatus = (status: Task['status']): Fields => ({ state: oldState(status.state), ...(status.message ? { message: oldMessage(status.message) } : {}), timestamp: status.timestamp })
export const oldTask = (task: Task): Fields => ({
  kind: 'task', id: task.id, contextId: task.contextId, status: oldStatus(task.status),
  ...(task.artifacts ? { artifacts: task.artifacts.map(oldArtifact) } : {}), ...(task.history ? { history: task.history.map(oldMessage) } : {}), ...(task.metadata ? { metadata: task.metadata } : {}),
})
/** `final`: the line is closed after it. */
export function oldEvent(event: StreamResponse, final: boolean): Fields {
  if (event.task) return oldTask(event.task)
  if (event.message) return oldMessage(event.message)
  if (event.statusUpdate) return { kind: 'status-update', taskId: event.statusUpdate.taskId, contextId: event.statusUpdate.contextId, status: oldStatus(event.statusUpdate.status), final }
  const { taskId, contextId, artifact, append, lastChunk } = event.artifactUpdate!
  return { kind: 'artifact-update', taskId, contextId, artifact: oldArtifact(artifact), ...(append === undefined ? {} : { append }), ...(lastChunk === undefined ? {} : { lastChunk }) }
}
export const oldCallBack = (config: CallBack): Fields => ({
  taskId: config.taskId,
  pushNotificationConfig: { id: config.id, url: config.url, ...(config.token ? { token: config.token } : {}), ...(config.authentication ? { authentication: { schemes: [config.authentication.scheme], ...(config.authentication.credentials ? { credentials: config.authentication.credentials } : {}) } } : {}) },
})

// ── What an app sends ───────────────────────────────────────────────────────────────────────────────────────────────

function partIn(value: unknown, at: string, wrong: Violation[]): Part {
  const no = (field: string, description: string): Part => {
    wrong.push({ field, description })
    return {}
  }
  if (!isRecord(value)) return no(at, 'is an object')
  const metadata = isRecord(value.metadata) ? { metadata: value.metadata } : {}
  switch (value.kind) {
    case 'text':
      return typeof value.text === 'string' ? { text: value.text, ...metadata } : no(`${at}.text`, 'is a text')
    case 'data':
      return isRecord(value.data) ? { data: value.data, ...metadata } : no(`${at}.data`, 'is an object')
    case 'file': {
      const file = value.file
      if (!isRecord(file)) return no(`${at}.file`, 'is an object')
      if ((typeof file.bytes === 'string') === (typeof file.uri === 'string')) return no(`${at}.file`, 'has exactly one of bytes, uri')
      return { ...(typeof file.bytes === 'string' ? { raw: file.bytes } : { url: file.uri as string }), ...(typeof file.name === 'string' ? { filename: file.name } : {}), ...(typeof file.mimeType === 'string' ? { mediaType: file.mimeType } : {}), ...metadata }
    }
    default:
      return no(`${at}.kind`, 'is one of text, file, data')
  }
}

function messageIn(value: unknown, wrong: Violation[]): unknown {
  if (!isRecord(value)) return value
  if (value.kind !== undefined && value.kind !== 'message') wrong.push({ field: 'message.kind', description: 'is message' })
  if (value.role !== 'user' && value.role !== 'agent') wrong.push({ field: 'message.role', description: 'is user or agent' })
  const { kind: _, ...rest } = value
  return { ...rest, role: value.role === 'agent' ? 'ROLE_AGENT' : 'ROLE_USER', parts: Array.isArray(value.parts) ? value.parts.map((part, i) => partIn(part, `message.parts[${i}]`, wrong)) : value.parts }
}
function callBackIn(value: unknown, field: string, wrong: Violation[]): unknown {
  if (!isRecord(value)) return value
  const { authentication, ...rest } = value
  if (authentication === undefined || authentication === null) return rest
  const schemes = isRecord(authentication) ? authentication.schemes : null
  if (!Array.isArray(schemes) || typeof schemes[0] !== 'string') {
    wrong.push({ field: `${field}.authentication.schemes`, description: 'is a list of texts with at least one entry' })
    return rest
  }
  return { ...rest, authentication: { scheme: schemes[0], ...(typeof (authentication as Fields).credentials === 'string' ? { credentials: (authentication as Fields).credentials } : {}) } }
}

/** The methods of 0.3 with the name that they have in 1.0. There is no method for a list of tasks over JSON-RPC. */
export const OLD_METHODS: Readonly<Record<string, string>> = {
  'message/send': 'SendMessage', 'message/stream': 'SendStreamingMessage', 'tasks/get': 'GetTask', 'tasks/cancel': 'CancelTask', 'tasks/resubscribe': 'SubscribeToTask',
  'tasks/pushNotificationConfig/set': 'CreateTaskPushNotificationConfig', 'tasks/pushNotificationConfig/get': 'GetTaskPushNotificationConfig', 'tasks/pushNotificationConfig/list': 'ListTaskPushNotificationConfigs', 'tasks/pushNotificationConfig/delete': 'DeleteTaskPushNotificationConfig',
  'agent/getAuthenticatedExtendedCard': 'GetExtendedAgentCard',
}

/** The parameters of a method of 0.3 in the form of 1.0. */
export function paramsOfOld(method: string, given: unknown): Fields {
  const params = isRecord(given) ? given : {}
  const wrong: Violation[] = []
  const done = (fields: Fields): Fields => {
    if (wrong.length > 0) throw invalid(...wrong)
    return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined))
  }
  switch (method) {
    case 'message/send':
    case 'message/stream': {
      const configuration = isRecord(params.configuration) ? params.configuration : undefined
      return done({
        message: messageIn(params.message, wrong), metadata: params.metadata,
        configuration: configuration && {
          acceptedOutputModes: configuration.acceptedOutputModes, historyLength: configuration.historyLength, taskPushNotificationConfig: callBackIn(configuration.pushNotificationConfig, 'configuration.pushNotificationConfig', wrong),
          // `blocking` in 0.3; without it the agent decides, and this one waits
          returnImmediately: configuration.blocking === undefined ? undefined : configuration.blocking === false,
        },
      })
    }
    case 'tasks/pushNotificationConfig/set': {
      const config = params.pushNotificationConfig
      if (!isRecord(config)) throw invalid({ field: 'pushNotificationConfig', description: 'is required' })
      return done({ ...(callBackIn(config, 'pushNotificationConfig', wrong) as Fields), taskId: params.taskId })
    }
    case 'tasks/pushNotificationConfig/get':
    case 'tasks/pushNotificationConfig/delete':
      return done({ taskId: params.id, id: params.pushNotificationConfigId })
    case 'tasks/pushNotificationConfig/list':
      return done({ taskId: params.id })
    default:
      return done({ ...params })
  }
}

// ── The card ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A card of 1.0 as version 0.3 writes it: one address, and other names for the sign-in. */
export function oldCard(card: Record<string, any>, url: string): Fields {
  const { supportedInterfaces: _, securitySchemes, securityRequirements, capabilities, signatures: _signatures, skills, ...rest } = card
  const requirement = (value: { schemes: Record<string, { list?: string[] }> }) => Object.fromEntries(Object.entries(value.schemes).map(([name, { list }]) => [name, list ?? []]))
  const scheme = (value: Record<string, any>): Fields => {
    if (value.oauth2SecurityScheme) return { type: 'oauth2', ...value.oauth2SecurityScheme }
    if (value.apiKeySecurityScheme) return { type: 'apiKey', in: value.apiKeySecurityScheme.location, name: value.apiKeySecurityScheme.name }
    return { type: 'http', scheme: value.httpAuthSecurityScheme.scheme }
  }
  return {
    protocolVersion: '0.3.0', ...rest, url, preferredTransport: 'JSONRPC', skills,
    capabilities: { streaming: capabilities.streaming, pushNotifications: capabilities.pushNotifications },
    ...(capabilities.extendedAgentCard ? { supportsAuthenticatedExtendedCard: true } : {}),
    ...(securitySchemes ? { securitySchemes: Object.fromEntries(Object.entries(securitySchemes as Record<string, any>).map(([name, value]) => [name, scheme(value)])) } : {}),
    ...(securityRequirements ? { security: securityRequirements.map(requirement) } : {}),
  }
}
