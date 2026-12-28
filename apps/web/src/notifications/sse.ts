/**
 * A Server-Sent Events reader for a `fetch` body (WEB-15 step 4). The stream is read with `fetch`
 * rather than `EventSource` so the page can tell a 429 from a 503, send `Last-Event-ID` itself
 * after a tab takes the stream over from another, and go through the platform client like every
 * other call. It follows the HTML standard's parsing: `event`, `data` (lines joined with `\n`),
 * `id`, `retry`; a line starting with `:` is a comment; a blank line ends an event.
 */

export interface SseEvent {
  event: string
  data: string
  /** The last event ID: this event's `id:`, else the one before it (the standard keeps it), or null. */
  id: string | null
}

export interface SseHandlers {
  onEvent(event: SseEvent): void
  /** A `retry:` field: the reconnection delay the server asks for, in milliseconds. */
  onRetry?(ms: number): void
  /** `readSse`: something came, also a comment that only shows that the stream is alive. */
  onData?(): void
}

/** Feeds text chunks in; calls the handlers for every complete event. */
export class SseParser {
  private buffer = ''
  private event = ''
  private data: string[] = []
  private id: string | null = null
  private sawCr = false

  constructor(private readonly handlers: SseHandlers) {}

  push(chunk: string): void {
    let text = chunk
    // A CR at the end of the last chunk and an LF at the start of this one are one line end
    if (this.sawCr && text.startsWith('\n')) text = text.slice(1)
    this.sawCr = text.endsWith('\r')
    this.buffer += text
    const lines = this.buffer.split(/\r\n|\r|\n/)
    this.buffer = lines.pop() ?? ''
    for (const line of lines) this.line(line)
  }

  private line(line: string): void {
    if (line === '') {
      this.dispatch()
      return
    }
    if (line.startsWith(':')) return
    const colon = line.indexOf(':')
    const field = colon === -1 ? line : line.slice(0, colon)
    let value = colon === -1 ? '' : line.slice(colon + 1)
    if (value.startsWith(' ')) value = value.slice(1)
    switch (field) {
      case 'event':
        this.event = value
        break
      case 'data':
        this.data.push(value)
        break
      case 'id':
        if (!value.includes('\0')) this.id = value
        break
      case 'retry':
        if (/^\d{1,9}$/.test(value)) this.handlers.onRetry?.(Number(value))
        break
      default:
        break
    }
  }

  private dispatch(): void {
    if (this.data.length === 0) {
      this.event = ''
      return
    }
    const event: SseEvent = { event: this.event || 'message', data: this.data.join('\n'), id: this.id }
    this.event = ''
    this.data = []
    this.handlers.onEvent(event)
  }
}

/** Reads a `fetch` body to its end through the parser. Resolves when the stream ends; rejects when reading fails. */
export async function readSse(body: ReadableStream<Uint8Array>, handlers: SseHandlers, signal?: AbortSignal): Promise<void> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  const parser = new SseParser(handlers)
  const onAbort = () => void reader.cancel().catch(() => undefined)
  signal?.addEventListener('abort', onAbort, { once: true })
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      handlers.onData?.()
      parser.push(decoder.decode(value, { stream: true }))
    }
    parser.push(decoder.decode())
  } finally {
    signal?.removeEventListener('abort', onAbort)
    try {
      reader.releaseLock()
    } catch {
      // Released already by the cancel
    }
  }
}
