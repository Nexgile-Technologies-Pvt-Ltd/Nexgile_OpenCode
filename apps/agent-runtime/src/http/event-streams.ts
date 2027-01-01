/**
 * Answers that stay open and tell a page or a program what happens (`text/event-stream`): how many there may be, for how long, and that they end
 * for whoever is no longer signed in, or whose access key holds no more. A browser opens the next one by itself and says which event it saw last,
 * so any of them may end at any moment.
 */
import type { Clock } from '@nexgile/agent-runtime/contracts'
import { openAccessKeys, openSignIns, type Store } from '@nexgile/agent-runtime/store'
import { errorWords, type Log } from '../log.ts'
import type { KeyCaller, PersonCaller } from './caller.ts'
import { HttpError } from './errors.ts'

export interface StreamEvent {
  /** What the browser says when it comes back after a cut. Left out: it stays as it was. */
  id?: number | string
  /** Left out: the data alone, as a protocol wants it that has no names for its events. */
  type?: string
  data: unknown
}

export interface StreamKind {
  /** Only what is sent stands in it: the signs of life are comments. For the clients of a protocol, which would take another event for one of theirs. */
  isPlain: boolean
  longestMs: number
  /** Whether the part of the area to which it belongs is on. Asked when a part goes on or off. */
  isOn(): boolean
}

/** What writes to one of them. After its end, nothing that is sent goes anywhere. */
export interface StreamOut {
  send(events: readonly StreamEvent[]): void
  /** The same for whoever has much to say and can wait: each piece goes when most of what came before it was read. So nobody is cut off for reading slowly. */
  write(events: readonly StreamEvent[]): Promise<void>
  /** How far this one is, also when nothing came that is for it: the next sign of life says it. */
  at(id: string): void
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
/** So many in this program: of one person about as many as they have pages open. Programs have places of their own, so that they take none from people. */
const MOST = { person: { ofOne: 20, ofAll: 2_000 }, access_key: { ofOne: 500, ofAll: 2_000 }, visitor: { ofOne: 5, ofAll: 5_000 } }
/** What one that does not read leaves lying here, at most. */
const MOST_WAITING_BYTES = 1_048_576
/** Whoever can wait writes the next piece when less than this lies here. */
const LITTLE_WAITING_BYTES = 65_536

const HEADERS = {
  'content-type': 'text/event-stream; charset=utf-8',
  // nothing on the way may pack it or keep pieces back until there are more of them
  'cache-control': 'no-store, no-transform',
  'x-accel-buffering': 'no',
}

const UTF8 = new TextEncoder()

/** Somebody without an account who follows the answer of an opened agent (#2177). `agent`: its number. */
export interface VisitorCaller {
  kind: 'visitor'
  id: string
  agent: string
}
type StreamCaller = Pick<PersonCaller, 'kind' | 'id' | 'signInId'> | Pick<KeyCaller, 'kind' | 'id'> | VisitorCaller

interface Open {
  caller: StreamCaller
  endsAt: number
  out: StreamOut
  isOn: StreamKind['isOn']
  place?: string
  /** How it says that the way is open, when not with an event. */
  sign?(): void
}
/** What has to hold as long as the answer is open. */
const loginOf = (caller: StreamCaller): string => (caller.kind === 'person' ? caller.signInId : caller.id)

export class EventStreams {
  private readonly open = new Set<Open>()
  private readonly times: EventStreamTimes
  private timer: NodeJS.Timeout | undefined
  private lookedAt = 0
  private isLooking = false

