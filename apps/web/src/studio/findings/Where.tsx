/** The cases of a finding (EVA-7): on which days, in which releases, and the newest ones with the way to them. What was said there stands only in the Console of the Runtime. */
import { Suspense, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { StudioFindingLook } from '@nexgile/platform-client'
import type { ChartSpec } from '@nexgile/ui/charts'
import { lazyPart } from '@nexgile/ui/lazy-part'
import { formatDateTime, formatDay, formatNumber } from '../../format'
import { LINK } from '../changes/parts'
import { SUMMARY } from '../layout'
import { SIGNS } from './words'

const Chart = lazyPart(() => import('../../settings/pages/UsageChart'))
const DAY_MS = 86_400_000
/** Days that the chart shows at most, the newest of them. */
const DAYS = 30

/** Every day from the first one to the last one, also those on which it was not there. */
export function daysBetween(days: StudioFindingLook['days']): StudioFindingLook['days'] {
  const [first, last] = [days[0], days.at(-1)]
  if (!first || !last) return []
  const known = new Map(days.map(({ day, cases }) => [day, cases]))
  const to = Date.parse(last.day)
  const from = Math.max(Date.parse(first.day), to - (DAYS - 1) * DAY_MS)
  return Array.from({ length: Math.round((to - from) / DAY_MS) + 1 }, (_, at) => new Date(from + at * DAY_MS).toISOString().slice(0, 10)).map((day) => ({ day, cases: known.get(day) ?? 0 }))
}

export function Where({ look: { days, releases, examples, runsAt, finding } }: { look: StudioFindingLook }) {
  const { t } = useTranslation()
  const spec = useMemo((): ChartSpec | null => {
    const all = daysBetween(days)
    return all.length < 2 ? null : { kind: 'bar', title: t('studio.findings.where.chart'), labels: all.map(({ day }) => formatDay(day)), series: [{ name: t('studio.findings.where.cases'), values: all.map(({ cases }) => cases) }] }
  }, [t, days])
  const cell = 'py-2 pe-3 text-start align-top wrap-anywhere'
  return (
    <details className="min-w-0" data-finding-part="where">
      <summary className={SUMMARY} data-where="">{t('studio.findings.where.title')}</summary>
      <div className="mt-3 flex min-w-0 flex-col gap-4 text-label-sm">
        {spec && <Suspense fallback={<div className="h-56" />}><Chart spec={spec} /></Suspense>}
        {releases.length > 0 && (
          <div className="flex min-w-0 flex-col gap-1">
            <h3 className="font-semibold">{t('studio.findings.where.releases')}</h3>
            <table className="w-full table-fixed">
              <thead><tr className="text-secondary"><th scope="col" className={`${cell} font-medium`}>{t('studio.findings.where.release')}</th><th scope="col" className={`${cell} font-medium`}>{t('studio.findings.where.cases')}</th><th scope="col" className={`${cell} font-medium`}>{t('studio.findings.where.last')}</th></tr></thead>
              <tbody>
                {releases.map(({ release, cases, lastAt }) => (
                  <tr key={release} className="border-t border-border" data-finding-release={release}><th scope="row" className={`${cell} font-normal`}>{release}</th><td className={`${cell} tabular-nums`}>{formatNumber(cases)}</td><td className={cell}>{formatDateTime(lastAt)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {examples.length > 0 && (
          <div className="flex min-w-0 flex-col gap-1">
            <h3 className="font-semibold">{t('studio.findings.where.examples')}</h3>
            <ul role="list" className="flex min-w-0 flex-col divide-y divide-border">
              {examples.map(({ run, at, from, release }) => {
                const name = t('studio.findings.where.run', { run })
                return (
                  <li key={`${run} ${at}`} className="flex min-w-0 flex-wrap gap-x-4 gap-y-0.5 py-2" data-finding-example={run}>
                    {runsAt ? <a href={`${runsAt}/${encodeURIComponent(run)}`} target="_blank" rel="noreferrer" className={`${LINK} wrap-anywhere`}>{name}</a> : <span className="font-medium wrap-anywhere">{name}</span>}
                    <span className="min-w-0 text-secondary wrap-anywhere">{[formatDateTime(at), t(SIGNS[from]), ...(release ? [t('studio.findings.where.ofRelease', { release })] : [])].join(' · ')}</span>
                  </li>
                )
              })}
            </ul>
          </div>
        )}
        <p className="text-secondary">{t(runsAt ? 'studio.findings.where.words' : 'studio.findings.where.noConsole', { runtime: finding.runtime.name, area: finding.area })}</p>
      </div>
    </details>
  )
}
