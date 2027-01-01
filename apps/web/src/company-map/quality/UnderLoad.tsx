/**
 * "Under load" on the page Quality (PRV-4, docs/cloud/company-map-quality.md): how questions over several sources went here in the last days, for whoever looks after the sources. It is not there
 * before somebody has asked one.
 */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { MAP_QUALITY_ROUTES, MapUnderLoad, PlatformClient } from '@nexgile/platform-client'
import { NotRead } from '../../cloud/data/parts'
import { CARD } from '../../cloud/looks'
import { useAnswer } from '../../cloud/use-answer'
import { activeLanguage, formatBytes, formatDateTime, formatNumber, numberFormat } from '../../format'

type LoadClient = Pick<PlatformClient<Pick<typeof MAP_QUALITY_ROUTES, 'companyMap.quality.load'>>, 'call'>

/** "2.9 sec" */
const secondsOf = (ms: number): string => numberFormat(activeLanguage(), { style: 'unit', unit: 'second', unitDisplay: 'short', maximumFractionDigits: ms < 10_000 ? 1 : 0 }).format(Math.max(0.1, ms / 1_000))

export function UnderLoad({ client, orgId }: { client: LoadClient; orgId: string }) {
  const { t } = useTranslation()
  const id = useId()
  const load = useAnswer<MapUnderLoad>(orgId, (signal) => client.call('companyMap.quality.load', { params: { orgId } }, { signal }))
  const { value } = load
  if (value === null && load.error === null) return null
  if (value !== null && value.most === null && value.away === null && value.stopped === 0) return null
  return (
    <section aria-labelledby={id} className={`${CARD} flex min-w-0 flex-col gap-2 p-4 sm:px-5`} data-under-load="">
      <h2 id={id} className="text-title font-semibold">{t('companyMap.quality.load.title')}</h2>
      {value === null ? <NotRead error={load.error} reading={load.reading} onRetry={load.again} /> : (
        <>
          <dl className="grid min-w-0 grid-cols-[minmax(0,2fr)_minmax(0,3fr)] text-label-sm [&_dd]:border-b [&_dd]:border-border [&_dd]:py-2 [&_dt]:border-b [&_dt]:border-border [&_dt]:py-2 [&_dt]:pr-3 [&_dt]:text-secondary">
            {loadLines(value).map(({ name, label, text, hint }) => (
              <div key={name} className="contents">
                <dt className="wrap-anywhere">{t(label.key, label.with)}</dt>
                <dd className="wrap-anywhere tabular-nums" data-load={name} title={hint}>{t(text.key, text.with)}</dd>
              </div>
            ))}
          </dl>
          <p className="text-label-sm text-secondary">{t('companyMap.quality.load.since', { count: value.days, days: formatNumber(value.days) })}</p>
        </>
      )}
    </section>
  )
}

interface Words { key: string; with?: Record<string, string | number> }
export function loadLines({ most, away, stopped, largest }: MapUnderLoad): Array<{ name: string; label: Words; text: Words; hint?: string }> {
  return [
    ...(most ? [{ name: 'most', label: { key: 'companyMap.quality.load.people', with: { count: most.people, number: formatNumber(most.people) } }, text: { key: 'companyMap.quality.load.within', with: { time: secondsOf(most.ms) } }, hint: formatDateTime(most.at) }] : []),
    { name: 'away', label: { key: 'companyMap.quality.load.away' }, text: away ? { key: 'companyMap.quality.load.told', with: { count: away.questions, number: formatNumber(away.questions), time: secondsOf(away.ms) } } : { key: 'companyMap.quality.load.never' } },
    { name: 'stopped', label: { key: 'companyMap.quality.load.stopped' }, text: stopped > 0 ? { key: 'companyMap.quality.load.noHalf', with: { count: stopped, number: formatNumber(stopped) } } : { key: 'companyMap.quality.load.never' } },
    ...(largest ? [{ name: 'largest', label: { key: 'companyMap.quality.load.largest' }, text: { key: 'companyMap.quality.load.rows', with: { count: largest.rows, number: formatNumber(largest.rows), time: secondsOf(largest.ms), memory: formatBytes(largest.memoryBytes) } } }] : []),
  ]
}
