/**
 * MCH-9 (#2334): addresses of this process for the runners on customers' machines. The gateway, `callRunner` and the readiness checks open a runner's
 * `endpoint` (a WebSocket and a health address) and know nothing of machines. For a runner on one, that address is a listener on 127.0.0.1 of this process, with a
 * path that nobody can guess, and what is said there goes through the connection of the machine (./hub.ts). The runner checks the platform's token on it as on
 * every other connection.
 */
import { randomBytes } from 'node:crypto'
import type { Server, ServerWebSocket } from 'bun'
import type { RunnerEndpoint } from '../runners/provider.ts'
import { oneAnswer } from './calls.ts'
import type { MachineHub } from './hub.ts'
import { HealthAnswer, readAs, WS_HEADERS, WS_OPENED } from './wire/messages.ts'
import { CLOSED, type MuxStream } from './wire/mux.ts'

const HEALTH_MS = 10_000
/** So much may wait on its way to a runner; whoever sends more is cut off, as on a connection that is stuck. */
const WAITING_BYTES = 32 * 1024 * 1024

interface Data {
  stream: MuxStream
  /** Whoever reads the stream is there. */
  taken(): void
}

export class LoopbackBridge {
  private readonly secret = randomBytes(24).toString('base64url')
  private server: Server<Data> | null = null

  constructor(private readonly hub: MachineHub) {}

  endpointOf(orgId: string, machineId: string, ref: string): RunnerEndpoint {
    this.server ??= this.start()
    const path = `127.0.0.1:${this.server.port}/${this.secret}/${orgId}/${machineId}/${encodeURIComponent(ref)}`
    return { rpcUrl: `ws://${path}/rpc`, healthUrl: `http://${path}/health` }
  }

  private start(): Server<Data> {
    return Bun.serve<Data>({
      hostname: '127.0.0.1',
      port: 0,
      development: false,
      fetch: (request, server) => this.answer(request, server),
      websocket: {
        maxPayloadLength: 64 * 1024 * 1024,
        idleTimeout: 0,
        backpressureLimit: WAITING_BYTES,
        open: (ws) => (ws.data.stream.handle(this.outOf(ws)), ws.data.taken()),
        message(ws, message) {
          const { stream } = ws.data
          stream.send(typeof message === 'string' ? message : new Uint8Array(message))
          if (stream.queuedBytes > WAITING_BYTES) ws.close(1013, 'the machine does not keep up')
        },
        close: (ws, code, reason) => ws.data.stream.close(code === 1005 || code === 1006 ? CLOSED.gone : code, reason),
        drain: (ws) => waiting.get(ws)?.(),
      },
    })
  }

  private outOf(ws: ServerWebSocket<Data>) {
    return {
      async onMessage(message: string | Uint8Array) {
        const sent = typeof message === 'string' ? ws.sendText(message) : ws.sendBinary(message)
        if (sent === -1) await new Promise<void>((resolve) => waiting.set(ws, () => (waiting.delete(ws), resolve())))
      },
      onClose(code: number, reason: string) {
        waiting.get(ws)?.()
        ws.close(isSendable(code) ? code : 1001, reason)
      },
    }
  }

  private async answer(request: Request, server: Server<Data>): Promise<Response | undefined> {
    const [, secret, orgId, machineId, ref, what] = new URL(request.url).pathname.split('/')
    if (secret !== this.secret || !orgId || !machineId || !ref) return new Response('Not found.', { status: 404 })
    const name = decodeURIComponent(ref)
    try {
      if (what === 'health') {
        const stream = await this.hub.open(orgId, machineId, { k: 'health', ref: name })
        const said = readAs(HealthAnswer, await oneAnswer(stream, HEALTH_MS))
        return said?.status ? new Response(said.body, { status: said.status, headers: { 'content-type': 'application/json' } }) : new Response('The runner does not answer.', { status: 502 })
      }
      if (what !== 'rpc') return new Response('Not found.', { status: 404 })
      const headers: Record<string, string> = {}
      for (const name of WS_HEADERS) {
        const value = request.headers.get(name)
        if (value !== null) headers[name] = value
      }
      const stream = await this.hub.open(orgId, machineId, { k: 'ws', ref: name, headers })
      const taken = await runnerOpened(stream, request.signal)
      // as a port on which nobody listens yet: the gateway tries again while a runner starts
      if (!taken) return new Response('The runner does not answer.', { status: 502 })
      if (server.upgrade(request, { data: { stream, taken } })) return undefined
      stream.close(CLOSED.protocol, 'no WebSocket')
      return new Response('Expected a WebSocket.', { status: 426 })
    } catch {
      return new Response('The machine of this runner is away.', { status: 503 })
    }
  }

  close(): void {
    void this.server?.stop(true)
    this.server = null
  }
}

/** Waits until the runner opened its side. What the runner says then stays on its way until the function that comes back was called; null: it did not open. */
function runnerOpened(stream: MuxStream, signal: AbortSignal): Promise<(() => void) | null> {
  return new Promise((resolve) => {
    const gone = () => stream.close(CLOSED.gone, 'nobody waits')
    const over = (taken: (() => void) | null) => {
      signal.removeEventListener('abort', gone)
      resolve(taken)
    }
    signal.addEventListener('abort', gone)
    stream.handle({
      onMessage: (message) => (message === WS_OPENED ? new Promise<void>((taken) => over(taken)) : stream.close(CLOSED.protocol, 'something else came first')),
      onClose: () => over(null),
    })
  })
}

const waiting = new WeakMap<ServerWebSocket<Data>, () => void>()
const isSendable = (code: number): boolean => code === 1000 || (code >= 1007 && code <= 1014) || (code >= 3000 && code <= 4999) || code === 1001 || code === 1002 || code === 1003
