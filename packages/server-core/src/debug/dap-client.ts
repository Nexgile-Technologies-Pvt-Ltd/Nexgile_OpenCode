/**
 * The client side of the Debug Adapter Protocol: numbers requests, matches responses to them,
 * hands events to listeners and answers the adapter's own (reverse) requests.
 */

import type { DapEvent, DapMessage, DapRequest, DapResponse, DapTransport } from './dap-protocol'

export class DapRequestError extends Error {
  constructor(readonly command: string, message: string, readonly body?: unknown) {
    super(message)
    this.name = 'DapRequestError'
  }
}

interface Pending {
  command: string
  resolve: (body: unknown) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout> | null
}

/** Answers a reverse request (e.g. `runInTerminal`); throw to fail it. */
export type ReverseRequestHandler = (request: DapRequest) => Promise<unknown> | unknown

export interface DapClientOptions {
  /** Default request timeout (ms); 0 waits forever */
  timeoutMs?: number
}

export class DapClient {
  private seq = 1
  private readonly pending = new Map<number, Pending>()
  private readonly eventListeners = new Set<(event: DapEvent) => void>()
  private readonly closeListeners = new Set<(error?: Error) => void>()
  private reverseHandler: ReverseRequestHandler | null = null
  private closed = false
  private readonly timeoutMs: number

  constructor(private readonly transport: DapTransport, options: DapClientOptions = {}) {
    this.timeoutMs = options.timeoutMs ?? 15_000
    transport.onMessage((message) => this.receive(message))
    transport.onClose((error) => this.handleClose(error))
  }

  get isClosed(): boolean {
    return this.closed
  }

  /** Send a request; resolves with the response body, rejects with the adapter's error message. */
  request<T = unknown>(command: string, args?: unknown, timeoutMs: number = this.timeoutMs): Promise<T> {
    if (this.closed) return Promise.reject(new DapRequestError(command, 'The debug adapter has stopped'))
    const seq = this.seq++
    return new Promise<T>((resolve, reject) => {
      const timer = timeoutMs > 0
        ? setTimeout(() => {
          this.pending.delete(seq)
          reject(new DapRequestError(command, `The debug adapter did not answer "${command}" in time`))
        }, timeoutMs)
        : null
      this.pending.set(seq, { command, resolve: resolve as (body: unknown) => void, reject, timer })
      const request: DapRequest = { seq, type: 'request', command }
      if (args !== undefined) request.arguments = args
      this.transport.send(request)
    })
  }

  onEvent(listener: (event: DapEvent) => void): () => void {
    this.eventListeners.add(listener)
    return () => this.eventListeners.delete(listener)
  }

  onClose(listener: (error?: Error) => void): () => void {
    this.closeListeners.add(listener)
    return () => this.closeListeners.delete(listener)
  }

  /** Resolves with the next event of that name (and matching `filter`, if given). */
  waitForEvent(event: string, timeoutMs: number = this.timeoutMs, filter?: (e: DapEvent) => boolean): Promise<DapEvent> {
    return new Promise((resolve, reject) => {
      const timer = timeoutMs > 0 ? setTimeout(() => { off(); offClose(); reject(new Error(`No "${event}" event from the debug adapter`)) }, timeoutMs) : null
      const off = this.onEvent((e) => {
        if (e.event !== event || (filter && !filter(e))) return
        if (timer) clearTimeout(timer)
        off()
        offClose()
        resolve(e)
      })
      const offClose = this.onClose(() => {
        if (timer) clearTimeout(timer)
        off()
        offClose()
        reject(new Error('The debug adapter has stopped'))
      })
    })
  }

  setReverseRequestHandler(handler: ReverseRequestHandler | null): void {
    this.reverseHandler = handler
  }

  close(): void {
    this.transport.close()
    this.handleClose()
  }

  private receive(message: DapMessage): void {
    if (message.type === 'response') {
      this.handleResponse(message)
    } else if (message.type === 'event') {
      for (const listener of [...this.eventListeners]) listener(message)
    } else if (message.type === 'request') {
      void this.handleReverseRequest(message)
    }
  }

  private handleResponse(response: DapResponse): void {
    if (process.platform === 'win32' && process.env.CI) console.error('[diag-dap] client response', response.command, response.success, this.pending.has(response.request_seq))
    const pending = this.pending.get(response.request_seq)
    if (!pending) return
    this.pending.delete(response.request_seq)
    if (pending.timer) clearTimeout(pending.timer)
    if (response.success) {
      pending.resolve(response.body)
    } else {
      const formatted = (response.body as { error?: { format?: string } } | undefined)?.error?.format
      pending.reject(new DapRequestError(pending.command, response.message || formatted || `"${pending.command}" failed`, response.body))
    }
  }

  private async handleReverseRequest(request: DapRequest): Promise<void> {
    const reply = (success: boolean, body?: unknown, message?: string) => {
      if (this.closed) return
      const response: DapResponse = { seq: this.seq++, type: 'response', request_seq: request.seq, command: request.command, success }
      if (body !== undefined) response.body = body
      if (message) response.message = message
      this.transport.send(response)
    }
    if (!this.reverseHandler) {
      reply(false, undefined, `"${request.command}" is not supported`)
      return
    }
    try {
      reply(true, await this.reverseHandler(request))
    } catch (error) {
      reply(false, undefined, error instanceof Error ? error.message : String(error))
    }
  }

  private handleClose(error?: Error): void {
    if (this.closed) return
    this.closed = true
    for (const [, pending] of this.pending) {
      if (pending.timer) clearTimeout(pending.timer)
      pending.reject(new DapRequestError(pending.command, error ? `The debug adapter stopped: ${error.message}` : 'The debug adapter has stopped'))
    }
    this.pending.clear()
    for (const listener of [...this.closeListeners]) listener(error)
  }
}
