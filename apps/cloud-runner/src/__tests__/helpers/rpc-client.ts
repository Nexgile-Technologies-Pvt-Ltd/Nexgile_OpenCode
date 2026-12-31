/**
 * A small WebSocket RPC client for the runner tests (Bun's own WebSocket; no `ws` dependency):
 * the handshake, requests, pushes and the close code, plus a raw upgrade probe for HTTP statuses.
 */
import { randomBytes, randomUUID } from 'node:crypto'
import http from 'node:http'
import { PROTOCOL_VERSION } from '@nexgile/shared/protocol'

export type Envelope = Record<string, unknown> & { type: string; id?: string; channel?: string; args?: unknown[]; result?: unknown; error?: { code: string; message: string }; /** An event: when it came here. */ receivedAt?: number }

export class HandshakeRefused extends Error {
  constructor(readonly closeCode: number, readonly closeReason: string, readonly errorCode: string | undefined) {
    super(`handshake refused: ${closeCode} ${closeReason}${errorCode ? ` (${errorCode})` : ''}`)
  }
}

export interface RpcConn {
  ack: Envelope
  clientId: string
  events: Envelope[]
  /** Resolves when the socket closes, with its close code. */
  closed: Promise<{ code: number; reason: string }>
  request(channel: string, ...args: unknown[]): Promise<Envelope>
  /** `request` that returns the result or throws the error code. */
  invoke<T = unknown>(channel: string, ...args: unknown[]): Promise<T>
  waitEvent(channel: string, timeoutMs?: number): Promise<Envelope>
  sendRaw(data: string): void
  close(): Promise<void>
}

export interface ConnectOptions {
  origin?: string
  /** More headers on the upgrade request (a gateway's `traceparent`, RUN-12). */
  headers?: Record<string, string>
  workspaceId?: string
  timeoutMs?: number
  /** Client capabilities to advertise, with their answers (as the web app's host does, WEB-02). */
  capabilities?: Record<string, (...args: unknown[]) => unknown>
}

