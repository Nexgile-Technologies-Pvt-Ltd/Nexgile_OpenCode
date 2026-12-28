/**
 * Answers that stay open and tell a page what happens (`text/event-stream`): how many there may be, for how long, and that they end for whoever
 * is no longer signed in. A browser opens the next one by itself and says which event it saw last, so any of them may end at any moment.
 */
import type { Clock } from '@nexgile/agent-runtime/contracts'
import { openSignIns, type Store } from '@nexgile/agent-runtime/store'
import { errorWords, type Log } from '../log.ts'
import type { PersonCaller } from './caller.ts'
import { HttpError } from './errors.ts'

export interface StreamEvent {
  /** What the browser says when it comes back after a cut. Left out: it stays as it was. */
  id?: number
  type: string
  data: unknown
}

/** What writes to one of them. After its end, nothing that is sent goes anywhere. */
export interface StreamOut {
  send(events: readonly StreamEvent[]): void
  end(): void
}

export interface EventStreamTimes {
  /** A proxy cuts an answer in which nothing moves, often after a minute. */
  signEveryMs: number
  /** How often it is asked who is still signed in. */
  lookEveryMs: number
  /** Then it ends, and the browser comes again. Else all of them would stay for days with the program that was there first. */
  longestMs: number
}

const TIMES: EventStreamTimes = { signEveryMs: 15_000, lookEveryMs: 60_000, longestMs: 10 * 60_000 }
/** So many of one person in this program: about as many as they have pages open. */
const MOST_OF_PERSON = 20
const MOST = 2_000
/** What one that does not read leaves lying here, at most. */
const MOST_WAITING_BYTES = 1_048_576

const HEADERS = {
  'content-type': 'text/event-stream; charset=utf-8',
  // nothing on the way may pack it or keep pieces back until there are more of them
  'cache-control': 'no-store, no-transform',
  'x-accel-buffering': 'no',
}

const UTF8 = new TextEncoder()

interface Open {
  personId: string
  signInId: string
  endsAt: number
  out: StreamOut
}

export class EventStreams {
  private readonly open = new Set<Open>()
  private readonly times: EventStreamTimes
  private timer: NodeJS.Timeout | undefined
  private lookedAt = 0
  private isLooking = false

  constructor(
    private readonly base: { store: Store; clock: Clock; log: Log },
    times: Partial<EventStreamTimes> = {},
  ) {
    this.times = { ...TIMES, ...times }
  }

  get count(): number {
    return this.open.size
  }

  /**
   * Begins one. `begin` starts what writes to it, and says how that is ended; null: there is nothing here for this person, and this gives null
   * too, before the first byte.
   */
  async answer(request: Request, caller: PersonCaller, begin: (out: StreamOut) => Promise<{ close(): void } | null>): Promise<Response | null> {
    this.assertRoom(caller.id)
    const now = performance.now()
    let source: { close(): void } | null = null
    let controller!: ReadableStreamDefaultController<Uint8Array>
    const body = new ReadableStream<Uint8Array>({ start: (given) => void (controller = given), cancel: () => end('left') }, new ByteLengthQueuingStrategy({ highWaterMark: MOST_WAITING_BYTES }))
    const end = (how: 'over' | 'left' | 'not_read' = 'over'): void => {
      if (!this.open.delete(one)) return
      request.signal.removeEventListener('abort', gone)
      source?.close()
      if (this.open.size === 0) clearInterval(this.timer)
      if (how === 'over') controller.close()
      // nothing of what lies there stays in the memory
      else if (how === 'not_read') controller.error(new Error('Nobody reads this answer.'))
    }
    const gone = (): void => end()
    const out: StreamOut = {
      send: (events) => {
        if (!this.open.has(one)) return
        controller.enqueue(UTF8.encode(events.map(written).join('')))
        if (controller.desiredSize! > 0) return
        this.base.log.warn('stream_not_read', { person: caller.id })
        end('not_read')
      },
      end: () => end(),
    }
    // not all of them at the same moment
    const one: Open = { personId: caller.id, signInId: caller.signInId, endsAt: now + this.times.longestMs * (0.9 + Math.random() / 5), out }
    this.open.add(one)
    this.watch()
    request.signal.addEventListener('abort', gone)
    try {
      controller.enqueue(UTF8.encode(`retry: 1000\n\n${written(ALIVE)}`))
      source = await begin(out)
    } catch (error) {
      end()
      throw error
    }
    if (!source) {
      end()
      return null
    }
    if (request.method === 'HEAD' || request.signal.aborted) end()
    // it ended while it began
    if (!this.open.has(one)) source.close()
    return new Response(request.method === 'HEAD' ? null : body, { headers: HEADERS })
  }

  private assertRoom(personId: string): void {
    let theirs = 0
    for (const one of this.open) if (one.personId === personId) theirs++
    const isTheirs = theirs >= MOST_OF_PERSON
    if (!isTheirs && this.open.size < MOST) return
    throw new HttpError('too_many', isTheirs ? `You have ${MOST_OF_PERSON} pages open that hear what happens. Close one of them.` : 'Too many pages are open here that hear what happens. Try again in a moment.', { reason: 'too_many_streams', headers: { 'retry-after': '10' } })
  }

  private watch(): void {
    if (this.open.size !== 1) return
    this.lookedAt = performance.now()
    clearInterval(this.timer)
    this.timer = setInterval(() => {
      const now = performance.now()
      for (const { endsAt, out } of this.open) {
        if (now >= endsAt) out.end()
        else out.send([ALIVE])
      }
      if (now - this.lookedAt >= this.times.lookEveryMs) void this.look()
    }, this.times.signEveryMs)
  }

  /** Ends those of the people who are signed in no longer. */
  private async look(): Promise<void> {
    if (this.isLooking) return
    this.isLooking = true
    this.lookedAt = performance.now()
    const { store, clock, log } = this.base
    const asked = [...this.open]
    try {
      const there = new Set(await store.asAdministrator((tx) => openSignIns(tx, [...new Set(asked.map(({ signInId }) => signInId))], clock.now()), 'streams.sessions'))
      for (const { signInId, out } of asked) if (!there.has(signInId)) out.end()
    } catch (error) {
      // the next look asks again, and none of them lives longer than some minutes
      log.warn('stream_sessions_not_asked', errorWords(error))
    } finally {
      this.isLooking = false
    }
  }
}

/** Says that the way is open, at once and from time to time. An event and no comment, because a page hears nothing of a comment. */
const ALIVE: StreamEvent = { type: 'alive', data: {} }

const written = ({ id, type, data }: StreamEvent): string => `${id === undefined ? '' : `id: ${id}\n`}event: ${type}\ndata: ${JSON.stringify(data)}\n\n`
