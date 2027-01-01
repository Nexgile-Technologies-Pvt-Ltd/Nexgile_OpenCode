/**
 * The report of findings for whoever leads the agents, `/o/:orgSlug/studio/findings/report` (EVA-8): month by month how many were found and repaired, how long that
 * took, what the looks cost, and about how many runs would have gone wrong without the repairs. The same numbers go into a file.
 */
import { useCallback, useId } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, Download } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import { STUDIO_ALL_FINDINGS_LIMITS as L, STUDIO_SEVERITIES, type StudioFindingsReport } from '@nexgile/platform-client'
import { browserTimeZone, formatDollars, formatMonth, formatNumber } from '../../../format'
import { HEADER_ACTION, PAGE_DESCRIPTION, PAGE_TITLE, PROJECT_BACK } from '../../../pages/page-headings'
import { SecondaryButton } from '../../../pages/page-parts'
import { LoadingRows } from '../../../shell/LoadingState'
import { useCurrentOrg } from '../../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../../shell/page-heading'
import { platform } from '../../../shell/platform'
import { navigateShell, useShellSearch } from '../../../shell/router'
import { ShellLink } from '../../../shell/ShellLink'
import { useShellTitle } from '../../../shell/titles'
import { FilterMenu } from '../../agents/register/FilterMenu'
import { FieldMissing, Problem } from '../../changes/parts'
import { useRead } from '../../changes/use-read'
import { SeverityMark } from '../../judges/Severity'
import { CARD, SECTION_TITLE, STUDIO_PAGE } from '../../layout'
import { isId, studioFindingsPath, studioFindingsReportPath } from '../../paths'
import { FIELD, Refused } from '../../release/parts'
import { useHasUnits } from '../../units/parts'
import { useWhileOn } from '../../while-on'
import { useReport, useReportFile, type FindingsClient, type ReportAsked } from './use-report'
import { daysWords } from './words'

export const MONTHS = [3, 6, 12, 24] as const
const FIRST = 6
const idOf = (word: string | null): string | null => (word !== null && isId(word) ? word.toLowerCase() : null)
export function reportAskedOf(query: string): ReportAsked {
  const params = new URLSearchParams(query)
  const months = Number(params.get('months'))
  return { months: (MONTHS as readonly number[]).includes(months) ? months : FIRST, unit: idOf(params.get('unit')), project: idOf(params.get('project')) }
}
export const reportPath = (orgSlug: string, { months, unit, project }: ReportAsked): string => studioFindingsReportPath(orgSlug, { months: months === FIRST ? null : String(months), unit, project })

const usd = (amount: string): string => formatDollars(Number(amount))

function Sums({ report: { sums, open, late } }: { report: StudioFindingsReport }) {
  const { t } = useTranslation()
  const tile = (name: string, label: string, value: string, says?: string) => (
    <div className="flex min-w-0 flex-col gap-0.5 rounded-xl border border-border bg-raised p-4 shadow-lift-1" data-sum={name}>
      <dt className="text-label-sm text-secondary">{label}</dt>
      <dd className="min-w-0"><span className="block text-2xl font-semibold tabular-nums wrap-anywhere" data-sum-value="">{value}</span>{says && <span className="block text-label-sm text-secondary wrap-anywhere">{says}</span>}</dd>
    </div>
  )
  const waits = STUDIO_SEVERITIES.filter((severity) => open[severity] > 0)
  return (
    <>
      <dl className="grid min-w-0 grid-cols-1 gap-3 min-[26rem]:grid-cols-2 lg:grid-cols-5">
        {tile('found', t('studio.findings.report.found'), formatNumber(sums.found), t('studio.findings.report.ofThemCritical', { count: sums.critical, number: formatNumber(sums.critical) }))}
        {tile('repaired', t('studio.findings.report.repaired'), formatNumber(sums.repaired), t('studio.findings.report.cameBack', { count: sums.back, number: formatNumber(sums.back) }))}
        {tile('days', t('studio.findings.report.untilRepaired'), sums.days === null ? '–' : daysWords(sums.days), t('studio.findings.report.inTheMean'))}
        {tile('cost', t('studio.findings.report.cost'), usd(sums.lookUsd))}
        {tile('avoided', t('studio.findings.report.avoided'), t('studio.findings.report.about', { number: formatNumber(sums.avoided) }), sums.avoidedUsd === null ? undefined : t('studio.findings.report.avoidedUsd', { usd: usd(sums.avoidedUsd) }))}
      </dl>
      <p className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 text-label" data-report-open="">
        <span className="font-medium">{t('studio.findings.report.now')}</span>
        {waits.length === 0 ? <span className="text-secondary">{t('studio.findings.all.nothingWaits')}</span> : waits.map((severity) => <span key={severity} className="inline-flex items-center gap-1.5 tabular-nums"><SeverityMark severity={severity} />{formatNumber(open[severity])}</span>)}
        {late > 0 && <span className="text-destructive">{t('studio.findings.all.late', { count: late, number: formatNumber(late) })}</span>}
      </p>
    </>
  )
}

