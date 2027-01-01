/**
 * Whether a budget in money lets a piece of work start (CTL-1), for the many places that start one deep inside a transaction and have no services at hand:
 * jobs and chats of agents, runs in the cloud, test runs, Studio's assistant. `http/deps.ts` says which service answers. This is the early and friendly
 * no; a runner asks again before each call to a model, and `runner-spending.ts` before each call to a runner.
 */
import type { OrgTx } from '@nexgile/db'
import { budgetEndOf, type BudgetEnd } from '@nexgile/platform-client'
import { isApiError } from '../../http/errors.ts'
import type { BudgetService, SpendFor } from './budgets.ts'

let budgets: Pick<BudgetService, 'endFor' | 'requireRoom'> | null = null

export function useBudgets(service: Pick<BudgetService, 'endFor' | 'requireRoom'> | null): void {
  budgets = service
}

/** 402 `quota_exceeded` with `details.limitKey: 'budget'` when a budget of the person or of the organisation is at its end. */
export const requireBudget = async (tx: OrgTx, what: SpendFor): Promise<void> => budgets?.requireRoom(tx, what)

/** The same as a question. */
export const budgetEnded = async (tx: OrgTx, what: SpendFor): Promise<BudgetEnd | null> => (await budgets?.endFor(tx, what)) ?? null

/** Whether something was refused because the person's own budget is at its end, or what they share with their group: a door says it to them, and not that the organisation has a limit. */
export const isOwnBudget = (error: unknown): boolean => {
  const end = isApiError(error) ? budgetEndOf(error.details) : null
  return end !== null && end.scope !== 'organization'
}
/** After "I cannot start now: ", for the doors that answer in sentences. */
export const BUDGET_IS_USED = 'your budget in Nexgile is used up for now. The page Usage and plan says when there is a new one, and there you can ask for more.'
