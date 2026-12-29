/** The sums over every line of the page, and how they went against as many days before. */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { StudioAllRuntimesSums } from '@nexgile/platform-client'
import { formatDay, formatNumber } from '../../format'
import { dollars } from '../runtimes/runtime-words'
import { changeOf, percentWords, pointsOf, shareOf, type Change } from './words'

const BUDGETS = { month: 'studio.allRuntimes.sum.budget.month', week: 'studio.allRuntimes.sum.budget.week', day: 'studio.allRuntimes.sum.budget.day' } as const
const CHANGE = { share: 'studio.allRuntimes.sum.change', points: 'studio.allRuntimes.sum.points' } as const

function Tile({ name, label, value, children }: { name: string; label: string; value: string; children?: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 rounded-xl border border-border bg-raised p-3 shadow-lift-1" data-sum={name}>
      <dt className="text-label-sm text-secondary">{label}</dt>
      <dd className="flex min-w-0 flex-col gap-0.5">
        <span className="text-2xl font-semibold tabular-nums wrap-anywhere" data-sum-value="">{value}</span>
        <span className="flex min-w-0 flex-col text-label-sm text-secondary wrap-anywhere">{children}</span>
      </dd>
    </div>
  )
}

export function Sums({ sums }: { sums: StudioAllRuntimesSums }) {
  const { t } = useTranslation()
  const { runtimes, notReached, notConnected, agents, newAgents, runs, failed, costUsd, budgets, compared: { now, before } } = sums
  const share = runs.value === null || failed.value === null ? null : shareOf(failed.value, runs.value)
  const without = (count: number) => count > 0 && <span data-sum-without={count}>{t('studio.allRuntimes.sum.without', { count, number: formatNumber(count) })}</span>
  const changed = (change: Change | null, isPoints = false) => change && <span data-sum-change={change.way}>{t(CHANGE[isPoints ? 'points' : 'share'], { change: change.words })}</span>
  const known = <T,>(value: T | null, words: (value: T) => string): string => (value === null ? t('studio.allRuntimes.why.not_known') : words(value))
  return (
    <section aria-label={t('studio.allRuntimes.sums')} className="flex min-w-0 flex-col gap-2">
      <dl className="grid min-w-0 grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5" data-sums="">
        <Tile name="runtimes" label={t('studio.runtimes.title')} value={formatNumber(runtimes)}>
          <span data-not-reached={notReached}>{notReached > 0 ? t('studio.allRuntimes.sum.notReached', { count: notReached, number: formatNumber(notReached) }) : t('studio.allRuntimes.sum.reached')}</span>
          {notConnected > 0 && <span data-not-connected={notConnected}>{t('studio.allRuntimes.sum.notConnected', { count: notConnected, number: formatNumber(notConnected) })}</span>}
        </Tile>
        <Tile name="agents" label={t('studio.allRuntimes.sum.agents')} value={known(agents.value, (value) => formatNumber(value))}>
          {newAgents > 0 && <span data-new-agents={newAgents}>{t('studio.allRuntimes.sum.new', { count: newAgents, number: formatNumber(newAgents) })}</span>}
          {without(agents.without)}
        </Tile>
        <Tile name="runs" label={t('studio.allRuntimes.column.runs')} value={known(runs.value, (value) => formatNumber(value))}>
          {runs.value !== null && changed(changeOf(now.runs, before?.runs))}
          {without(runs.without)}
        </Tile>
        <Tile name="failed" label={t('studio.allRuntimes.column.failed')} value={share !== null ? percentWords(share) : known(failed.value, (value) => formatNumber(value))}>
          {failed.value !== null && share !== null && <span>{t('studio.allRuntimes.failedRuns', { count: failed.value, number: formatNumber(failed.value) })}</span>}
          {failed.value !== null && changed(pointsOf(now, before), true)}
          {without(failed.without)}
        </Tile>
        <Tile name="cost" label={t('studio.allRuntimes.column.cost')} value={known(costUsd.value, (value) => dollars(value))}>
          {costUsd.value !== null && changed(changeOf(Number(now.costUsd), before ? Number(before.costUsd) : undefined))}
          {budgets.map(({ per, usedUsd, mostUsd }) => <span key={per} data-sum-budget={per}>{t(BUDGETS[per], { used: dollars(usedUsd), most: dollars(mostUsd) })}</span>)}
          {without(costUsd.without)}
        </Tile>
      </dl>
      <p className="text-label-sm text-secondary" data-compared={before ? 'yes' : 'no'}>
        {before
          ? t('studio.allRuntimes.sum.compared', { from: formatDay(now.from), to: formatDay(now.to), beforeFrom: formatDay(before.from), beforeTo: formatDay(before.to) })
          : t('studio.allRuntimes.sum.notCompared')}
      </p>
    </section>
  )
}