/** Nothing was found, nothing repaired, no look cost anything and nothing waits: a day before the first look, or a filter under which nothing ever was. */
export const isBlank = ({ sums, open, late }: StudioFindingsReport): boolean => sums.found === 0 && sums.repaired === 0 && Number(sums.lookUsd) === 0 && late === 0 && STUDIO_SEVERITIES.every((severity) => open[severity] === 0)

const BARS = [['found', 'studio.findings.report.found', 'bg-info-solid'], ['repaired', 'studio.findings.report.repaired', 'bg-accent-solid']] as const
/** So high is the highest bar, in rem. */
const HIGH = 9
/** With more months than this the numbers above the bars find no room, and stand in the table only. */
const NUMBERED = 12

/** Found and repaired side by side for each month. The table under it holds the same numbers in words. */
function Bars({ months }: Pick<StudioFindingsReport, 'months'>) {
  const { t } = useTranslation()
  const id = useId()
  const most = Math.max(1, ...months.flatMap(({ found, repaired }) => [found, repaired]))
  return (
    <section aria-labelledby={id} className={CARD} data-report-bars={months.length}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h2 id={id} className={SECTION_TITLE}>{t('studio.findings.report.chart')}</h2>
        <ul role="list" className="flex flex-wrap gap-x-4 gap-y-1 text-label-sm">{BARS.map(([name, words, look]) => <li key={name} className="flex items-center gap-1.5"><span aria-hidden="true" className={`size-2.5 rounded-sm ${look}`} />{t(words)}</li>)}</ul>
      </div>
      <div className="min-w-0 overflow-x-auto" aria-hidden="true">
        <ol role="list" className="flex min-w-full items-end gap-1 border-b border-border sm:gap-2" style={{ width: months.length > NUMBERED ? `${months.length * 2.5}rem` : undefined }}>
          {months.map((one) => (
            <li key={one.month} className="group flex min-w-0 flex-1 items-end justify-center gap-0.5" title={`${formatMonth(one.month)}: ${BARS.map(([name, words]) => `${t(words)} ${formatNumber(one[name])}`).join(', ')}`}>
              {BARS.map(([name, , look]) => (
                <span key={name} className="flex w-full max-w-6 flex-col items-center justify-end">
                  {months.length <= NUMBERED && <span className="text-label-sm text-secondary tabular-nums">{formatNumber(one[name])}</span>}
                  <span className={`w-full rounded-t ${look} group-hover:brightness-95`} style={{ height: `${(one[name] / most) * HIGH}rem` }} />
                </span>
              ))}
            </li>
          ))}
        </ol>
        <ol role="list" className="flex min-w-full gap-1 pt-1.5 sm:gap-2" style={{ width: months.length > NUMBERED ? `${months.length * 2.5}rem` : undefined }}>
          {months.map(({ month }) => <li key={month} className="min-w-0 flex-1 truncate text-center text-label-sm text-secondary">{formatMonth(month, { isShort: true })}</li>)}
        </ol>
      </div>
    </section>
  )
}

