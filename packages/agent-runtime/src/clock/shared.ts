/**
 * One time for all Runtimes of a database (#1459). Each machine has a clock of its own, and two of them can differ by minutes. The ledger would
 * then call an action failed that another Runtime has just sent, and count a limit in the window of another day. So what the Runtimes decide
 * about together follows the clock of their database: that of the machine, moved by the difference.
 */
import type { Clock } from '../contracts/index.ts'

/** Machines whose clocks are kept right differ by less. A smaller difference is no reason to let the time jump. */
export const SAME_TIME_MS = 2_000

/** When the question took longer, nobody can say to which moment the answer belongs. */
const LONGEST_QUESTION_MS = 1_000

export interface SharedClockParts {
  /** The clock of the machine. */
  clock: Clock
  /** The time that all share, such as `store.time()`. */
  timeOf: () => Promise<Date>
  /** Milliseconds from the clock of the machine to the shared one, each time when it is another one: above 0 when the machine is behind. */
  onChange?: (aheadMs: number) => void
}

export class SharedClock implements Clock {
  private aheadMs = 0

  constructor(private readonly parts: SharedClockParts) {}

  now(): Date {
    return new Date(this.parts.clock.now().getTime() + this.aheadMs)
  }

  waitUntil(time: Date, signal?: AbortSignal): Promise<void> {
    return this.parts.clock.waitUntil(new Date(time.getTime() - this.aheadMs), signal)
  }

  /** Asks for the shared time. Whoever cannot be asked, or answers too slowly, changes nothing: then the last difference holds. */
  async measure(): Promise<void> {
    const { clock, timeOf, onChange } = this.parts
    const [asked, started] = [clock.now().getTime(), performance.now()]
    const shared = (await timeOf()).getTime()
    const took = performance.now() - started
    if (took > LONGEST_QUESTION_MS) return
    const difference = Math.round(shared - (asked + took / 2))
    if (Math.abs(difference - this.aheadMs) < SAME_TIME_MS) return
    this.aheadMs = Math.abs(difference) < SAME_TIME_MS ? 0 : difference
    onChange?.(this.aheadMs)
  }
}
