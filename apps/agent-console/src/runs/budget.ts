/** What whoever starts a run reads of a budget of the area (docs/agents/budgets.md). */
import type { BudgetTold } from '../api/client.ts'
import type { Texts } from '../i18n/index.ts'
import { visible } from '../ui/outside.ts'

/** Why a run waits or was not started. Without an amount: whoever starts something does not read how much the budget has. `moment` writes a time for the person. */
export function toldSentence({ t }: Pick<Texts, 't'>, { for: whom, package: pkg, agent, unit, per, until, isHeld }: BudgetTold, { does, isTheirs, moment }: { does: 'waits' | 'refused'; isTheirs: boolean; moment(at: string): string }): string {
  const whose = t(whom === 'person' && isTheirs ? 'runs.budget.yours' : whom === 'unit' && !unit ? 'runs.budget.company' : `runs.budget.${whom}`, { name: visible((whom === 'unit' ? unit : whom === 'agent' ? agent : pkg) ?? '') })
  const state = t(isHeld ? 'runs.budget.held' : 'runs.budget.full', { budget: t(`runs.budget.per.${per}`, { budget: whose }) })
  return `${state} ${t(`runs.budget.${does}.${isHeld ? 'held' : whom === 'unit' ? 'unit' : 'full'}`, { until: moment(until) })}`
}
