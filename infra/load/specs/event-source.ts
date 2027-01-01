/**
 * An `EventSource` over `fetch`, with the cookie of one person: what the program of a page listens to a project with
 * (`subscribeProjectEvents`), here for the people of the walk. It does what a browser does: it comes back by itself after a dropped
 * connection, with the last event that it had, and gives up when the server answers an error.
 */
import type { EventSourceFactory, EventSourceLike } from '@nexgile/spec-editor/collab/events'

const CONNECTING = 0
const OPEN = 1
const CLOSED = 2
/** What a browser waits before it comes back. */
const AGAIN_MS = 3_000

/** Splits a stream of server-sent events; what is not whole yet is kept for the next part. */
export class EventLines {
  private rest = ''
  add(text: string): Array<{ event: string; data: string; id: string | null }> {
    const parts = (this.rest + text).replaceAll('\r\n', '\n').split('\n\n')
    this.rest = parts.pop()!
    return parts.flatMap((part) => {
      const fields = part.split('\n').flatMap((line) => {
        const [, name, value] = /^([a-z]+): ?(.*)$/s.exec(line) ?? []
        return name ? [[name, value!] as const] : []
      })
      const data = fields.filter(([name]) => name === 'data').map(([, value]) => value)
      if (data.length === 0) return []
      const last = (wanted: string) => fields.findLast(([name]) => name === wanted)?.[1]
      return [{ event: last('event') ?? 'message', data: data.join('\n'), id: last('id') ?? null }]
    })
  }
}

export function eventSourceOf(headers: Record<string, string>): EventSourceFactory {
  return class implements EventSourceLike {
    readyState = CONNECTING
    onopen: ((ev: unknown) => void) | null = null
    onmessage: ((ev: { data: string; lastEventId?: string }) => void) | null = null
    onerror: ((ev: unknown) => void) | null = null
    private readonly named = new Map<string, Array<(ev?: { data?: string }) => void>>()
    private readonly end = new AbortController()
    private lastId: string | null = null

    constructor(private readonly url: string) {
      void this.listen()
    }

    addEventListener(type: string, listener: (ev?: { data?: string }) => void): void {
      this.named.set(type, [...(this.named.get(type) ?? []), listener])
    }

    close(): void {
      this.readyState = CLOSED
      this.end.abort()
    }

    private async listen(): Promise<void> {
      while (this.readyState !== CLOSED) {
        try {
          const answer = await fetch(this.url, { headers: { ...headers, accept: 'text/event-stream', ...(this.lastId ? { 'last-event-id': this.lastId } : {}) }, signal: this.end.signal })
          if (!answer.ok || !answer.body) {
            void answer.body?.cancel()
            this.readyState = CLOSED
            this.onerror?.({ status: answer.status })
            return
          }
          this.readyState = OPEN
          this.onopen?.({})
          const lines = new EventLines()
          const text = new TextDecoder()
          for await (const part of answer.body) {
            for (const { event, data, id } of lines.add(text.decode(part, { stream: true }))) {
              if (id !== null) this.lastId = id
              if (event === 'message') this.onmessage?.({ data, ...(this.lastId ? { lastEventId: this.lastId } : {}) })
              else for (const listener of this.named.get(event) ?? []) listener({ data })
            }
          }
        } catch {
          // dropped, or closed by the page
        }
        if ((this.readyState as number) === CLOSED) return
        this.readyState = CONNECTING
        this.onerror?.({})
        await Bun.sleep(AGAIN_MS)
      }
    }
  }
}
