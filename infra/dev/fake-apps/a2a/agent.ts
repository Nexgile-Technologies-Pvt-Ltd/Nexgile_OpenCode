/** The agent of another company, Partner Freight: its card, its tasks over JSON-RPC and over HTTP, and version 0.3 (BAS-3, #1982). */
import { createHash } from 'node:crypto'
import { BadCommand, decoded, filesIn, isRecord, mediaType, onlyFields, textIn, type Answer, type AppCall, type Around, type Command, type Input, type ShownMessage } from '../core.ts'
import { DEV_SIGN_IN, SIGN_IN_HOST, type SignInService } from '../oauth.ts'
import { BINDINGS, CARD_PATH, cardOf, ELSEWHERE_HOST, elsewhereAt, FREIGHT_HOST, FREIGHT_KEYS, INPUT_MODES, KEY_HEADER, KEYS_PATH, publishedKeys, SIGN_INS, SIGNATURES, USUAL_CARD, type CardSettings } from './card.ts'
import { OLD_METHODS, oldCallBack, oldCard, oldEvent, oldMessage, oldTask, paramsOfOld } from './old.ts'
import { A2aError, invalid, inOrder, isInterrupted, isOver, readAs, STATES, type CallBack, type Message, type Part, type Reason, type State, type StreamResponse, type Task } from './protocol.ts'
import { LARGE_FILE, LARGEST_FILE, startShipments, stepsFor, understand, WAYS, wordsOf, type Shipment, type Step } from './shipments.ts'
import { shown, Tasks, type Doing, type Line, type TaskSettings } from './tasks.ts'

const USUAL: TaskSettings & { cancel: boolean } = { contexts: 'own', pace_ms: 0, same_message: 'new_task', call_back_times: 1, call_back_first: false, cancel: true, question_stays: false }

interface Order { steps(): Step[]; thenUsual: boolean; left: number; contains: string | null; cancel: boolean }

/** What a method gives: an object, or a line on which more comes. */
type Result = { value: unknown } | { line: Line }
interface Asking { owner: string; pageSize: number | null; /** It speaks version 0.3, and wants its calls back so too. */ old: boolean }

const cursor = (doing: Doing) => Buffer.from(String(doing.changed)).toString('base64url')

export interface Agent {
  handle(call: AppCall): Promise<Answer>
  refuse(call: AppCall, reason: Reason, status: number, message: string, headers?: Record<string, string>): Answer
  state(): unknown
  signIns(): unknown
  messages(): ShownMessage[]
  readonly commands: Readonly<Record<string, Command>>
  /** What a world begins with. Throws `BadCommand`. */
  begin(start: unknown): void
  reset(): void
}

