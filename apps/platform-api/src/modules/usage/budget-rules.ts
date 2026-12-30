/**
 * What the budgets of an organisation allow (CTL-1, docs/cloud/budgets.md): pure functions of what the database holds, so that each rule is tested by
 * itself (`__tests__/budget-rules.test.ts`). Amounts are whole millionths of a US dollar.
 */
import type { BudgetPeriod, BudgetScope, BudgetState, BudgetWork, SpendWork } from '@nexgile/platform-client'
import type { Span } from './local-days.ts'

export const MICRO = 1_000_000
export const toMicro = (usd: number): number => Math.round(usd * MICRO)
/** Dollars with four digits behind the point, as every other amount of an agent. */
export const toUsd = (micro: number): number => Math.round(micro / 100) / 10_000

export interface BudgetRow {
  id: string
  scope: BudgetScope
  userId: string | null
  work: BudgetWork
  period: BudgetPeriod
  /** Null: no limit (an exception). */
  amount: number | null
  warnPercent: number
  version: number
  updatedAt: Date
}

/**
 * The budgets that hold for work of this kind for this person (null: for nobody, so only the organisation's). An exception stands in place of what each person
 * has for the same kind of work, whatever its period is: "Mia has 300 a month" and not also "25 a day".
 */
export function budgetsFor(rows: readonly BudgetRow[], userId: string | null, work: SpendWork): BudgetRow[] {
  return ownBudgets(rows, userId).filter((b) => b.work === 'all' || b.work === work)
}

/** Every budget that some work of this person counts in. */
export function ownBudgets(rows: readonly BudgetRow[], userId: string | null): BudgetRow[] {
  const exceptions = new Set(userId === null ? [] : rows.filter((b) => b.scope === 'person' && b.userId === userId).map((b) => b.work))
  return rows.filter((b) => {
    if (b.scope === 'organization') return true
    if (userId === null) return false
    return b.scope === 'person' ? b.userId === userId : !exceptions.has(b.work)
  })
}

export interface Standing {
  budget: BudgetRow & { amount: number }
  span: Span
  /** What was recorded, and what runners said they used and did not record yet. */
  used: number
  /** What calls that go on now may still use up. */
  held: number
}

export const stateOf = (used: number, amount: number | null, warnPercent: number): BudgetState => {
  if (amount === null) return 'ok'
  if (used >= amount) return 'ended'
  return used * 100 >= amount * warnPercent ? 'warned' : 'ok'
}

/**
 * How far calls that go on at the same time may go over a budget together, if each of them costs the most it can: 1 % of the budget, or up to half a dollar
 * (never more than a tenth of a small budget). Without it, the last dollars of a budget would be used up by one call at a time.
 */
export const slackOf = (amount: number): number => Math.max(Math.floor(amount / 100), Math.min(MICRO / 2, Math.floor(amount / 10)))

/** What a runner gets on top of what its next call can cost, so that it can go on for a moment when the platform does not answer. */
export const smallAmountOf = (amount: number, room: number): number => Math.max(0, Math.min(MICRO / 4, Math.floor(amount / 100), Math.floor(room / 10)))

export type Decision = { state: 'granted'; extra: number } | { state: 'wait' } | { state: 'ended'; by: Standing }

/** The ended one that ends last: with it over, the others are over too, or have a new period. */
export function endedOf(standings: readonly Standing[]): Standing | null {
  return standings.filter((s) => s.used >= s.budget.amount).sort((a, b) => b.span.end.getTime() - a.span.end.getTime() || (a.budget.scope === 'organization' ? 1 : 0) - (b.budget.scope === 'organization' ? 1 : 0))[0] ?? null
}

/**
 * Whether a call that can cost `need` may start.
 * - A budget that is used up ends it, whatever the call costs.
 * - What is left must hold everything that goes on now and this call at its most (with the slack). If not, it waits: calls mostly cost less than they can, and
 *   what they did not use comes back when they end.
 * - Alone, a call may always start while anything is left, also one that costs more than the whole budget: else a small budget would allow nothing at all.
 */
export function decide(standings: readonly Standing[], need: number): Decision {
  const by = endedOf(standings)
  if (by) return { state: 'ended', by }
  let extra = Number.POSITIVE_INFINITY
  for (const { budget, used, held } of standings) {
    const room = budget.amount - used - held
    if (need > room + slackOf(budget.amount) && held > 0) return { state: 'wait' }
    extra = Math.min(extra, smallAmountOf(budget.amount, room - need))
  }
  return { state: 'granted', extra: Number.isFinite(extra) ? extra : MICRO / 4 }
}
