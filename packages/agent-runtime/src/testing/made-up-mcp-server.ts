/**
 * Made-up MCP servers over HTTP, one for each version of the protocol. They are as strict as the specification allows, and keep what they
 * were asked. `node:http` and not `Bun.serve`, because only there a connection can be cut without an answer.
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Json, JsonObject } from '../contracts/index.ts'
import type { SystemFault } from './connector-tests.ts'

/** The two versions of the protocol, written here once more: a mistake in the program must not be one here too. */
const NEWER = '2026-07-28'
const OLDER = '2025-11-25'

const ABOUT = { name: 'made-up', version: '1' }

export interface MadeUpTool extends JsonObject {
  name: string
  inputSchema: Json
}

/** What a tool gives: the result of the call, or an error of the protocol. */
export type Given = { result: Record<string, unknown> } | { error: Record<string, unknown>; status?: number }

export interface Asked {
  method: string
  headers: Record<string, string>
  params: JsonObject
}

/** What a server offers. `null` from `read` and `ask`: there is none with this address or name. */
export interface MadeUpContent {
  tools: MadeUpTool[]
  /** `answers`: what came back to the questions of `asks`. */
  run(name: string, input: JsonObject, answers?: JsonObject): Given
  /** Asked before `run`. Its questions, each under a name (`elicitation/create`), or null. */
  asks?(name: string, input: JsonObject): Record<string, JsonObject> | null
  resources?: JsonObject[]
  templates?: JsonObject[]
  read?(uri: string): JsonObject[] | null
  prompts?: JsonObject[]
  /** What the server says about itself. */
  instructions?: string
  /** The messages of a prompt. */
  ask?(name: string, values: Record<string, string>): JsonObject[] | null
}

export interface ServerOptions extends MadeUpContent {
  protocol: typeof NEWER | typeof OLDER
  /** What `Authorization` has to hold. */
  signIn?: string
  /** Refuses a request by its headers, before anything in it is looked at. */
  gate?(asked: Asked): { status: number; headers: Record<string, string> } | null
  /** Answers come as a stream of events, with a message about the progress before them. */
  streams?: boolean
  /** Tools, texts and prompts on one page of their lists. */
  pageSize?: number
  /** Only the older version: a question comes on the stream that the client listens on, and not on that of the call. */
  asksElsewhere?: boolean
}

export class MadeUpServer {
  tools: MadeUpTool[]
  signIn: string | null
  /** Holds for calls of tools, not for the list. `not_reachable` holds for everything. */
  fault: SystemFault = 'none'
  /** Answers in place of the server when it gives true. */
  instead: ((asked: Asked, response: ServerResponse, id: number | null) => boolean) | null = null
  readonly asked: Asked[] = []
  readonly sessions = new Map<string, { isReady: boolean }>()
  /** What a client answered to a question of the server. */
  readonly replies: JsonObject[] = []
  private readonly server
  private readonly listening = new Set<ServerResponse>()
  /** The questions that wait for their answer, by their id. */
  private readonly waiting = new Map<string, (answer: JsonObject) => void>()
  private lastQuestion = 0
  private port = 0
  private lastSession = 0

  constructor(readonly options: ServerOptions) {
    this.tools = options.tools
    this.signIn = options.signIn ?? null
    this.server = createServer((request, response) => void this.handle(request, response))
  }

  get url(): string {
    return `http://127.0.0.1:${this.port}/mcp`
  }

  async open(): Promise<this> {
    await new Promise<void>((resolve) => this.server.listen(this.port, '127.0.0.1', resolve))
    this.port = (this.server.address() as AddressInfo).port
    return this
  }

  async close(): Promise<void> {
    if (!this.server.listening) return
    await new Promise<void>((resolve) => {
      this.server.close(() => resolve())
      this.server.closeAllConnections()
    })
  }

  async setFault(fault: SystemFault): Promise<void> {
    if (fault === 'not_reachable') await this.close()
    else if (!this.server.listening) await this.open()
    this.fault = fault
  }

  callsOf(method: string): Asked[] {
    return this.asked.filter((asked) => asked.method === method)
  }