const COLUMNS = [
  ['found', 'studio.findings.report.found'], ['critical', 'studio.findings.report.critical'], ['repaired', 'studio.findings.report.repaired'], ['back', 'studio.findings.all.only.back'], ['days', 'studio.findings.report.untilRepaired'],
  ['lookUsd', 'studio.findings.report.cost'], ['avoided', 'studio.findings.report.avoidedShort'], ['avoidedUsd', 'studio.findings.report.avoidedCost'],
] as const
type Line = StudioFindingsReport['sums']
function valueOf(line: Line, name: (typeof COLUMNS)[number][0]): string {
  if (name === 'days') return line.days === null ? '–' : daysWords(line.days)
  if (name === 'lookUsd') return usd(line.lookUsd)
  if (name === 'avoidedUsd') return line.avoidedUsd === null ? '–' : usd(line.avoidedUsd)
  return formatNumber(line[name])
}

function Months({ report }: { report: StudioFindingsReport }) {
  const { t } = useTranslation()
  const id = useId()
  const line = (key: string, name: string, values: Line, isSum = false) => (
    <tr key={key} className={`border-b border-border last:border-0 ${isSum ? 'font-semibold' : ''}`} data-month={key}>
      <th scope="row" className="sticky start-0 bg-raised px-3 py-2 text-start font-medium whitespace-nowrap">{name}</th>
      {COLUMNS.map(([column]) => <td key={column} className="px-3 py-2 text-end whitespace-nowrap tabular-nums">{valueOf(values, column)}</td>)}
    </tr>
  )
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-2">
      <h2 id={id} className={SECTION_TITLE}>{t('studio.findings.report.byMonth')}</h2>
      <div role="group" aria-labelledby={id} tabIndex={0} className="min-w-0 overflow-x-auto rounded-xl border border-border bg-raised shadow-lift-1 outline-none focus-visible:ring-2 focus-visible:ring-accent">
        <table aria-labelledby={id} className="w-full border-collapse text-label-sm">
          <thead><tr className="border-b border-border bg-sunken text-secondary"><th scope="col" className="sticky start-0 bg-sunken px-3 py-2 text-start font-medium">{t('studio.findings.report.month')}</th>{COLUMNS.map(([name, words]) => <th key={name} scope="col" className="px-3 py-2 text-end font-medium">{t(words)}</th>)}</tr></thead>
          <tbody>
            {[...report.months].reverse().map((one) => line(one.month, one.month === report.to ? t('studio.findings.report.notOver', { month: formatMonth(one.month) }) : formatMonth(one.month), one))}
            {line('all', t('studio.findings.report.allMonths'), report.sums, true)}
          </tbody>
        </table>
      </div>
      <ul role="list" className="flex min-w-0 flex-col gap-0.5 text-label-sm text-secondary">
        <li>{t('studio.findings.report.note.days')}</li>
        <li>{t('studio.findings.report.note.again')}</li>
        <li>{t('studio.findings.report.note.avoided')}</li>
        <li>{t('studio.findings.report.note.seen')}</li>
      </ul>
    </section>
  )
}

