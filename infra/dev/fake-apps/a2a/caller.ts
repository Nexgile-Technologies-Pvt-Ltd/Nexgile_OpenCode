/**
 * The assistant of another platform, which asks agents over A2A 1.0 (BAS-3, #1982): it finds a card, signs in, hands over a task,
 * answers questions, follows by an open line or takes calls back. It says what in the answers does not fit the document, and
 * `caller_checks` goes through the rules one by one. It calls addresses of this machine only.
 */
import { request as httpRequest } from 'node:http'
import { appAddress, BadCommand, filesIn, isRecord, listIn, onlyFields, textIn, type Answer, type AppCall, type Around, type Command, type Input, type ShownMessage } from '../core.ts'
import { CARD_PATH, signedAs } from './card.ts'
import { ERRORS, isInterrupted, isOver, SPEC, unknownIn, wrongIn, type Part, type Reason, type Shape, type State, type StreamResponse, type Task } from './protocol.ts'
import { wordsOf } from './shipments.ts'

export const CALLER_HOST = 'assistant.platform.test'
const LONGEST_MS = 120_000
const MOST_KEPT = 500

// ── Calls ───────────────────────────────────────────────────────────────────────────────────────────────────────────

interface Reply { status: number; headers: Record<string, string>; text: string; json: unknown; events: unknown[] | null; problem: string | null }

/** Reads the `data` of events of a server (SSE), whatever pieces they arrive in. */
export function eventsIn(text: string): unknown[] {
  return text.replaceAll('\r\n', '\n').split('\n\n').flatMap((block) => {
    const data = block.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).replace(/^ /, '')).join('\n')
    if (data === '') return []
    try {
      return [JSON.parse(data) as unknown]
    } catch {
      return [data]
    }
  })
}

/** `until`: an open line is left when it says so. Without a proxy: it goes to this machine. */
function callOut(url: string, method: string, headers: Record<string, string>, body: string | undefined, timeoutMs: number, until?: (events: unknown[]) => boolean): Promise<Reply> {
  return new Promise((resolve) => {
    let given: Reply = { status: 0, headers: {}, text: '', json: undefined, events: null, problem: null }
    let ended = false
    const end = (problem: string | null) => {
      if (ended) return
      ended = true
      clearTimeout(timer)
      const isLine = (given.headers['content-type'] ?? '').startsWith('text/event-stream')
      let json: unknown
      if (!isLine) {
        try {
          json = JSON.parse(given.text)
        } catch {
          json = undefined
        }
      }
      resolve({ ...given, json, events: isLine ? eventsIn(given.text) : null, problem })
    }
    const request = httpRequest(url, { method, agent: false, headers: { ...headers, connection: 'close', ...(body === undefined ? {} : { 'content-length': String(Buffer.byteLength(body)) }) } }, (answer) => {
      given = { ...given, status: answer.statusCode ?? 0, headers: Object.fromEntries(Object.entries(answer.headers).map(([key, value]) => [key, Array.isArray(value) ? value.join(', ') : (value ?? '')])) }
      const isLine = (given.headers['content-type'] ?? '').startsWith('text/event-stream')
      const parts: Buffer[] = []
      answer.on('data', (part: Buffer) => {
        parts.push(part)
        if (!isLine || !until) return
        given.text = Buffer.concat(parts).toString('utf8')
        if (until(eventsIn(given.text))) {
          end(null)
          request.destroy()
        }
      })
      answer.on('error', () => end('the line was cut'))
      answer.on('aborted', () => end('the line was cut'))
      answer.on('end', () => {
        given.text = Buffer.concat(parts).toString('utf8')
        end(null)
      })
    })
    const timer = setTimeout(() => {
      end(given.status === 0 ? 'no answer in time' : 'the line was still open')
      request.destroy()
    }, timeoutMs)
    request.on('error', () => end(given.status === 0 ? 'no connection' : 'the line was cut'))
    request.end(body)
  })
}

// ── Sign-in and cards ───────────────────────────────────────────────────────────────────────────────────────────────

/** `token`: as it is. `key`: where the card wants it. `client_id` with `client_secret`: a token from the address that the card names. */
type SignIn = { token: string } | { key: string } | { client_id: string; client_secret: string; scope: string } | null

interface Way { url: string; binding: 'JSONRPC' | 'HTTP+JSON'; tenant?: string }
interface CardRead { address: string; card: Record<string, any>; signature: 'none' | 'document' | 'kits' | 'wrong'; ways: Way[]; problems: Problem[]; etag: string | null }

export interface Problem { what: string; document: string }
const problem = (what: string, place: string): Problem => ({ what, document: `${SPEC}#${place}` })

interface Talk {
  id: string
  card: CardRead
  way: Way
  signIn: SignIn
  token: string | null
  context: string | null
  task: string | null
  states: string[]
  said: { at: string; from: string; text: string }[]
  problems: Problem[]
}
interface CallBackSeen { talk: string; at: string; state: string | null; artifact: boolean; signed: boolean; task: string | null }

interface Asked { method: 'SendMessage' | 'SendStreamingMessage' | 'GetTask' | 'ListTasks' | 'CancelTask' | 'SubscribeToTask' | 'CreateTaskPushNotificationConfig' | 'GetTaskPushNotificationConfig' | 'ListTaskPushNotificationConfigs' | 'DeleteTaskPushNotificationConfig' | 'GetExtendedAgentCard'; params: Record<string, any> }
/** What an operation gave: a value, an error with the name of the protocol, or events. */
interface Outcome { status: number; value?: any; events?: StreamResponse[]; error?: { reason: Reason | null; code: number | null; message: string; data: unknown }; problem: string | null; problems: Problem[]; reply: Reply }

const RESULT: Record<Asked['method'], Shape | null> = {
  SendMessage: 'SendMessageResponse', SendStreamingMessage: 'StreamResponse', GetTask: 'Task', ListTasks: 'ListTasksResponse', CancelTask: 'Task', SubscribeToTask: 'StreamResponse', CreateTaskPushNotificationConfig: 'TaskPushNotificationConfig',
  GetTaskPushNotificationConfig: 'TaskPushNotificationConfig', ListTaskPushNotificationConfigs: 'ListTaskPushNotificationConfigsResponse', DeleteTaskPushNotificationConfig: null, GetExtendedAgentCard: 'AgentCard',
}

