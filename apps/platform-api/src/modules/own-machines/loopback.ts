/**
 * MCH-9 (#2334): addresses of this process for the runners on customers' machines. The gateway, `callRunner`, the readiness checks and the door of the previews
 * open a runner's `endpoint` (its port for WebSockets and HTTP, and a health address) and know nothing of machines. For a runner on one, that address is a
 * listener on 127.0.0.1 of this process, with a path that nobody can guess, and what is said there goes through the connection of the machine (./hub.ts). The
 * runner checks the platform's token on it as on every other connection.
 */
import { randomBytes } from 'node:crypto'
import { PREVIEW_CALL_PREFIX } from '@nexgile/platform-client/internal'
import type { Server } from 'bun'
import type { RunnerEndpoint } from '../runners/provider.ts'
import { oneAnswer } from './calls.ts'
import type { MachineHub } from './hub.ts'
import { askThrough } from './wire/http.ts'
import { HealthAnswer, headersToPassOn, PreviewAnswer, protocolOfOpened, readAs, WS_HEADERS, WS_OPENED, type PreviewAsk } from './wire/messages.ts'
import { CLOSED, type MuxStream } from './wire/mux.ts'
import { firstOf, tiedHandlers, WAITING_BYTES, type Tied } from './wire/sockets.ts'

const HEALTH_MS = 10_000
/** Longer than every body that a visitor may send: the door in front of the previews says what is too long. */
const BODY_BYTES = 8 * 1024 ** 3
/** On an answer that is nobody's: the request did not come to the runner. A runner of our own would have refused the connection. */
export const NOT_REACHED_HEADER = 'x-nexgile-not-reached'

const notReached = (status: 502 | 503, words: string): Response => new Response(words, { status, headers: { [NOT_REACHED_HEADER]: '1' } })

export class LoopbackBridge {
  private readonly secret = randomBytes(24).toString('base64url')
  private server: Server<Tied> | null = null

  constructor(private readonly hub: Pick<MachineHub, 'open'>) {}

  endpointOf(orgId: string, machineId: string, ref: string): RunnerEndpoint {
    this.server ??= this.start()
    const path = `127.0.0.1:${this.server.port}/${this.secret}/${orgId}/${machineId}/${encodeURIComponent(ref)}`
    return { rpcUrl: `ws://${path}/rpc`, healthUrl: `http://${path}/health` }
  }

  private start(): Server<Tied> {
    return Bun.serve<Tied>({
      hostname: '127.0.0.1',
      port: 0,
      development: false,
      // an app decides itself how long it takes for its next word
      idleTimeout: 0,
      maxRequestBodySize: BODY_BYTES,
      fetch: (request, server) => this.answer(request, server),
      websocket: { maxPayloadLength: 64 * 1024 * 1024, idleTimeout: 0, backpressureLimit: WAITING_BYTES, ...tiedHandlers('the machine does not keep up') },
    })
  }

  private async answer(request: Request, server: Server<Tied>): Promise<Response | undefined> {
    const url = new URL(request.url)
    const [, secret, orgId, machineId, ref, what] = url.pathname.split('/')
    if (secret !== this.secret || !orgId || !machineId || !ref) return new Response('Not found.', { status: 404 })
    const name = decodeURIComponent(ref)
    try {
      if (what === 'health') {
        const stream = await this.hub.open(orgId, machineId, { k: 'health', ref: name })
        const said = readAs(HealthAnswer, await oneAnswer(stream, HEALTH_MS))
        return said?.status ? new Response(said.body, { status: said.status, headers: { 'content-type': 'application/json' } }) : notReached(502, 'The runner does not answer.')
      }
      if (what === 'rpc') {
        const headers: Record<string, string> = {}
        for (const name of WS_HEADERS) {
          const value = request.headers.get(name)
          if (value !== null) headers[name] = value
        }
        return await this.join(request, server, await this.hub.open(orgId, machineId, { k: 'ws', ref: name, headers }), (first) => (first === WS_OPENED ? '' : null))
      }
      const before = `/${secret}/${orgId}/${machineId}/${ref}${PREVIEW_CALL_PREFIX}`
      if (!url.pathname.startsWith(`${before}/`)) return new Response('Not found.', { status: 404 })
      const stream = await this.hub.open(orgId, machineId, { k: 'preview', ref: name })
      const isSocket = request.headers.get('upgrade')?.toLowerCase() === 'websocket'
      stream.send(JSON.stringify({ method: request.method, path: url.pathname.slice(before.length) + url.search, headers: headersToPassOn(request.headers), isSocket } satisfies PreviewAsk))
      if (isSocket) return await this.join(request, server, stream, protocolOfOpened)
      return await askThrough(stream, request, {
        headOf(message) {
          const head = readAs(PreviewAnswer, message)
          return head && { status: head.status, headers: new Headers(head.headers) }
        },
        gone: () => notReached(502, 'The runner does not answer.'),
      })
    } catch {
      return notReached(503, 'The machine of this runner is away.')
    }
  }

  /** Ties the WebSocket that `request` asks for to a stream, once the other side opened its own. `protocolOf`: the subprotocol from its first message; null: it says something else. */
  private async join(request: Request, server: Server<Tied>, stream: MuxStream, protocolOf: (first: string | Uint8Array) => string | null): Promise<Response | undefined> {
    const first = await firstOf(stream, request.signal)
    const protocol = first && protocolOf(first.message)
    // as a port on which nobody listens yet: the gateway tries again while a runner starts
    if (!first || protocol === null) {
      stream.close(CLOSED.protocol, 'something else came first')
      return notReached(502, 'The runner does not answer.')
    }
    if (server.upgrade(request, { data: { stream, go: first.go }, ...(protocol && { headers: { 'sec-websocket-protocol': protocol } }) })) return undefined
    stream.close(CLOSED.protocol, 'no WebSocket')
    return new Response('Expected a WebSocket.', { status: 426 })
  }

  close(): void {
    void this.server?.stop(true)
    this.server = null
  }
}
