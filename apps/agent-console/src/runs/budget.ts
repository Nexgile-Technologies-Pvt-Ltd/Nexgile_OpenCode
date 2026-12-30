/** What whoever starts a run reads of a budget of the area (docs/agents/budgets.md). */
import type { BudgetTold } from '../api/client.ts'
import type { Texts } from '../i18n/index.ts'
import { visible } from '../ui/outside.ts'

/** Why a run waits or was not started. Without an amount: whoever starts something does not read how much the budget has. `moment` writes a time for the person. */
export function toldSentence({ t }: Pick<Texts, 't'>, { for: whom, package: pkg, agent, unit, per, until, isHeld, isClosed, isCall, isSlow, says }: BudgetTold, { does, isTheirs, moment }: { does: 'waits' | 'refused'; isTheirs: boolean; moment(at: string): string }): string {
  const whose = t(whom === 'person' && isTheirs ? 'runs.budget.yours' : whom === 'unit' && !unit ? 'runs.budget.company' : `runs.budget.${whom}`, { name: visible((whom === 'unit' ? unit : whom === 'agent' ? agent : pkg) ?? '') })
  const budget = t(`runs.budget.per.${per}`, { budget: whose })
  // what somebody wrote for whoever is held back stands as they wrote it
  const own = says === undefined ? '' : ` ${visible(says)}`
  if (isClosed) return `${t('runs.budget.closed', { budget })}${own}`
  if (isCall && does === 'waits') return `${t(isSlow ? 'runs.budget.slow' : 'runs.budget.full', { budget })} ${t(`runs.budget.call.${isSlow ? 'slow' : whom === 'unit' ? 'unit' : 'full'}`, { until: moment(until) })}${own}`
  const state = isSlow ? 'slow' : isHeld ? 'held' : 'full'
  return `${t(`runs.budget.${state}`, { budget })} ${t(`runs.budget.${does}.${state === 'full' && whom === 'unit' ? 'unit' : state}`, { until: moment(until) })}${own}`
}
