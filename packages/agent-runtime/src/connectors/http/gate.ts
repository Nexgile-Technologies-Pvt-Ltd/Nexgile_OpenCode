/** How much one system is asked: so many calls at the same time, so many in a second, and none while it asks for a pause. Those for whom it is asked take turns, what is for the same one goes in the order in which it came, and whoever has begun something goes before those who have not. */
import { DAY_USED_UP, TOO_MANY_CALLS } from '../../contracts/index.ts'
import { forWhom } from '../../clock/for-whom.ts'
import { inWords } from '../deadline.ts'
import { CallFailure } from '../failure.ts'

export interface Limits {
  atOnce: number
  perSecond: number | null
}

/** A system takes one call for the same thing in so many milliseconds, whoever asks: Teams, one question a second for the messages of a channel. */
export interface Spaced {
  /** What it counts, by a name. */
  of: string
  ms: number
}

/**
 * The place of one piece of work that needs several calls, such as a change that looks first and then acts. When its first call has had its turn, the next ones go before
 * the work that nobody has begun yet. Otherwise a crowd begins everything and finishes nothing in its time, and all of it is asked again.
 */
export interface Place {
  /** What this work belongs to, such as an action that is looked for again and again. */
  readonly of?: string
  /** Which piece of work it was, of all that had a turn here. */
  turn?: number
  calls?: number
  /** What the system said last was that this is too much. */
  isRefused?: boolean
}

/**
 * What the system counts for itself: Google counts the reads of tables beside the mails that are sent, and both for each person. When it says "too many calls" of one,
 * the others go on.
 */
class Part {
  /** The work that has begun here and is not over, in the order in which it began. */
  readonly atWork = new Set<Place>()
  open = 0
  pausedUntil = 0
  /** So many pieces of work go on since it said that this is too much: one, and one more with each that gets done. Null: the settings alone say how many calls. */
  room: number | null = null
  refusals = 0
  /** Of a part that counts for itself: until then nothing of it is asked, and why. */
  overUntil = 0
  why = DAY_USED_UP

  hasRoom(place: Place): boolean {
    if (this.room === null) return true
    const at = [...this.atWork].indexOf(place)
    return at === -1 ? this.atWork.size < this.room && this.open < this.room : at < this.room
  }
}

interface Waiting {
  limits: Limits
  place: Place
  part: Part
  spaced: Spaced | null
  /** In which round its turn comes: a thousand calls for one stand in a thousand rounds, and the first one for another stands in this one. */
  round: number
  go(): void
  fail(reason: Error): void
}

/** Longer than this nobody waits for a system that asks to come back later. */
export const MOST_WAIT_MS = 5_000
const SECOND_MS = 1_000
/** The first pause after a "too many calls" that names no time. Each one after it is twice as long, up to what somebody waits for. With each piece of work that gets done the next one is half as long again. */
const FIRST_PAUSE_MS = 250
/** When a system has refused nothing for so long, the pauses begin anew. */
const FORGOTTEN_AFTER_MS = 60_000
/** Work with more calls, such as a long list, stands in the line like everybody after them: a short question does not wait for all of it. */
const CALLS_AHEAD = 20

const inMinutes = (ms: number): string => (ms <= 60_000 ? 'a minute' : `${Math.ceil(ms / 60_000)} minutes`)
const orderOf = ({ turn = Infinity, calls = 0 }: Place): number => (calls < CALLS_AHEAD ? turn : Infinity)

export class Gate {
  private open = 0
  /** What the settings said last. */
  private atOnce = Infinity
  /** When the calls of the last second began. */
  private begun: number[] = []
  private turns = 0
  private pausedUntil = 0
  private why = TOO_MANY_CALLS
  private readonly parts = new Map<string, Part>()
  /** The turns of work that is over, by what it belongs to, the one that ended last at the end. */
  private readonly kept = new Map<string, { turn: number; at: number }>()
  /** When the next call for a thing may begin, of which the system takes only one in some time. */
  private readonly nextOf = new Map<string, number>()
  private waiting: Waiting[] = []
  /** The round that goes on now, and the next one for each of those for whom somebody waits. */
  private round = 0
  private readonly nextRound = new Map<string, number>()
  private timer: ReturnType<typeof setTimeout> | null = null

  constructor(private readonly system: string) {}