export function connectRpc(url: string, token: string, opts: ConnectOptions = {}): Promise<RpcConn> {
  return new Promise((resolve, reject) => {
    const headers = { ...(opts.headers ?? {}), ...(opts.origin ? { Origin: opts.origin } : {}) }
    const ws = new WebSocket(url, Object.keys(headers).length > 0 ? ({ headers } as unknown as string[]) : undefined)
    const events: Envelope[] = []
    const waiting = new Map<string, (env: Envelope) => void>()
    const eventWaiters: Array<{ channel: string; resolve: (e: Envelope) => void }> = []
    let acked = false
    let refusal: string | undefined
    let resolveClosed!: (v: { code: number; reason: string }) => void
    const closed = new Promise<{ code: number; reason: string }>(r => { resolveClosed = r })
    const timer = setTimeout(() => {
      if (!acked) {
        ws.close()
        reject(new Error('no handshake_ack in time'))
      }
    }, opts.timeoutMs ?? 10_000)

    ws.onopen = () => {
      const clientCapabilities = Object.keys(opts.capabilities ?? {})
      ws.send(JSON.stringify({
        id: randomUUID(),
        type: 'handshake',
        protocolVersion: PROTOCOL_VERSION,
        token,
        ...(opts.workspaceId ? { workspaceId: opts.workspaceId } : {}),
        ...(clientCapabilities.length ? { clientCapabilities } : {}),
      }))
    }
    ws.onmessage = (msg) => {
      const env = JSON.parse(String(msg.data)) as Envelope
      if (env.type === 'handshake_ack') {
        acked = true
        clearTimeout(timer)
        const request = (channel: string, ...args: unknown[]) => new Promise<Envelope>((res) => {
          const id = randomUUID()
          waiting.set(id, res)
          ws.send(JSON.stringify({ id, type: 'request', channel, args }))
        })
        resolve({
          ack: env,
          clientId: env.clientId as string,
          events,
          closed,
          request,
          async invoke<T>(channel: string, ...args: unknown[]) {
            const answer = await request(channel, ...args)
            if (answer.error) throw Object.assign(new Error(`${channel}: ${answer.error.code} ${answer.error.message}`), { code: answer.error.code })
            return answer.result as T
          },
          waitEvent(channel, timeoutMs = 5_000) {
            const seen = events.find(e => e.channel === channel)
            if (seen) return Promise.resolve(seen)
            return new Promise((res, rej) => {
              const t = setTimeout(() => rej(new Error(`no ${channel} event in ${timeoutMs} ms`)), timeoutMs)
              eventWaiters.push({ channel, resolve: e => { clearTimeout(t); res(e) } })
            })
          },
          sendRaw: data => ws.send(data),
          close: async () => {
            if (ws.readyState !== WebSocket.CLOSED) ws.close()
            await closed
          },
        })
        return
      }
      if (env.type === 'error' && !acked) {
        refusal = env.error?.code
        return
      }
      // The server asking this client to use one of its capabilities
      if (env.type === 'request' && env.id && env.channel) {
        const answer = opts.capabilities?.[env.channel]
        void (async () => {
          try {
            if (!answer) throw Object.assign(new Error(`No handler for: ${env.channel}`), { code: 'CHANNEL_NOT_FOUND' })
            ws.send(JSON.stringify({ id: env.id, type: 'response', channel: env.channel, result: await answer(...(env.args ?? [])) }))
          } catch (error) {
            const code = (error as { code?: string }).code ?? 'HANDLER_ERROR'
            ws.send(JSON.stringify({ id: env.id, type: 'response', channel: env.channel, error: { code, message: (error as Error).message } }))
          }
        })()
        return
      }
      if (env.type === 'response' && env.id && waiting.has(env.id)) {
        waiting.get(env.id)!(env)
        waiting.delete(env.id)
        return
      }
      if (env.type === 'event') {
        events.push(Object.assign(env, { receivedAt: Date.now() }))
        for (let i = eventWaiters.length - 1; i >= 0; i--) {
          if (eventWaiters[i]!.channel === env.channel) {
            eventWaiters[i]!.resolve(env)
            eventWaiters.splice(i, 1)
          }
        }
      }
    }
    ws.onclose = (e) => {
      clearTimeout(timer)
      resolveClosed({ code: e.code, reason: e.reason })
      if (!acked) reject(new HandshakeRefused(e.code, e.reason, refusal))
    }
    ws.onerror = () => { /* the close event follows */ }
  })
}

/** Connects and returns the refusal (throws when the handshake was accepted). */
export async function expectRefusal(url: string, token: string, opts: ConnectOptions = {}): Promise<HandshakeRefused> {
  try {
    const conn = await connectRpc(url, token, opts)
    await conn.close()
  } catch (error) {
    if (error instanceof HandshakeRefused) return error
    throw error
  }
  throw new Error('the handshake was accepted')
}

/** An upgrade request without a WebSocket client: 101 when taken, the HTTP status when refused, or 'refused' when nothing listens. */
export function probeUpgrade(port: number, origin?: string): Promise<number | 'refused'> {
  return new Promise((resolve) => {
    const req = http.request({
      host: '127.0.0.1',
      port,
      path: '/',
      headers: { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': randomBytes(16).toString('base64'), ...(origin ? { Origin: origin } : {}) },
    })
    req.on('upgrade', (_res, socket) => { socket.destroy(); resolve(101) })
    req.on('response', (res) => { res.resume(); resolve(res.statusCode ?? 0) })
    req.on('error', () => resolve('refused'))
    req.end()
  })
}

/** A socket that opens and never sends a handshake; resolves with the close code. */
export function silentSocket(url: string): Promise<{ code: number; reason: string; ms: number }> {
  return new Promise((resolve) => {
    const started = performance.now()
    const ws = new WebSocket(url)
    ws.onclose = e => resolve({ code: e.code, reason: e.reason, ms: performance.now() - started })
  })
}