  /** Several of these can share one address: each gets the requests below its own. */
  handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    return this.answer(request, response).catch((error) => void response.destroy(error as Error))
  }

  private async answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(chunk as Buffer)
    const headers = Object.fromEntries(Object.entries(request.headers).map(([name, value]) => [name, String(value)]))
    if (request.method === 'DELETE') {
      this.asked.push({ method: 'DELETE', headers, params: {} })
      return void response.writeHead(this.sessions.delete(headers['mcp-session-id'] ?? '') ? 200 : 404).end()
    }
    if (request.method === 'GET' && this.instead?.({ method: 'GET', headers, params: {} }, response, null)) return
    if (request.method === 'GET' && this.options.asksElsewhere) {
      this.asked.push({ method: 'GET', headers, params: {} })
      response.writeHead(200, { 'content-type': 'text/event-stream' }).flushHeaders()
      this.listening.add(response)
      return void response.on('close', () => this.listening.delete(response))
    }
    if (request.method !== 'POST') return void response.writeHead(405).end()
    const message = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { id?: number; method?: string; params?: JsonObject }
    if (message.method === undefined) {
      this.replies.push(message as JsonObject)
      this.waiting.get(String(message.id))?.(message as JsonObject)
      return void response.writeHead(202).end()
    }
    const { id = null, method, params = {} } = message
    const asked = { method, headers, params }
    this.asked.push(asked)
    if (this.instead?.(asked, response, id)) return
    const closed = this.options.gate?.(asked)
    if (closed) return void response.writeHead(closed.status, closed.headers).end()
    if (this.signIn !== null && headers.authorization !== this.signIn) return void response.writeHead(401, { 'www-authenticate': 'Bearer error="invalid_token"' }).end()

    const refuse = (status: number, code: number, text: string, data?: Json) => this.send(response, id, { status, error: { code, message: text, ...(data === undefined ? {} : { data }) } })
    if (headers['content-type'] !== 'application/json' || headers.accept !== 'application/json, text/event-stream') return refuse(415, -32600, 'Wrong kind of content')
    if (this.options.protocol === NEWER) {
      const problem = this.newerProblem(asked)
      if (problem) return refuse(...problem)
    } else {
      if (method === 'initialize') {
        const session = `session-${++this.lastSession}`
        this.sessions.set(session, { isReady: false })
        response.setHeader('mcp-session-id', session)
        return this.send(response, id, { result: { protocolVersion: OLDER, ...this.offers(), serverInfo: ABOUT } })
      }
      const version = headers['mcp-protocol-version']
      if (version !== undefined && version !== OLDER) return refuse(400, -32000, 'Bad Request: Unsupported protocol version')
      const name = headers['mcp-session-id']
      if (name === undefined) return refuse(400, -32000, 'Bad Request: No session')
      const session = this.sessions.get(name)
      if (!session) return refuse(404, -32001, 'Session not found')
      if (method === 'notifications/initialized') {
        session.isReady = true
        return void response.writeHead(202).end()
      }
      if (!session.isReady) return refuse(400, -32000, 'Bad Request: Not ready')
    }

    if (method === 'server/discover' && this.options.protocol === NEWER) return this.send(response, id, { result: { supportedVersions: [NEWER], ...this.offers(), _meta: { 'io.modelcontextprotocol/serverInfo': ABOUT } } })
    const lists: Record<string, [string, JsonObject[] | undefined]> = {
      'tools/list': ['tools', this.tools],
      'resources/list': ['resources', this.options.resources],
      'resources/templates/list': ['resourceTemplates', this.options.templates],
      'prompts/list': ['prompts', this.options.prompts],
    }
    const [part, items] = lists[method] ?? []
    if (part && items) {
      const { pageSize = items.length || 1 } = this.options
      const from = params.cursor === undefined ? 0 : Number(params.cursor)
      const next = from + pageSize
      return this.send(response, id, { result: { [part]: items.slice(from, next), ...(next < items.length ? { nextCursor: String(next) } : {}) } })
    }
    if (method === 'resources/read' && this.options.read) {
      const contents = this.options.read(String(params.uri))
      return contents ? this.send(response, id, { result: { contents } }) : refuse(200, this.options.protocol === NEWER ? -32602 : -32002, `Resource not found: ${String(params.uri)}`)
    }
    if (method === 'prompts/get' && this.options.ask) {
      const messages = this.options.prompts?.some(({ name }) => name === params.name) ? this.options.ask(String(params.name), (params.arguments ?? {}) as Record<string, string>) : null
      return messages ? this.send(response, id, { result: { messages } }) : refuse(200, -32602, `Unknown prompt: ${String(params.name)}`)
    }
    if (method !== 'tools/call') return refuse(this.options.protocol === NEWER ? 404 : 200, -32601, 'Method not found')
    const tool = this.tools.find(({ name }) => name === params.name)
    if (!tool) return refuse(200, -32602, `Unknown tool: ${String(params.name)}`)
    const input = params.arguments as JsonObject
    const questions = params.inputResponses === undefined ? (this.options.asks?.(tool.name, input) ?? null) : null
    if (questions && this.options.protocol === NEWER) return this.send(response, id, { result: { resultType: 'input_required', inputRequests: questions, requestState: stateOf(tool.name, input) } })
    if (params.inputResponses !== undefined && params.requestState !== stateOf(tool.name, input)) return refuse(200, -32602, 'Unknown requestState')
    if (questions) return void this.askOnStream(response, questions).then((answers) => this.last(response, id, this.options.run(tool.name, input, answers)))
    const given = this.options.run(tool.name, input, params.inputResponses as JsonObject | undefined)
    switch (this.fault) {
      case 'lost_answer':
        return void request.socket.destroy()
      case 'server_error':
        return void response.writeHead(500, { 'content-type': 'text/plain' }).end('Internal Server Error')
      case 'slow':
        // with a stream, the headers are there and nothing comes after them
        if (this.options.streams) response.writeHead(200, { 'content-type': 'text/event-stream' }).flushHeaders()
        return
      default:
        return this.send(response, id, given)
    }
  }

  private offers(): Record<string, unknown> {
    const { tools, read, prompts, instructions } = this.options
    return { capabilities: { ...(tools.length > 0 && { tools: {} }), ...(read && { resources: {} }), ...(prompts && { prompts: {} }) }, ...(instructions !== undefined && { instructions }) }
  }

  /** The older version asks on a stream, and the call goes on when the answers came. */
  private async askOnStream(response: ServerResponse, questions: Record<string, JsonObject>): Promise<JsonObject> {
    response.writeHead(200, { 'content-type': 'text/event-stream' }).flushHeaders()
    const answers: JsonObject = {}
    for (const [name, { method, params }] of Object.entries(questions)) {
      const id = `question-${++this.lastQuestion}`
      const answered = new Promise<JsonObject>((resolve) => this.waiting.set(id, resolve))
      const text = `event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n\n`
      for (const stream of this.options.asksElsewhere ? this.listening : [response]) stream.write(text)
      const answer = await answered
      this.waiting.delete(id)
      answers[name] = answer.result ?? { action: 'cancel' }
    }
    return answers
  }

  private last(response: ServerResponse, id: number | null, given: Given): void {
    response.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id, ...('result' in given ? { result: given.result } : { error: given.error }) })}\n\n`)
  }

  /** What the newer version checks at each request. */
  private newerProblem({ method, headers, params }: Asked): [number, number, string, Json?] | null {
    const meta = (params._meta ?? {}) as JsonObject
    const version = headers['mcp-protocol-version']
    const mismatch = (what: string): [number, number, string] => [400, -32020, `Header mismatch: ${what}`]
    if (method === 'initialize') return [404, -32601, 'Method not found']
    if (version === undefined || version !== meta['io.modelcontextprotocol/protocolVersion']) return mismatch('MCP-Protocol-Version')
    if (version !== NEWER) return [400, -32022, 'Unsupported protocol version', { supported: [NEWER], requested: version }]
    if (typeof meta['io.modelcontextprotocol/clientInfo'] !== 'object' || typeof meta['io.modelcontextprotocol/clientCapabilities'] !== 'object') return [400, -32602, 'Missing _meta']
    if (headers['mcp-method'] !== method) return mismatch('Mcp-Method')
    const named = { 'tools/call': params.name, 'prompts/get': params.name, 'resources/read': params.uri }[method]
    if (decoded(headers['mcp-name']) !== named) return mismatch('Mcp-Name')
    if (method !== 'tools/call') return null
    const schema = this.tools.find(({ name }) => name === params.name)?.inputSchema as { properties?: Record<string, JsonObject> } | undefined
    for (const [field, value] of Object.entries(params.arguments as JsonObject)) {
      const mark = schema?.properties?.[field]?.['x-mcp-header']
      if (typeof mark === 'string' && decoded(headers[`mcp-param-${mark.toLowerCase()}`]) !== String(value)) return mismatch(`Mcp-Param-${mark}`)
    }
    return null
  }

  send(response: ServerResponse, id: number | null, given: { status?: number } & Given): void {
    const { status = 200 } = given
    const said = 'result' in given ? { result: this.options.protocol === NEWER ? { resultType: 'complete', ...given.result } : given.result } : { error: given.error }
    const text = JSON.stringify({ jsonrpc: '2.0', id, ...said })
    if (!this.options.streams || status !== 200) return void response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' }).end(text)
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    response.write('id: 1\ndata: \n\n: still here\r\n')
    response.write(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/progress', params: { progress: 1 } })}\n\n`)
    // in two pieces, cut in the middle of a character when there is one of several bytes
    const bytes = Buffer.from(`event: message\r\nid: 2\r\ndata: ${text}\r\n\r\n`, 'utf8')
    const cut = bytes.findIndex((byte) => byte > 0x7f) + 1 || 20
    response.write(bytes.subarray(0, cut))
    // and it is not ended: a client that waits for the end waits for ever
    setImmediate(() => response.write(bytes.subarray(cut)))
  }
}

/** What the newer version gives a client to bring back, and nothing that it can read anything from. */
const stateOf = (tool: string, input: JsonObject): string => Buffer.from(`${tool}:${JSON.stringify(input)}`).toString('base64url')

function decoded(value: string | undefined): string | undefined {
  const base64 = /^=\?base64\?(.*)\?=$/.exec(value ?? '')?.[1]
  return base64 === undefined ? value : Buffer.from(base64, 'base64').toString('utf8')
}