function restOf({ method, params }: Asked): { verb: string; path: string; body?: Record<string, unknown> } {
  const id = (name: string) => encodeURIComponent(String(params[name] ?? ''))
  const query = (names: string[]) => {
    const fields = new URLSearchParams(names.flatMap((name): [string, string][] => (params[name] === undefined ? [] : [[name, String(params[name])]])))
    return fields.size > 0 ? `?${fields}` : ''
  }
  switch (method) {
    case 'SendMessage':
      return { verb: 'POST', path: '/message:send', body: params }
    case 'SendStreamingMessage':
      return { verb: 'POST', path: '/message:stream', body: params }
    case 'GetTask':
      return { verb: 'GET', path: `/tasks/${id('id')}${query(['historyLength'])}` }
    case 'ListTasks':
      return { verb: 'GET', path: `/tasks${query(['contextId', 'status', 'pageSize', 'pageToken', 'historyLength', 'statusTimestampAfter', 'includeArtifacts'])}` }
    case 'CancelTask':
      return { verb: 'POST', path: `/tasks/${id('id')}:cancel`, body: {} }
    case 'SubscribeToTask':
      return { verb: 'GET', path: `/tasks/${id('id')}:subscribe` }
    case 'CreateTaskPushNotificationConfig':
      return { verb: 'POST', path: `/tasks/${id('taskId')}/pushNotificationConfigs`, body: params }
    case 'GetTaskPushNotificationConfig':
      return { verb: 'GET', path: `/tasks/${id('taskId')}/pushNotificationConfigs/${id('id')}` }
    case 'ListTaskPushNotificationConfigs':
      return { verb: 'GET', path: `/tasks/${id('taskId')}/pushNotificationConfigs` }
    case 'DeleteTaskPushNotificationConfig':
      return { verb: 'DELETE', path: `/tasks/${id('taskId')}/pushNotificationConfigs/${id('id')}` }
    case 'GetExtendedAgentCard':
      return { verb: 'GET', path: '/extendedAgentCard' }
  }
}

/** The name of the error, from the details where the binding has them, else from the number. */
function errorIn(reply: Reply, binding: Way['binding']): NonNullable<Outcome['error']> | null {
  const error = isRecord(reply.json) ? reply.json.error : undefined
  if (!isRecord(error)) return reply.status >= 200 && reply.status < 300 ? null : { reason: null, code: null, message: `HTTP ${reply.status}`, data: undefined }
  const details = binding === 'JSONRPC' ? error.data : error.details
  const info = Array.isArray(details) ? details.find((detail: unknown) => isRecord(detail) && detail['@type'] === 'type.googleapis.com/google.rpc.ErrorInfo') : undefined
  const names = Object.keys(ERRORS) as Reason[]
  const byNumber = names.find(name => ERRORS[name][0] === error.code) ?? null
  const byName = isRecord(info) ? (names.find(name => name === info.reason) ?? null) : null
  const invalid = Array.isArray(details) && details.some((detail: unknown) => isRecord(detail) && detail['@type'] === 'type.googleapis.com/google.rpc.BadRequest')
  return { reason: binding === 'JSONRPC' ? byNumber : (byName ?? (invalid ? 'INVALID_PARAMS' : null)), code: typeof error.code === 'number' ? error.code : null, message: typeof error.message === 'string' ? error.message : '', data: details }
}

/** The rules of a line (3.1.2, 3.5.2 and 11.7): one message, or the task first and then what changes, until it is over. */
function wrongInLine(events: readonly StreamResponse[], whole: boolean): Problem[] {
  const first = events[0]
  if (!first) return [problem('The line closed without an event', '312-send-streaming-message')]
  if (first.message) return events.length > 1 ? [problem('After a message nothing comes: the line held more', '312-send-streaming-message')] : []
  const found: Problem[] = []
  if (!first.task) found.push(problem('The first event of a line is the task', '312-send-streaming-message'))
  const id = first.task?.id
  let state: State | undefined = first.task?.status?.state
  for (const event of events.slice(1)) {
    if (state && isOver(state)) {
      found.push(problem(`Something came after ${state}`, '312-send-streaming-message'))
      break
    }
    const of = event.statusUpdate?.taskId ?? event.artifactUpdate?.taskId ?? event.task?.id
    if (id !== undefined && of !== undefined && of !== id) found.push(problem('An event belongs to another task', '421-taskstatusupdateevent'))
    state = event.statusUpdate?.status?.state ?? event.task?.status?.state ?? state
  }
  if (whole && state && !isOver(state) && !isInterrupted(state)) found.push(problem(`The line closed in ${state}: it stays open until the task is over or waits for somebody`, '117-streaming'))
  return found
}

export interface Caller {
  handle(call: AppCall): Answer
  state(): unknown
  signIns(): unknown
  messages(): ShownMessage[]
  readonly commands: Readonly<Record<string, Command>>
  reset(): void
}

