/** What whoever starts a run reads of a budget of the area (docs/agents/budgets.md). */
import type { BudgetTold } from '../api/client.ts'
import type { Texts } from '../i18n/index.ts'
import { visible } from '../ui/outside.ts'

/** Why a run waits, was not started, or why a message was not sent (`unsent`). Without an amount: whoever starts something does not read how much the budget has. `moment` writes a time for the person. */
export function toldSentence({ t }: Pick<Texts, 't'>, { for: whom, package: pkg, agent, unit, per, until, isHeld, isClosed, isCall, isSlow, share, says }: BudgetTold, { does, isTheirs, moment }: { does: 'waits' | 'refused' | 'unsent'; isTheirs: boolean; moment(at: string): string }): string {
  const ofUnit = share === 'full' ? 'runs.budget.share' : 'runs.budget'
  const whose = t(whom === 'person' && isTheirs ? 'runs.budget.yours' : whom === 'unit' ? (`${ofUnit}.${unit ? 'unit' : 'company'}` as const) : `runs.budget.${whom}`, { name: visible((whom === 'unit' ? unit : whom === 'agent' ? agent : pkg) ?? '') })
  const budget = t(`runs.budget.per.${per}`, { budget: whose })
  // what somebody wrote for whoever is held back stands as they wrote it
  const own = says === undefined ? '' : ` ${visible(says)}`
  if (isClosed) return `${t('runs.budget.closed', { budget })}${own}`
  if (share === 'grows') return `${t('runs.budget.grows', { budget })} ${t(`runs.budget.${isCall && does === 'waits' ? 'call' : does === 'unsent' ? 'refused' : does}.grows`)}${own}`
  if (isCall && does === 'waits') return `${t(isSlow ? 'runs.budget.slow' : 'runs.budget.full', { budget })} ${t(`runs.budget.call.${isSlow ? 'slow' : whom === 'unit' ? 'unit' : 'full'}`, { until: moment(until) })}${own}`
  const state = isSlow ? 'slow' : isHeld ? 'held' : 'full'
  const goesOn = state === 'full' && whom === 'unit' ? 'unit' : state
  // whoever tries again when something is free does the same with a run and with a message
  const next = does === 'unsent' && goesOn === 'held' ? 'runs.budget.refused.held' : (`runs.budget.${does as 'unsent'}.${goesOn as 'full'}` as const)
  return `${t(`runs.budget.${state}`, { budget })} ${t(next, { until: moment(until) })}${own}`
}
