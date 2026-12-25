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

export interface ServerOptions {
  protocol: typeof NEWER | typeof OLDER
  tools: MadeUpTool[]
  run(name: string, input: JsonObject): Given
  /** What `Authorization` has to hold. */
  signIn?: string
  /** Answers come as a stream of events, with a message about the progress before them. */
  streams?: boolean
  /** Tools on one page of the list. */
  pageSize?: number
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
  private port = 0
  private lastSession = 0

  constructor(readonly options: ServerOptions) {
    this.tools = options.tools
    this.signIn = options.signIn ?? null
    this.server = createServer((request, response) => void this.answer(request, response).catch((error) => response.destroy(error as Error)))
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

  private async answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(chunk as Buffer)
    const headers = Object.fromEntries(Object.entries(request.headers).map(([name, value]) => [name, String(value)]))
    if (request.method === 'DELETE') {
      this.asked.push({ method: 'DELETE', headers, params: {} })
      return void response.writeHead(this.sessions.delete(headers['mcp-session-id'] ?? '') ? 200 : 404).end()
    }
    if (request.method !== 'POST') return void response.writeHead(405).end()
    const message = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { id?: number; method?: string; params?: JsonObject }
    if (message.method === undefined) {
      this.replies.push(message as JsonObject)
      return void response.writeHead(202).end()
    }
    const { id = null, method, params = {} } = message
    const asked = { method, headers, params }
    this.asked.push(asked)
    if (this.instead?.(asked, response, id)) return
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
        return this.send(response, id, { result: { protocolVersion: OLDER, capabilities: { tools: {} }, serverInfo: { name: 'made-up', version: '1' } } })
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

    if (method === 'tools/list') {
      const { pageSize = this.tools.length || 1 } = this.options
      const from = params.cursor === undefined ? 0 : Number(params.cursor)
      const next = from + pageSize
      return this.send(response, id, { result: { tools: this.tools.slice(from, next), ...(next < this.tools.length ? { nextCursor: String(next) } : {}) } })
    }
    if (method !== 'tools/call') return refuse(this.options.protocol === NEWER ? 404 : 200, -32601, 'Method not found')
    const tool = this.tools.find(({ name }) => name === params.name)
    if (!tool) return refuse(200, -32602, `Unknown tool: ${String(params.name)}`)
    const given = this.options.run(tool.name, params.arguments as JsonObject)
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
    if (method !== 'tools/call') return null
    if (decoded(headers['mcp-name']) !== params.name) return mismatch('Mcp-Name')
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

function decoded(value: string | undefined): string | undefined {
  const base64 = /^=\?base64\?(.*)\?=$/.exec(value ?? '')?.[1]
  return base64 === undefined ? value : Buffer.from(base64, 'base64').toString('utf8')
}
