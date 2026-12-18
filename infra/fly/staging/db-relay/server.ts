/**
 * The relay of staging's database for machines that can only send HTTPS out (docs/cloud/fly.md, "The relay on port
 * 443"): a Claude Code web session, or an office network that closes port 5432. `bun run local:dev` uses it by
 * itself when the database's own port does not answer (scripts/local-dev-tunnel.ts).
 *
 * It is a pipe and nothing else. A client opens a stream here, over a WebSocket or over plain HTTPS requests, and
 * every byte of it goes to ONE address, the database's public port, which is set where the relay is deployed and
 * never by a client. The relay holds no password and no key: the client runs PostgreSQL's own TLS through the pipe
 * and checks the server's certificate itself, so what passes here is ciphertext, and the database admits the same
 * two developers' logins it admits on its public port (pg_hba.conf). It opens nothing that port does not open.
 *
 *   GET  /healthz                   200 "ok"
 *   GET  /v1/pg   (Upgrade)         a WebSocket: binary messages in both directions are the stream
 *   POST /v1/poll/open              200 {"id": "..."}: the same stream for a client whose proxy passes no WebSocket
 *   POST /v1/poll/<id>/send         the body goes to the database; 204
 *   POST /v1/poll/<id>/recv         what the database sent, 200; nothing within the wait, 204; the stream ended, 410
 *   POST /v1/poll/<id>/close        204
 *
 * Settings: RELAY_TARGET_HOST, RELAY_TARGET_PORT (required), RELAY_PORT (8080), RELAY_MAX_STREAMS (120),
 * RELAY_MAX_STREAMS_PER_CLIENT (24). It logs one JSON line when a stream opens and one when it ends, with the
 * client's address and byte counts, never the bytes.
 */
import type { Server, ServerWebSocket } from 'bun'
import { randomBytes } from 'node:crypto'
import net from 'node:net'

export interface RelayOptions {
  /** 0 picks a free port (tests). */
  port: number
  hostname?: string
  /** Where every stream goes. Never taken from a request. */
  target: { host: string; port: number }
  maxStreams?: number
  maxStreamsPerClient?: number
  /** How long a `recv` waits for bytes before it answers 204. */
  pollWaitMs?: number
  /** A polled stream nobody asked about for this long is closed. */
  pollIdleMs?: number
  log?: (event: Record<string, unknown>) => void
}

export interface Relay {
  port: number
  /** Streams open now, of both kinds. */
  streams(): number
  stop(): Promise<void>
}

/** Bytes of a polled stream the relay holds before it stops reading from the database. */
const POLL_HIGH_WATER = 4 * 1024 * 1024
const POLL_LOW_WATER = 1024 * 1024
/** The most one `recv` answers with. */
const POLL_MAX_RESPONSE = 1024 * 1024
const CONNECT_TIMEOUT_MS = 10_000
const MAX_BODY = 2 * 1024 * 1024

interface WsData {
  client: string
  upstream: net.Socket | null
  /** What the client sent before the database's port answered. */
  pending: Uint8Array[]
  connected: boolean
  up: number
  down: number
  openedAt: number
}

interface PollStream {
  client: string
  upstream: net.Socket
  queue: Buffer[]
  queued: number
  /** Resolves the `recv` that waits now. */
  wake: (() => void) | null
  ended: boolean
  lastSeen: number
  up: number
  down: number
  openedAt: number
}

const json = (status: number, body: Record<string, unknown>) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })
const empty = (status: number) => new Response(null, { status, headers: { 'cache-control': 'no-store' } })

