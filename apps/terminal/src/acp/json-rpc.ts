/**
 * A JSON-RPC 2.0 peer for the Agent Client Protocol, over newline-delimited JSON (one message a line, no embedded
 * newlines). It is the transport only: it knows requests, notifications, responses and errors, not a single ACP method.
 * It takes what to send and is fed what comes in, so a test drives it with two arrays and the real program with stdin
 * and stdout (`run.ts`). See `docs/terminal/acp.md` and https://agentclientprotocol.com/protocol/v1/transports.
 */

export type JsonRpcId = string | number

/** The error codes that ACP names; a handler throws `RpcError` to send one. */
export const RPC_ERROR = {
  parse: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internal: -32603,
  /** ACP: the client asked for something that is not there (a session, a terminal). */
  notFound: -32002,
  /** ACP: the agent has no sign-in for this yet. */
  authRequired: -32000,
  /** ACP: a request was cancelled. */
  cancelled: -32800,
} as const

export class RpcError extends Error {
  constructor(readonly code: number, message: string, readonly data?: unknown) {
    super(message)
    this.name = 'RpcError'
  }
}

interface Request {
  jsonrpc: '2.0'
  id: JsonRpcId
  method: string
  params?: unknown
}
interface Notification {
  jsonrpc: '2.0'
  method: string
  params?: unknown
}
interface Response {
  jsonrpc: '2.0'
  id: JsonRpcId
  result?: unknown
  error?: { code: number; message: string; data?: unknown }
}
type Incoming = Request | Notification | Response

/** Answers a request: a value becomes the result; a thrown `RpcError` becomes that error, anything else an internal one. */
export type RequestHandler = (params: unknown) => unknown | Promise<unknown>
export type NotificationHandler = (params: unknown) => void | Promise<void>

export interface PeerOptions {
  /** Writes one message out, as the line it will become (`run.ts` adds the newline and the stream). */
  send(message: object): void
  /** Says in words what went wrong where no answer can carry it (a line that is no JSON); never the protocol itself. */
  onError?(message: string): void
}

export class Peer {
  private nextId = 1
  private readonly requests = new Map<string, RequestHandler>()
  private readonly notifications = new Map<string, NotificationHandler>()
  private readonly pending = new Map<JsonRpcId, { resolve(value: unknown): void; reject(error: unknown): void }>()
  private closed = false

  constructor(private readonly options: PeerOptions) {}

  /** A method the other side may call and wait for. The newest registration wins. */
  onRequest(method: string, handler: RequestHandler): void {
    this.requests.set(method, handler)
  }

  /** A method the other side may call without waiting. */
  onNotify(method: string, handler: NotificationHandler): void {
    this.notifications.set(method, handler)
  }

  /** Calls the other side and waits for its answer. Rejects with an `RpcError` when it answers an error. */
  request<T = unknown>(method: string, params?: unknown): Promise<T> {
    if (this.closed) return Promise.reject(new RpcError(RPC_ERROR.internal, 'The connection is closed.'))
    const id = this.nextId++
    const message: Request = { jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) }
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (value: unknown) => void, reject })
      this.options.send(message)
    })
  }

  /** Tells the other side without waiting. */
  notify(method: string, params?: unknown): void {
    if (this.closed) return
    const message: Notification = { jsonrpc: '2.0', method, ...(params === undefined ? {} : { params }) }
    this.options.send(message)
  }

  /** One line as it came in. A line that is no JSON is reported and dropped, as the transport says. */
  receive(line: string): void {
    const trimmed = line.trim()
    if (!trimmed) return
    let message: Incoming
    try {
      message = JSON.parse(trimmed) as Incoming
    } catch {
      this.options.onError?.(`A line was no JSON: ${trimmed.slice(0, 200)}`)
      return
    }
    if (message && typeof message === 'object' && 'method' in message && typeof message.method === 'string') {
      if ('id' in message && message.id !== undefined && message.id !== null) void this.answer(message as Request)
      else void this.deliver(message as Notification)
    } else if (message && typeof message === 'object' && 'id' in message) {
      this.settle(message as Response)
    } else {
      this.options.onError?.('A message was neither a request, a notification nor a response.')
    }
  }

  private async answer(request: Request): Promise<void> {
    const handler = this.requests.get(request.method)
    if (!handler) {
      this.options.send({ jsonrpc: '2.0', id: request.id, error: { code: RPC_ERROR.methodNotFound, message: `There is no method "${request.method}".` } })
      return
    }
    try {
      const result = await handler(request.params)
      this.options.send({ jsonrpc: '2.0', id: request.id, result: result ?? {} })
    } catch (error) {
      const { code, message, data } = error instanceof RpcError ? error : new RpcError(RPC_ERROR.internal, error instanceof Error ? error.message : String(error))
      this.options.send({ jsonrpc: '2.0', id: request.id, error: { code, message, ...(data === undefined ? {} : { data }) } })
    }
  }

  private async deliver(notification: Notification): Promise<void> {
    const handler = this.notifications.get(notification.method)
    if (!handler) return
    try {
      await handler(notification.params)
    } catch (error) {
      this.options.onError?.(`The notification "${notification.method}" failed: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  private settle(response: Response): void {
    const waiting = this.pending.get(response.id)
    if (!waiting) {
      this.options.onError?.(`An answer came for a request that is not waiting (id ${String(response.id)}).`)
      return
    }
    this.pending.delete(response.id)
    if (response.error) waiting.reject(new RpcError(response.error.code, response.error.message, response.error.data))
    else waiting.resolve(response.result)
  }

  /** Nothing comes in or goes out any more; every request still waiting is ended. */
  close(): void {
    if (this.closed) return
    this.closed = true
    for (const waiting of this.pending.values()) waiting.reject(new RpcError(RPC_ERROR.internal, 'The connection closed before the answer came.'))
    this.pending.clear()
  }
}
