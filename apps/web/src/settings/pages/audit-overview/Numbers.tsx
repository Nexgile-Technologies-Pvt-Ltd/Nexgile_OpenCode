/** The five numbers above the audit log, each with the change against as long a time before (SEE-6). */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { AuditOverview, AuditOverviewSums } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import type { AuditFilterValues } from '../../audit-filters'
import { changeWords, differenceWords, KEY, pointsOf, shareWords, spanWords, wentWell } from './words'

function Tile({ name, label, value, change, before, isWorse = false, children }: {
  name: string; label: string; value: string; change: string | null; /** What it was before, in words. */ before: string | null; isWorse?: boolean; children?: ReactNode
}) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 rounded-lg border border-border bg-raised p-4 shadow-lift-1" data-audit-number={name}>
      <dt className="order-last flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-label-sm text-secondary">{label}</dt>
      <dd className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-2">
        <span className="text-xl font-semibold tabular-nums" data-number="">{value}</span>
        {change !== null && <span className={`text-caption tabular-nums ${isWorse ? 'font-semibold text-destructive' : 'text-secondary'}`} title={before ?? undefined} data-change="">{change}<span className="sr-only"> {before}</span></span>}
      </dd>
      {children && <dd className="order-last">{children}</dd>}
    </div>
  )
}

export function Numbers({ overview, values, onFilter }: { overview: AuditOverview; values: AuditFilterValues; onFilter(next: Partial<AuditFilterValues>): void }) {
  const { t } = useTranslation()
  const { sums, before } = overview
  const beside = (words: (all: AuditOverviewSums) => string) => before && t(`${KEY}.overview.beside`, { span: spanWords(t, before.from, before.to), before: words(before.sums) })
  const count = (name: 'events' | 'people' | 'programs') => ({ value: formatNumber(sums[name]), before: beside((all) => formatNumber(all[name])) })
  const notWell = (all: AuditOverviewSums) => all.denied + all.failed
  const points = before && pointsOf(sums, before.sums)
  return (
    <section aria-label={t(`${KEY}.overview.paper.numbers`)} className="flex min-w-0 flex-col gap-2">
      <dl className="grid min-w-0 grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5" data-audit-numbers="">
        <Tile name="events" label={t(`${KEY}.overview.events`)} {...count('events')} change={before && changeWords(sums.events, before.sums.events)} />
        <Tile name="well" label={t(`${KEY}.overview.well`)} value={shareWords(wentWell(sums), sums.events)} change={points && t(`${KEY}.overview.points`, { points })} before={beside((all) => shareWords(wentWell(all), all.events))} />
        <Tile
          name="notWell" label={t(`${KEY}.overview.notWell`)} value={formatNumber(notWell(sums))} before={beside((all) => formatNumber(notWell(all)))}
          change={before && differenceWords(notWell(sums), notWell(before.sums))} isWorse={before !== null && notWell(sums) > notWell(before.sums)}
        >
          {notWell(sums) > 0 && (
            <span className="mt-1 flex min-w-0 flex-wrap gap-1.5">
              {([['denied', sums.denied, 'refusedOnly'], ['failure', sums.failed, 'failedOnly']] as const).filter(([, number]) => number > 0).map(([outcome, number, words]) => (
                <button
                  key={outcome} type="button" aria-pressed={values.outcome === outcome} onClick={() => onFilter({ outcome: values.outcome === outcome ? '' : outcome })} data-audit-part={`outcome ${outcome}`}
                  className="min-h-6 rounded-full border border-border px-2 text-caption text-foreground hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent aria-pressed:border-accent aria-pressed:bg-accent-tint aria-pressed:text-accent"
                >{t(`${KEY}.overview.${words}`, { count: number, number: formatNumber(number) })}</button>
              ))}
            </span>
          )}
        </Tile>
        <Tile name="people" label={t(`${KEY}.overview.people`)} {...count('people')} change={before && differenceWords(sums.people, before.sums.people)} />
        <Tile name="programs" label={t(`${KEY}.overview.programs`)} {...count('programs')} change={before && differenceWords(sums.programs, before.sums.programs)} />
      </dl>
      <p className="text-caption text-secondary" data-audit-before={before ? 'yes' : 'no'}>{before ? t(`${KEY}.overview.besideTime`, { span: spanWords(t, before.from, before.to) }) : t(`${KEY}.overview.noBeforeWhy`)} {t(`${KEY}.overview.pressHint`)}</p>
    </section>
  )
}