export function createCaller(around: Around): Caller {
  let talks = new Map<string, Talk>()
  let callBacks: CallBackSeen[] = []
  /** What a call back has to carry, by the talk. */
  let expected = new Map<string, { token: string; credentials: string }>()
  let checks: unknown[] = []

  const near = (address: string, what: string): string => appAddress(address, what)

  /** A call with a line in the log, and with the faults that were ordered for messages of this service. */
  async function call(kind: string, url: string, method: string, headers: Record<string, string>, body?: string, timeoutMs = 30_000, until?: (events: unknown[]) => boolean): Promise<Reply> {
    let reply: Reply | null = null
    await around.send({
      service: 'a2a', kind: `caller/${kind}`, url, body: body ?? '', headers: () => headers, timeoutMs,
      async over() {
        const given = await callOut(near(url, 'the address in the card'), method, headers, body, timeoutMs, until)
        reply ??= given
        return { status: given.status, headers: given.headers, body: '', problem: given.status === 0 ? 'no_connection' : null }
      },
    })
    return reply!
  }

  // ── The card ──────────────────────────────────────────────────────────────────────────────────────────────────────

  async function readCard(address: string, headers: Record<string, string> = {}): Promise<CardRead> {
    const url = near(address, 'card')
    const reply = await call('card', url, 'GET', { accept: 'application/json', 'a2a-version': '1.0', ...headers })
    if (reply.status !== 200 || !isRecord(reply.json)) throw new BadCommand(`${url} gave no card: ${reply.problem ?? `HTTP ${reply.status}`}`)
    const card = reply.json as Record<string, any>
    const problems = wrongIn('AgentCard', card).map(({ field, description }) => problem(`Card: ${field} ${description}`, '441-agentcard'))
    for (const field of unknownIn('AgentCard', card)) problems.push(problem(`Card: ${field} is no field of version 1.0`, '441-agentcard'))
    const type = (reply.headers['content-type'] ?? '').split(';')[0]
    if (type !== 'application/json' && type !== 'application/a2a+json') problems.push(problem(`The card came as ${type || 'nothing'}, not as JSON`, '82-discovery-mechanisms'))
    if (!/max-age=\d+/.test(reply.headers['cache-control'] ?? '')) problems.push(problem('The card has no Cache-Control with max-age', '861-server-requirements'))
    if (!reply.headers.etag) problems.push(problem('The card has no ETag', '861-server-requirements'))
    let signature: CardRead['signature'] = 'none'
    if (Array.isArray(card.signatures) && card.signatures.length > 0) {
      signature = 'wrong'
      for (const one of card.signatures as unknown[]) {
        const head = isRecord(one) && typeof one.protected === 'string' ? headOf(one.protected) : null
        if (head === null || typeof head.jku !== 'string') continue
        // A key from another host proves nothing about this one
        if (!URL.canParse(head.jku) || new URL(head.jku).origin !== new URL(url).origin) {
          problems.push(problem('The keys of the signature lie on another host than the card', '843-signature-verification'))
          continue
        }
        if (head.typ !== 'JOSE') problems.push(problem('The header of the signature has no typ JOSE', '842-signature-format'))
        const keys = await call('keys', head.jku, 'GET', { accept: 'application/json' })
        const as = signedAs(card, one, keys.json)
        if (as !== null) signature = as
      }
      if (signature === 'wrong') problems.push(problem('No signature of the card is right', '843-signature-verification'))
    }
    const ways = (Array.isArray(card.supportedInterfaces) ? (card.supportedInterfaces as unknown[]) : []).flatMap((entry): Way[] => (isRecord(entry) && typeof entry.url === 'string' && entry.protocolVersion === '1.0' && (entry.protocolBinding === 'JSONRPC' || entry.protocolBinding === 'HTTP+JSON') ? [{ url: entry.url.replace(/\/$/, ''), binding: entry.protocolBinding, ...(typeof entry.tenant === 'string' && entry.tenant !== '' ? { tenant: entry.tenant } : {}) }] : []))
    for (const way of ways) if (!URL.canParse(way.url) || new URL(way.url).origin !== new URL(url).origin) problems.push(problem(`${way.url} is on another host than the card`, '446-agentinterface'))
    return { address: url, card, signature, ways, problems, etag: reply.headers.etag ?? null }
  }
  const headOf = (text: string): Record<string, unknown> | null => {
    try {
      const head: unknown = JSON.parse(Buffer.from(text, 'base64url').toString('utf8'))
      return isRecord(head) ? head : null
    } catch {
      return null
    }
  }

  function signInIn(value: unknown, field = 'sign_in'): SignIn {
    if (value === undefined || value === null) return null
    if (!isRecord(value)) throw new BadCommand(`${field} is { token }, { key } or { client_id, client_secret, scope? }`)
    if (value.token !== undefined) return onlyFields(value, 'token'), { token: textIn(value, 'token') }
    if (value.key !== undefined) return onlyFields(value, 'key'), { key: textIn(value, 'key') }
    onlyFields(value, 'client_id', 'client_secret', 'scope')
    return { client_id: textIn(value, 'client_id'), client_secret: textIn(value, 'client_secret'), scope: textIn(value, 'scope', '') }
  }

  const schemesOf = (card: CardRead): Record<string, any>[] => (isRecord(card.card.securitySchemes) ? (Object.values(card.card.securitySchemes) as Record<string, any>[]) : [])

  async function headersFor(talk: Pick<Talk, 'card' | 'signIn' | 'token'>): Promise<Record<string, string>> {
    const { signIn, card } = talk
    if (signIn === null) return {}
    if ('token' in signIn) return { authorization: `Bearer ${signIn.token}` }
    if ('key' in signIn) {
      const scheme = schemesOf(card).find(entry => entry.apiKeySecurityScheme)?.apiKeySecurityScheme
      if (!scheme) throw new BadCommand('the card names no sign-in with a key: use { token }')
      if (scheme.location !== 'header') throw new BadCommand(`the card wants the key as ${String(scheme.location)}: this caller sends it in a header only`)
      return { [String(scheme.name).toLowerCase()]: signIn.key }
    }
    if (talk.token === null) {
      const flow = schemesOf(card).map(entry => entry.oauth2SecurityScheme?.flows?.clientCredentials).find(Boolean)
      if (!flow) throw new BadCommand('the card names no OAuth sign-in of a program (clientCredentials)')
      const scope = signIn.scope || Object.keys(flow.scopes ?? {}).join(' ')
      const reply = await call('token', String(flow.tokenUrl), 'POST', { 'content-type': 'application/x-www-form-urlencoded', authorization: `Basic ${Buffer.from(`${encodeURIComponent(signIn.client_id)}:${encodeURIComponent(signIn.client_secret)}`).toString('base64')}` }, new URLSearchParams({ grant_type: 'client_credentials', ...(scope ? { scope } : {}) }).toString())
      const token = isRecord(reply.json) ? reply.json.access_token : undefined
      if (typeof token !== 'string') throw new BadCommand(`${String(flow.tokenUrl)} gave no token: ${reply.problem ?? `HTTP ${reply.status} ${reply.text.slice(0, 200)}`}`)
      talk.token = token
    }
    return { authorization: `Bearer ${talk.token}` }
  }

  // ── Operations ────────────────────────────────────────────────────────────────────────────────────────────────────

  interface More { version?: string | null; headers?: Record<string, string>; timeoutMs?: number; until?: (events: StreamResponse[]) => boolean; raw?: string; contentType?: string }

  async function operate(talk: Pick<Talk, 'card' | 'signIn' | 'token' | 'way'>, asked: Asked, more: More = {}): Promise<Outcome> {
    const { way } = talk
    const params = { ...(way.tenant === undefined ? {} : { tenant: way.tenant }), ...asked.params }
    const version = more.version === undefined ? '1.0' : more.version
    const extensions = (Array.isArray(talk.card.card.capabilities?.extensions) ? (talk.card.card.capabilities.extensions as unknown[]) : []).flatMap(extension => (isRecord(extension) && extension.required === true ? [String(extension.uri)] : []))
    const headers: Record<string, string> = { ...(version === null ? {} : { 'a2a-version': version }), ...(extensions.length > 0 ? { 'a2a-extensions': extensions.join(', ') } : {}), ...(await headersFor(talk)), ...more.headers }
    const isLine = asked.method === 'SendStreamingMessage' || asked.method === 'SubscribeToTask'
    const id = `call-${around.next()}`
    const unwrap = (event: unknown): any => (way.binding === 'JSONRPC' && isRecord(event) && 'result' in event ? event.result : event)
    const until = more.until && ((events: unknown[]) => more.until!(events.map(unwrap)))
    let reply: Reply
    if (way.binding === 'JSONRPC') reply = await call(asked.method, way.url, 'POST', { 'content-type': more.contentType ?? 'application/json', accept: isLine ? 'text/event-stream' : 'application/json', ...headers }, more.raw ?? JSON.stringify({ jsonrpc: '2.0', id, method: asked.method, params }), more.timeoutMs, until)
    else {
      const { verb, path, body } = restOf({ method: asked.method, params })
      const text = more.raw ?? (body === undefined ? undefined : JSON.stringify(body))
      reply = await call(asked.method, `${way.url}${way.tenant === undefined ? '' : `/${encodeURIComponent(way.tenant)}`}${path}`, verb, { ...(text === undefined ? {} : { 'content-type': more.contentType ?? 'application/a2a+json' }), accept: isLine ? 'text/event-stream' : 'application/a2a+json', ...headers }, text, more.timeoutMs, until)
    }

    const problems: Problem[] = []
    const shape = RESULT[asked.method]
    const fits = (value: unknown, where: string) => {
      if (shape === null) return
      for (const { field, description } of wrongIn(shape, value)) problems.push(problem(`${where}: ${field} ${description}`, '4-protocol-data-model'))
      for (const field of unknownIn(shape, value)) problems.push(problem(`${where}: ${field} is no field of version 1.0`, '55-json-field-naming-convention'))
    }
    if (reply.status === 0) return { status: 0, problem: reply.problem, problems, reply }
    if (reply.events) {
      const events = reply.events.map((event) => {
        if (way.binding === 'JSONRPC' && (!isRecord(event) || event.jsonrpc !== '2.0' || event.id !== id)) problems.push(problem('An event on a line of JSON-RPC is an answer with jsonrpc and the id of the request', '942-sendstreamingmessage'))
        return unwrap(event) as StreamResponse
      })
      events.forEach((event, i) => fits(event, `Event ${i + 1}`))
      problems.push(...wrongInLine(events, reply.problem === null && !more.until))
      return { status: reply.status, events, problem: reply.problem, problems, reply }
    }
    const error = errorIn(reply, way.binding)
    if (error) {
      if (way.binding === 'JSONRPC' && isRecord(reply.json) && isRecord(reply.json.error) && error.reason === null) problems.push(problem(`${String(error.code)} is no error of the protocol`, '95-error-handling'))
      if (way.binding === 'HTTP+JSON' && isRecord(reply.json) && isRecord(reply.json.error) && error.code !== reply.status) problems.push(problem(`error.code is ${String(error.code)} and the status is ${reply.status}`, '116-error-handling'))
      return { status: reply.status, error, problem: reply.problem, problems, reply }
    }
    const value = way.binding === 'JSONRPC' ? (isRecord(reply.json) ? reply.json.result : undefined) : reply.json
    if (way.binding === 'JSONRPC' && (!isRecord(reply.json) || reply.json.jsonrpc !== '2.0' || reply.json.id !== id)) problems.push(problem('The answer has jsonrpc 2.0 and the id of the request', '91-protocol-requirements'))
    if (isLine) problems.push(problem('The answer is a line of events (text/event-stream)', '312-send-streaming-message'))
    else fits(value, asked.method)
    return { status: reply.status, value, problem: reply.problem, problems, reply }
  }

  function wayOf(card: CardRead, binding: unknown): Way {
    const way = card.ways.find(entry => binding === undefined || entry.binding === binding)
    if (!way) throw new BadCommand(`the card has no address for ${binding === undefined ? 'JSONRPC or HTTP+JSON' : String(binding)} in version 1.0`)
    return way
  }
  const talkOf = (value: unknown): Talk => {
    const talk = value === undefined ? [...talks.values()].at(-1) : talks.get(String(value))
    if (!talk) throw new BadCommand(value === undefined ? 'the caller has not asked anybody yet: caller_asks' : `there is no talk ${JSON.stringify(String(value).slice(0, 60))}`)
    return talk
  }
  const say = (talk: Talk, from: string, text: string) => {
    if (text !== '') talk.said.push({ at: around.now().toISOString(), from, text })
  }

  /** Keeps what the answers say of the talk: its task, its context, its states. */
  function keep(talk: Talk, outcome: Outcome): void {
    const see = (task: Pick<Task, 'id' | 'contextId' | 'status'> | undefined) => {
      if (!task?.status) return
      talk.task = task.id
      if (talk.context !== null && task.contextId !== talk.context) talk.problems.push(problem('The task lies in another context than the message', '341-context-identifier-semantics'))
      talk.context = task.contextId
      seeStatus(task.status)
    }
    const seeStatus = (status: Task['status']) => {
      if (talk.states.at(-1) !== status.state) talk.states.push(status.state)
      if (status.message) say(talk, name(talk), wordsOf(status.message))
    }
    talk.problems.push(...outcome.problems)
    if (outcome.error) say(talk, name(talk), `(${outcome.error.reason ?? 'refused'}: ${outcome.error.message})`)
    if (outcome.value?.message) {
      talk.context ??= outcome.value.message.contextId ?? null
      say(talk, name(talk), wordsOf(outcome.value.message))
    }
    see(outcome.value?.task ?? (outcome.value?.status ? outcome.value : undefined))
    for (const event of outcome.events ?? []) {
      see(event.task)
      if (event.message) say(talk, name(talk), wordsOf(event.message))
      if (event.statusUpdate) seeStatus(event.statusUpdate.status)
    }
    if (talk.problems.length > MOST_KEPT) talk.problems.length = MOST_KEPT
  }
  const name = (talk: Talk): string => String(talk.card.card.name ?? 'the agent')

  const shownOutcome = (talk: Talk, outcome: Outcome) => ({
    talk: talk.id, way: talk.way.binding, http: outcome.status, task: outcome.value?.task ?? (outcome.value?.status ? outcome.value : undefined), message: outcome.value?.message, events: outcome.events, state: talk.states.at(-1) ?? null,
    ...(outcome.error ? { error: outcome.error } : {}), ...(outcome.problem ? { cut: outcome.problem } : {}), problems: outcome.problems,
  })
  const waitIn = (input: Input): number => {
    const ms = input.timeout_ms ?? 30_000
    if (typeof ms !== 'number' || !Number.isInteger(ms) || ms < 1 || ms > LONGEST_MS) throw new BadCommand(`timeout_ms is a whole number from 1 to ${LONGEST_MS}`)
    return ms
  }
  const partsIn = (input: Input): Part[] => {
    const parts: Part[] = [
      ...(input.text === undefined ? [] : [{ text: textIn(input, 'text') }]),
      ...(input.data === undefined ? [] : [{ data: input.data, mediaType: 'application/json' }]),
      ...filesIn(input).map(file => ({ raw: Buffer.from(file.bytes).toString('base64'), filename: file.name, mediaType: file.type })),
    ]
    if (parts.length === 0) throw new BadCommand('a message has a text, data or files')
    return parts
  }

  async function openTalk(input: Input): Promise<Talk> {
    const card = await readCard(textIn(input, 'card'))
    const talk: Talk = { id: crypto.randomUUID(), card, way: wayOf(card, input.binding), signIn: signInIn(input.sign_in), token: null, context: null, task: null, states: [], said: [], problems: [...card.problems] }
    talks.set(talk.id, talk)
    return talk
  }

  // ── The rules, one by one ─────────────────────────────────────────────────────────────────────────────────────────

  async function checkAll(input: Input): Promise<unknown> {
    onlyFields(input, 'card', 'sign_in', 'other_sign_in', 'finishes', 'leave_out', 'timeout_ms')
    const finishes = isRecord(input.finishes) ? input.finishes : undefined
    if (!finishes) throw new BadCommand('finishes is { text } or { data }: a message whose task ends without a question')
    onlyFields(finishes, 'text', 'data', 'files')
    const parts = partsIn(finishes)
    const leftOut = input.leave_out === undefined ? [] : listIn(input, 'leave_out')
    const timeoutMs = waitIn(input)
    const card = await readCard(textIn(input, 'card'))
    const signIn = signInIn(input.sign_in)
    const other = signInIn(input.other_sign_in, 'other_sign_in')
    const results: { rule: string; way: string; ok: boolean | null; why?: string; document: string }[] = []
    const rule = async (name: string, way: string, place: string, run: () => Promise<string | null | undefined>) => {
      if (leftOut.includes(name)) return void results.push({ rule: name, way, ok: null, why: 'left out', document: `${SPEC}#${place}` })
      let why: string | null | undefined
      try {
        why = await run()
      } catch (error) {
        why = error instanceof Error ? error.message : String(error)
      }
      results.push({ rule: name, way, ok: !why, ...(why ? { why } : {}), document: `${SPEC}#${place}` })
    }
    const message = (more: Record<string, unknown> = {}) => ({ messageId: crypto.randomUUID(), role: 'ROLE_USER', parts, ...more })
    const wanted = (outcome: Outcome, ...reasons: Reason[]): string | null => {
      if (outcome.problem) return outcome.problem
      if (!outcome.error) return `it answered as if all were well, not with ${reasons.join(' or ')}`
      if (outcome.error.reason === null || !reasons.includes(outcome.error.reason)) return `it answered ${outcome.error.reason ?? outcome.error.message}, not ${reasons.join(' or ')}`
      return outcome.problems[0]?.what ?? null
    }
    const well = (outcome: Outcome): string | null => outcome.problem ?? (outcome.error ? `it refused: ${outcome.error.reason ?? ''} ${outcome.error.message}` : (outcome.problems[0]?.what ?? null))

    await rule('card_shape', 'card', '441-agentcard', () => Promise.resolve(card.problems.filter(found => found.what.startsWith('Card:')).map(found => found.what).join('; ') || null))
    await rule('card_headers', 'card', '861-server-requirements', () => Promise.resolve(card.problems.filter(found => /ETag|Cache-Control|came as/.test(found.what)).map(found => found.what).join('; ') || null))
    await rule('card_unchanged', 'card', '862-client-requirements', async () => {
      const reply = await call('card', card.address, 'GET', { 'if-none-match': card.etag ?? '"none"' })
      return reply.status === 304 ? null : `with If-None-Match it answered ${reply.status}, not 304`
    })
    await rule('card_signature', 'card', '84-agent-card-signing', () => Promise.resolve(card.signature === 'document' ? null : card.signature === 'none' ? 'the card has no signature' : card.signature === 'kits' ? 'the signature covers the form of the kits, not the one of the document' : 'no signature is right'))
    await rule('card_address', 'card', '446-agentinterface', () => Promise.resolve(card.problems.find(found => found.what.includes('is on another host'))?.what ?? (card.ways.length === 0 ? 'the card has no address for JSONRPC or HTTP+JSON in version 1.0' : null)))

    const capable = isRecord(card.card.capabilities) ? card.card.capabilities : {}
    for (const way of card.ways) {
      const by = way.binding
      const talk = { card, way, signIn, token: null as string | null }
      const ask = (method: Asked['method'], params: Record<string, any>, more: More = {}) => operate(talk, { method, params }, { timeoutMs, ...more })
      const nobody = crypto.randomUUID()
      if (signIn !== null) {
        await rule('without_sign_in', by, '74-server-authentication-responsibilities', async () => {
          const { reply } = await operate({ ...talk, signIn: null }, { method: 'SendMessage', params: { message: message() } }, { timeoutMs })
          return reply.status !== 401 ? `without a sign-in it answered ${reply.status}, not 401` : reply.headers['www-authenticate'] ? null : 'the refusal has no WWW-Authenticate'
        })
        await rule('wrong_sign_in', by, '74-server-authentication-responsibilities', async () => {
          const headers = Object.fromEntries(Object.keys(await headersFor(talk)).map(key => [key, key === 'authorization' ? 'Bearer made-up-wrong' : 'made-up-wrong']))
          const { reply } = await operate({ ...talk, signIn: null }, { method: 'SendMessage', params: { message: message() } }, { timeoutMs, headers })
          return reply.status === 401 ? null : `with a wrong sign-in it answered ${reply.status}, not 401`
        })
      }
      const speaksOld = (card.card.supportedInterfaces as unknown[]).some(entry => isRecord(entry) && String(entry.url).replace(/\/$/, '') === way.url && entry.protocolVersion === '0.3')
      if (!speaksOld) await rule('without_version', by, '362-server-responsibilities', async () => wanted(await ask('GetTask', { id: nobody }, { version: null }), 'VERSION_NOT_SUPPORTED'))
      await rule('unknown_version', by, '362-server-responsibilities', async () => wanted(await ask('GetTask', { id: nobody }, { version: '99.0' }), 'VERSION_NOT_SUPPORTED'))
      if (Array.isArray(capable.extensions) && capable.extensions.some((extension: unknown) => isRecord(extension) && extension.required === true)) await rule('without_extension', by, '334-capability-validation', async () => wanted(await ask('SendMessage', { message: message() }, { headers: { 'a2a-extensions': '' } }), 'EXTENSION_SUPPORT_REQUIRED'))
      if (by === 'JSONRPC') {
        await rule('unknown_method', by, '95-error-handling', async () => wanted(await ask('GetTask', {}, { raw: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'DoWhatever', params: {} }) }), 'METHOD_NOT_FOUND'))
        await rule('no_request', by, '95-error-handling', async () => wanted(await ask('GetTask', {}, { raw: JSON.stringify({ hello: 'world' }) }), 'INVALID_REQUEST'))
        await rule('broken_json', by, '95-error-handling', async () => wanted(await ask('GetTask', {}, { raw: '{"jsonrpc": "2.0", ' }), 'PARSE'))
      } else await rule('broken_json', by, '116-error-handling', async () => {
        const { status } = await ask('SendMessage', {}, { raw: '{"message": ' })
        return status === 400 ? null : `broken JSON gave ${status}, not 400`
      })
      await rule('without_parts', by, '57-field-presence-and-optionality', async () => {
        const outcome = await ask('SendMessage', { message: { messageId: crypto.randomUUID(), role: 'ROLE_USER', parts: [] } })
        return wanted(outcome, 'INVALID_PARAMS') ?? (JSON.stringify(outcome.error?.data ?? '').includes('parts') ? null : 'the refusal does not name the field parts')
      })
      await rule('without_message_id', by, '57-field-presence-and-optionality', async () => wanted(await ask('SendMessage', { message: { role: 'ROLE_USER', parts } }), 'INVALID_PARAMS'))
      await rule('unknown_task', by, '313-get-task', async () => wanted(await ask('GetTask', { id: nobody }), 'TASK_NOT_FOUND') ?? wanted(await ask('CancelTask', { id: nobody }), 'TASK_NOT_FOUND') ?? wanted(await ask('SendMessage', { message: message({ taskId: nobody }) }), 'TASK_NOT_FOUND'))

      let task: Task | null = null
      const over = async (): Promise<Task> => {
        if (task && isOver(task.status.state)) return task
        throw new Error('the message of `finishes` gave no task that is over')
      }
      await rule('send', by, '322-sendmessageconfiguration', async () => {
        const outcome = await ask('SendMessage', { message: message() })
        task = outcome.value?.task ?? null
        return well(outcome) ?? (task === null ? 'it answered with a message, not with a task' : !isOver(task.status.state) && !isInterrupted(task.status.state) ? `the answer came in ${task.status.state}: without returnImmediately it waits until the task is over or waits for somebody` : null)
      })
      await rule('context_given', by, '341-context-identifier-semantics', async () => ((await over()).contextId ? null : 'the task has no contextId'))
      await rule('get', by, '313-get-task', async () => {
        const mine = await over()
        const outcome = await ask('GetTask', { id: mine.id })
        return well(outcome) ?? (outcome.value.status.state === mine.status.state ? null : `GetTask says ${outcome.value.status.state}, the answer before said ${mine.status.state}`)
      })
      await rule('history_none', by, '324-history-length-semantics', async () => {
        const outcome = await ask('GetTask', { id: (await over()).id, historyLength: 0 })
        return well(outcome) ?? (outcome.value.history?.length ? `with historyLength 0 it gave ${outcome.value.history.length} messages` : null)
      })
      await rule('over_takes_no_message', by, '311-send-message', async () => wanted(await ask('SendMessage', { message: message({ taskId: (await over()).id }) }), 'UNSUPPORTED_OPERATION'))
      await rule('over_is_not_canceled', by, '315-cancel-task', async () => wanted(await ask('CancelTask', { id: (await over()).id }), 'TASK_NOT_CANCELABLE'))
      await rule('other_context', by, '343-multi-turn-conversation-patterns', async () => wanted(await ask('SendMessage', { message: message({ taskId: (await over()).id, contextId: crypto.randomUUID() }) }), 'INVALID_PARAMS', 'UNSUPPORTED_OPERATION'))
      await rule('list', by, '314-list-tasks', async () => {
        const mine = await over()
        const outcome = await ask('ListTasks', { contextId: mine.contextId })
        const list = (outcome.value?.tasks ?? []) as Task[]
        const times = list.map(entry => entry.status.timestamp)
        return well(outcome) ?? (!list.some(entry => entry.id === mine.id) ? 'the task is not in the list of its context' : typeof outcome.value.nextPageToken !== 'string' ? 'nextPageToken is missing: it is empty at the end' : list.some(entry => 'artifacts' in entry) ? 'the list has artifacts although nobody asked for them' : times.join() === [...times].sort((a, b) => Date.parse(b) - Date.parse(a)).join() ? null : 'the last changed task is not the first one')
      })
      await rule('list_pages', by, '314-list-tasks', async () => {
        await ask('SendMessage', { message: message() })
        const first = await ask('ListTasks', { pageSize: 1 })
        const token = first.value?.nextPageToken
        if (well(first)) return well(first)
        if (typeof token !== 'string' || token === '' || first.value.tasks.length !== 1) return 'with pageSize 1 and two tasks it gave no page with a nextPageToken'
        const second = await ask('ListTasks', { pageSize: 1, pageToken: token })
        return well(second) ?? (second.value.tasks[0]?.id === first.value.tasks[0].id ? 'the second page holds the same task as the first' : null)
      })
      if (capable.streaming === true) {
        await rule('stream', by, '312-send-streaming-message', async () => well(await ask('SendStreamingMessage', { message: message() })))
        await rule('over_has_no_line', by, '316-subscribe-to-task', async () => wanted(await ask('SubscribeToTask', { id: (await over()).id }), 'UNSUPPORTED_OPERATION'))
      } else await rule('no_stream', by, '334-capability-validation', async () => wanted(await ask('SendStreamingMessage', { message: message() }), 'UNSUPPORTED_OPERATION'))
      if (capable.pushNotifications === true) {
        await rule('call_backs', by, '317-create-push-notification-config', async () => {
          const taskId = (await over()).id
          const made = await ask('CreateTaskPushNotificationConfig', { taskId, url: callBackAddress('check'), authentication: { scheme: 'Bearer', credentials: 'made-up-check' } })
          const id = made.value?.id
          if (well(made) ?? (id ? null : 'the answer has no id')) return well(made) ?? 'the answer has no id'
          const read = await ask('GetTaskPushNotificationConfig', { taskId, id })
          const list = await ask('ListTaskPushNotificationConfigs', { taskId })
          const once = await ask('DeleteTaskPushNotificationConfig', { taskId, id })
          const twice = await ask('DeleteTaskPushNotificationConfig', { taskId, id })
          const gone = await ask('GetTaskPushNotificationConfig', { taskId, id })
          return well(read) ?? well(list) ?? (list.value.configs?.some((entry: any) => entry.id === id) ? null : 'the list does not hold it') ?? well(once) ?? (twice.error ? 'taking it away twice is refused' : gone.error ? null : 'it is still there after it was taken away')
        })
      } else await rule('no_call_backs', by, '334-capability-validation', async () => wanted(await ask('CreateTaskPushNotificationConfig', { taskId: (await over()).id, url: callBackAddress('check') }), 'PUSH_NOTIFICATION_NOT_SUPPORTED'))
      if (capable.extendedAgentCard === true) await rule('longer_card', by, '3111-get-extended-agent-card', async () => well(await ask('GetExtendedAgentCard', {})))
      else await rule('no_longer_card', by, '3111-get-extended-agent-card', async () => wanted(await ask('GetExtendedAgentCard', {}), 'UNSUPPORTED_OPERATION'))
      if (other !== null) await rule('task_of_another', by, '131-data-access-and-authorization-scoping', async () => {
        const mine = await over()
        const theirs = { card, way, signIn: other, token: null }
        const listed = await operate(theirs, { method: 'ListTasks', params: { contextId: mine.contextId } }, { timeoutMs })
        return wanted(await operate(theirs, { method: 'GetTask', params: { id: mine.id } }, { timeoutMs }), 'TASK_NOT_FOUND') ?? wanted(await operate(theirs, { method: 'CancelTask', params: { id: mine.id } }, { timeoutMs }), 'TASK_NOT_FOUND')
          ?? wanted(await operate(theirs, { method: 'SendMessage', params: { message: message({ taskId: mine.id }) } }, { timeoutMs }), 'TASK_NOT_FOUND') ?? (listed.value?.tasks?.length ? 'its list holds the task of somebody else' : null)
      })
    }
    const result = { card: card.address, passed: results.filter(entry => entry.ok === true).length, failed: results.filter(entry => entry.ok === false).length, left_out: results.filter(entry => entry.ok === null).length, rules: results }
    checks.push(result)
    return result
  }

  // ── Calls back ────────────────────────────────────────────────────────────────────────────────────────────────────

  const callBackAddress = (talk: string) => `${around.at(CALLER_HOST)}/call-back/${talk}`

  function takeCallBack(incoming: AppCall, id: string): Answer {
    if (incoming.method !== 'POST') return { status: 405, headers: { allow: 'POST' }, body: { error: 'method_not_allowed' } }
    const talk = talks.get(id)
    const wants = expected.get(id)
    if (!talk || !wants) return { status: 404, body: { error: 'not_found' } }
    let body: unknown
    try {
      body = JSON.parse(Buffer.from(incoming.body).toString('utf8'))
    } catch {
      body = null
    }
    const signed = incoming.headers.authorization === `Bearer ${wants.credentials}` && incoming.headers['x-a2a-notification-token'] === wants.token
    const event = (isRecord(body) ? body : {}) as StreamResponse
    const task = event.task?.id ?? event.statusUpdate?.taskId ?? event.artifactUpdate?.taskId ?? null
    callBacks.push({ talk: id, at: around.now().toISOString(), state: event.task?.status.state ?? event.statusUpdate?.status?.state ?? null, artifact: event.artifactUpdate !== undefined, signed, task })
    if (callBacks.length > MOST_KEPT) callBacks.shift()
    // Whoever does not know the credentials is not the agent (4.3.3)
    if (!signed) {
      talk.problems.push(problem('A call back came without the credentials that were given for it', '433-push-notification-payload'))
      return { status: 401, body: { error: 'unauthorized' } }
    }
    for (const { field, description } of wrongIn('StreamResponse', body)) talk.problems.push(problem(`Call back: ${field} ${description}`, '433-push-notification-payload'))
    if (talk.task !== null && task !== null && task !== talk.task) talk.problems.push(problem('A call back is about another task', '433-push-notification-payload'))
    return { status: 200, body: { ok: true } }
  }

  const commands: Record<string, Command> = {
    caller_reads_card: {
      takes: `{ "card": "http://127.0.0.1:4150${CARD_PATH}" } reads a card, tries its signature, and says what does not fit the document`,
      async run(input) {
        onlyFields(input, 'card')
        const read = await readCard(textIn(input, 'card'))
        return { card: read.card, signature: { none: 'none', document: 'right', kits: 'right, over the form of the kits', wrong: 'wrong' }[read.signature], problems: read.problems }
      },
    },
    caller_asks: {
      takes: '{ "card": "http://…", "sign_in"?: { "token" } | { "key" } | { "client_id", "client_secret", "scope"? }, "text"?, "data"?, "files"?, "binding"?: "JSONRPC" | "HTTP+JSON", "follow"?: "answer" (waits, as usual) | "stream" | "call_back" | "nothing", "message_id"?, "timeout_ms"? } begins a talk. With "talk": "<id>" it goes on with its task, and with "new_task": true it begins another one in the same context',
      async run(input) {
        onlyFields(input, 'card', 'sign_in', 'text', 'data', 'files', 'binding', 'follow', 'message_id', 'timeout_ms', 'talk', 'new_task', 'metadata')
        const parts = partsIn(input)
        const timeoutMs = waitIn(input)
        const follow = input.follow ?? 'answer'
        if (typeof follow !== 'string' || !['answer', 'stream', 'call_back', 'nothing'].includes(follow)) throw new BadCommand('follow is one of answer, stream, call_back, nothing')
        if ((input.talk === undefined) === (input.card === undefined)) throw new BadCommand('a talk begins with card, or goes on with talk')
        const talk = input.talk === undefined ? await openTalk(input) : talkOf(input.talk)
        if (input.new_task === true) talk.task = null
        const wants = { token: `made-up-token-${crypto.randomUUID()}`, credentials: `made-up-credentials-${crypto.randomUUID()}` }
        if (follow === 'call_back') expected.set(talk.id, wants)
        const message = { messageId: input.message_id === undefined ? crypto.randomUUID() : textIn(input, 'message_id'), role: 'ROLE_USER', parts, ...(talk.context === null ? {} : { contextId: talk.context }), ...(talk.task === null ? {} : { taskId: talk.task }), ...(isRecord(input.metadata) ? { metadata: input.metadata } : {}) }
        const configuration = follow === 'call_back' ? { returnImmediately: true, taskPushNotificationConfig: { url: callBackAddress(talk.id), token: wants.token, authentication: { scheme: 'Bearer', credentials: wants.credentials } } } : follow === 'nothing' ? { returnImmediately: true } : undefined
        say(talk, 'The assistant', wordsOf({ parts }))
        const outcome = await operate(talk, { method: follow === 'stream' ? 'SendStreamingMessage' : 'SendMessage', params: { message, ...(configuration ? { configuration } : {}) } }, { timeoutMs })
        keep(talk, outcome)
        return shownOutcome(talk, outcome)
      },
    },
    caller_looks: {
      takes: '{ "talk"?: "<id>", "task"?: "<id>", "as"?: a sign-in, "history"?: 5 } asks for the task of a talk; with `task` and `as` for the one of somebody else',
      async run(input) {
        onlyFields(input, 'talk', 'task', 'as', 'history')
        const talk = talkOf(input.talk)
        const asked = { method: 'GetTask' as const, params: { id: input.task === undefined ? talk.task : textIn(input, 'task'), ...(input.history === undefined ? {} : { historyLength: input.history }) } }
        if (input.as !== undefined) return shownOutcome(talk, await operate({ ...talk, signIn: signInIn(input.as, 'as'), token: null }, asked))
        const outcome = await operate(talk, asked)
        if (input.task === undefined) keep(talk, outcome)
        return shownOutcome(talk, outcome)
      },
    },
    caller_follows: {
      takes: '{ "talk"?: "<id>", "timeout_ms"?, "events"?: 2 } opens a line on the task of a talk and reads until it closes, or until so many events came',
      async run(input) {
        onlyFields(input, 'talk', 'timeout_ms', 'events')
        const talk = talkOf(input.talk)
        const most = input.events
        if (most !== undefined && (typeof most !== 'number' || !Number.isInteger(most) || most < 1)) throw new BadCommand('events is a whole number from 1')
        const outcome = await operate(talk, { method: 'SubscribeToTask', params: { id: talk.task } }, { timeoutMs: waitIn(input), ...(most === undefined ? {} : { until: (events: StreamResponse[]) => events.length >= (most as number) }) })
        keep(talk, outcome)
        return shownOutcome(talk, outcome)
      },
    },
    caller_cancels: {
      takes: '{ "talk"?: "<id>", "task"?: "<id>", "as"?: a sign-in } breaks the task of a talk off',
      async run(input) {
        onlyFields(input, 'talk', 'task', 'as')
        const talk = talkOf(input.talk)
        const asked = { method: 'CancelTask' as const, params: { id: input.task === undefined ? talk.task : textIn(input, 'task') } }
        if (input.as !== undefined) return shownOutcome(talk, await operate({ ...talk, signIn: signInIn(input.as, 'as'), token: null }, asked))
        const outcome = await operate(talk, asked)
        keep(talk, outcome)
        return shownOutcome(talk, outcome)
      },
    },
    caller_lists: {
      takes: '{ "talk"?: "<id>", "as"?: a sign-in, "all"?: true } gives the tasks of the context of a talk, or all that this sign-in may see',
      async run(input) {
        onlyFields(input, 'talk', 'as', 'all')
        const talk = talkOf(input.talk)
        const outcome = await operate({ ...talk, ...(input.as === undefined ? {} : { signIn: signInIn(input.as, 'as'), token: null }) }, { method: 'ListTasks', params: input.all === true || talk.context === null ? {} : { contextId: talk.context } })
        return { ...shownOutcome(talk, outcome), tasks: outcome.value?.tasks, total: outcome.value?.totalSize }
      },
    },
    caller_checks: {
      takes: '{ "card": "http://…", "sign_in"?, "other_sign_in"? (somebody who must not see the tasks), "finishes": { "text" } or { "data" } (a message whose task ends without a question), "leave_out"?: ["card_signature"], "timeout_ms"? } goes through the rules of the document one by one, over each address of the card, and says which hold',
      run: checkAll,
    },
  }

  return {
    commands,
    handle(call) {
      const back = /^\/call-back\/([^/]+)$/.exec(call.path)
      return back ? takeCallBack(call, back[1]!) : { status: 404, body: { error: 'not_found' } }
    },
    state: () => ({
      talks: [...talks.values()].map(talk => ({ id: talk.id, card: talk.card.address, with: name(talk), way: talk.way.binding, task: talk.task, context: talk.context, states: talk.states, problems: talk.problems })),
      call_backs: callBacks,
      checks,
    }),
    signIns: () => ({ call_backs: callBackAddress('<talk>') }),
    messages: () => [...talks.values()].flatMap(talk => talk.said.map(entry => ({ at: entry.at, from: entry.from, place: `the assistant asks ${name(talk)}`, text: entry.text }))),
    reset() {
      talks = new Map()
      callBacks = []
      expected = new Map()
      checks = []
    },
  }
}
