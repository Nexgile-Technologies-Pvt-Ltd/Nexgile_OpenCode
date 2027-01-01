/**
 * What is left of the person's budgets, for the small sign at the boxes where one writes (CTL-12, docs/cloud/budgets.md). Without React. One reader for each
 * space, however many boxes are open; nobody is asked while no box is.
 */
import { USE_SIGN_LATE_PERCENT, type BudgetPeriod, type OwnBudgets, type SpendWork } from '@nexgile/platform-client'
import { oneReading, type OneReading } from '../shell/one-reading'
import { platform } from '../shell/platform'
import { usedPercent } from './model'

export const SIGN_REFRESH_MS = 60_000

export interface UseSign {
  budgetId: string
  period: BudgetPeriod
  /** Null: a budget of the organisation, of which a person learns only that it is used up. */
  amountUsd: number | null
  leftUsd: number
  /** What the people of a group share (CTL-2). */
  isShared: boolean
  isEnd: boolean
  resetsAt: string
  timeZone: string
}

/**
 * What the sign at a box for `works` says: the budget that is nearest to its end, from its warning on. `isQuiet`: only near its end. Null: nothing to say.
 */
export function signOf(own: Pick<OwnBudgets, 'budgets' | 'timeZone'>, works: readonly SpendWork[], isQuiet: boolean): UseSign | null {
  const near = own.budgets
    .filter((b) => b.work === 'all' || works.includes(b.work))
    .map((b) => ({ b, percent: b.state === 'ended' ? 101 : usedPercent(b.usedUsd ?? 0, b.amountUsd) }))
    .filter(({ b, percent }) => b.state !== 'ok' && (!isQuiet || percent >= USE_SIGN_LATE_PERCENT))
    .sort((x, y) => y.percent - x.percent)[0]?.b
  if (!near) return null
  const { id, scope, period, amountUsd, usedUsd, state, resetsAt } = near
  return { budgetId: id, period, amountUsd, isShared: scope === 'group', leftUsd: Math.max(0, (amountUsd ?? 0) - (usedUsd ?? 0)), isEnd: state === 'ended', resetsAt, timeZone: own.timeZone }
}

type Read = (orgId: string) => Promise<OwnBudgets>

export class OwnBudgetsReader {
  private readonly said = new Map<string, OwnBudgets>()
  private readonly watchers = new Map<string, { count: number; timer: ReturnType<typeof setInterval> }>()
  private readonly listeners = new Set<() => void>()
  private readonly readings = new Map<string, OneReading<void>>()

  constructor(private readonly ask: Read) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  of = (orgId: string): OwnBudgets | null => this.said.get(orgId) ?? null

  /** Reads now; a failed read leaves what was said before: a sign is no place for an error. */
  read(orgId: string): Promise<void> {
    return this.readingOf(orgId).share()
  }
  /** After something changed: an answer that is on its way can be from before it. */
  readAfter(orgId: string): Promise<void> {
    return this.readingOf(orgId).anew()
  }

  private readingOf(orgId: string): OneReading<void> {
    const known = this.readings.get(orgId)
    if (known) return known
    const reading = oneReading(() =>
      this.ask(orgId).then((own) => {
        this.said.set(orgId, own)
        for (const listener of [...this.listeners]) listener()
      }, () => undefined))
    this.readings.set(orgId, reading)
    return reading
  }

  /** A box is open: reads now, and again until the last one is closed. */
  watch(orgId: string): () => void {
    const open = this.watchers.get(orgId)
    if (open) open.count += 1
    else {
      void this.read(orgId)
      this.watchers.set(orgId, { count: 1, timer: setInterval(() => { if (typeof document === 'undefined' || document.visibilityState !== 'hidden') void this.read(orgId) }, SIGN_REFRESH_MS) })
    }
    let isOver = false
    return () => {
      const w = this.watchers.get(orgId)
      if (isOver || !w) return
      isOver = true
      if (--w.count > 0) return
      clearInterval(w.timer)
      this.watchers.delete(orgId)
    }
  }
}

export const ownBudgets = new OwnBudgetsReader((orgId) => platform.call('budgets.mine', { params: { orgId } }))
