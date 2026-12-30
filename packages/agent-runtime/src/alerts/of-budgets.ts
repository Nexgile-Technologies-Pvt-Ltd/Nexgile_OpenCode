/** "Tell somebody" of a budget (BLD-10): an alert that stands in the budget itself, and is told as every other one. docs/agents/budgets.md is the page. */
import { isClosedBudget, type OwnBudgets } from '../budgets/index.ts'
import { type AlertRules, alertSchema } from './rule.ts'

/** What their names begin with. No alert of the settings can have such a name. */
export const OF_LIMIT = 'limit:'

/** Told once when the budget is used up, and once more when there is room again. A budget of zero is closed on purpose, so it tells nobody. */
export const alertsOfBudgets = (budgets: OwnBudgets): AlertRules =>
  Object.fromEntries(Object.entries(budgets).flatMap(([id, budget]) =>
    budget.tell === undefined || isClosedBudget(budget) ? [] : [[`${OF_LIMIT}${id}`, alertSchema.parse({ when: { kind: 'budget', budget: id, percent: 100 }, tell: [{ by: 'email', ...budget.tell }], againMinutes: null })]]))