  constructor(
    private readonly base: { store: Store; clock: Clock; log: Log; /** Since when somebody has to have done something for their session to hold. */ usedSince?(now: Date): Date | null },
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
  async answer(request: Request, caller: PersonCaller | KeyCaller | VisitorCaller, begin: (out: StreamOut) => Promise<{ close(): void } | null>, { isPlain = false, longestMs = this.times.longestMs, isOn = () => true }: Partial<StreamKind> = {}): Promise<Response | null> {
    this.assertRoom(caller)
    const now = performance.now()
    let source: { close(): void } | null = null
    let controller!: ReadableStreamDefaultController<Uint8Array>
    /** Whoever waits until something was read. */
    const waiting: Array<() => void> = []
    const goOn = (): void => waiting.splice(0).forEach((go) => go())
    const body = new ReadableStream<Uint8Array>({ start: (given) => void (controller = given), pull: goOn, cancel: () => end('left') }, new ByteLengthQueuingStrategy({ highWaterMark: MOST_WAITING_BYTES }))
    const end = (how: 'over' | 'left' | 'not_read' = 'over'): void => {
      if (!this.open.delete(one)) return
      request.signal.removeEventListener('abort', gone)
      source?.close()
      goOn()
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
        this.base.log.warn('stream_not_read', { [caller.kind]: caller.id })
        end('not_read')
      },
      write: async (events) => {
        for (let at = 0; at < events.length && this.open.has(one); ) {
          if (MOST_WAITING_BYTES - controller.desiredSize! > LITTLE_WAITING_BYTES) {
            await new Promise<void>((done) => waiting.push(done))
            continue
          }
          let piece = ''
          while (at < events.length && piece.length < LITTLE_WAITING_BYTES) piece += written(events[at++]!)
          controller.enqueue(UTF8.encode(piece))
          // else a sign of life would send the reader back to a place before these
          if (one.place !== undefined) one.place = String(events[at - 1]!.id ?? one.place)
        }
      },
      at: (id) => void (one.place = id),
      end: () => end(),
    }
    // not all of them at the same moment
    const one: Open = { caller, endsAt: now + longestMs * (0.9 + Math.random() / 5), out, isOn, ...(isPlain && { sign: () => controller.enqueue(UTF8.encode(SIGN)) }) }
    this.open.add(one)
    this.watch()
    request.signal.addEventListener('abort', gone)
    try {
      controller.enqueue(UTF8.encode(isPlain ? SIGN : `retry: 1000\n\n${written(ALIVE)}`))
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

  /** A part of an area was turned off: whoever listened there asks again, and hears that there is nothing now. */
  endWhereOff(): void {
    for (const { isOn, out } of this.open) if (!isOn()) out.end()
  }

  /** Nobody talks with this agent any more. */
  endOfAgent(agent: string): void {
    for (const { caller, out } of this.open) if (caller.kind === 'visitor' && caller.agent === agent) out.end()
  }

  private assertRoom({ kind, id }: StreamCaller): void {
    const most = MOST[kind]
    let [ofOne, ofAll] = [0, 0]
    for (const { caller } of this.open) {
      if (caller.kind !== kind) continue
      ofAll++
      if (caller.id === id) ofOne++
    }
    const isTheirs = ofOne >= most.ofOne
    if (!isTheirs && ofAll < most.ofAll) return
    const words = !isTheirs ? 'Too many answers are open here that say what happens. Try again in a moment.'
      : kind === 'visitor' ? 'This talk is open in too many windows. Close one of them.'
      : kind === 'person' ? `You have ${most.ofOne} pages open that hear what happens. Close one of them.`
        : `This access key has ${most.ofOne} answers open that say what happens. Follow all its runs with one: GET /api/v1/areas/<area>/events.`
    throw new HttpError('too_many', words, { reason: 'too_many_streams', headers: { 'retry-after': '10' } })
  }

  private watch(): void {
    if (this.open.size !== 1) return
    this.lookedAt = performance.now()
    clearInterval(this.timer)
    this.timer = setInterval(() => {
      const now = performance.now()
      for (const { endsAt, out, place, sign } of this.open) {
        if (now >= endsAt) out.end()
        else if (sign) sign()
        else out.send([place === undefined ? ALIVE : { ...ALIVE, id: place }])
      }
      if (now - this.lookedAt >= this.times.lookEveryMs) void this.look()
    }, this.times.signEveryMs)
  }

  /** Ends those of the people who are signed in no longer, and of the keys that hold no more. */
  private async look(): Promise<void> {
    if (this.isLooking) return
    this.isLooking = true
    this.lookedAt = performance.now()
    const { store, clock, log } = this.base
    // whoever has no account is signed in nowhere. Theirs end when the agent is closed, and after some minutes
    const asked = [...this.open].filter(({ caller }) => caller.kind !== 'visitor')
    if (asked.length === 0) return void (this.isLooking = false)
    try {
      const logins = (kind: StreamCaller['kind']): string[] => [...new Set(asked.filter(({ caller }) => caller.kind === kind).map(({ caller }) => loginOf(caller)))]
      const [people, keys] = [logins('person'), logins('access_key')]
      const there = new Set(await store.asAdministrator(async (tx) => [...(people.length > 0 ? await openSignIns(tx, people, clock.now(), this.base.usedSince?.(clock.now()) ?? null) : []), ...(keys.length > 0 ? await openAccessKeys(tx, keys, clock.now()) : [])], 'streams.sessions'))
      for (const { caller, out } of asked) if (!there.has(loginOf(caller))) out.end()
    } catch (error) {
      // the next look asks again, and none of them lives longer than some minutes
      log.warn('stream_sessions_not_asked', errorWords(error))
    } finally {
      this.isLooking = false
    }
  }
}

/** Whether somebody asks for an answer that stays open. */
export const wantsStream = (request: Request): boolean => (request.headers.get('accept') ?? '').toLowerCase().includes('text/event-stream')

/** Says that the way is open, at once and from time to time. An event and no comment, because a page hears nothing of a comment. */
const ALIVE: StreamEvent = { type: 'alive', data: {} }
const SIGN = ': alive\n\n'

const written = ({ id, type, data }: StreamEvent): string => `${id === undefined ? '' : `id: ${id}\n`}${type === undefined ? '' : `event: ${type}\n`}data: ${JSON.stringify(data)}\n\n`
