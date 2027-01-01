/** "People who used an agent" of Settings > Benefit (CTL-11): by day, week or month, each person once in each. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { BenefitReport } from '@nexgile/platform-client'
import { formatMonth, formatNumber } from '../format'
import { BarChart, type Bar, type BarSeries } from './BarChart'
import { CARD } from './looks'
import { DAYS_SHOWN, dayWords, daysOf, weekWords } from './model'

const SPANS = ['day', 'week', 'month'] as const
type Span = (typeof SPANS)[number]
const SPAN_KEYS: Readonly<Record<Span, string>> = { day: 'web.benefit.use.day', week: 'web.benefit.use.week', month: 'web.benefit.use.month' }

export function UseCard({ report, className }: { report: BenefitReport; className: string }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const [span, setSpan] = useState<Span>('week')
  const { first, last } = daysOf(report)
  const numbers = new Map(report.weeks.map(({ startsOn, week }) => [startsOn, week]))
  const { used } = report
  const days = used.days.slice(-DAYS_SHOWN)
  const bars: Record<Span, () => Bar[]> = {
    day: () => days.map((one) => ({ key: one.startsOn, short: String(Number(one.startsOn.slice(8))), name: dayWords(one.startsOn, locale), values: [one.n], of: one.of })),
    week: () => used.weeks.map((one) => {
      const week = formatNumber(numbers.get(one.startsOn) ?? 0, { locale })
      return { key: one.startsOn, short: week, name: t('web.benefit.chart.week', { number: week, days: weekWords(one.startsOn, first, last, locale) }), values: [one.n], of: one.of }
    }),
    month: () => used.months.map((one) => ({ key: one.startsOn, short: formatMonth(one.startsOn.slice(0, 7), { locale, isShort: true }), name: formatMonth(one.startsOn.slice(0, 7), { locale }), values: [one.n], of: one.of })),
  }
  const series: BarSeries[] = [{ key: 'agents', name: t('web.benefit.use.used'), color: 'var(--bar-agents)' }]
  return (
    <section aria-labelledby={id} className={`${CARD} gap-3 text-label-sm ${className}`} data-benefit-use={span}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={id} className="text-label font-semibold">{t('web.benefit.use.title')}</h2>
        <fieldset className="flex min-w-0 flex-wrap items-center gap-1">
          <legend className="sr-only">{t('web.benefit.use.by')}</legend>
          {SPANS.map((one) => (
            <label key={one} className="relative flex cursor-pointer">
              <input className="peer absolute inset-0 size-full cursor-pointer opacity-0" type="radio" name={`${id}-span`} value={one} checked={span === one} onChange={() => setSpan(one)} data-benefit-span={one} />
              <span className="flex items-center rounded-md border border-transparent bg-sunken px-3 py-1.5 font-medium text-secondary peer-checked:border-accent/30 peer-checked:bg-accent-tint peer-checked:text-accent peer-focus-visible:ring-2 peer-focus-visible:ring-accent max-sm:min-h-11 pointer-coarse:min-h-11">{t(SPAN_KEYS[one])}</span>
            </label>
          ))}
        </fieldset>
      </div>
      <BarChart key={span} label={t('web.benefit.use.title')} bars={bars[span]()} series={series} height={168} column={t(SPAN_KEYS[span])} ofName={t('web.benefit.use.of')} />
      <p className="text-secondary">
        {t('web.benefit.not.used')}
        {span === 'day' && used.days.length > days.length && <> <span data-benefit-days-shown="">{t('web.benefit.use.lastDays', { number: formatNumber(DAYS_SHOWN, { locale }) })}</span></>}
      </p>
    </section>
  )
}