  /** The system asks for a pause, for everybody. `code`: why, which everybody hears who comes meanwhile. `ofPart`: only this part is to pause, and the others go on. */
  pause(ms: number, code: string = TOO_MANY_CALLS, ofPart?: string): void {
    const until = performance.now() + ms
    if (ofPart !== undefined) {
      const part = this.partOf(ofPart)
      if (until >= part.overUntil) [part.overUntil, part.why] = [until, code]
      part.pausedUntil = Math.max(part.pausedUntil, until)
      const over = this.partOver(part)
      if (over !== null) for (const one of this.waiting.filter((each) => each.part === part)) one.fail(over)
      this.waiting = this.waiting.filter((one) => over === null || one.part !== part)
      return
    }
    if (until >= this.pausedUntil) [this.pausedUntil, this.why] = [until, code]
    const tooLong = this.tooLong()
    if (tooLong === null) return
    for (const { fail } of this.waiting.splice(0)) fail(tooLong)
  }

  /**
   * The system says that it is asked too much; `waitMs`: for how long, if it says that. When it does not, everybody who wants the same part of it pauses, longer each
   * time. After it one piece of work goes on alone, the first that has begun. Otherwise a crowd shares the few calls that a system takes in a minute: each gets some
   * of those that it needs, nobody gets all of them, and everybody begins again, for ever. `isOwn`: the part has a limit of its own, so a pause with a time holds for
   * it alone too.
   */
  refused(place: Place, waitMs: number | null, name = '', isOwn = false): void {
    const now = performance.now()
    const part = this.partOf(name)
    place.isRefused = true
    part.room = 1
    if (waitMs !== null) return this.pause(waitMs, TOO_MANY_CALLS, isOwn ? name : undefined)
    // those that were on their way together are refused together
    if (now < part.pausedUntil) return
    if (now - part.pausedUntil > FORGOTTEN_AFTER_MS) part.refusals = 0
    part.pausedUntil = now + Math.min(FIRST_PAUSE_MS * 2 ** part.refusals++, MOST_WAIT_MS)
  }

  /** The place of a piece of work. When another one of the same had its turn a moment ago, this one does not stand behind everybody who came since. */
  placeOf(of: string | undefined): Place {
    if (of === undefined) return {}
    const kept = this.kept.get(of)
    return kept && performance.now() - kept.at < FORGOTTEN_AFTER_MS ? { of, turn: kept.turn } : { of }
  }

  /** The work that had this place is over, however it ended. */
  over(place: Place): void {
    if (place.of !== undefined && place.turn !== undefined) {
      const now = performance.now()
      this.kept.delete(place.of)
      this.kept.set(place.of, { turn: place.turn, at: now })
      for (const [of, { at }] of this.kept) {
        if (now - at < FORGOTTEN_AFTER_MS) break
        this.kept.delete(of)
      }
    }
    for (const part of this.parts.values()) {
      const hasBegun = part.atWork.delete(place)
      if (part.room === null || !hasBegun || place.isRefused === true) continue
      part.refusals = Math.max(0, part.refusals - 1)
      if (++part.room >= this.atOnce) part.room = null
    }
    this.next()
  }

  private partOf(name: string): Part {
    const known = this.parts.get(name)
    if (known) return known
    // there can be one for each person of a company, and nothing is known any more of those that rest
    for (const [old, part] of this.parts) if (!this.isNoted(part)) this.parts.delete(old)
    const part = new Part()
    this.parts.set(name, part)
    return part
  }

  private isNoted(part: Part): boolean {
    return part.open > 0 || part.atWork.size > 0 || part.overUntil > performance.now() || (part.pausedUntil > 0 && performance.now() - part.pausedUntil < FORGOTTEN_AFTER_MS) || this.waiting.some((one) => one.part === part)
  }

  /** Nobody is in it or waits, and the system has asked for no pause. A new one does the same then. */
  get isAtRest(): boolean {
    const now = performance.now()
    return this.open === 0 && this.waiting.length === 0 && this.pausedUntil <= now && this.begun.every((at) => now - at >= SECOND_MS) && this.kept.size === 0 && this.nextOf.size === 0 && ![...this.parts.values()].some((part) => this.isNoted(part))
  }

  private partOver({ overUntil, why }: Part): CallFailure | null {
    const pause = overUntil - performance.now()
    if (pause > MOST_WAIT_MS && why === TOO_MANY_CALLS) return new CallFailure('not_sent', TOO_MANY_CALLS, `${this.system} has asked for a pause with calls of this kind that lasts ${Math.ceil(pause / 1000)} more seconds, so it was not called.`)
    return pause <= MOST_WAIT_MS ? null : new CallFailure('not_sent', DAY_USED_UP, `${this.system} takes no more calls of this kind today, so it was not called. It is asked again in ${inMinutes(pause)}. Its other calls go on.`)
  }

