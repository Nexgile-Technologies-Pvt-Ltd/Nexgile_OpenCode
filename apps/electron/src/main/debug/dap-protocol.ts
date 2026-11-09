/**
 * Debug Adapter Protocol (DAP) wire format: the message shapes this app uses, and the
 * `Content-Length` framing of the base protocol.
 *
 * https://microsoft.github.io/debug-adapter-protocol/overview#base-protocol
 */

export interface DapRequest {
  seq: number
  type: 'request'
  command: string
  arguments?: unknown
}

export interface DapResponse {
  seq: number
  type: 'response'
  request_seq: number
  success: boolean
  command: string
  /** Error text when `success` is false */
  message?: string
  body?: unknown
}

export interface DapEvent {
  seq: number
  type: 'event'
  event: string
  body?: unknown
}

export type DapMessage = DapRequest | DapResponse | DapEvent

/** A two-way channel of DAP messages: a debug adapter process's stdio, or an in-process adapter. */
export interface DapTransport {
  send(message: DapMessage): void
  onMessage(listener: (message: DapMessage) => void): void
  /** Called once, when the channel ends (with the reason, if it failed) */
  onClose(listener: (error?: Error) => void): void
  close(): void
}

const HEADER_END = '\r\n\r\n'

/** One message with its `Content-Length` header. */
export function encodeDapMessage(message: DapMessage): Buffer {
  const json = Buffer.from(JSON.stringify(message), 'utf8')
  return Buffer.concat([Buffer.from(`Content-Length: ${json.length}${HEADER_END}`, 'ascii'), json])
}

/**
 * Splits a byte stream into DAP messages. Feed it chunks as they arrive; it returns the
 * complete messages so far and keeps any partial one for the next chunk. Lengths are in
 * bytes, so multi-byte characters split across chunks are handled.
 */
export class DapMessageReader {
  private buffer: Buffer = Buffer.alloc(0)

  push(chunk: Buffer | string): DapMessage[] {
    const bytes = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk
    this.buffer = this.buffer.length === 0 ? bytes : Buffer.concat([this.buffer, bytes])
    const messages: DapMessage[] = []
    for (;;) {
      const headerEnd = this.buffer.indexOf(HEADER_END)
      if (headerEnd < 0) break
      const header = this.buffer.subarray(0, headerEnd).toString('ascii')
      const match = /content-length:\s*(\d+)/i.exec(header)
      if (!match) {
        // Not a DAP header (e.g. stray output): drop it and look for the next one.
        this.buffer = this.buffer.subarray(headerEnd + HEADER_END.length)
        continue
      }
      const length = Number(match[1])
      const start = headerEnd + HEADER_END.length
      if (this.buffer.length < start + length) break
      const body = this.buffer.subarray(start, start + length).toString('utf8')
      this.buffer = this.buffer.subarray(start + length)
      try {
        messages.push(JSON.parse(body) as DapMessage)
      } catch {
        // A malformed message is skipped; the stream stays in sync by its length.
      }
    }
    return messages
  }
}

/** Minimal stream shapes (child process stdio, or PassThrough streams in tests) */
interface ReadableLike {
  on(event: 'data', listener: (chunk: Buffer | string) => void): unknown
  on(event: 'end' | 'close', listener: () => void): unknown
  on(event: 'error', listener: (error: Error) => void): unknown
}
interface WritableLike {
  write(chunk: Buffer): unknown
  end?(): unknown
  on?(event: 'error', listener: (error: Error) => void): unknown
}

/** DAP over a pair of byte streams (a debug adapter's stdout and stdin). */
export class StreamDapTransport implements DapTransport {
  private readonly reader = new DapMessageReader()
  private messageListeners: Array<(message: DapMessage) => void> = []
  private closeListeners: Array<(error?: Error) => void> = []
  private closed = false

  constructor(input: ReadableLike, private readonly output: WritableLike, private readonly onDispose?: () => void) {
    input.on('data', (chunk) => {
      for (const message of this.reader.push(chunk)) {
        for (const listener of this.messageListeners) listener(message)
      }
    })
    input.on('end', () => this.finish())
    input.on('close', () => this.finish())
    input.on('error', (error) => this.finish(error))
    output.on?.('error', (error) => this.finish(error))
  }

  send(message: DapMessage): void {
    if (this.closed) return
    this.output.write(encodeDapMessage(message))
  }

  onMessage(listener: (message: DapMessage) => void): void {
    this.messageListeners.push(listener)
  }

  onClose(listener: (error?: Error) => void): void {
    this.closeListeners.push(listener)
  }

  close(): void {
    if (this.closed) return
    try { this.output.end?.() } catch { /* already gone */ }
    this.onDispose?.()
    this.finish()
  }

  private finish(error?: Error): void {
    if (this.closed) return
    this.closed = true
    for (const listener of this.closeListeners) listener(error)
  }
}
