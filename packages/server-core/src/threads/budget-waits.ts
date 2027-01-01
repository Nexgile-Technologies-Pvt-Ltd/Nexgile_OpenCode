/**
 * What of a project waits because a budget in money is used up (CTL-1, docs/cloud/budgets.md, "In a workspace"), and when it looks again: a timer for each,
 * which also holds for a month, and is not caught in a circle when this machine's clock is ahead of the platform's.
 */
import type { BudgetEndNotice } from '@nexgile/core/types'
import type { ThreadRetry } from '@nexgile/shared/threads/types'

/** `setTimeout` takes no more than 24.8 days. */
const LONGEST_MS = 20 * 86_400_000
/** One whose time has come already looks again after this long. */
const AGAIN_MS = 15_000
/** A thread that waits also looks by itself after this long: news of a budget that was raised can get lost, and its wait can be a month. One question to the platform. */
export const THREAD_LOOKS_MS = 15 * 60_000

export class BudgetTimers<T> {
  private readonly waits = new Map<string, { of: T; isDue: boolean; timer: ReturnType<typeof setTimeout> }>()
  /** `looksMs`: each looks at least that often, whether its time has come or not. */
  constructor(private readonly due: (key: string, of: T) => void, private readonly looksMs = Infinity) {}

  set(key: string, of: T, until: string, isAgain: boolean): void {
    this.clear(key)
    const at = Math.min(Math.max(Date.parse(until) || 0, isAgain ? Date.now() + AGAIN_MS : 0), Date.now() + this.looksMs)
    const arm = (): ReturnType<typeof setTimeout> =>
      setTimeout(() => {
        const wait = this.waits.get(key)
        if (!wait) return
        if (at > Date.now()) return void (wait.timer = arm())
        wait.isDue = true
        this.due(key, of)
      }, Math.min(LONGEST_MS, Math.max(0, at - Date.now())))
    this.waits.set(key, { of, isDue: false, timer: arm() })
  }

  /** True when it waited. */
  clear(key: string): boolean {
    clearTimeout(this.waits.get(key)?.timer)
    return this.waits.delete(key)
  }

  has(key: string): boolean {
    return this.waits.has(key)
  }

  /** Those whose time has come. */
  dueNow(): Array<[key: string, of: T]> {
    return [...this.waits].filter(([, wait]) => wait.isDue).map(([key, wait]) => [key, wait.of])
  }

  /** A budget was changed: each of them looks now, or those that are named. */
  lookNow(isOne: (key: string) => boolean = () => true): void {
    for (const [key, wait] of [...this.waits]) {
      if (!isOne(key)) continue
      wait.isDue = true
      this.due(key, wait.of)
    }
  }
}

/** The end of a budget as a project's files say it: whose it is, but not how much. */
export const endOfBudget = ({ scope, work, period, resetsAt, timeZone, person, isCut }: BudgetEndNotice): NonNullable<ThreadRetry['budgetEnd']> => ({ scope, work, period, resetsAt, timeZone, ...(person ? { person } : {}), ...(isCut ? { isCut } : {}) })
