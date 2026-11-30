/**
 * JSON-RPC 2.0 over a language server's stdio, with the `Content-Length` framing the Language
 * Server Protocol shares with the Debug Adapter Protocol (debug/dap-protocol.ts): numbered
 * requests matched to responses (with timeouts), notifications both ways, and answers to the
 * server's own requests.
 *
 * https://microsoft.github.io/language-server-protocol/specifications/lsp/3.17/specification/#baseProtocol
 */

import type { MessageTransport } from '../debug/dap-protocol'

export interface JsonRpcError {
  code: number
  message: string
  data?: unknown
}

export interface JsonRpcMessage {
  jsonrpc: '2.0'
  id?: number | string | null
  method?: string
  params?: unknown
  result?: unknown
  error?: JsonRpcError
}

export const METHOD_NOT_FOUND = -32601
const INTERNAL_ERROR = -32603

export class JsonRpcRequestError extends Error {
  constructor(readonly method: string, message: string, readonly code?: number) {
    super(message)
    this.name = 'JsonRpcRequestError'
  }
}

/** Answers a request from the server; throw (optionally with a `code`) to fail it. */
export type JsonRpcRequestHandler = (method: string, params: unknown) => unknown | Promise<unknown>

interface Pending {
  method: string
  resolve: (result: unknown) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout> | null
}

export class JsonRpcConnection {
  private nextId = 1
  private readonly pending = new Map<number | string, Pending>()
  private readonly notificationListeners = new Set<(method: string, params: unknown) => void>()
  private readonly closeListeners = new Set<(error?: Error) => void>()
  private requestHandler: JsonRpcRequestHandler | null = null
  private closed = false

  constructor(private readonly transport: MessageTransport<JsonRpcMessage>, private readonly timeoutMs = 20_000) {
    transport.onMessage(message => this.receive(message))
    transport.onClose(error => this.handleClose(error))
  }

  get isClosed(): boolean {
    return this.closed
  }

  request<T = unknown>(method: string, params?: unknown, timeoutMs: number = this.timeoutMs): Promise<T> {
    if (this.closed) return Promise.reject(new JsonRpcRequestError(method, 'The language server has stopped'))
    const id = this.nextId++
    return new Promise<T>((resolve, reject) => {
      const timer = timeoutMs > 0
        ? setTimeout(() => {
          this.pending.delete(id)
          reject(new JsonRpcRequestError(method, `The language server did not answer "${method}" in time`))
        }, timeoutMs)
        : null
      this.pending.set(id, { method, resolve: resolve as (result: unknown) => void, reject, timer })
      this.transport.send({ jsonrpc: '2.0', id, method, ...(params !== undefined ? { params } : {}) })
    })
  }

  notify(method: string, params?: unknown): void {
    if (this.closed) return
    this.transport.send({ jsonrpc: '2.0', method, ...(params !== undefined ? { params } : {}) })
  }

  onNotification(listener: (method: string, params: unknown) => void): () => void {
    this.notificationListeners.add(listener)
    return () => this.notificationListeners.delete(listener)
  }

  onRequest(handler: JsonRpcRequestHandler): void {
    this.requestHandler = handler
  }

  onClose(listener: (error?: Error) => void): () => void {
    this.closeListeners.add(listener)
    return () => this.closeListeners.delete(listener)
  }

  close(): void {
    this.transport.close()
  }

  private receive(message: JsonRpcMessage): void {
    if (!message || typeof message !== 'object') return
    const hasId = message.id !== undefined && message.id !== null
    if (typeof message.method === 'string') {
      if (hasId) void this.answer(message.id!, message.method, message.params)
      else for (const listener of this.notificationListeners) listener(message.method, message.params)
      return
    }
    if (!hasId) return
    const pending = this.pending.get(message.id!)
    if (!pending) return
    this.pending.delete(message.id!)
    if (pending.timer) clearTimeout(pending.timer)
    if (message.error) pending.reject(new JsonRpcRequestError(pending.method, message.error.message, message.error.code))
    else pending.resolve(message.result ?? null)
  }

  private async answer(id: number | string, method: string, params: unknown): Promise<void> {
    try {
      if (!this.requestHandler) throw Object.assign(new Error(`Unhandled method ${method}`), { code: METHOD_NOT_FOUND })
      const result = await this.requestHandler(method, params)
      if (!this.closed) this.transport.send({ jsonrpc: '2.0', id, result: result ?? null })
    } catch (error) {
      if (this.closed) return
      const code = typeof (error as { code?: unknown }).code === 'number' ? (error as { code: number }).code : INTERNAL_ERROR
      this.transport.send({ jsonrpc: '2.0', id, error: { code, message: error instanceof Error ? error.message : String(error) } })
    }
  }

  private handleClose(error?: Error): void {
    if (this.closed) return
    this.closed = true
    for (const [, pending] of this.pending) {
      if (pending.timer) clearTimeout(pending.timer)
      pending.reject(new JsonRpcRequestError(pending.method, error ? `The language server stopped: ${error.message}` : 'The language server has stopped'))
    }
    this.pending.clear()
    for (const listener of this.closeListeners) listener(error)
  }
}
