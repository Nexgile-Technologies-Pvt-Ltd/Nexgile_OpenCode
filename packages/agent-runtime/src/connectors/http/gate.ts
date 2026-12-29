/** How much one system is asked: so many calls at the same time, so many in a second, and none while it asks for a pause. Whoever comes first goes first, and whoever has begun something goes before those who have not. */
import { DAY_USED_UP, TOO_MANY_CALLS } from '../../contracts/index.ts'
import { inWords } from '../deadline.ts'
import { CallFailure } from '../failure.ts'

export interface Limits {
  atOnce: number
  perSecond: number | null
}

/**
 * The place of one piece of work that needs several calls, such as a change that looks first and then acts. When its first call has had its turn, the next ones go before
 * the work that nobody has begun yet. Otherwise a crowd begins everything and finishes nothing in its time, and all of it is asked again.
 */
export interface Place {
  /** Which piece of work it was, of all that had a turn here. */
  turn?: number
  calls?: number
}

interface Waiting {
  limits: Limits
  place: Place
  go(): void
  fail(reason: Error): void
}

/** Longer than this nobody waits for a system that asks to come back later. */
export const MOST_WAIT_MS = 5_000
const SECOND_MS = 1_000
/** Work with more calls, such as a long list, stands in the line like everybody after them: a short question does not wait for all of it. */
const CALLS_AHEAD = 20

const orderOf = ({ turn = Infinity, calls = 0 }: Place): number => (calls < CALLS_AHEAD ? turn : Infinity)

export class Gate {
  private open = 0
  /** When the calls of the last second began. */
  private begun: number[] = []
  private turns = 0
  private pausedUntil = 0
  private why = TOO_MANY_CALLS
  private waiting: Waiting[] = []
  private timer: ReturnType<typeof setTimeout> | null = null

  constructor(private readonly system: string) {}

  /** The system asks for a pause, for everybody. `code`: why, which everybody hears who comes meanwhile. */
  pause(ms: number, code: string = TOO_MANY_CALLS): void {
    const until = performance.now() + ms
    if (until >= this.pausedUntil) [this.pausedUntil, this.why] = [until, code]
    const tooLong = this.tooLong()
    if (tooLong === null) return
    for (const { fail } of this.waiting.splice(0)) fail(tooLong)
  }

  private tooLong(): CallFailure | null {
    const pause = this.pausedUntil - performance.now()
    if (pause <= MOST_WAIT_MS) return null
    const minutes = Math.ceil(pause / 60_000)
    if (this.why === DAY_USED_UP) return new CallFailure('not_sent', DAY_USED_UP, `${this.system} takes no more calls today, so it was not called. It is asked again in ${minutes === 1 ? 'a minute' : `${minutes} minutes`}.`)
    return new CallFailure('not_sent', TOO_MANY_CALLS, `${this.system} has asked for a pause that lasts ${Math.ceil(pause / 1000)} more seconds, so it was not called.`)
  }

  /** Waits until a call may begin, for at most `mayWaitMs`. Gives what has to be called at its end. */
  async enter(limits: Limits, signal: AbortSignal, mayWaitMs = Infinity, place: Place = {}): Promise<() => void> {
    signal.throwIfAborted()
    const tooLong = this.tooLong()
    if (tooLong !== null) throw tooLong
    const { promise, resolve, reject } = Promise.withResolvers<void>()
    const mine: Waiting = { limits, place, go: resolve, fail: reject }
    const stop = () => {
      this.waiting = this.waiting.filter((one) => one !== mine)
      reject(signal.reason as Error)
      this.next()
    }
    signal.addEventListener('abort', stop, { once: true })
    const behind = this.waiting.findIndex((one) => orderOf(one.place) > orderOf(place))
    this.waiting.splice(behind === -1 ? this.waiting.length : behind, 0, mine)
    this.next()
    const late = mayWaitMs === Infinity || !this.waiting.includes(mine) ? null : setTimeout(() => {
      this.waiting = this.waiting.filter((one) => one !== mine)
      const reason = this.open >= limits.atOnce ? `${limits.atOnce} ${limits.atOnce === 1 ? 'call to it was' : 'calls to it were'} open, and it takes no more at a time` : 'it takes only so many calls in a second'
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
      this.next()
    }
  }

  private next(): void {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
    for (let first = this.waiting[0]; first !== undefined; first = this.waiting[0]) {
      const { atOnce, perSecond } = first.limits
      if (this.open >= atOnce) return
      const now = performance.now()
      this.begun = this.begun.filter((at) => now - at < SECOND_MS)
      const free = perSecond === null || this.begun.length < perSecond ? now : this.begun[this.begun.length - perSecond]! + SECOND_MS
      const at = Math.max(free, this.pausedUntil)
      if (at > now) {
        this.timer = setTimeout(() => this.next(), Math.ceil(at - now))
        return
      }
      this.waiting.shift()
      this.open++
      this.begun.push(now)
      first.place.turn ??= this.turns++
      first.place.calls = (first.place.calls ?? 0) + 1
      first.go()
    }
  }
}