export function startRelay(options: RelayOptions): Relay {
  const maxStreams = options.maxStreams ?? 120
  const maxPerClient = options.maxStreamsPerClient ?? 24
  const pollWaitMs = options.pollWaitMs ?? 20_000
  const pollIdleMs = options.pollIdleMs ?? 60_000
  const log = options.log ?? (() => {})
  const perClient = new Map<string, number>()
  const polls = new Map<string, PollStream>()
  let open = 0

  const admit = (client: string): string | null => {
    if (open >= maxStreams) return 'the relay is full'
    if ((perClient.get(client) ?? 0) >= maxPerClient) return 'too many streams from this address'
    open += 1
    perClient.set(client, (perClient.get(client) ?? 0) + 1)
    return null
  }
  const release = (client: string): void => {
    open -= 1
    const left = (perClient.get(client) ?? 1) - 1
    if (left <= 0) perClient.delete(client)
    else perClient.set(client, left)
  }
  const dial = (): net.Socket => {
    const socket = net.connect({ host: options.target.host, port: options.target.port })
    socket.setNoDelay(true)
    socket.setTimeout(CONNECT_TIMEOUT_MS, () => {
      if (socket.connecting) socket.destroy(new Error('the database did not answer in time'))
    })
    socket.once('connect', () => socket.setTimeout(0))
    return socket
  }
  /** The caller's address as Fly.io's proxy reports it; the socket's own when there is no proxy in front. */
  const clientOf = (req: Request, server: Server<WsData>): string => req.headers.get('fly-client-ip') ?? server.requestIP(req)?.address ?? 'unknown'

  const endPoll = (id: string, why: string): void => {
    const stream = polls.get(id)
    if (!stream) return
    polls.delete(id)
    stream.ended = true
    stream.upstream.destroy()
    stream.wake?.()
    release(stream.client)
    log({ event: 'stream_closed', transport: 'poll', client: stream.client, why, up: stream.up, down: stream.down, ms: Date.now() - stream.openedAt, open })
  }

  const openPoll = (client: string): Promise<Response> =>
    new Promise((resolve) => {
      const refused = admit(client)
      if (refused) return resolve(json(429, { error: refused }))
      const upstream = dial()
      const id = randomBytes(24).toString('base64url')
      const stream: PollStream = { client, upstream, queue: [], queued: 0, wake: null, ended: false, lastSeen: Date.now(), up: 0, down: 0, openedAt: Date.now() }
      let answered = false
      upstream.once('connect', () => {
        answered = true
        polls.set(id, stream)
        log({ event: 'stream_opened', transport: 'poll', client, open })
        resolve(json(200, { id }))
      })
      upstream.on('data', (chunk: Buffer) => {
        stream.queue.push(chunk)
        stream.queued += chunk.length
        stream.down += chunk.length
        if (stream.queued >= POLL_HIGH_WATER) upstream.pause()
        stream.wake?.()
      })
      upstream.on('error', () => {})
      upstream.on('close', () => {
        if (!answered) {
          answered = true
          release(client)
          return resolve(json(502, { error: 'the database did not answer the relay' }))
        }
        // What is queued is still handed out; the next `recv` after it answers 410
        stream.ended = true
        stream.wake?.()
      })
    })

  const recvPoll = async (id: string, stream: PollStream): Promise<Response> => {
    stream.lastSeen = Date.now()
    // One `recv` waits at a time: a second one lets the first answer
    stream.wake?.()
    if (stream.queued === 0 && !stream.ended) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(done, pollWaitMs)
        function done(): void {
          clearTimeout(timer)
          if (stream.wake === done) stream.wake = null
          resolve()
        }
        stream.wake = done
      })
      stream.lastSeen = Date.now()
    }
    if (stream.queued === 0) {
      if (!stream.ended) return empty(204)
      endPoll(id, 'the database closed it')
      return empty(410)
    }
    const parts: Buffer[] = []
    let size = 0
    while (stream.queue.length > 0 && size < POLL_MAX_RESPONSE) {
      const next = stream.queue[0] as Buffer
      if (size + next.length > POLL_MAX_RESPONSE && size > 0) break
      parts.push(next)
      size += next.length
      stream.queue.shift()
    }
    stream.queued -= size
    if (stream.queued <= POLL_LOW_WATER && !stream.ended) stream.upstream.resume()
    return new Response(Buffer.concat(parts, size), { status: 200, headers: { 'content-type': 'application/octet-stream', 'cache-control': 'no-store' } })
  }

  const server = Bun.serve<WsData>({
    port: options.port,
    hostname: options.hostname ?? '0.0.0.0',
    maxRequestBodySize: MAX_BODY,
    idleTimeout: 60,
    async fetch(req, server) {
      const url = new URL(req.url)
      if (url.pathname === '/healthz') return new Response('ok', { headers: { 'cache-control': 'no-store' } })
      if (url.pathname === '/v1/pg') {
        if (req.headers.get('upgrade')?.toLowerCase() !== 'websocket') return json(426, { error: 'this path takes a WebSocket' })
        const client = clientOf(req, server)
        const refused = admit(client)
        if (refused) return json(429, { error: refused })
        const data: WsData = { client, upstream: null, pending: [], connected: false, up: 0, down: 0, openedAt: Date.now() }
        if (server.upgrade(req, { data })) return undefined
        release(client)
        return json(400, { error: 'not a WebSocket request' })
      }
      const poll = /^\/v1\/poll\/(open|([A-Za-z0-9_-]{32})\/(send|recv|close))$/.exec(url.pathname)
      if (!poll) return json(404, { error: 'not found' })
      if (req.method !== 'POST') return json(405, { error: 'POST only' })
      if (poll[1] === 'open') return openPoll(clientOf(req, server))
      const id = poll[2] as string
      const stream = polls.get(id)
      if (!stream) return empty(410)
      if (poll[3] === 'close') {
        endPoll(id, 'the client closed it')
        return empty(204)
      }
      if (poll[3] === 'recv') return recvPoll(id, stream)
      const body = Buffer.from(await req.arrayBuffer())
      if (stream.ended) return empty(410)
      stream.lastSeen = Date.now()
      stream.up += body.length
      if (body.length > 0) stream.upstream.write(body)
      return empty(204)
    },
    websocket: {
      idleTimeout: 120,
      sendPings: true,
      perMessageDeflate: false,
      maxPayloadLength: 16 * 1024 * 1024,
      open(ws: ServerWebSocket<WsData>) {
        const upstream = dial()
        ws.data.upstream = upstream
        log({ event: 'stream_opened', transport: 'ws', client: ws.data.client, open })
        upstream.once('connect', () => {
          ws.data.connected = true
          for (const chunk of ws.data.pending) upstream.write(chunk)
          ws.data.pending = []
        })
        upstream.on('data', (chunk: Buffer) => {
          ws.data.down += chunk.length
          // -1: the client reads slower than the database writes; `drain` resumes it
          if (ws.sendBinary(chunk) === -1) upstream.pause()
        })
        upstream.on('error', () => {})
        upstream.on('close', () => ws.close(ws.data.connected ? 1000 : 1011, ws.data.connected ? 'the database closed it' : 'the database did not answer the relay'))
      },
      message(ws: ServerWebSocket<WsData>, message) {
        const chunk = typeof message === 'string' ? Buffer.from(message) : message
        ws.data.up += chunk.length
        if (ws.data.connected) ws.data.upstream?.write(chunk)
        else ws.data.pending.push(chunk)
      },
      drain(ws: ServerWebSocket<WsData>) {
        ws.data.upstream?.resume()
      },
      close(ws: ServerWebSocket<WsData>, code) {
        ws.data.upstream?.destroy()
        release(ws.data.client)
        log({ event: 'stream_closed', transport: 'ws', client: ws.data.client, code, up: ws.data.up, down: ws.data.down, ms: Date.now() - ws.data.openedAt, open })
      },
    },
  })

  const sweeper = setInterval(() => {
    const now = Date.now()
    for (const [id, stream] of polls) if (now - stream.lastSeen > pollIdleMs) endPoll(id, 'nobody asked for it')
  }, Math.min(10_000, pollIdleMs))

  return {
    port: server.port as number,
    streams: () => open,
    async stop() {
      clearInterval(sweeper)
      for (const id of [...polls.keys()]) endPoll(id, 'the relay stopped')
      await server.stop(true)
    },
  }
}

