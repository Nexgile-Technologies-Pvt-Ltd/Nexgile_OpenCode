/**
 * A minimal Chrome DevTools Protocol client over a WebSocket: what the Node debug adapter
 * needs to drive a `node --inspect-brk` process through the V8 Inspector.
 */

import WebSocket from 'ws'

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

export class CdpConnection implements CdpLike {
  private id = 0
  private readonly pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()
  private readonly eventListeners: Array<(method: string, params: unknown) => void> = []
  private readonly closeListeners: Array<() => void> = []
  private closed = false

  constructor(private readonly socket: WebSocket) {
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

  onClose(listener: () => void): void {
    this.closeListeners.push(listener)
  }

  close(): void {
    try { this.socket.close() } catch { /* already closed */ }
    this.finish()
  }

  private receive(raw: string): void {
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

/** Connect to an inspector WebSocket URL (`ws://127.0.0.1:port/uuid`). */
export function connectCdp(url: string, timeoutMs = 10_000): Promise<CdpLike> {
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
