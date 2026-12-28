/**
 * What happens in a conversation, while it happens (#1984), for a page that shows it. It reads the stream of the Runtime, and goes on where it
 * was after a cut. Where something on the way holds a stream back or cuts it again and again, it asks about once a second instead.
 */
import { ApiError, type Answer, type Client, type OpenStream, Unreachable } from './client.ts'

export type TalkEvent = Answer<'conversations.events'>['events'][number]

export interface TalkToFollow {
  area: string
  conversation: string
  /** `events` of the messages that the page shows already. */
  after: number
}

export interface TalkFollower {
  /** In their order, and each thing with a number once. */
  onEvents(events: TalkEvent[]): void
  /** Nothing comes any more: the conversation is gone, or the person is not signed in. */
  onEnd(why: ApiError): void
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
export function followTalk({ client, openStream }: { client: Client; openStream: OpenStream }, { area, conversation, after }: TalkToFollow, { onEvents, onEnd }: TalkFollower, times: Partial<FollowTimes> = {}): () => void {
  const { firstMs, silentMs, shortMs, askEveryMs, streamAgainMs, againMs } = { ...TIMES, ...times }
  const closing = new AbortController()
  const { signal } = closing
  const params = { area, conversation }
  let last = after

  const take = (events: TalkEvent[]): void => {
    const fresh = events.filter((event) => !('number' in event) || event.type === 'again' || event.number > last)
    for (const event of fresh) if ('number' in event) last = event.number
    if (fresh.length > 0 && !signal.aborted) onEvents(fresh)
  }

  /** Reads one stream to its end. False: something on the way holds it back, or it is dead. */
  async function readStream(): Promise<boolean> {
    const end = new AbortController()
    let timer = setTimeout(() => end.abort(), firstMs)
    let hasCome = false
    try {
      const body = await openStream('conversations.events', { params }, { signal: AbortSignal.any([signal, end.signal]), lastEvent: last })
      for await (const events of eventsIn(body)) {
        hasCome = true
        clearTimeout(timer)
        timer = setTimeout(() => end.abort(), silentMs)
        take(events)
      }
    } catch (error) {
      // the Runtime said no, or is not there. Everything else is a stream that was cut
      if (error instanceof ApiError || error instanceof Unreachable) throw error
    } finally {
      clearTimeout(timer)
    }
    return hasCome && !end.signal.aborted
  }

  async function run(): Promise<void> {
    let cuts = 0
    let failures = 0
    let asksSince = 0
    const asks = (): void => {
      cuts = CUTS
      asksSince = performance.now()
    }
    while (!signal.aborted) {
      try {
        if (cuts < CUTS) {
          const began = performance.now()
          const comesThrough = await readStream()
          cuts = performance.now() - began < shortMs ? cuts + 1 : 0
          if (!comesThrough || cuts === CUTS) asks()
        } else {
          const { events, last: now } = await client('conversations.events', { params, query: { as: 'list', after: last } }, { signal })
          take(events)
          last = Math.max(last, now)
          // one more try, and no three
          if (performance.now() - asksSince > streamAgainMs) cuts = CUTS - 1
        }
        failures = 0
        await wait(cuts < CUTS ? againMs / 10 : askEveryMs, signal)
      } catch (error) {
        if (signal.aborted) return
        // too many pages of this person have a stream
        if (error instanceof ApiError && error.status === 429) asks()
        else if (error instanceof ApiError) return onEnd(error)
        await wait(againMs * Math.min(10, 2 ** failures++), signal)
      }
    }
  }
  void run()
  return () => closing.abort()
}

const wait = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    const end = (): void => {
      clearTimeout(timer)
      signal.removeEventListener('abort', end)
      resolve()
    }
    const timer = setTimeout(end, ms)
    signal.addEventListener('abort', end)
  })

/** The events of each piece that comes, also when there are none in it but a sign of life. */
async function* eventsIn(body: ReadableStream<Uint8Array>): AsyncGenerator<TalkEvent[]> {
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
      return type === undefined || type === 'alive' || data === undefined ? [] : [JSON.parse(data) as TalkEvent]
    })
  }
}

/** An answer as the page shows it while it is written. */
export interface LiveAnswer {
  text: string
  sources: Array<Extract<TalkEvent, { type: 'source' }>['source']>
}

/** The answer behind this event. */
export function answerAfter(answer: LiveAnswer, event: TalkEvent): LiveAnswer {
  if (event.type === 'text') return { ...answer, text: answer.text.slice(0, event.from) + event.text }
  if (event.type === 'source') return { ...answer, sources: [...answer.sources.filter(({ number }) => number !== event.source.number), event.source] }
  return answer
}
