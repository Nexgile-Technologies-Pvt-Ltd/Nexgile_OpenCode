/** One budget for many agents (TMS-1), in the database: the calls of all programs take from it, one after the other. */
import { type Budgets, type CallUse, fits, type SharedBudget, type Taken, together } from '../agent-step/budget.ts'
import { holdBudget, settleBudgetCall, type Store, takeFromBudget } from '../store/index.ts'

export interface StoredBudgetsOptions {
  store: Store
  clock: { now(): Date }
}

export class StoredBudgets implements Budgets {
  constructor(private readonly options: StoredBudgetsOptions) {}

  take({ areaId, budgets, most, lastsMs }: Parameters<Budgets['take']>[0]): Promise<Taken> {
    // in one order, so that two calls never wait for each other
    const inOrder = [...budgets].sort((a, b) => compare(a.runId, b.runId) || compare(a.key, b.key))
    return this.options.store.inArea(areaId, async (tx) => {
      const now = this.options.clock.now()
      const answers: Array<ReturnType<typeof fits>> = []
      for (const budget of inOrder) answers.push(fits(budget, stateOf(await holdBudget(tx, budget, now)), most))
      const no = together(answers)
      if (no) return no
      const id = Bun.randomUUIDv7()
      const until = new Date(now.getTime() + lastsMs)
      for (const budget of inOrder) await takeFromBudget(tx, budget, { id, usd: most.cost, tokens: most.tokens, until })
      return { kind: 'taken', id }
    }, 'teams.take-from-budget')
  }

  settle(areaId: string, id: string, { cost, tokens }: CallUse): Promise<void> {
    return this.options.store.inArea(areaId, (tx) => settleBudgetCall(tx, id, { usd: cost, tokens }), 'teams.settle-call')
  }
}

const stateOf = ({ usd, tokens, openUsd, openTokens }: Awaited<ReturnType<typeof holdBudget>>) => ({ cost: usd, tokens, open: { cost: openUsd, tokens: openTokens } })
const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)
