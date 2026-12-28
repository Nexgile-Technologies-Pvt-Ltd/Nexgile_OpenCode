/** Ledgerly as the business system of a connection, and a server that sends every byte that a test writes down. */
import { createHash } from 'node:crypto'
import net, { type AddressInfo } from 'node:net'
import { DEV_LEDGERLY, startFakeBusiness, type FakeBusiness, type World } from '../../../../../../infra/dev/fake-business.ts'
import type { JsonObject, ToolCall } from '../../../contracts/index.ts'
import { createHttpConnector, type HttpConnection, type HttpConnector, type HttpConnectorOptions, type HttpSettings } from '../index.ts'

export const text = (more: JsonObject = {}): JsonObject => ({ type: 'string', ...more })
export const object = (properties: JsonObject, required: string[] = []): JsonObject => ({ type: 'object', properties, required })

/** One call as the gateway makes it. */
export const callOf = (operation: JsonObject, input: JsonObject = {}, more: Partial<ToolCall> = {}): ToolCall => ({
  areaId: 'finance', connection: 'ledger', operation, input, outputSchema: null, forPerson: null, attemptId: null, key: null, expectVersion: null, timeoutMs: 10_000, ...more,
})

/** A connector to one connection whose settings and secret a test can change. */
export function connected(settings: Partial<HttpSettings> & { url: string }, secret: string | null = null, more: Partial<HttpConnectorOptions> = {}): { connection: HttpConnection; connector: HttpConnector } {
  const connection: HttpConnection = { settings: { sign_in: 'none', ...settings } as JsonObject, secret }
  const connector = createHttpConnector({ connectionOf: async (areaId, name) => (areaId === 'finance' && name === 'ledger' ? connection : null), ...more })
  return { connection, connector }
}

/** The ways to sign in that Ledgerly knows. */
export const SIGN_INS = {
  header: { sign_in: () => ({ header: 'X-Api-Key' }), secret: DEV_LEDGERLY.apiKeys.clerk },
  basic: { sign_in: () => ({ basic: { user: DEV_LEDGERLY.basic.user } }), secret: DEV_LEDGERLY.basic.password },
  oauth: { sign_in: (base: string) => ({ oauth: { token_url: `${base}${DEV_LEDGERLY.oauth.tokenPath}`, client_id: DEV_LEDGERLY.oauth.clientId } }), secret: DEV_LEDGERLY.oauth.clientSecret },
} as const satisfies Record<string, { sign_in(base: string): HttpSettings['sign_in']; secret: string }>

let business: Promise<FakeBusiness> | null = null
/** The process of a test file has one server for all its tests; each of them gets a world of its own. */
export async function openLedgerly(start: JsonObject): Promise<World> {
  business ??= startFakeBusiness({ port: 0 })
  return (await business).openWorld({ ledgerly: start })
}
export async function closeLedgerly(): Promise<void> {
  await (await business)?.stop()
  business = null
}

/** Filely, which takes and gives files, in a world of its own. */
export async function openFilely(start: JsonObject = {}): Promise<World> {
  business ??= startFakeBusiness({ port: 0 })
  return (await business).openWorld({ filely: start })
}

/** The next calls to this world go wrong in this way. */
export async function orderFault(world: World, order: JsonObject | null): Promise<void> {
  const response = await fetch(`${world.url}/_dev/faults`, order === null ? { method: 'DELETE' } : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(order) })
  if (!response.ok) throw new Error(`The fault was not taken: ${await response.text()}`)
}

/** An address where nobody listens. */
export async function closedPort(): Promise<number> {
  const server = net.createServer()
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  await new Promise((resolve) => server.close(resolve))
  return port
}

export interface SeenRequest {
  line: string
  headers: Record<string, string>
  body: string
  /** Of the bytes of the body, in hexadecimal digits. */
  sha256: string
  /** Which connection it came on, counted from 1. */
  connection: number
}

export interface WireServer {
  url: string
  seen: SeenRequest[]
  close(): Promise<void>
}

/** Answers each request with what `reply` gives: bytes as they go over the wire, or work on the socket itself. */
export async function openWire(reply: (request: SeenRequest, socket: net.Socket, count: number) => string | Uint8Array | void | Promise<string | Uint8Array | void>, host = '127.0.0.1'): Promise<WireServer> {
  const seen: SeenRequest[] = []
  const sockets = new Set<net.Socket>()
  let connections = 0
  const server = net.createServer((socket) => {
    const connection = ++connections
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket)).on('error', () => {})
    let rest: Buffer = Buffer.alloc(0)
    socket.on('data', (part: Buffer) => {
      rest = Buffer.concat([rest, part])
      for (;;) {
        const end = rest.indexOf('\r\n\r\n')
        if (end < 0) return
        const [line, ...heads] = rest.subarray(0, end).toString('latin1').split('\r\n')
        const headers = Object.fromEntries(heads.map((head) => [head.slice(0, head.indexOf(':')).toLowerCase(), head.slice(head.indexOf(':') + 1).trim()]))
        const length = Number(headers['content-length'] ?? 0)
        if (rest.length < end + 4 + length) return
        const body = rest.subarray(end + 4, end + 4 + length)
        const request = { line: line!, headers, body: body.toString('utf8'), sha256: createHash('sha256').update(body).digest('hex'), connection }
        rest = rest.subarray(end + 4 + length)
        seen.push(request)
        void Promise.resolve(reply(request, socket, seen.length)).then((bytes) => { if (bytes !== undefined && !socket.destroyed) socket.write(bytes) })
      }
    })
  })
  await new Promise<void>((resolve) => server.listen(0, host, resolve))
  const { port } = server.address() as AddressInfo
  return {
    url: `http://${host.includes(':') ? `[${host}]` : host}:${port}`,
    seen,
    async close() {
      for (const socket of sockets) socket.destroy()
      await new Promise((resolve) => server.close(resolve))
    },
  }
}

/** An answer as it goes over the wire. */
export function answer(status: number, body: string | Uint8Array = '', headers: Record<string, string> = {}): Uint8Array {
  const bytes = typeof body === 'string' ? Buffer.from(body, 'utf8') : body
  const heads = { ...(bytes.length > 0 ? { 'content-type': 'application/json' } : {}), 'content-length': String(bytes.length), ...headers }
  return Buffer.concat([Buffer.from(`HTTP/1.1 ${status} Made up\r\n${Object.entries(heads).map(([name, value]) => `${name}: ${value}\r\n`).join('')}\r\n`, 'latin1'), bytes])
}