function OpenReport({ client }: { client: FindingsClient }) {
  const { t } = useTranslation()
  const { orgId, slug } = useCurrentOrg()
  const id = useId()
  const heading = usePageHeadingFocus()
  useShellTitle('studio.findings.report.title')
  const hasUnits = useHasUnits()
  const query = useShellSearch()
  const asked = reportAskedOf(query)
  const onAsked = (next: Partial<ReportAsked>) => navigateShell(reportPath(slug, { ...asked, ...next }), { replace: true })
  const { value, error, reading, again } = useReport(client, orgId, asked)
  const file = useReportFile(client, orgId, asked)
  const isOther = value !== null && value.of !== `${asked.months} ${asked.unit} ${asked.project}`
  // what can be chosen from is what the page of all agents knows
  const chosenFrom = useRead(useCallback((signal: AbortSignal) => client.call('studio.findings.agents', { params: { orgId }, query: { timeZone: browserTimeZone() ?? 'UTC' } }, { signal }), [client, orgId]))
  const choices = chosenFrom.value
  const off = useWhileOn(error, orgId)
  if (off) return off
  const report = value?.report
  return (
    <div className={STUDIO_PAGE} data-findings-report={report?.sums.found} data-ready={report && !reading && !isOther ? '' : undefined}>
      <header className="flex min-w-0 flex-col items-start gap-3">
        <ShellLink href={studioFindingsPath(slug)} className={PROJECT_BACK} data-to-findings=""><ArrowLeft aria-hidden="true" className="size-4 text-accent rtl:rotate-180" />{t('studio.findings.title')}</ShellLink>
        <div className="flex w-full min-w-0 flex-col gap-3 lg:flex-row lg:items-start lg:justify-between lg:gap-6">
          <div className="flex min-w-0 max-w-5xl flex-1 flex-col gap-1">
            <h1 ref={heading} tabIndex={-1} className={PAGE_TITLE}>{t('studio.findings.report.title')}</h1>
            <p className={PAGE_DESCRIPTION}>{t('studio.findings.report.intro')}</p>
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <label htmlFor={`${id}-months`} className="sr-only">{t('studio.findings.report.months')}</label>
            <select id={`${id}-months`} value={asked.months} onChange={({ target }) => onAsked({ months: Number(target.value) })} className={`${FIELD} h-10 max-[30rem]:h-11`} data-report-months="">
              {MONTHS.map((months) => <option key={months} value={months}>{t('studio.findings.report.last', { count: months, number: formatNumber(months) })}</option>)}
            </select>
            {hasUnits && ((choices?.units.length ?? 0) > 0 || asked.unit) && <FilterMenu name="unit" most={L.choices} label={t('studio.findings.all.filter.unit')} now={asked.unit ?? undefined} onChoose={(unit) => onAsked({ unit: unit ?? null })} options={(choices?.units ?? []).map((unit) => ({ key: unit.id, label: written(unit.name) }))} />}
            {((choices?.projects.length ?? 0) > 1 || asked.project) && <FilterMenu name="project" most={L.choices} label={t('studio.findings.all.filter.project')} now={asked.project ?? undefined} onChoose={(project) => onAsked({ project: project ?? null })} options={(choices?.projects ?? []).map((project) => ({ key: project.id, label: written(project.title) }))} />}
            <SecondaryButton onClick={file.save} disabled={file.isBusy || !report} aria-busy={file.isBusy} className={HEADER_ACTION} data-report-file=""><Download aria-hidden="true" className="size-4 shrink-0" />{t(file.isBusy ? 'studio.registry.csv.busy' : 'studio.findings.report.save')}</SecondaryButton>
          </div>
        </div>
      </header>
      <Refused error={file.error} />
      {error !== null && <Problem error={error} reading={reading} onRetry={() => { again(); if (chosenFrom.error !== null) chosenFrom.again() }} />}
      {error === null && <FieldMissing answer={chosenFrom} label={t('studio.findings.all.filter.project')} />}
      {!report && error === null && <LoadingRows label={t('studio.findings.report.reading')} />}
      {report && (
        <div aria-busy={isOther || undefined} className={`flex min-w-0 flex-col gap-4 sm:gap-6 ${isOther ? 'opacity-60' : ''}`}>
          {isBlank(report) ? <p className="max-w-3xl text-label text-secondary" data-report-blank="">{t('studio.findings.report.blank')}</p> : (
            <>
              <Sums report={report} />
              <Bars months={report.months} />
              <Months report={report} />
            </>
          )}
        </div>
      )}
    </div>
  )
}

/** Another organisation starts anew: nothing of the one before shows. */
export default function ReportPage({ client = platform }: { client?: FindingsClient }) {
  return <OpenReport key={useCurrentOrg().orgId} client={client} />
}
