/**
 * One end of a JSON-RPC 2.0 line: one message a line, no line break inside. It knows requests, notifications, answers, errors and how one
 * is taken back, and no method of the protocol itself. See https://agentclientprotocol.com/protocol/v1/transports and `docs/terminal/acp.md`.
 */
export type JsonRpcId = string | number

/** The codes that the protocol names. */
export const RPC_ERROR = {
  parse: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internal: -32603,
  /** Nobody is signed in, or no model is set up */
  authRequired: -32000,
  /** What was named is not there (a session, a file) */
  notFound: -32002,
  cancelled: -32800,
} as const

export class RpcError extends Error {
  constructor(readonly code: number, message: string, readonly data?: unknown) {
    super(message)
    this.name = 'RpcError'
  }
}

const words = (error: unknown): string => (error instanceof Error ? error.message : String(error))
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const isId = (value: unknown): value is JsonRpcId => typeof value === 'string' || typeof value === 'number'

/** Answers a request: a value is the result, a thrown `RpcError` that error. `signal`: the other side does not wait any more. */
export type RequestHandler = (params: unknown, signal: AbortSignal) => unknown
export type NotificationHandler = (params: unknown) => unknown

export interface PeerOptions {
  /** Writes one message out; the line break is added by whoever owns the stream. */
  send(message: object): void
  /** What went wrong where no answer can say it. */
  onError?(message: string): void
}

const CANCEL = '$/cancel_request'

export class Peer {
  private nextId = 1
  private readonly requests = new Map<string, RequestHandler>()
  private readonly notifications = new Map<string, NotificationHandler>()
  private readonly pending = new Map<JsonRpcId, { resolve(value: unknown): void; reject(error: unknown): void }>()
  /** Our requests that we took back: the other side still answers them, and nobody wants to know */
  private readonly takenBack = new Set<JsonRpcId>()
  private readonly running = new Map<JsonRpcId, AbortController>()
  private isClosed = false

  constructor(private readonly options: PeerOptions) {}

  onRequest(method: string, handler: RequestHandler): void { this.requests.set(method, handler) }
  onNotify(method: string, handler: NotificationHandler): void { this.notifications.set(method, handler) }

  /** Asks the other side. Rejects with its error, or at once when `signal` takes the question back. */
  request<T = unknown>(method: string, params?: unknown, signal?: AbortSignal): Promise<T> {
    if (this.isClosed) return Promise.reject(new RpcError(RPC_ERROR.internal, 'The connection is closed.'))
    if (signal?.aborted) return Promise.reject(new RpcError(RPC_ERROR.cancelled, 'Taken back.'))
    const id = this.nextId++
    const { promise, resolve, reject } = Promise.withResolvers<unknown>()
    this.pending.set(id, { resolve, reject })
    const onAbort = () => {
      if (!this.pending.delete(id)) return
      this.takenBack.add(id)
      this.notify(CANCEL, { requestId: id })
      reject(new RpcError(RPC_ERROR.cancelled, 'Taken back.'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    this.send({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) })
    return promise.finally(() => signal?.removeEventListener('abort', onAbort)) as Promise<T>
  }

  notify(method: string, params?: unknown): void {
    this.send({ jsonrpc: '2.0', method, ...(params === undefined ? {} : { params }) })
  }

  private send(message: object): void {
    if (!this.isClosed) this.options.send(message)
  }

  private refuse(id: JsonRpcId | null, code: number, message: string, data?: unknown): void {
    this.send({ jsonrpc: '2.0', id, error: { code, message, ...(data === undefined ? {} : { data }) } })
  }

  /** One line as it came in. */
  receive(line: string): void {
    const text = line.trim()
    if (!text) return
    let message: unknown
    try {
      message = JSON.parse(text)
    } catch {
      // What came may hold words of the person: they are not repeated
      this.options.onError?.(`A line of ${text.length} signs was no JSON.`)
      return this.refuse(null, RPC_ERROR.parse, 'This line is no JSON.')
    }
    if (isObject(message) && typeof message.method === 'string') {
      if (!('id' in message)) return void this.deliver(message.method, message.params)
      if (isId(message.id)) return void this.answer(message.id, message.method, message.params)
    } else if (isObject(message) && ('result' in message || 'error' in message)) {
      // An answer to nothing that can be named, such as to a line that the other side could not read
      if (!isId(message.id)) return this.options.onError?.(`The editor says: ${isObject(message.error) ? String(message.error.message) : 'something went wrong'}`)
      return this.settle(message.id, message.result, message.error)
    }
    this.refuse(isObject(message) && isId(message.id) ? message.id : null, RPC_ERROR.invalidRequest, 'This is no request, no notification and no answer.')
  }

  private async answer(id: JsonRpcId, method: string, params: unknown): Promise<void> {
    const handler = this.requests.get(method)
    if (!handler) return this.refuse(id, RPC_ERROR.methodNotFound, `There is no method "${method}".`)
    const stop = new AbortController()
    this.running.set(id, stop)
    try {
      const result = await handler(params, stop.signal)
      this.send({ jsonrpc: '2.0', id, result: result ?? {} })
    } catch (error) {
      if (error instanceof RpcError) this.refuse(id, error.code, error.message, error.data)
      else this.refuse(id, RPC_ERROR.internal, words(error))
    } finally {
      if (this.running.get(id) === stop) this.running.delete(id)
    }
  }

  private async deliver(method: string, params: unknown): Promise<void> {
    if (method === CANCEL) {
      const id = isObject(params) ? params.requestId : undefined
      if (isId(id)) this.running.get(id)?.abort()
      return
    }
    try {
      await this.notifications.get(method)?.(params)
    } catch (error) {
      this.options.onError?.(`${method} failed: ${words(error)}`)
    }
  }

  private settle(id: JsonRpcId, result: unknown, error: unknown): void {
    const waiting = this.pending.get(id)
    if (!waiting) {
      if (!this.takenBack.delete(id)) this.options.onError?.(`An answer came to a question that nobody asked (${String(id)}).`)
      return
    }
    this.pending.delete(id)
    if (isObject(error)) waiting.reject(new RpcError(typeof error.code === 'number' ? error.code : RPC_ERROR.internal, String(error.message ?? 'The editor could not do it.'), error.data))
    else waiting.resolve(result)
  }

  /** Nothing comes in or goes out any more. */
  close(): void {
    if (this.isClosed) return
    this.isClosed = true
    for (const waiting of this.pending.values()) waiting.reject(new RpcError(RPC_ERROR.internal, 'The connection was closed before the answer came.'))
    this.pending.clear()
    for (const stop of this.running.values()) stop.abort()
  }
}
