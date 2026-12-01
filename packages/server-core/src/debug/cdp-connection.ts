/**
 * A minimal Chrome DevTools Protocol client over a WebSocket: what the Node debug adapter
 * needs to drive a `node --inspect-brk` process through the V8 Inspector.
 *
 * The WebSocket is `ws`'s client, or, with `createConnection` (RUN-13), {@link StreamWebSocket} over the stream it
 * returns: the cloud runner reaches an inspector inside a sandbox through the program's own inbound socket (RUN-17),
 * not over TCP. `ws`'s own `createConnection` option cannot carry that: the runner runs on Bun, whose `ws` is Bun's
 * client and never calls it.
 */

import type { Duplex } from 'node:stream'
import WebSocket from 'ws'
import { StreamWebSocket } from './stream-websocket'

/** What the Node adapter needs from an inspector connection (a fake in tests). */
export interface CdpLike {
  send<T = unknown>(method: string, params?: object): Promise<T>
  onEvent(listener: (method: string, params: unknown) => void): void
  onClose(listener: () => void): void
  close(): void
}

interface CdpReply {
  id?: number
  method?: string
  params?: unknown
  result?: unknown
  error?: { message?: string; code?: number }
}

/** The WebSocket parts the connection uses: `ws`'s client and {@link StreamWebSocket} both have them. */
export interface CdpSocket {
  on(event: 'message', listener: (data: unknown) => void): unknown
  on(event: 'close', listener: () => void): unknown
  on(event: 'error', listener: (error: Error) => void): unknown
  send(text: string): void
  close(): void
}

export class CdpConnection implements CdpLike {
  private id = 0
  private readonly pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()
  private readonly eventListeners: Array<(method: string, params: unknown) => void> = []
  private readonly closeListeners: Array<() => void> = []
  private closed = false

  constructor(private readonly socket: CdpSocket) {
    socket.on('message', (raw) => this.receive(String(raw)))
    socket.on('close', () => this.finish())
    socket.on('error', () => this.finish())
  }

  send<T = unknown>(method: string, params: object = {}): Promise<T> {
    if (this.closed) return Promise.reject(new Error('The inspector connection is closed'))
    const id = ++this.id
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject })
      this.socket.send(JSON.stringify({ id, method, params }))
    })
  }

  onEvent(listener: (method: string, params: unknown) => void): void {
    this.eventListeners.push(listener)
  }

  /** A connection that has already closed calls the listener at once. */
  onClose(listener: () => void): void {
    if (this.closed) listener()
    else this.closeListeners.push(listener)
  }

  close(): void {
    try { this.socket.close() } catch { /* already closed */ }
    this.finish()
  }

  private receive(raw: string): void {
    if (process.platform === 'win32' && process.env.CI && !raw.includes('"Debugger.scriptParsed"')) console.error('[diag-cdp] got', raw.length, raw.slice(0, 200))
    let message: CdpReply
    try {
      message = JSON.parse(raw) as CdpReply
    } catch {
      return
    }
    if (typeof message.id === 'number') {
      const pending = this.pending.get(message.id)
      if (!pending) return
      this.pending.delete(message.id)
      if (message.error) pending.reject(new Error(message.error.message ?? 'Inspector error'))
      else pending.resolve(message.result)
    } else if (message.method) {
      for (const listener of this.eventListeners) listener(message.method, message.params)
    }
  }

  private finish(): void {
    if (this.closed) return
    this.closed = true
    for (const [, pending] of this.pending) pending.reject(new Error('The inspector connection closed'))
    this.pending.clear()
    for (const listener of this.closeListeners) listener()
  }
}

export interface CdpConnectOptions {
  /** How long the connection may take (ms, default 10 s) */
  timeoutMs?: number
  /**
   * The stream to speak WebSocket over, instead of a TCP connection to the URL's host and port (the runner: the
   * debugged program's inbound socket, already past its `PORT` line). The URL still gives the path and `Host`.
   */
  createConnection?: () => Duplex | Promise<Duplex>
}

/** Connect to an inspector WebSocket URL (`ws://127.0.0.1:port/uuid`). */
export function connectCdp(url: string, options: number | CdpConnectOptions = {}): Promise<CdpLike> {
  const { timeoutMs = 10_000, createConnection } = typeof options === 'number' ? { timeoutMs: options } : options
  if (createConnection) return connectOverStream(url, createConnection, timeoutMs)
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url, { perMessageDeflate: false })
    const timer = setTimeout(() => {
      socket.terminate()
      reject(new Error('Timed out connecting to the Node.js inspector'))
    }, timeoutMs)
    socket.once('open', () => {
      clearTimeout(timer)
      resolve(new CdpConnection(socket))
    })
    socket.once('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
  })
}

async function connectOverStream(url: string, createConnection: () => Duplex | Promise<Duplex>, timeoutMs: number): Promise<CdpLike> {
  let timedOut = false
  let socket: StreamWebSocket | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true
      socket?.terminate()
      reject(new Error('Timed out connecting to the Node.js inspector'))
    }, timeoutMs)
  })
  const opened = (async () => {
    const stream = await createConnection()
    // A stream that arrives after the time is up is not used
    if (timedOut) {
      stream.destroy()
      throw new Error('Timed out connecting to the Node.js inspector')
    }
    socket = new StreamWebSocket(url, stream)
    // Listening from the start: the inspector's first message, or its close, can come in the handshake's own chunk
    const connection = new CdpConnection(socket)
    await socket.opened
    return connection
  })()
  opened.catch(() => {})
  try {
    return await Promise.race([opened, timeout])
  } finally {
    clearTimeout(timer)
  }
}
