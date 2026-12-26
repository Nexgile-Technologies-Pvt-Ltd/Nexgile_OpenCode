/**
 * One time for all Runtimes of a database (#1459, #1690). Each machine has a clock of its own, and one of them can be wrong: by minutes, or by
 * days when a virtual machine has taken the time of its host. Whichever Runtime sees first that a deadline is over ends the case for all of
 * them, and nothing brings it back. So what the Runtimes decide about follows one time, which no clock can move alone:
 *
 * - It is that of the database, as long as the clock of the machine says about the same.
 * - Between two looks at the database it goes on by the milliseconds that the machine counts, which nobody can set.
 * - When the two clocks are far apart, nobody can say which one is right. A program that begins then does not begin. One that works goes on in
 *   the time that it had.
 */
import type { Clock } from '../contracts/index.ts'
import { waitBy } from './wait.ts'

/** Machines whose clocks are kept right differ by less. A smaller difference is no reason to let the time jump. */
export const SAME_TIME_MS = 2_000
/** A clock that only drifts is not wrong by so much. */
export const FAR_APART_MS = 15 * 60_000

/** When the question took longer, nobody can say to which moment the answer belongs. */
const LONGEST_QUESTION_MS = 1_000

/** What a look at the two clocks has shown. */
export interface ClocksSeen {
  machine: Date
  database: Date
  /** Milliseconds from the clock of the machine to that of the database: above 0 when the machine is behind. 0 when they are the same. */
  aheadMs: number
  /** Which one is wrong, when they are far apart: it has jumped away from the time that this program had. */
  wrong: 'machine' | 'database' | null
}

/** The program begins, and nobody can say what time it is. */
export class ClocksFarApart extends Error {
  override readonly name = 'ClocksFarApart'
  constructor(readonly seen: Pick<ClocksSeen, 'machine' | 'database'>) {
    super(`The clock of the machine and that of the database are far apart: ${seen.machine.toISOString()} and ${seen.database.toISOString()}.`)
  }
}

export interface SharedClockParts {
  /** The clock of the machine. */
  clock: Pick<Clock, 'now'>
  /** That of the database, such as `store.time()`. */
  timeOf: () => Promise<Date>
  /** Called when the difference is another one than at the last look. */
  onChange?: (seen: ClocksSeen) => void
  /** Milliseconds that nobody can set. */
  counted?: () => number
}

export class SharedClock implements Clock {
  private readonly counted: () => number
  /** The time at a moment of `counted`. */
  private known: { time: number; at: number }
  private seen: Pick<ClocksSeen, 'aheadMs' | 'wrong'> = { aheadMs: 0, wrong: null }
  /** What the clock of the machine said at the last look, at a moment of `counted`. */
  private machine: { time: number; at: number }
  private readonly waits = new Set<() => void>()

  constructor(private readonly parts: SharedClockParts) {
    this.counted = parts.counted ?? (() => performance.now())
    this.known = this.machine = { time: parts.clock.now().getTime(), at: this.counted() }
  }

  now(): Date {
    return new Date(this.time())
  }

  waitUntil(time: Date, signal?: AbortSignal): Promise<void> {
    return waitBy(() => this.time(), time, signal, this.waits)
  }

  /** Whether the clock of the machine has jumped since the last look at both: somebody has set it, or the machine slept. */
  hasJumped(): boolean {
    const passed = this.counted() - this.machine.at
    return Math.abs(this.parts.clock.now().getTime() - this.machine.time - passed) >= SAME_TIME_MS
  }

  /**
   * Looks at both clocks. A database that cannot be asked, or answers too slowly, changes nothing. `isStart`: the program has decided nothing
   * yet, so it rejects with `ClocksFarApart` when nobody can say what time it is.
   */
  async measure({ isStart = false } = {}): Promise<void> {
    const asked = this.counted()
    this.machine = { time: this.parts.clock.now().getTime(), at: asked }
    const answered = (await this.parts.timeOf()).getTime()
    const took = this.counted() - asked
    const machine = this.parts.clock.now().getTime()
    const database = answered + took / 2
    const difference = Math.round(database - machine)
    const isFar = Math.abs(difference) > FAR_APART_MS
    if (isFar && isStart) throw new ClocksFarApart({ machine: new Date(machine), database: new Date(database) })
    if (took > LONGEST_QUESTION_MS) return
    const wrong = !isFar ? null : Math.abs(machine - this.time()) > Math.abs(database - this.time()) ? 'machine' : 'database'
    // one that goes to and fro beside the border is no news
    const isNews = Math.abs(difference - this.seen.aheadMs) >= SAME_TIME_MS || wrong !== this.seen.wrong
    if (isNews) this.seen = { aheadMs: Math.abs(difference) < SAME_TIME_MS ? 0 : difference, wrong }
    // both clocks say so: a machine that slept, or one that has drifted
    const right = machine + this.seen.aheadMs
    if (!isFar && Math.abs(right - this.time()) >= SAME_TIME_MS) {
      this.known = { time: right, at: this.counted() }
      for (const look of [...this.waits]) look()
    }
    if (isNews) this.parts.onChange?.({ ...this.seen, machine: new Date(machine), database: new Date(database) })
  }

  private time(): number {
    return Math.round(this.known.time + this.counted() - this.known.at)
  }
}
