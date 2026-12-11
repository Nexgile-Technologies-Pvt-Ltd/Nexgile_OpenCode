/**
 * A person's notification stream as the web app holds it (PLT-12's `GET /api/v1/me/notifications/stream`,
 * Server-Sent Events): OPS-08's L9 times each notification from its runner event to its arrival here.
 */
import type { Session } from '../../tests/isolation/helpers/http.ts'

export interface SseEvent {
  event: string
  data: string
}

/** Splits a Server-Sent Events text into its complete events; answers them and the unfinished rest. */
export function parseSse(buffer: string): { events: SseEvent[]; rest: string } {
  const events: SseEvent[] = []
  const blocks = buffer.replaceAll('\r\n', '\n').split('\n\n')
  const rest = blocks.pop() ?? ''
  for (const block of blocks) {
    let event = 'message'
    const data: string[] = []
    for (const line of block.split('\n')) {
      if (line.startsWith(':')) continue
      const colon = line.indexOf(':')
      const field = colon < 0 ? line : line.slice(0, colon)
      const value = colon < 0 ? '' : line.slice(colon + 1).replace(/^ /, '')
      if (field === 'event') event = value
      else if (field === 'data') data.push(value)
    }
    if (data.length > 0 || event !== 'message') events.push({ event, data: data.join('\n') })
  }
  return { events, rest }
}

export interface NotificationStream {
  /** Resolves once the stream answered 200 (rejects with its status otherwise). */
  opened: Promise<void>
  close(): void
  /** `resync` events seen (the listener was lost; the app then reads the list again). */
  resyncs: number
}

/** Opens `who`'s notification stream at `web`, calling `onNotification` with each item and the moment it arrived. */
export function openNotificationStream(web: string, who: Session, onNotification: (item: { id: string; type: string; payload: Record<string, unknown> }, at: number) => void): NotificationStream {
  const ctl = new AbortController()
  const stream: NotificationStream = { opened: Promise.resolve(), close: () => ctl.abort(), resyncs: 0 }
  stream.opened = (async () => {
    const res = await fetch(`${web}/api/v1/me/notifications/stream`, { headers: { accept: 'text/event-stream', cookie: who.cookie }, signal: ctl.signal })
    if (res.status !== 200 || !res.body) throw new Error(`the notification stream of ${who.email} answered ${res.status}: ${(await res.text()).slice(0, 200)}`)
    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    void (async () => {
      let buffer = ''
      try {
        for (;;) {
          const { done, value } = await reader.read()
          if (done) return
          const at = performance.now()
          buffer += decoder.decode(value, { stream: true })
          const parsed = parseSse(buffer)
          buffer = parsed.rest
          for (const e of parsed.events) {
            if (e.event === 'resync') stream.resyncs++
            if (e.event !== 'notification') continue
            try {
              onNotification(JSON.parse(e.data), at)
            } catch {
              /* not JSON: ignored */
            }
          }
        }
      } catch {
        /* closed */
      }
    })()
  })()
  return stream
}
