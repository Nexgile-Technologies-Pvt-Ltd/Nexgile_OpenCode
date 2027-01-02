/**
 * Follows something that the Runtime writes piece by piece, as text/event-stream (#1984). It goes on where it was after a cut. Where something on the
 * way holds a stream back or cuts it again and again, it asks about once a second instead. The conversations of employees and the window of
 * visitors (`../window`) follow in the same way.
 */
import { onWake, steadyNow } from '@nexgile/ui/steady-clock'

/** Of one event: those with a number come once, and in their order. */
export type Numbered = { type: string; number?: number }

export interface Source<Event extends Numbered> {
  /** The stream from after this number. */
  open(last: number, signal: AbortSignal): Promise<ReadableStream<Uint8Array>>
  /** The same without a stream: what has come since, and the last number. */
  ask(last: number, signal: AbortSignal): Promise<{ events: Event[]; last: number }>
  /**
   * What an error means. `end`: nothing comes any more. `ask`: no stream now, and a question goes. `away`: the Runtime does not answer, so the same
   * is tried again. `cut`: the stream has broken off.
   */
  means(error: unknown): 'end' | 'ask' | 'away' | 'cut'
}

export interface Follower<Event extends Numbered> {
  /** In their order, and each thing with a number once. */
  onEvents(events: Event[]): void
  onEnd(why: unknown): void
}

export interface FollowTimes {
  /** The Runtime sends something at once. When nothing is there after this time, something on the way holds it back. */
  firstMs: number
  /** It sends something every 15 seconds. After this time without, the connection is dead. */
  silentMs: number
  /** A stream that lives shorter than this was cut. */
  shortMs: number
  /** Between two questions, where streams do not come through. A little less than a second, so that the first word is there within one. */
  askEveryMs: number
  /** After so long it is tried again whether they do: the way may be another one by then. */
  streamAgainMs: number
  /** Before it is tried again when the Runtime does not answer: this at first, and up to ten times as much. */
  againMs: number
}
const TIMES: FollowTimes = { firstMs: 3_000, silentMs: 40_000, shortMs: 10_000, askEveryMs: 800, streamAgainMs: 5 * 60_000, againMs: 1_000 }
/** So many streams in a row that were cut soon, and the page asks instead. */
const CUTS = 3

/** Gives what ends it. */
export function follow<Event extends Numbered>(source: Source<Event>, after: number, { onEvents, onEnd }: Follower<Event>, times: Partial<FollowTimes> = {}): () => void {
  const { firstMs, silentMs, shortMs, askEveryMs, streamAgainMs, againMs } = { ...TIMES, ...times }
  const closing = new AbortController()
  const { signal } = closing
  let last = after

  const take = (events: Event[]): void => {
    const fresh = events.filter(({ type, number }) => number === undefined || type === 'again' || number > last)
    for (const { number } of fresh) if (number !== undefined) last = number
    if (fresh.length > 0 && !signal.aborted) onEvents(fresh)
  }

  /** Reads one stream to its end. False: something on the way holds it back, or it is dead. */
  async function readStream(): Promise<boolean> {
    // One signal of its own, which hears both. Safari forgets what `AbortSignal.any` makes while the answer is still read: a
    // stream that is dead, or that nobody follows any more, would stay open there
    const end = new AbortController()
    const close = (): void => end.abort()
    signal.addEventListener('abort', close)
    // A computer that has slept has a stream that is dead without a word. What it missed comes with the next one
    const offWake = onWake(close)
    let isDead = false
    const giveUp = (): void => {
      isDead = true
      end.abort()
    }
    let timer = setTimeout(giveUp, firstMs)
    let hasCome = false
    try {
      const body = await source.open(last, end.signal)
      for await (const events of eventsIn<Event>(body)) {
        hasCome = true
        clearTimeout(timer)
        timer = setTimeout(giveUp, silentMs)
        take(events)
      }
    } catch (error) {
      // the Runtime said no, or is not there. Everything else is a stream that was cut
      if (source.means(error) !== 'cut') throw error
    } finally {
      clearTimeout(timer)
      offWake()
      signal.removeEventListener('abort', close)
    }
    return hasCome && !isDead
  }

  async function run(): Promise<void> {
    let cuts = 0
    let failures = 0
    let asksSince = 0
    const asks = (): void => {
      cuts = CUTS
      asksSince = steadyNow()
    }
    while (!signal.aborted) {
      try {
        if (cuts < CUTS) {
          const began = steadyNow()
          const comesThrough = await readStream()
          cuts = steadyNow() - began < shortMs ? cuts + 1 : 0
          if (!comesThrough || cuts === CUTS) asks()
        } else {
          const { events, last: now } = await source.ask(last, signal)
          take(events)
          last = Math.max(last, now)
          // one more try, and no three
          if (steadyNow() - asksSince > streamAgainMs) cuts = CUTS - 1
        }
        failures = 0
        await wait(cuts < CUTS ? againMs / 10 : askEveryMs, signal)
      } catch (error) {
        if (signal.aborted) return
        const means = source.means(error)
        if (means === 'end') return onEnd(error)
        if (means === 'ask') asks()
        await wait(againMs * Math.min(10, 2 ** failures++), signal)
      }
    }
  }
  void run()
  return () => closing.abort()
}

/** So long, or until `signal` ends it. It never rejects. */
export const wait = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    if (signal.aborted) return resolve()
    const end = (): void => {
      clearTimeout(timer)
      signal.removeEventListener('abort', end)
      resolve()
    }
    const timer = setTimeout(end, ms)
    signal.addEventListener('abort', end)
  })

/** The events of each piece that comes, also when there are none in it but a sign of life. */
async function* eventsIn<Event>(body: ReadableStream<Uint8Array>): AsyncGenerator<Event[]> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let rest = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return
    const parts = (rest + decoder.decode(value, { stream: true })).split('\n\n')
    rest = parts.pop()!
    if (parts.length === 0) continue
    yield parts.flatMap((part) => {
      const field = (name: string): string | undefined => part.split('\n').find((line) => line.startsWith(`${name}: `))?.slice(name.length + 2)
      const [type, data] = [field('event'), field('data')]
      return type === undefined || type === 'alive' || data === undefined ? [] : [JSON.parse(data) as Event]
    })
  }
}
