/**
 * Something between the browser and the platform, such as the proxy of a company or a program against viruses, can hold an answer back until it is
 * complete. A stream never is, so a page that only waits for one shows nothing for good. The platform greets each stream at once: when nothing has
 * come after some seconds, the page asks again and again instead, and after some minutes it tries a stream once more. (The Console does the same:
 * apps/agent-console/src/api/follow-stream.ts.)
 */
import { steadyNow } from '@nexgile/ui/steady-clock'
import { readSse, type SseHandlers } from './sse'

export interface WayTimes {
  /** Nothing came by then: the stream is held back. */
  greetedMs: number
  /** The platform sends a sign of life every 25 seconds. Without one for so long the connection is dead, and nobody says so. */
  silentMs: number
  /** Between two questions, where streams do not come through. */
  askEveryMs: number
  /** Then a stream is tried again: the way may be another one. */
  againMs: number
}
const TIMES: WayTimes = { greetedMs: 4_000, silentMs: 60_000, askEveryMs: 1_000, againMs: 5 * 60_000 }

export class StreamWay {
  readonly times: WayTimes
  private heldSince: number | null = null

  constructor(times: Partial<WayTimes> = {}) {
    this.times = { ...TIMES, ...times }
  }

  /** Streams do not come through: the page asks instead. */
  isHeld(): boolean {
    return this.heldSince !== null && steadyNow() - this.heldSince < this.times.againMs
  }
  held(): void {
    this.heldSince = steadyNow()
  }
  /** A stream came through, or a question did not either: then nobody knows that it is about streams. */
  free(): void {
    this.heldSince = null
  }

  /** Opens a stream and reads it, until it ends, is held back or is dead. Throws what `open` throws. */
  async read(open: (signal: AbortSignal) => Promise<Pick<Response, 'body'>>, handlers: SseHandlers, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted()
    const own = new AbortController()
    const stop = () => own.abort(signal.reason)
    signal.addEventListener('abort', stop)
    let hasCome = false
    const giveUp = () => {
      if (!hasCome) this.held()
      own.abort()
    }
    let timer = setTimeout(giveUp, this.times.greetedMs)
    const onData = () => {
      hasCome = true
      this.free()
      clearTimeout(timer)
      timer = setTimeout(giveUp, this.times.silentMs)
      handlers.onData?.()
    }
    try {
      const { body } = await open(own.signal)
      if (body) await readSse(body, { ...handlers, onData }, own.signal)
    } catch (error) {
      // what was given up here is no mistake of the platform
      if (signal.aborted || !own.signal.aborted) throw error
    } finally {
      clearTimeout(timer)
      signal.removeEventListener('abort', stop)
    }
  }
}

/**
 * The platform has as many streams of this person as it takes. Dead ones count too: nobody tells it that a line is dead when the network goes away,
 * and it may hold one for a quarter of an hour (#2563). So waiting for a place is no way, and the page asks for a while.
 */
export function isFull(error: unknown): boolean {
  const { status, details } = (error ?? {}) as { status?: unknown; details?: { limit?: unknown } | null }
  return status === 429 && typeof details?.limit === 'string' && details.limit.includes('_streams')
}
/** Then it looks whether there is a place again. */
export const FULL_MS = 30_000

/** One for the page: what one chat has found out holds for the next one too. */
export const streamWay = new StreamWay()
