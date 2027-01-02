/** Odd Records as a program with a state: accounts with keys and tokens, records, and what goes wrong on purpose. */
import http, { type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { JsonObject, ToolCall } from '../../../contracts/index.ts'
import type { SystemFault } from '../../../testing/index.ts'
import { type AppConnector, type AppConnectorOptions, createAppConnector } from '../index.ts'
import { ODD, ODD_FUNCTIONS } from './odd-app.ts'

export interface OddCall {
  method: string
  path: string
  query: URLSearchParams
  headers: IncomingMessage['headers']
  body: string
  account: string
}
interface OddRecord { id: string; name: string | null; internal: string; by: string; version: number; mark?: string | undefined }

export class OddSystem {
  readonly calls: OddCall[] = []
  /** Which links were followed to the stores of files. */
  readonly links: Array<{ link: string; signIn: string | undefined }> = []
  readonly records = new Map<string, OddRecord>([['r-1', { id: 'r-1', name: 'Ada ✓ 你好', internal: 'not for you', by: 'start', version: 1 }]])
  /** Which account a key or a token belongs to. */
  readonly accounts = new Map<string, string>()
  /** The scope that the service writes beside a token. Null: it writes none. */
  scope: string | null = null
  tokens = 0
  fault: SystemFault = 'none'
  private readonly byKey = new Map<string, string>()
  private readonly server = http.createServer((request, response) => void this.answer(request, response))

  static async open(): Promise<OddSystem> {
    const system = new OddSystem()
    await new Promise<void>((resolve) => system.server.listen(0, '127.0.0.1', resolve))
    return system
  }
  get url(): string {
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`
  }
  async close(): Promise<void> {
    this.server.closeAllConnections()
    await new Promise((resolve) => this.server.close(resolve))
  }

  private async answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const parts: Buffer[] = []
    for await (const part of request) parts.push(part as Buffer)
    const body = Buffer.concat(parts).toString('utf8')
    const url = new URL(request.url!, 'http://made-up.test')
    const say = (status: number, value?: unknown, headers: Record<string, string> = {}) => void response.writeHead(status, { ...(value !== undefined && { 'content-type': 'application/json' }), ...headers }).end(value === undefined ? '' : JSON.stringify(value))
    if (url.pathname === '/login.odd.example.test/token') {
      this.tokens++
      const token = `token-${this.tokens}`
      this.accounts.set(token, new URLSearchParams(body).get('grant_type') ?? '')
      return say(200, { access_token: token, token_type: 'Bearer', expires_in: 3600, ...(this.scope !== null && { scope: this.scope }) })
    }
    // a store of files asks for no sign-in: the link holds the right
    if (/^\/(?:[^/]+\.)?shelves\.example\.test\//.test(url.pathname)) {
      this.links.push({ link: request.url!, signIn: request.headers.authorization })
      return say(200, { name: 'Paper 7' })
    }
    const secret = (request.headers.authorization ?? '').replace(/^Bearer /, '').replace(/^Basic (.*)$/, (_, coded: string) => Buffer.from(coded, 'base64').toString('utf8').split(':').slice(1).join(':'))
    const account = this.accounts.get(secret)
    if (account === undefined) return say(401, { message: 'Who are you?' })
    const [host, ...rest] = url.pathname.slice(1).split('/')
    const path = `/${rest.join('/')}`
    this.calls.push({ method: request.method!, path, query: url.searchParams, headers: request.headers, body, account })
    const { fault } = this
    const done = this.work(host!, request, path.replace(/^\/api\/v2/, ''), body, account, url.searchParams.get('mark'))
    if (fault === 'slow') return
    if (fault === 'lost_answer') return void request.socket.destroy()
    if (fault === 'server_error') return say(500, { message: 'Something broke.' })
    say(done.status, done.body, done.headers)
  }

  private work(host: string, { method, headers }: IncomingMessage, path: string, text: string, account: string, mark: string | null): { status: number; body?: unknown; headers?: Record<string, string> } {
    if (host !== 'acme.odd.example.test') return { status: 404, body: { message: `There is no host ${host}.` } }
    if (path === '/me') return { status: 200, body: { user: { id: account, name: `Account ${account}` } } }
    if (path === '/by-skip') return { status: 200, body: { items: [{ id: account }] } }
    const id = decodeURIComponent(/^\/records\/([^/]+)$/.exec(path)?.[1] ?? '')
    if (id !== '') {
      const record = this.records.get(id)
      if (!record) return { status: 404, body: { message: 'There is no such record.' } }
      if (method === 'GET') return { status: 200, body: { record: { ...record, '@odd.version': `v-${record.version}` } } }
      if (headers['if-match'] !== undefined && headers['if-match'] !== `v-${record.version}`) return { status: 412, body: { message: 'Somebody was faster.' } }
      Object.assign(record, { ...(JSON.parse(text || '{}') as object), version: record.version + 1 })
      return { status: 200, body: { result: 'ok' } }
    }
    if (path === '/records' && method === 'GET') return { status: 200, body: { items: [...this.records.values()].filter((one) => mark !== null && one.mark === mark) } }
    if (path === '/records' && method === 'POST') {
      const { id: wanted, name = null, mark: ours } = JSON.parse(text) as { id: string; name?: string; mark?: string }
      const key = `${account} ${String(headers['idempotency-key'])}`
      if (headers['idempotency-key'] === undefined || this.byKey.get(key) !== wanted) {
        if (this.records.has(wanted)) return { status: 409, body: { message: 'There is a record with this id.' } }
        this.byKey.set(key, wanted)
        this.records.set(wanted, { id: wanted, name, internal: '', by: account, version: 1, mark: ours })
      }
      return { status: 201, body: { record: this.records.get(wanted) } }
    }
    return { status: 404, body: { message: `There is no ${path}.` } }
  }
}

export const text = { type: 'string' }
export const callOf = (action: string, input: JsonObject = {}, more: Partial<ToolCall> = {}, operation: JsonObject = {}): ToolCall => ({
  areaId: 'office', connection: 'odd', operation: { app: 'odd', action, version: '1', ...operation }, input, outputSchema: null, forPerson: null, attemptId: null, key: null, expectVersion: null, timeoutMs: 10_000, ...more,
})
export const settingsAt = (url: string, more: JsonObject = {}): JsonObject => ({ app: 'odd', sign_in: 'key', fields: { site: 'acme', mail: 'mia@acme.test' }, made_up: url, ...more })

/** A connector with one connection for each name. */
export const connectorTo = (connections: Record<string, { settings: JsonObject; secret: string | null; scope?: string | null; renew?(): Promise<string> }>, more: Partial<AppConnectorOptions> = {}): AppConnector =>
  createAppConnector({ apps: { odd: ODD }, functions: ODD_FUNCTIONS, connectionOf: async (_area, name) => connections[name] ?? null, ...more })
