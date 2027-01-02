/**
 * What a person has decided a moment ago, and can still take back (docs/agents/approvals.md#i-have-pressed-the-wrong-one). The page on which they pressed is gone by then, because the next
 * request stands there. So it stands over every page until it counts, with the way back (`shell/HeldBar.tsx`).
 */
import type { ApiError } from '../api/client.ts'

export interface HeldAnswer {
  area: string
  /** Several that were decided together have one line. */
  approvals: readonly string[]
  /** What it is about, for the sentence that it waits again. Null: several. */
  deed: string | null
  /** `You said yes to “Pay back 300 EUR”.` */
  said: string
  /** When it counts, and how long that was from the press on, in milliseconds. */
  until: number
  longMs: number
  /** Says that it counts now. Nothing is said anew with it: another tab or a card may have taken it back meanwhile. */
  now(): Promise<unknown>
}

export type HeldState =
  | { kind: 'waits' | 'sends' }
  /** No answer came, and the bar asks the Runtime what holds. `isBack`: they wanted to take it back. Otherwise they did not want to wait. */
  | { kind: 'unsure'; isBack: boolean }
  /** It was not done. `error` null: it never arrived. */
  | { kind: 'error'; isBack: boolean; error: ApiError | null }
  /** `late`: of so many of them something has come already. */
  | { kind: 'back'; late: number }
  | { kind: 'late' }
  /** It counts now, as they wanted. */
  | { kind: 'counts' }

export type Held = HeldAnswer & { id: number; state: HeldState }

/** So many lines stand there. Somebody who decides faster than they count sees the newest. */
const MOST = 3

export class HeldAnswers {
  all: readonly Held[] = []
  private readonly listeners = new Set<() => void>()
  private count = 0

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** What was said about the ones before is read by now, or nobody reads it any more. */
  add(one: HeldAnswer): void {
    this.over(one.approvals)
    this.set([...this.all.filter(({ state }) => state.kind !== 'back' && state.kind !== 'late'), { ...one, id: ++this.count, state: { kind: 'waits' as const } }].slice(-MOST))
  }

  /** They were taken back on a page of their own, or something else is said about them now. What the bar says about them does not hold any more. */
  over(approvals: readonly string[]): void {
    if (!this.all.some((one) => one.approvals.some((id) => approvals.includes(id)))) return
    this.set(this.all.map((one) => ({ ...one, approvals: one.approvals.filter((id) => !approvals.includes(id)) })).filter((one) => one.approvals.length > 0))
  }

  readonly drop = (id: number): void => this.set(this.all.filter((one) => one.id !== id))

  readonly become = (id: number, state: HeldState): void => this.set(this.all.map((one) => (one.id === id ? { ...one, state } : one)))

  private set(all: readonly Held[]): void {
    this.all = all
    for (const listener of this.listeners) listener()
  }
}