  private tooLong(): CallFailure | null {
    const pause = this.pausedUntil - performance.now()
    if (pause <= MOST_WAIT_MS) return null
    if (this.why === DAY_USED_UP) return new CallFailure('not_sent', DAY_USED_UP, `${this.system} takes no more calls today, so it was not called. It is asked again in ${inMinutes(pause)}.`)
    return new CallFailure('not_sent', TOO_MANY_CALLS, `${this.system} has asked for a pause that lasts ${Math.ceil(pause / 1000)} more seconds, so it was not called.`)
  }

  /** Waits until a call may begin, for at most `mayWaitMs`. Gives what has to be called at its end. Whoever has a `place` says also when the work is `over`. */
  async enter(limits: Limits, signal: AbortSignal, mayWaitMs = Infinity, given?: Place, name = '', spaced: Spaced | null = null): Promise<() => void> {
    const [place, part] = [given ?? {}, this.partOf(name)]
    signal.throwIfAborted()
    this.atOnce = limits.atOnce
    const tooLong = this.tooLong() ?? this.partOver(part)
    if (tooLong !== null) throw tooLong
    const { promise, resolve, reject } = Promise.withResolvers<void>()
    if (this.waiting.length === 0) this.nextRound.clear()
    const whom = forWhom()
    const round = Math.max(this.round, this.nextRound.get(whom) ?? 0)
    this.nextRound.set(whom, round + 1)
    const mine: Waiting = { limits, place, part, spaced, round, go: resolve, fail: reject }
    const stop = () => {
      this.waiting = this.waiting.filter((one) => one !== mine)
      reject(signal.reason as Error)
      this.next()
    }
    signal.addEventListener('abort', stop, { once: true })
    const behind = this.waiting.findIndex((one) => orderOf(one.place) > orderOf(place) || (orderOf(one.place) === orderOf(place) && one.round > round))
    this.waiting.splice(behind === -1 ? this.waiting.length : behind, 0, mine)
    this.next()
    const late = mayWaitMs === Infinity || !this.waiting.includes(mine) ? null : setTimeout(() => {
      this.waiting = this.waiting.filter((one) => one !== mine)
      const reason = this.open >= limits.atOnce ? `${limits.atOnce} ${limits.atOnce === 1 ? 'call to it was' : 'calls to it were'} open, and it takes no more at a time` : part.room !== null ? 'it has said that it is asked too much, and other work was first' : 'it takes only so many calls in a second'
      reject(new CallFailure('not_sent', 'too_many_calls', `${this.system} was not called: ${reason}. Its turn did not come within ${inWords(mayWaitMs)}.`))
      this.next()
    }, mayWaitMs)
    try {
      await promise
    } finally {
      if (late !== null) clearTimeout(late)
      signal.removeEventListener('abort', stop)
    }
    let isOver = false
    return () => {
      if (isOver) return
      isOver = true
      this.open--
      part.open--
      if (given) this.next()
      else this.over(place)
    }
  }

  private next(): void {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
    for (;;) {
      const now = performance.now()
      this.begun = this.begun.filter((at) => now - at < SECOND_MS)
      /** When somebody can go for whom it is too early now. */
      let soonest = Infinity
      const at = this.waiting.findIndex(({ limits: { atOnce, perSecond }, place, part, spaced }) => {
        if (this.open >= atOnce || !part.hasRoom(place)) return false
        const free = perSecond === null || this.begun.length < perSecond ? now : this.begun[this.begun.length - perSecond]! + SECOND_MS
        const from = Math.max(free, this.pausedUntil, part.pausedUntil, (spaced && this.nextOf.get(spaced.of)) ?? 0)
        soonest = Math.min(soonest, from)
        return from <= now
      })
      if (at === -1) {
        if (soonest < Infinity) this.timer = setTimeout(() => this.next(), Math.ceil(soonest - now))
        return
      }
      const [{ place, part, spaced, round, go }] = this.waiting.splice(at, 1) as [Waiting]
      this.round = Math.max(this.round, round)
      this.open++
      part.open++
      this.begun.push(now)
      if (spaced) {
        for (const [of, at] of this.nextOf) if (at <= now) this.nextOf.delete(of)
        this.nextOf.set(spaced.of, now + spaced.ms)
      }
      place.turn ??= this.turns++
      place.calls = (place.calls ?? 0) + 1
      if (place.calls < CALLS_AHEAD) part.atWork.add(place)
      else for (const one of this.parts.values()) one.atWork.delete(place)
      go()
    }
  }
}