if (import.meta.main) {
  const host = process.env.RELAY_TARGET_HOST
  const port = Number(process.env.RELAY_TARGET_PORT)
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535) {
    console.error(JSON.stringify({ level: 'fatal', event: 'config', problem: 'RELAY_TARGET_HOST and RELAY_TARGET_PORT must name the one address this relay passes streams to' }))
    process.exit(1)
  }
  const number = (name: string, fallback: number): number => {
    const value = Number(process.env[name] ?? fallback)
    return Number.isInteger(value) && value > 0 ? value : fallback
  }
  const relay = startRelay({
    port: number('RELAY_PORT', 8080),
    target: { host, port },
    maxStreams: number('RELAY_MAX_STREAMS', 120),
    maxStreamsPerClient: number('RELAY_MAX_STREAMS_PER_CLIENT', 24),
    log: event => console.log(JSON.stringify({ ts: new Date().toISOString(), ...event })),
  })
  console.log(JSON.stringify({ ts: new Date().toISOString(), event: 'listening', port: relay.port, target: `${host}:${port}` }))
  const stop = (): void => {
    void relay.stop().then(() => process.exit(0))
  }
  // (the cast: the type settings this file is checked with know no signal names)
  const signals = process as unknown as { on(event: 'SIGINT' | 'SIGTERM', listener: () => void): void }
  signals.on('SIGTERM', stop)
  signals.on('SIGINT', stop)
}
