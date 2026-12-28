/**
 * Budgets that several agents share (TMS-1): that of a case, and that of an agent with its helpers. Agents work side by side, also in
 * several programs, so none of them can know from its own sums what is left. Each call takes the most that it can cost before it leaves, and
 * gives back afterwards what it did not need.
 */
import type { Decimal } from '../contracts/index.ts'
import { asMoney, type HighestUse, type LimitHit, moneyToBillionths } from './limits.ts'

export interface SharedBudget {
  /** The run that holds it, and its name there. */
  runId: string
  key: string
  /** Whose it is, for the sentence that says it is used up: `The case`. */
  owner: string
  /** In US dollars, like the prices of the models. Null: only the tokens count. */
  costUsd: Decimal | null
  tokens: number | null
  /** Why no call may start at all, such as a budget in a currency whose worth nobody wrote down. */
  blocked?: LimitHit
}

/** What one call used, or can use at most: the cost in billionths of a US dollar. */
export interface CallUse {
  cost: number
  tokens: number
}

export type Taken =
  | { kind: 'taken'; id: string }
  /** It would only fit when a call of another agent, which is at work, needs less than it took. */
  | { kind: 'wait' }
  | { kind: 'reached'; hit: LimitHit }

export interface Budgets {
  /** Takes the most that a call can cost from all of these budgets, or from none. A call that lasts longer than `lastsMs` gives nothing back any more. */
  take(call: { areaId: string; budgets: readonly SharedBudget[]; most: CallUse; lastsMs: number }): Promise<Taken>
  /** The call `id` is over and used this. A second time changes nothing. */
  settle(areaId: string, id: string, used: CallUse): Promise<void>
}

/** Why a call cannot be weighed against these budgets at all, or null. */
export function unweighable(budgets: readonly SharedBudget[], highest: HighestUse): LimitHit | null {
  const blocked = budgets.find((budget) => budget.blocked)?.blocked
  if (blocked) return blocked
  const priced = highest.cost === null ? budgets.find(({ costUsd }) => costUsd !== null) : undefined
  return priced ? { code: 'price_unknown', message: `${priced.owner} has a budget of money, and nobody has set a price for the model. Set the price of the model in the settings.` } : null
}

/** What was taken from a budget, and how much of that the calls at work may still give back. */
export interface BudgetState extends CallUse {
  open: CallUse
}

/** Whether a call fits into a budget. */
export function fits(budget: SharedBudget, { cost, tokens, open }: BudgetState, most: CallUse): Exclude<Taken, { kind: 'taken' }> | null {
  const limit = budget.costUsd === null ? null : moneyToBillionths(budget.costUsd)
  if (limit !== null && cost + most.cost > limit) {
    if (cost - open.cost + most.cost <= limit) return { kind: 'wait' }
    return { kind: 'reached', hit: { code: 'budget_reached', message: `${budget.owner} may cost ${budget.costUsd} US dollars. It has cost ${asMoney(cost)}, and the next model call can cost up to ${asMoney(most.cost)}.` } }
  }
  if (budget.tokens !== null && tokens + most.tokens > budget.tokens) {
    if (tokens - open.tokens + most.tokens <= budget.tokens) return { kind: 'wait' }
    return { kind: 'reached', hit: { code: 'too_many_tokens', message: `${budget.owner} may use ${budget.tokens} tokens. It has used ${tokens}, and the next model call can use up to ${most.tokens}.` } }
  }
  return null
}

/** Whether one of these budgets has no room for the next call. Whoever asks can have a limit of its own too, and that one says nothing about them. */
export const isUsedUp = ({ code, message }: { code: string; message: string }, budgets: readonly SharedBudget[]): boolean =>
  (code === 'budget_reached' || code === 'too_many_tokens') && budgets.some(({ owner }) => message.startsWith(`${owner} may `))

/** What becomes of a call that asks several budgets. One that is used up counts more than one that may have room later. */
export function together(answers: ReadonlyArray<Exclude<Taken, { kind: 'taken' }> | null>): Exclude<Taken, { kind: 'taken' }> | null {
  return answers.find((answer) => answer?.kind === 'reached') ?? answers.find((answer) => answer !== null) ?? null
}