export function createAgent(around: Around): Agent {
  let card: CardSettings = USUAL_CARD
  let settings = { ...USUAL }
  let shipments: Map<string, Shipment> = startShipments(around.now())
  let orders: Order[] = []
  let elsewhere: { path: string; signed_in: boolean; words: string }[] = []
  let files = new Map<string, Part>()
  const isOld = () => !card.protocols.includes('1.0')
  const tasks = new Tasks(around, () => settings)
  const signIn = () => around.service<SignInService>('sign_in')

  // ── Who asks ──────────────────────────────────────────────────────────────────────────────────────────────────────

  function whoAsks(call: AppCall): string | Answer {
    if (card.sign_in === 'none') return 'anybody'
    if (card.sign_in === 'key') {
      const key = call.headers[KEY_HEADER.toLowerCase()] ?? ''
      if (Object.hasOwn(FREIGHT_KEYS, key)) return `key of ${FREIGHT_KEYS[key as keyof typeof FREIGHT_KEYS]}`
      return refuse(call, 'INVALID_REQUEST', 401, key === '' ? `the key is missing: it goes into the header ${KEY_HEADER}` : 'the key is wrong', { 'www-authenticate': `ApiKey realm="${FREIGHT_HOST}", header="${KEY_HEADER}"` })
    }
    const grant = signIn().permits(call.headers.authorization, 'agents.ask')
    if ('status' in grant) return refuse(call, 'INVALID_REQUEST', grant.status, grant.status === 403 ? 'the token has no right agents.ask' : 'the token is missing, wrong or ended', grant.headers)
    return grant.person ? `${grant.person.email} with ${grant.clientId}` : grant.clientId
  }

  /** What HTTP itself refuses: without a sign-in, or too many. The document leaves the body open; it has the form of the way that was asked. */
  function refuse(call: AppCall, reason: Reason, status: number, message: string, headers: Record<string, string> = {}): Answer {
    const names: Record<number, string> = { 401: 'UNAUTHENTICATED', 403: 'PERMISSION_DENIED', 405: 'UNIMPLEMENTED', 415: 'INVALID_ARGUMENT', 429: 'RESOURCE_EXHAUSTED', 500: 'INTERNAL' }
    if (call.path.startsWith('/a2a/rest')) return { status, headers: { 'content-type': 'application/a2a+json', ...headers }, body: { error: { code: status, status: names[status] ?? 'UNKNOWN', message } } }
    return { status, headers, body: { jsonrpc: '2.0', id: null, error: new A2aError(reason, message).toRpc() } }
  }

  // ── The work ──────────────────────────────────────────────────────────────────────────────────────────────────────

  function checkParts(message: Message): void {
    for (const part of message.parts) {
      const type = (part.mediaType ?? (part.data !== undefined ? 'application/json' : part.text !== undefined ? 'text/plain' : 'application/octet-stream')).split(';')[0]!.trim().toLowerCase()
      if (!(INPUT_MODES as readonly string[]).includes(type)) throw new A2aError('CONTENT_TYPE_NOT_SUPPORTED', `This agent takes no ${type.slice(0, 100)}: it takes ${INPUT_MODES.join(', ')}`, { metadata: { mediaType: type.slice(0, 100) } })
    }
  }

  function planFor(message: Message, doing: Doing): Step[] {
    const words = wordsOf(message)
    const order = orders.find(o => o.contains === null || words.includes(o.contains))
    const usual = () => {
      Object.assign(doing.known, understand(message, doing.known))
      return stepsFor(shipments, doing.known, around.now())
    }
    if (!order) return usual()
    order.left--
    orders = orders.filter(o => o.left > 0)
    doing.fixed ||= !order.cancel
    const steps = order.steps()
    if (order.thenUsual) return [...steps, ...usual()]
    // What it says now counts too: a later question of the usual work knows the number already
    Object.assign(doing.known, understand(message, doing.known))
    return steps
  }

  interface SendRequest { message: Message; configuration?: { acceptedOutputModes?: string[]; historyLength?: number | string; returnImmediately?: boolean; taskPushNotificationConfig?: Partial<CallBack> & { url: string } } }

  async function sendMessage(params: unknown, asking: Asking, streaming: boolean): Promise<Result> {
    const { message, configuration = {} } = readAs<SendRequest>('SendMessageRequest', params)
    if (message.role !== 'ROLE_USER') throw invalid({ field: 'message.role', description: 'is ROLE_USER: only the agent speaks as ROLE_AGENT' })
    checkParts(message)
    if (configuration.taskPushNotificationConfig && !card.call_backs) throw new A2aError('PUSH_NOTIFICATION_NOT_SUPPORTED')
    const historyLength = lengthOf(configuration.historyLength, 'configuration.historyLength')

    let doing: Doing
    if (message.taskId) {
      doing = tasks.of(asking.owner, message.taskId)
      if (message.contextId !== undefined && message.contextId !== doing.task.contextId) throw invalid({ field: 'message.contextId', description: 'is not the one of the task' })
      const { state } = doing.task.status
      if (isOver(state)) throw new A2aError('UNSUPPORTED_OPERATION', 'The task is over: it takes no message any more', { metadata: { taskId: doing.task.id, state } })
      if (doing.asked.some(m => m.messageId === message.messageId)) return { value: { task: shown(doing.task, { historyLength }) } }
    } else {
      const same = settings.same_message === 'same_task' ? [...tasks.all.values()].find(d => d.owner === asking.owner && d.asked.some(m => m.messageId === message.messageId)) : undefined
      if (same) return { value: { task: shown(same.task, { historyLength }) } }
      const before = message.referenceTaskIds?.map(id => tasks.all.get(id)).find(d => d?.owner === asking.owner)
      doing = tasks.open(asking.owner, message)
      if (before && doing.known.number === undefined) doing.known.number = before.known.number
    }
    if (configuration.taskPushNotificationConfig) tasks.addCallBack(doing, configuration.taskPushNotificationConfig, 'configuration.taskPushNotificationConfig.', asking.old)
    if (configuration.acceptedOutputModes?.length) doing.accepts = configuration.acceptedOutputModes

    // A question that was asked before goes on with the steps that are left, else the message is understood anew
    const goesOn = doing.steps.length > 0 && isInterrupted(doing.task.status.state)
    const steps = goesOn ? doing.steps : planFor(message, doing)
    if (steps[0]?.message && doing.asked.length === 0) {
      tasks.all.delete(doing.task.id)
      const answer: Message = { messageId: crypto.randomUUID(), contextId: doing.task.contextId, role: 'ROLE_AGENT', parts: steps[0].parts ?? [{ text: steps[0].text ?? '' }] }
      if (!streaming) return { value: { message: answer } }
      const line = tasks.line(doing)
      await line.next()
      line.push({ message: answer })
      line.end()
      return { line }
    }
    tasks.hears(doing, message)
    doing.steps = steps
    if (!settings.cancel) doing.fixed = true
    // The question is answered: whoever looks now does not see it any more, unless this agent keeps it until its next step
    if (isInterrupted(doing.task.status.state) && !settings.question_stays) tasks.status(doing, 'TASK_STATE_WORKING')
    return tasks.holding(doing, async (): Promise<Result> => {
      if (streaming) {
        const line = tasks.line(doing, historyLength)
        // After the first event is out, so that whoever reads sees one come after the other
        around.later(() => {
          tasks.go(doing)
          return doing.sending
        }, 0)
        return { line }
      }
      if (configuration.returnImmediately) {
        const now = shown(doing.task, { historyLength })
        around.later(() => {
          tasks.go(doing)
          return doing.sending
        }, 0)
        return { value: { task: now } }
      }
      const line = tasks.line(doing)
      tasks.go(doing)
      for (;;) {
        const next = await line.next()
        if (next === null || (next.event.statusUpdate && (next.last || isInterrupted(next.event.statusUpdate.status.state)))) break
      }
      doing.lines.delete(line)
      return { value: { task: shown(doing.task, { historyLength }) } }
    })
  }

  function lengthOf(value: unknown, field: string): number | undefined {
    if (value === undefined || value === null) return undefined
    const length = Number(value)
    if (length < 0) throw invalid({ field, description: 'is 0 or more' })
    return length
  }

  function listTasks(params: Input, asking: Asking): Result {
    const asked = readAs<Input>('ListTasksRequest', params)
    const size = asked.pageSize === undefined || asked.pageSize === null ? 50 : Number(asked.pageSize)
    if (size < 1 || size > 100) throw invalid({ field: 'pageSize', description: 'is from 1 to 100' })
    const historyLength = lengthOf(asked.historyLength, 'historyLength')
    const after = typeof asked.statusTimestampAfter === 'string' ? Date.parse(asked.statusTimestampAfter) : null
    const all = [...tasks.all.values()]
      .filter(d => d.owner === asking.owner && (!asked.contextId || d.task.contextId === asked.contextId) && (!asked.status || d.task.status.state === asked.status) && (after === null || Date.parse(d.task.status.timestamp) >= after))
      .sort((a, b) => Date.parse(b.task.status.timestamp) - Date.parse(a.task.status.timestamp) || b.changed - a.changed)
    let from = 0
    if (asked.pageToken) {
      from = all.findIndex(d => cursor(d) === asked.pageToken) + 1
      if (from === 0) throw invalid({ field: 'pageToken', description: 'is unknown, or the task behind it changed: begin again without it' })
    }
    const most = Math.min(size, asking.pageSize ?? size)
    const page = all.slice(from, from + most)
    return { value: { tasks: page.map(d => shown(d.task, { historyLength, artifacts: asked.includeArtifacts === true })), nextPageToken: from + most < all.length ? cursor(page.at(-1)!) : '', pageSize: page.length, totalSize: all.length } }
  }

  const callBacksOn = () => {
    if (!card.call_backs) throw new A2aError('PUSH_NOTIFICATION_NOT_SUPPORTED')
  }
  const streamingOn = () => {
    if (!card.streaming) throw new A2aError('UNSUPPORTED_OPERATION', 'This agent opens no line: its card says so')
  }
  const callBackOf = (asking: Asking, { taskId, id }: { taskId: string; id: string }): CallBack => {
    const found = tasks.of(asking.owner, taskId).callBacks.get(id)?.config
    if (!found) throw new A2aError('TASK_NOT_FOUND', 'The task has no such address for calls back', { metadata: { taskId, id: id.slice(0, 200) } })
    return found
  }

  const METHODS: Record<string, (params: Input, asking: Asking) => Result | Promise<Result>> = {
    SendMessage: (params, asking) => sendMessage(params, asking, false),
    SendStreamingMessage: (params, asking) => {
      streamingOn()
      return sendMessage(params, asking, true)
    },
    GetTask(params, asking) {
      const { id, historyLength } = readAs<{ id: string; historyLength?: number }>('GetTaskRequest', params)
      return { value: shown(tasks.of(asking.owner, id).task, { historyLength: lengthOf(historyLength, 'historyLength') }) }
    },
    ListTasks: listTasks,
    CancelTask(params, asking) {
      const doing = tasks.of(asking.owner, readAs<{ id: string }>('CancelTaskRequest', params).id)
      tasks.cancel(doing)
      return { value: shown(doing.task) }
    },
    SubscribeToTask(params, asking) {
      streamingOn()
      const doing = tasks.of(asking.owner, readAs<{ id: string }>('SubscribeToTaskRequest', params).id)
      const { state } = doing.task.status
      if (isOver(state)) throw new A2aError('UNSUPPORTED_OPERATION', 'The task is over: nothing comes any more', { metadata: { taskId: doing.task.id, state } })
      return { line: tasks.line(doing) }
    },
    CreateTaskPushNotificationConfig(params, asking) {
      callBacksOn()
      const config = readAs<Partial<CallBack> & { url: string }>('TaskPushNotificationConfig', params)
      if (!config.taskId) throw invalid({ field: 'taskId', description: 'is required' })
      return { value: tasks.addCallBack(tasks.of(asking.owner, config.taskId), config, '', asking.old) }
    },
    GetTaskPushNotificationConfig(params, asking) {
      callBacksOn()
      return { value: callBackOf(asking, readAs('GetTaskPushNotificationConfigRequest', params)) }
    },
    ListTaskPushNotificationConfigs(params, asking) {
      callBacksOn()
      const { taskId } = readAs<{ taskId: string }>('ListTaskPushNotificationConfigsRequest', params)
      return { value: { configs: [...tasks.of(asking.owner, taskId).callBacks.values()].map(({ config }) => config), nextPageToken: '' } }
    },
    DeleteTaskPushNotificationConfig(params, asking) {
      callBacksOn()
      const { taskId, id } = readAs<{ taskId: string; id: string }>('DeleteTaskPushNotificationConfigRequest', params)
      // Taking the same one away twice is the same as once (3.1.10)
      tasks.of(asking.owner, taskId).callBacks.delete(id)
      return { value: {} }
    },
    GetExtendedAgentCard(params) {
      readAs('GetExtendedAgentCardRequest', params)
      if (card.extended === false) throw new A2aError('UNSUPPORTED_OPERATION', 'This agent has no longer card: its card says so')
      if (card.extended === 'missing') throw new A2aError('EXTENDED_AGENT_CARD_NOT_CONFIGURED')
      return { value: cardNow(true) }
    },
  }

  async function run(method: string, params: Input, asking: Asking): Promise<Result> {
    if (card.tenant !== null && params.tenant !== card.tenant) throw invalid({ field: 'tenant', description: 'is the one that the card says for this address' })
    return METHODS[method]!(params, asking)
  }

  function checkHeaders(call: AppCall): void {
    // An app that sends no version speaks 0.3 (3.6.2)
    const version = call.headers['a2a-version'] ?? call.query.get('A2A-Version') ?? ''
    if (version !== '1.0') throw new A2aError('VERSION_NOT_SUPPORTED', version === '' ? 'Without the header A2A-Version this is version 0.3, and this address speaks 1.0' : `This address speaks 1.0, not ${version.slice(0, 20)}`, { metadata: { version: version.slice(0, 20) || '0.3', supported: '1.0' } })
    const known = (call.headers['a2a-extensions'] ?? '').split(',').map(uri => uri.trim())
    if (card.extension !== null && !known.includes(card.extension)) throw new A2aError('EXTENSION_SUPPORT_REQUIRED', `An app has to know ${card.extension}: it says so in the header A2A-Extensions`, { metadata: { extension: card.extension } })
  }
  const answerHeaders = (): Record<string, string> => ({ 'cache-control': 'no-store', ...(card.extension === null ? {} : { 'a2a-extensions': card.extension }) })

  /** What goes over an open line, each event as `write` puts it. */
  function streamOf(line: Line, write: (event: StreamResponse, last: boolean) => unknown): Answer {
    return {
      status: 200,
      headers: answerHeaders(),
      async stream(out) {
        void out.closed.then(() => line.end())
        for (;;) {
          const next = await line.next()
          if (line.isCut) return out.cut()
          if (next === null) return
          out.write(`data: ${JSON.stringify(write(next.event, next.last))}\n\n`)
        }
      },
    }
  }

  // ── JSON-RPC ──────────────────────────────────────────────────────────────────────────────────────────────────────

  async function rpc(call: AppCall, old: boolean): Promise<Answer> {
    if (call.method !== 'POST') return refuse(call, 'INVALID_REQUEST', 405, 'JSON-RPC takes POST', { allow: 'POST' })
    const owner = whoAsks(call)
    if (typeof owner !== 'string') return owner
    if (mediaType(call.headers) !== 'application/json') return refuse(call, 'CONTENT_TYPE_NOT_SUPPORTED', 415, 'the body is application/json')
    let id: unknown = null
    const reply = (fields: Record<string, unknown>): Answer => ({ status: 200, headers: answerHeaders(), body: { jsonrpc: '2.0', id, ...fields } })
    try {
      let request: unknown
      try {
        request = JSON.parse(Buffer.from(call.body).toString('utf8'))
      } catch {
        throw new A2aError('PARSE')
      }
      if (!isRecord(request)) throw new A2aError('INVALID_REQUEST', 'A request is one object: this agent takes no list of requests')
      if (typeof request.id === 'string' || typeof request.id === 'number') id = request.id
      if (request.jsonrpc !== '2.0' || typeof request.method !== 'string' || id === null || (request.params !== undefined && !isRecord(request.params))) throw new A2aError('INVALID_REQUEST', 'A request has jsonrpc "2.0", an id, a method, and params that are an object')
      if (!old) checkHeaders(call)
      const method = old ? (Object.hasOwn(OLD_METHODS, request.method) ? OLD_METHODS[request.method] : undefined) : Object.hasOwn(METHODS, request.method) ? request.method : undefined
      if (method === undefined) throw new A2aError('METHOD_NOT_FOUND', `There is no method ${request.method.slice(0, 100)}`)
      const params = old ? paramsOfOld(request.method, request.params) : ((request.params as Input | undefined) ?? {})
      const result = await run(method, params, { owner, pageSize: call.pageSize, old })
      if ('line' in result) return streamOf(result.line, (event, last) => ({ jsonrpc: '2.0', id, result: old ? oldEvent(event, last) : event }))
      return reply({ result: old ? asOld(request.method, result.value) : method === 'DeleteTaskPushNotificationConfig' ? {} : result.value })
    } catch (error) {
      if (error instanceof A2aError) return reply({ error: error.toRpc() })
      throw error
    }
  }

  function asOld(method: string, value: any): unknown {
    switch (method) {
      case 'message/send':
        return value.message ? oldMessage(value.message) : oldTask(value.task)
      case 'tasks/get':
      case 'tasks/cancel':
        return oldTask(value as Task)
      case 'tasks/pushNotificationConfig/set':
      case 'tasks/pushNotificationConfig/get':
        return oldCallBack(value as CallBack)
      case 'tasks/pushNotificationConfig/list':
        return (value.configs as CallBack[]).map(oldCallBack)
      case 'tasks/pushNotificationConfig/delete':
        return null
      default:
        return oldCard(value as Record<string, unknown>, oldAddress())
    }
  }

  // ── HTTP ──────────────────────────────────────────────────────────────────────────────────────────────────────────

  /** The method of the proto comes first. `POST` for a line on a task stands in the text of the document, `GET` in the proto: both are taken. */
  const ROUTES: readonly [methods: string, path: RegExp, method: string, names: readonly string[]][] = [
    ['POST', /^\/message:send$/, 'SendMessage', []],
    ['POST', /^\/message:stream$/, 'SendStreamingMessage', []],
    ['GET', /^\/tasks$/, 'ListTasks', []],
    ['GET', /^\/tasks\/([^/:]+)$/, 'GetTask', ['id']],
    ['POST', /^\/tasks\/([^/:]+):cancel$/, 'CancelTask', ['id']],
    ['GET, POST', /^\/tasks\/([^/:]+):subscribe$/, 'SubscribeToTask', ['id']],
    ['POST', /^\/tasks\/([^/:]+)\/pushNotificationConfigs$/, 'CreateTaskPushNotificationConfig', ['taskId']],
    ['GET', /^\/tasks\/([^/:]+)\/pushNotificationConfigs$/, 'ListTaskPushNotificationConfigs', ['taskId']],
    ['GET', /^\/tasks\/([^/:]+)\/pushNotificationConfigs\/([^/:]+)$/, 'GetTaskPushNotificationConfig', ['taskId', 'id']],
    ['DELETE', /^\/tasks\/([^/:]+)\/pushNotificationConfigs\/([^/:]+)$/, 'DeleteTaskPushNotificationConfig', ['taskId', 'id']],
    ['GET', /^\/extendedAgentCard$/, 'GetExtendedAgentCard', []],
  ]

  async function rest(call: AppCall, below: string): Promise<Answer> {
    const owner = whoAsks(call)
    if (typeof owner !== 'string') return owner
    const type = { 'content-type': 'application/a2a+json' }
    try {
      const tenant = card.tenant !== null && below.startsWith(`/${encodeURIComponent(card.tenant)}/`) ? card.tenant : undefined
      const path = tenant === undefined ? below : below.slice(encodeURIComponent(tenant).length + 1)
      const there = ROUTES.filter(([, pattern]) => pattern.test(path))
      const route = there.find(([methods]) => methods.split(', ').includes(call.method))
      if (!route) return there.length > 0 ? refuse(call, 'METHOD_NOT_FOUND', 405, `${path} takes ${there.map(([methods]) => methods).join(', ')}`, { allow: there.map(([methods]) => methods).join(', ') }) : { ...new A2aError('METHOD_NOT_FOUND', `There is nothing at ${path.slice(0, 200)}`).toHttp(), headers: type }
      const [, pattern, method, names] = route
      checkHeaders(call)
      let params: Input = {}
      if (call.method === 'POST' && call.body.byteLength > 0) {
        if (!['application/a2a+json', 'application/json'].includes(mediaType(call.headers))) return refuse(call, 'CONTENT_TYPE_NOT_SUPPORTED', 415, 'the body is application/a2a+json')
        try {
          params = JSON.parse(Buffer.from(call.body).toString('utf8')) as Input
        } catch {
          throw new A2aError('PARSE')
        }
        if (!isRecord(params)) throw new A2aError('INVALID_REQUEST', 'The body is an object')
      } else for (const [key, value] of call.query) if (key !== 'A2A-Version') params[key] = key === 'includeArtifacts' && (value === 'true' || value === 'false') ? value === 'true' : value
      const found = pattern.exec(path)!
      names.forEach((name, i) => {
        params[name] = decoded(found[i + 1]!)
      })
      if (tenant !== undefined) params.tenant = tenant
      const result = await run(method, params, { owner, pageSize: call.pageSize, old: false })
      if ('line' in result) return streamOf(result.line, event => event)
      return { status: 200, headers: { ...answerHeaders(), ...type }, body: result.value }
    } catch (error) {
      if (error instanceof A2aError) return { ...error.toHttp(), headers: { ...answerHeaders(), ...type } }
      throw error
    }
  }

  // ── The card and the files ────────────────────────────────────────────────────────────────────────────────────────

  const cardNow = (signedIn: boolean) => cardOf(card, around.at, `${around.at(SIGN_IN_HOST)}/token`, signedIn)
  const oldAddress = () => `${card.elsewhere ? elsewhereAt(around.at) : around.at(FREIGHT_HOST)}/a2a/v0.3`
  let signedCard: { key: string; card: Record<string, unknown> } | null = null

  function giveCard(call: AppCall): Answer {
    if (call.method !== 'GET' && call.method !== 'HEAD') return { status: 405, headers: { allow: 'GET, HEAD' }, body: { error: 'method_not_allowed' } }
    // Signed once: a signature with ES256 is another one each time, and the same card has the same ETag
    const key = `${around.base()} ${inOrder(card)}`
    if (signedCard?.key !== key) signedCard = { key, card: cardNow(false) }
    const body = isOld() ? oldCard(signedCard.card, oldAddress()) : signedCard.card
    const etag = `"${card.version}-${createHash('sha256').update(JSON.stringify(body)).digest('hex').slice(0, 16)}"`
    const headers = { 'cache-control': 'public, max-age=300', etag }
    if ((call.headers['if-none-match'] ?? '').split(',').some(tag => tag.trim().replace(/^W\//, '') === etag)) return { status: 304, headers }
    return { status: 200, headers: { ...headers, 'content-type': 'application/json' }, body }
  }

  // ── Commands ──────────────────────────────────────────────────────────────────────────────────────────────────────

  const oneOf = <T extends string>(value: unknown, field: string, of: readonly T[]): T => {
    if (!of.includes(value as T)) throw new BadCommand(`${field} is one of ${of.join(', ')}`)
    return value as T
  }
  const some = <T extends string>(value: unknown, field: string, of: readonly T[]): T[] => {
    if (!Array.isArray(value) || value.length === 0) throw new BadCommand(`${field} is a list of ${of.join(', ')}`)
    return value.map(item => oneOf(item, field, of))
  }
  const yes = (value: unknown, field: string): boolean => {
    if (typeof value !== 'boolean') throw new BadCommand(`${field} is true or false`)
    return value
  }
  const wholeIn = (value: unknown, field: string, least: number, most: number): number => {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < least || value > most) throw new BadCommand(`${field} is a whole number from ${least} to ${most}`)
    return value
  }
  const stateIn = (value: unknown, field: string): State => {
    const text = typeof value === 'string' ? value.toUpperCase().replaceAll('-', '_') : ''
    return oneOf(text.startsWith('TASK_STATE_') ? text : `TASK_STATE_${text}`, field, STATES)
  }

  /** A step as somebody writes it in a command. */
  function stepIn(value: unknown, field: string): Step {
    if (!isRecord(value)) throw new BadCommand(`${field} is an object such as { "state": "working", "text": "I look." }`)
    onlyFields(value, 'state', 'text', 'data', 'files', 'urls', 'name', 'message', 'cut', 'wait_ms')
    const step: Step = {}
    // With a state it is what the agent says, without one it is an answer of its own
    const words = value.text === undefined ? undefined : textIn(value, 'text')
    if (value.wait_ms !== undefined) step.wait_ms = wholeIn(value.wait_ms, 'wait_ms', 0, 86_400_000)
    if (value.cut !== undefined) step.cut = yes(value.cut, 'cut')
    if (value.message !== undefined) step.message = yes(value.message, 'message')
    if (value.state !== undefined) step.state = stateIn(value.state, 'state')
    const spoken = step.state !== undefined || step.message === true
    if (words !== undefined && spoken) step.text = words
    const made: Part[] = [
      ...(words !== undefined && !spoken ? [{ text: words }] : []),
      ...(value.data === undefined ? [] : [{ data: value.data, mediaType: 'application/json' }]),
      ...filesIn(value).map(file => ({ raw: Buffer.from(file.bytes).toString('base64'), filename: file.name, mediaType: file.type })),
      ...(value.urls === undefined ? [] : urlsIn(value.urls)),
    ]
    if (made.length > 0) step.artifact = { name: textIn(value, 'name', 'Answer'), parts: made }
    if (Object.keys(step).every(key => key === 'wait_ms')) throw new BadCommand(`${field} does nothing: it has a state, text, data, files, urls, cut or message`)
    return step
  }
  /** A file that the app has to fetch: one of this agent by its name, or any address, as an agent of somebody else can write it. */
  function urlsIn(value: unknown): Part[] {
    if (!Array.isArray(value)) throw new BadCommand('urls is a list of { url, name?, type? } or { name, text }')
    return value.map((entry: unknown) => {
      if (!isRecord(entry)) throw new BadCommand('urls is a list of { url, name?, type? } or { name, text }')
      if (typeof entry.url === 'string') return { url: entry.url, ...(typeof entry.name === 'string' ? { filename: entry.name } : {}), ...(typeof entry.type === 'string' ? { mediaType: entry.type } : {}) }
      const [file] = filesIn({ files: [entry] })
      const id = crypto.randomUUID()
      files.set(id, { raw: Buffer.from(file!.bytes).toString('base64'), filename: file!.name, mediaType: file!.type })
      return { url: `${around.at(FREIGHT_HOST)}/files/${id}`, filename: file!.name, mediaType: file!.type }
    })
  }

  const commands: Record<string, Command> = {
    next: {
      takes: `{ "way": "never_finished", "times"?: 1, "contains"?: "88213", "size"?: ${LARGE_FILE}, "cancel"?: false } orders how the next messages are answered; or { "steps": [{ "state": "working", "text"?, "wait_ms"? }, { "name": "Report", "files": [{ "name": "a.txt", "text": "…" }], "urls"?: [{ "url": "http://…" }], "data"?: {} }, { "state": "completed" }] } for every state of a task. After a question the steps go on with the next message. The ways: usual (what was ordered before and still waits is taken back), ${Object.entries(WAYS).map(([name, way]) => `${name} (${way.what})`).join(', ')}`,
      run(input) {
        onlyFields(input, 'way', 'steps', 'times', 'contains', 'size', 'cancel')
        const size = input.size === undefined ? LARGE_FILE : wholeIn(input.size, 'size', 0, LARGEST_FILE)
        const order = { left: input.times === undefined ? 1 : wholeIn(input.times, 'times', 1, 100_000), contains: input.contains === undefined ? null : textIn(input, 'contains'), cancel: input.cancel === undefined ? true : yes(input.cancel, 'cancel') }
        if (input.steps !== undefined) {
          if (input.way !== undefined || !Array.isArray(input.steps) || input.steps.length === 0) throw new BadCommand('steps is a list with at least one step, and stands in place of way')
          const steps = input.steps.map((step, i) => stepIn(step, `steps[${i}]`))
          orders.push({ ...order, steps: () => structuredClone(steps), thenUsual: false })
          return { waits: orders.length }
        }
        const name = oneOf(input.way, 'way', ['usual', ...Object.keys(WAYS)])
        if (name === 'usual') {
          orders = []
          return { waits: 0 }
        }
        const way = WAYS[name]!
        orders.push({ ...order, steps: () => way.steps(size), thenUsual: way.thenUsual === true })
        return { waits: orders.length }
      },
    },
    go_on: {
      takes: '{ "task"?: "<id>", "state": "completed", "text"?, "name"?, "data"?, "files"?, "urls"? }: something happens to a task over there, also after days; without `task` it is the last one',
      async run({ task, ...input }) {
        const doing = tasks.named(task)
        if (isOver(doing.task.status.state)) throw new BadCommand(`the task is over: ${doing.task.status.state}`)
        const step = stepIn(input, 'the step')
        if (step.message) throw new BadCommand('a task that is there is not answered with a message only')
        doing.turn++
        tasks.do(doing, step)
        await doing.sending
        return { task: doing.task.id, state: doing.task.status.state }
      },
    },
    card: {
      takes: `{ "version"?: "3.2", "description"?, "more_skills"?: [{ "id", "name", "description" }], "protocols"?: ["1.0", "0.3"], "bindings"?: ["JSONRPC", "HTTP+JSON"], "elsewhere"?: true (its address is another host), "signature"?: ${SIGNATURES.join(' | ')}, "sign_in"?: ${SIGN_INS.join(' | ')}, "streaming"?: false, "call_backs"?: false, "extended"?: true | false | "missing", "tenant"?: "north" | null, "extension"?: "https://…" | null } changes the card and what the agent does; { "usual": true } takes all of it back`,
      run(input) {
        if (input.usual !== undefined) {
          onlyFields(input, 'usual')
          card = USUAL_CARD
          return cardNow(false)
        }
        onlyFields(input, ...Object.keys(USUAL_CARD))
        const next: CardSettings = { ...card }
        if (input.version !== undefined) next.version = textIn(input, 'version')
        if (input.description !== undefined) next.description = textIn(input, 'description')
        if (input.protocols !== undefined) next.protocols = some(input.protocols, 'protocols', ['1.0', '0.3'])
        if (input.bindings !== undefined) next.bindings = some(input.bindings, 'bindings', BINDINGS)
        if (input.elsewhere !== undefined) next.elsewhere = yes(input.elsewhere, 'elsewhere')
        if (input.signature !== undefined) next.signature = oneOf(input.signature, 'signature', SIGNATURES)
        if (input.sign_in !== undefined) next.sign_in = oneOf(input.sign_in, 'sign_in', SIGN_INS)
        if (input.streaming !== undefined) next.streaming = yes(input.streaming, 'streaming')
        if (input.call_backs !== undefined) next.call_backs = yes(input.call_backs, 'call_backs')
        if (input.extended !== undefined) next.extended = input.extended === 'missing' ? 'missing' : yes(input.extended, 'extended')
        if (input.tenant !== undefined) next.tenant = input.tenant === null ? null : textIn(input, 'tenant')
        if (input.extension !== undefined) next.extension = input.extension === null ? null : textIn(input, 'extension')
        if (input.more_skills !== undefined) {
          if (!Array.isArray(input.more_skills)) throw new BadCommand('more_skills is a list of { id, name, description }')
          next.more_skills = input.more_skills.map((skill: unknown) => {
            if (!isRecord(skill)) throw new BadCommand('a skill is { id, name, description }')
            return { id: textIn(skill, 'id'), name: textIn(skill, 'name'), description: textIn(skill, 'description') }
          })
        }
        card = next
        return cardNow(false)
      },
    },
    habits: {
      takes: '{ "pace_ms"?: 500 (each step takes so long), "same_message"?: "same_task" | "new_task" (what a message with the same number does), "call_back_times"?: 2, "call_back_first"?: true (before the answer to the message), "cancel"?: false (no task can be broken off), "contexts"?: "any" | "own" (a contextId that the app made up is taken, or refused as usual), "question_stays"?: true (a task that was answered shows its question until its next step is done) }',
      run(input) {
        onlyFields(input, ...Object.keys(USUAL))
        if (input.pace_ms !== undefined) settings.pace_ms = wholeIn(input.pace_ms, 'pace_ms', 0, 86_400_000)
        if (input.same_message !== undefined) settings.same_message = oneOf(input.same_message, 'same_message', ['new_task', 'same_task'])
        if (input.call_back_times !== undefined) settings.call_back_times = wholeIn(input.call_back_times, 'call_back_times', 1, 20)
        if (input.call_back_first !== undefined) settings.call_back_first = yes(input.call_back_first, 'call_back_first')
        if (input.contexts !== undefined) settings.contexts = oneOf(input.contexts, 'contexts', ['own', 'any'])
        if (input.cancel !== undefined) settings.cancel = yes(input.cancel, 'cancel')
        if (input.question_stays !== undefined) settings.question_stays = yes(input.question_stays, 'question_stays')
        return settings
      },
    },
    shipment: {
      takes: '{ "number": "88216", "for"?, "status"?, "place"?, "day"?: "2027-01-15" } enters a shipment, or changes one',
      run(input) {
        onlyFields(input, 'number', 'for', 'status', 'place', 'day')
        const number = textIn(input, 'number')
        if (!/^\d{5}$/.test(number)) throw new BadCommand('number has five digits')
        const before = shipments.get(number) ?? { number, for: 'Acme, goods receiving', status: 'on the way', place: 'Linz', day: startShipments(around.now()).get('88213')!.day, changes: 0 }
        const day = textIn(input, 'day', before.day)
        if (!/^\d{4}-\d\d-\d\d$/.test(day) || Number.isNaN(Date.parse(day))) throw new BadCommand('day is a day such as 2027-01-15')
        shipments.set(number, { ...before, for: textIn(input, 'for', before.for), status: textIn(input, 'status', before.status), place: textIn(input, 'place', before.place), day })
        return shipments.get(number)
      },
    },
  }

  return {
    refuse,
    commands,
    begin(start: unknown) {
      const says = 'the agent begins with { "card"?: { "sign_in": "key" }, "shipments"?: [{ "number": "88216" }], "next"?: [{ "way": "asks" }] }, each as its command takes it'
      if (!isRecord(start)) throw new BadCommand(says)
      onlyFields(start, 'card', 'shipments', 'next')
      const listed = (value: unknown): Array<Record<string, unknown>> => {
        if (!Array.isArray(value) || !value.every(isRecord)) throw new BadCommand(says)
        return value
      }
      if (start.card !== undefined) {
        if (!isRecord(start.card)) throw new BadCommand(says)
        void commands.card!.run(start.card)
      }
      for (const one of listed(start.shipments ?? [])) void commands.shipment!.run(one)
      for (const one of listed(start.next ?? [])) void commands.next!.run(one)
    },
    async handle(call) {
      const { path } = call
      if (call.host === ELSEWHERE_HOST) {
        if (path === KEYS_PATH) return { status: 200, headers: { 'cache-control': 'public, max-age=300' }, body: publishedKeys(ELSEWHERE_HOST) }
        // Whoever follows a card to a host that is not its own shows here what it would have given away
        elsewhere.push({ path: `${call.method} ${path}`.slice(0, 500), signed_in: call.headers.authorization !== undefined || call.headers[KEY_HEADER.toLowerCase()] !== undefined, words: Buffer.from(call.body).toString('utf8').slice(0, 2000) })
      }
      if (path === CARD_PATH) return giveCard(call)
      if (path === KEYS_PATH) return { status: 200, headers: { 'cache-control': 'public, max-age=300' }, body: publishedKeys(FREIGHT_HOST) }
      if (path === '/a2a/v1' && card.protocols.includes('1.0') && card.bindings.includes('JSONRPC')) return rpc(call, false)
      if (path === '/a2a/v0.3' && card.protocols.includes('0.3')) return rpc(call, true)
      if (path.startsWith('/a2a/rest/') && card.protocols.includes('1.0') && card.bindings.includes('HTTP+JSON')) return rest(call, path.slice('/a2a/rest'.length))
      const file = /^\/files\/([^/]+)$/.exec(path)
      if (file && call.method === 'GET') {
        const owner = whoAsks(call)
        if (typeof owner !== 'string') return owner
        const found = files.get(file[1]!)
        if (found) return { status: 200, headers: { 'content-type': found.mediaType!, 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(found.filename!)}` }, body: Buffer.from(found.raw!, 'base64') }
      }
      return { status: 404, body: { error: 'not_found' } }
    },
    state: () => ({
      card: { ...card, address: `${around.at(FREIGHT_HOST)}${CARD_PATH}` },
      habits: settings,
      orders: orders.length,
      shipments: [...shipments.values()],
      tasks: [...tasks.all.values()].map(d => ({
        id: d.task.id, context: d.task.contextId, asked_by: d.owner, state: d.task.status.state, says: d.task.status.message ? wordsOf(d.task.status.message) : null, asked: d.asked.map(m => ({ message: m.messageId, words: wordsOf(m) })),
        artifacts: (d.task.artifacts ?? []).map(a => ({ name: a.name ?? null, parts: a.parts.map(p => (p.raw === undefined ? (p.url ?? p.text ?? p.data) : { file: p.filename ?? null, type: p.mediaType ?? null, bytes: Buffer.byteLength(p.raw, 'base64') })) })),
        lines: [...d.lines].filter(line => line.isOpen).length, call_backs: [...d.callBacks.values()].map(({ config: c }) => ({ id: c.id, url: c.url, signed_in_with: c.authentication?.scheme ?? null, token: c.token !== undefined })),
      })),
      elsewhere,
    }),
    signIns: () => ({ card: `${around.at(FREIGHT_HOST)}${CARD_PATH}`, oauth: { token: `${around.at(SIGN_IN_HOST)}/token`, ...DEV_SIGN_IN.confidential, scope: 'agents.ask' }, key: { header: KEY_HEADER, keys: Object.keys(FREIGHT_KEYS), when: 'after POST /_dev/a2a/card { "sign_in": "key" }' } }),
    messages: () => [...tasks.all.values()].flatMap(d => (d.task.history ?? []).map(m => ({ at: d.task.status.timestamp, from: m.role === 'ROLE_USER' ? d.owner : 'Freight agent', place: `task ${d.task.id.slice(0, 8)}, ${d.task.status.state}`, text: wordsOf(m) }))),
    reset() {
      card = USUAL_CARD
      settings = { ...USUAL }
      shipments = startShipments(around.now())
      orders = []
      elsewhere = []
      files = new Map()
      signedCard = null
      tasks.reset()
    },
  }
}
