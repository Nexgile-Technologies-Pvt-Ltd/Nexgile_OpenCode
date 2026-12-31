/** The last months in three numbers, for whoever leads the agents (EVA-8), with the way to the whole report and its file. */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Download } from 'lucide-react'
import type { StudioFindingsReport } from '@nexgile/platform-client'
import { formatDollars, formatNumber } from '../../../format'
import { SecondaryButton } from '../../../pages/page-parts'
import { LoadingRows } from '../../../shell/LoadingState'
import { ShellLink } from '../../../shell/ShellLink'
import { LINK, Problem } from '../../changes/parts'
import { CARD, SECTION_TITLE } from '../../layout'
import { Refused } from '../../release/parts'
import { studioFindingsReportPath } from '../../paths'
import type { useReportFile } from './use-report'
import { daysWords } from './words'

export const Big = ({ name, value, children }: { name: string; value: string; children: string }) => (
  <div className="flex min-w-0 flex-col-reverse justify-end" data-sum={name}><dt className="text-label-sm text-secondary">{children}</dt><dd className="text-2xl font-semibold tabular-nums wrap-anywhere">{value}</dd></div>
)

interface MonthsCardProps {
  report: StudioFindingsReport | null
  months: number
  orgSlug: string
  /** What the page asks for, as the report understands it. */
  place: Readonly<Record<string, string | undefined>>
  file: ReturnType<typeof useReportFile>
  error: unknown
  reading: boolean
  onRetry(): void
}

export function MonthsCard({ report, months, orgSlug, place, file, error, reading, onRetry }: MonthsCardProps) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <section aria-labelledby={id} className={CARD} data-findings-card="months">
      <h2 id={id} className={SECTION_TITLE}>{t('studio.findings.report.last', { count: months, number: formatNumber(months) })}</h2>
      {!report && (error !== null ? <Problem error={error} reading={reading} onRetry={onRetry} /> : <LoadingRows label={t('studio.findings.report.reading')} />)}
      {report && (
        <>
          <dl className="flex min-w-0 flex-wrap gap-x-6 gap-y-2">
            <Big name="found" value={formatNumber(report.sums.found)}>{t('studio.findings.report.found')}</Big>
            <Big name="repaired" value={formatNumber(report.sums.repaired)}>{t('studio.findings.report.repaired')}</Big>
            {report.sums.days !== null && <Big name="days" value={daysWords(report.sums.days)}>{t('studio.findings.report.untilThen')}</Big>}
          </dl>
          <p className="text-label-sm text-secondary" data-report-says="">{report.sums.back > 0 && `${t('studio.findings.report.someBack', { count: report.sums.back, number: formatNumber(report.sums.back) })} `}{t(report.sums.avoided > 0 ? 'studio.findings.report.says' : 'studio.findings.report.saysCost', { usd: formatDollars(Number(report.sums.lookUsd)), runs: formatNumber(report.sums.avoided) })}</p>
          <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
            <SecondaryButton onClick={file.save} disabled={file.isBusy} aria-busy={file.isBusy} className="gap-2" data-report-file=""><Download aria-hidden="true" className="size-4 shrink-0" />{t(file.isBusy ? 'studio.registry.csv.busy' : 'studio.findings.report.save')}</SecondaryButton>
            <ShellLink href={studioFindingsReportPath(orgSlug, place)} className={`${LINK} inline-flex min-h-6 items-center`} data-to-report="">{t('studio.findings.report.whole')}</ShellLink>
          </div>
          <Refused error={file.error} />
        </>
      )}
    </section>
  )
}
