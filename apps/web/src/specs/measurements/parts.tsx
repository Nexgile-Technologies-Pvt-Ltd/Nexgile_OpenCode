/** IMP-8: a measurement in words, on the page, in the preview of a file, and beside a requirement that was set from it. */
import { useTranslation } from 'react-i18next'
import { CalendarX2, TrendingDown, TrendingUp } from 'lucide-react'
import type { MeasuredChangeJson, MeasuredSeriesJson } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { changeWords, growthOf, isChangeWorse, periodWords, valueWords } from './model'

const BADGE = 'inline-flex w-fit min-w-0 items-center gap-1 rounded border px-1.5 py-0.5 text-label-sm'

/** By how much it differs from the values before: in words and with an arrow, never by colour alone. */
export function ChangeBadge({ change, series }: { change: MeasuredChangeJson; series: Pick<MeasuredSeriesJson, 'dimension'> }) {
  const { t } = useTranslation()
  const words = changeWords(change, series)
  const isWorse = isChangeWorse(change)
  const amount = 'percent' in change ? change.percent : change.minutes
  const Icon = amount > 0 ? TrendingUp : amount < 0 ? TrendingDown : null
  return (
    <span className={`${BADGE} ${isWorse ? 'border-destructive/40 bg-destructive/10' : 'border-border'}`} data-measured-change={amount} data-measured-worse={isWorse ? '' : undefined}>
      {Icon && <Icon aria-hidden="true" className="size-3.5 shrink-0" />}
      {t(words.key, words.values)}
    </span>
  )
}

/** Said where no end of a month is in the values: runs often take longest then. */
export function NoMonthEnd() {
  const { t } = useTranslation()
  return (
    <span className={`${BADGE} border-info/50 bg-info-tint`} data-measured-no-month-end="">
      <CalendarX2 aria-hidden="true" className="size-3.5 shrink-0" />
      {t('specs.measurements.noMonthEnd')}
    </span>
  )
}

function Fact({ name, value, detail }: { name: string; value: string; detail?: string }) {
  return (
    <div className="flex min-w-0 flex-col">
      <dt className="text-foreground/70">{name}</dt>
      <dd className="wrap-anywhere"><span className="font-medium">{value}</span>{detail && <span className="text-foreground/70"> {detail}</span>}</dd>
    </div>
  )
}

/** Its average, how long 95 of 100 took, its worst day and its period. `isNarrow`: in a panel beside a text. */
export function SeriesFacts({ series, isNarrow = false }: { series: MeasuredSeriesJson; isNarrow?: boolean }) {
  const { t } = useTranslation()
  const growth = growthOf(series)
  // a value of a month or of several days is not the one of a day
  const ofDay = series.worstAt.from === series.worstAt.to
  const peak = series.dimension === 'duration' || series.dimension === 'clock' ? (ofDay ? 'specs.measurements.fact.worst' : 'specs.measurements.fact.worstValue') : 'specs.measurements.fact.most'
  return (
    <dl className={`grid min-w-0 gap-x-4 gap-y-2 text-label-sm ${isNarrow ? 'grid-cols-[repeat(auto-fit,minmax(9rem,1fr))]' : 'sm:grid-cols-2 lg:grid-cols-4'}`}>
      <Fact name={t('specs.measurements.fact.average')} value={valueWords(series.average, series)} />
      <Fact name={t(peak)} value={valueWords(series.worst, series)} detail={ofDay ? t('specs.measurements.fact.on', { day: periodWords(series.worstAt) }) : t('specs.measurements.fact.in', { period: periodWords(series.worstAt) })} />
      {series.p95 !== null && series.dimension !== 'clock' && <Fact name={t('specs.measurements.fact.p95')} value={valueWords(series.p95, series)} />}
      <Fact name={t('specs.measurements.fact.period')} value={periodWords(series)} detail={t('specs.measurements.fact.values', { count: series.values, formatted: formatNumber(series.values) })} />
      {growth !== null && <Fact name={t('specs.measurements.fact.growth')} value={t('specs.measurements.fact.growthValue', { percent: formatNumber(growth) })} />}
    </dl>
  )
}
