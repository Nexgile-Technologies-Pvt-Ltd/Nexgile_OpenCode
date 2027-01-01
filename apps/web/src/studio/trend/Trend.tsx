/**
 * Whether a project gets better over its versions (QUA-6, docs/agents/test-report.md, "Over all versions"): the numbers of all its test reports
 * as a chart and as a table, and as a file. It stands on the pages Tests and Judges, behind the switch `studio.gaps.qua`.
 */
import { useCallback, useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChartLine, Download } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioTrendFormat, StudioTrendReport } from '@nexgile/platform-client'
import { useMoreLines, usePageSearch } from '@nexgile/ui/page-search'
import { browserTimeZone, formatDateTime, formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { saveBlobAs } from '../../settings/audit-export'
import { LoadingRows } from '../../shell/LoadingState'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { holdsWords } from '../../shell/find-words'
import { fileNameOf } from '../../specs/file-name'
import { spreadsheetQuery } from '../../specs/spreadsheet'
import { LINK, Problem } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { Card, Refused, Segments } from '../judges/parts'
import { studioProjectPath } from '../paths'
import { useStep } from '../release/parts'
import { FIELD, SUMMARY } from '../tests/parts'
import type { TestsPlace } from '../tests/place'
import { testsProblem } from '../tests/problems'
import { useKeptFresh } from '../tests/use-kept'
import { Chart } from './Chart'
import { lookOf, ONE_LINE, Sample } from './looks'
import { DRAWN_JUDGES, FIRST_JUDGES, judgesOf, keyOfJudge, linesOf, MEASURES, pointsOf, scaleOf, SPANS, type Measure, type Span } from './values'
import { changedWords, costWords, judgeWords, pointWords, rightWords, sayValue, timeOf } from './words'
import './trend.css'
import { useFindInAddress } from '../find-in-address'

/** So many lines of the table at first, and with each press. */
const PAGE = 50
/** With more than so many there is a field to search them. */
const SEARCHED = 8

interface TrendProps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  place: TestsPlace
  hrefOf(to: Partial<TestsPlace>): string
  onMove(): void
  /** The newest version of the project: another one is a reason to ask again. */
  version: number
}

export function Trend({ client, params, place, hrefOf, onMove, version }: TrendProps) {
  const { t } = useTranslation()
  const { slug } = useCurrentOrg()
  // eslint-disable-next-line react-hooks/exhaustive-deps -- another version of the project may have a report
  const ask = useCallback((signal: AbortSignal) => client.call('studio.testReports.list', { params }, { signal }), [client, params, version])
  const { value, error, again } = useKeptFresh(ask)
  const file = useStep(undefined, testsProblem)
  const measure: Measure = place.measure ?? (place.page === 'judges' ? 'judges' : 'right')
  const reports = useMemo(() => value?.reports ?? [], [value])
  const versions = useMemo(() => pointsOf(reports, null).length, [reports])
  const points = useMemo(() => pointsOf(reports, place.span), [reports, place.span])
  const save = (format: StudioTrendFormat) => void file.run(format, async () => {
    const res = await platform.download('studio.testReports.file', { params, query: { format, ...(format === 'csv' && { timeZone: browserTimeZone() ?? 'UTC', ...spreadsheetQuery() }) } })
    saveBlobAs(await res.blob(), fileNameOf(res.headers.get('content-disposition'), `test-reports.${format}`))
  })
  const turn = (to: Partial<TestsPlace>) => navigateShell(hrefOf({ ...place, ...to }), { replace: true })
  const open = ({ id }: StudioTrendReport) => {
    onMove()
    navigateShell(hrefOf({ page: 'report', report: id }))
  }
  const title = versions === 0 ? t('studio.trend.titleNone') : t(points.length === versions ? 'studio.trend.titleAll' : 'studio.trend.title', { count: points.length, number: formatNumber(points.length) })
  return (
    <Card
      name="trend" title={title}
      aside={reports.length > 0 && (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {(['csv', 'json'] as const).map((format) => (
            <SecondaryButton key={format} onClick={() => save(format)} disabled={file.busy !== null} aria-busy={file.busy === format} data-trend-save={format}>
              <Download aria-hidden="true" className="me-1 inline size-4" />{t(file.busy === format ? 'studio.trend.saving' : `studio.trend.save.${format}`)}
            </SecondaryButton>
          ))}
        </div>
      )}
    >
      <div className="trend flex min-w-0 flex-col gap-3" data-trend={value ? versions : undefined}>
        <Refused error={file.error} />
        {error !== null && <Problem error={error} onRetry={again} />}
        {!value && error === null && <LoadingRows label={t('studio.trend.reading')} />}
        {value && versions === 0 && (
          <p className="text-secondary" data-trend-none="">
            {t('studio.trend.none')} <ShellLink href={studioProjectPath(slug, params.projectId, 'releases')} className={LINK}>{t('studio.trend.toRelease')}</ShellLink>
          </p>
        )}
        {versions > 0 && (
          <>
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
              <Segments name="measure" label={t('studio.trend.measure.which')} value={measure} onChange={(to) => turn({ measure: to })} options={MEASURES.map((one) => [one, t(`studio.trend.measure.${one}`)] as const)} />
              {versions > SPANS[0] && <SpanChoice span={place.span} versions={versions} onTurn={(span) => turn({ span })} />}
            </div>
            <Drawn key={measure} points={points} measure={measure} onOpen={open} />
            <Table reports={reports} hrefOf={hrefOf} onMove={onMove} />
          </>
        )}
      </div>
    </Card>
  )
}

function SpanChoice({ span, versions, onTurn }: { span: Span; versions: number; onTurn(span: Span): void }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <div className="flex min-w-0 items-center gap-2">
      <label htmlFor={id} className="text-label-sm text-secondary">{t('studio.trend.span.which')}</label>
      <select id={id} value={String(span)} onChange={(event) => onTurn(SPANS.find((one) => String(one) === event.target.value)!)} className={`${FIELD} h-8`} data-trend-span="">
        {SPANS.filter((one) => one === null || one < versions).map((one) => <option key={String(one)} value={String(one)}>{one === null ? t('studio.trend.span.all', { number: formatNumber(versions) }) : t('studio.trend.span.last', { number: formatNumber(one) })}</option>)}
      </select>
    </div>
  )
}

function Drawn({ points, measure, onOpen }: { points: readonly StudioTrendReport[]; measure: Measure; onOpen(point: StudioTrendReport): void }) {
  const { t } = useTranslation()
  const judges = useMemo(() => (measure === 'judges' ? judgesOf(points) : []), [measure, points])
  const drawn = judges.slice(0, DRAWN_JUDGES)
  /** Those that somebody turned on or off. The others are as at first. */
  const [turned, setTurned] = useState<Readonly<Record<string, boolean>>>({})
  const shown = drawn.filter(({ key }, index) => (Object.hasOwn(turned, key) ? turned[key] : index < FIRST_JUDGES)).map(({ key }) => key)
  const lines = useMemo(
    () => linesOf(points, measure, shown).map((line) => ({ ...line, look: measure === 'judges' ? lookOf(judges.findIndex(({ key }) => key === line.key)) : ONE_LINE })),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the keys, and not the list that is made anew each time
    [points, measure, judges, shown.join('\n')],
  )
  if (measure === 'judges' && judges.length === 0) return <p className="text-secondary" data-trend-no-judges="">{t('studio.trend.judge.noneYet')}</p>
  const has = { release: points.some(({ release }) => release), other: points.some(({ read }) => read?.changes?.testsChanged), unread: points.some(({ read }) => read === null) }
  const fellWords = (point: StudioTrendReport): string | null => {
    const fell = point.read?.changes?.fell ?? 0
    return fell === 0 ? null : t('studio.trend.fell.at', { count: fell, version: point.version, number: formatNumber(fell) })
  }
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <p className="text-label-sm text-secondary">{t(`studio.trend.about.${measure}`)}</p>
      {measure === 'judges' && (
        <div role="group" aria-label={t('studio.trend.judge.which')} className="flex min-w-0 flex-wrap gap-1.5" data-trend-judges={shown.length}>
          {drawn.map(({ key, title }, index) => (
            <button
              key={key} type="button" aria-pressed={shown.includes(key)} onClick={() => setTurned((last) => ({ ...last, [key]: !shown.includes(key) }))} data-trend-judge={key}
              className="inline-flex min-h-8 min-w-0 items-center gap-2 rounded-md border border-border px-2.5 py-1 text-start text-label-sm outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent aria-pressed:bg-fill-selected [&:not([aria-pressed=true])]:text-secondary [&:not([aria-pressed=true])>svg]:opacity-30"
            >
              <Sample look={lookOf(index)} /><span dir="auto" className="min-w-0 wrap-anywhere">{written(title)}</span>
            </button>
          ))}
          {judges.length > drawn.length && <p className="self-center text-label-sm text-secondary">{t('studio.trend.judge.more', { count: judges.length - drawn.length, number: formatNumber(judges.length - drawn.length) })}</p>}
        </div>
      )}
      <Chart
        label={t(`studio.trend.measure.${measure}`)} points={points} lines={lines} scale={scaleOf(lines, measure)} say={(value) => sayValue(t, measure, value)}
        wordsOf={(point) => pointWords(t, point, measure, shown, keyOfJudge)} fellWords={measure === 'right' ? fellWords : null} onOpen={onOpen}
      />
      <ul role="list" className="flex min-w-0 flex-wrap gap-x-4 gap-y-1 text-label-sm text-secondary" data-trend-signs="">
        <li>{t('studio.trend.sign.version')}</li>
        {has.release && <li><span aria-hidden="true">▲</span> {t('studio.trend.sign.release')}</li>}
        {has.other && <li><span aria-hidden="true">┊</span> {t('studio.trend.sign.other')}</li>}
        {has.unread && <li><span aria-hidden="true">✕</span> {t('studio.trend.sign.unread')}</li>}
      </ul>
    </div>
  )
}

/** Every report, the newest version first: what the chart shows, for people who do not see it, and the older reports of a version. */
function Table({ reports, hrefOf, onMove }: { reports: readonly StudioTrendReport[]; hrefOf(to: Partial<TestsPlace>): string; onMove(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [isOpen, setOpen] = useState(false)
  // the browser opens a fold by itself when its search finds something in it
  const isSearched = usePageSearch()
  const isThere = isOpen || isSearched
  const [search, setSearch] = useFindInAddress('find')
  const [most, setMost] = useMoreLines(PAGE)
  const lines = useMemo(() => (isThere ? reports.map((report) => ({ report, changed: changedWords(t, report) })) : []), [isThere, reports, t])
  const found = lines.filter(({ report: { version, release, read }, changed }) => holdsWords(search, String(version), release?.version ?? '', read ? t(`studio.trend.result.${read.result}`) : t('studio.trend.unread'), ...changed, ...(read?.numbers.judges.map(({ title }) => title) ?? [])))
  const cell = 'px-2 py-1.5 align-top'
  return (
    <details open={isOpen} onToggle={(event) => setOpen(event.currentTarget.open)} data-trend-table={reports.length}>
      <summary className={SUMMARY}><span><ChartLine aria-hidden="true" className="me-1 inline size-4" />{t('studio.trend.table.title', { count: reports.length, number: formatNumber(reports.length) })}</span></summary>
      {isThere && (
        <div className="mt-2 flex min-w-0 flex-col gap-2">
          {reports.length > SEARCHED && (
            <div className="flex min-w-0 flex-col gap-1">
              <label htmlFor={id} className="text-label-sm font-medium">{t('studio.trend.table.search')}</label>
              <input id={id} type="search" dir="auto" value={search} onChange={(event) => { setSearch(event.target.value); setMost(PAGE) }} className={`${FIELD} h-9 w-full sm:max-w-72`} data-trend-search="" />
            </div>
          )}
          <p role="status" className="sr-only">{search.trim() === '' ? '' : t('studio.trend.table.found', { count: found.length, number: formatNumber(found.length) })}</p>
          {found.length === 0 && <p className="text-secondary">{t('studio.trend.table.nothing')}</p>}
          {found.length > 0 && (
            <div className="min-w-0 overflow-x-auto" tabIndex={0} role="region" aria-label={t('studio.trend.table.title', { count: reports.length, number: formatNumber(reports.length) })}>
              <table className="w-full min-w-[44rem] text-label-sm">
                <caption className="sr-only">{t('studio.trend.table.about')}</caption>
                <thead>
                  <tr className="border-b border-border text-start text-secondary">
                    {(['version', 'result', 'right', 'cost', 'time', 'judges', 'changed'] as const).map((column) => <th key={column} scope="col" className={`${cell} text-start font-medium`}>{t(`studio.trend.table.${column}`)}</th>)}
                  </tr>
                </thead>
                <tbody className="tabular-nums">
                  {found.slice(0, most).map(({ report, changed }) => (
                    <tr key={report.id} className="border-b border-border last:border-b-0" data-trend-row={report.version}>
                      <th scope="row" className={`${cell} text-start font-normal`}>
                        <ShellLink href={hrefOf({ page: 'report', report: report.id })} onClick={onMove} className={LINK}>{t('studio.trend.table.versionOf', { version: report.version })}</ShellLink>
                        <span className="block text-secondary">{formatDateTime(report.read?.testedAt ?? report.addedAt)}</span>
                        {!report.counts && <span className="block text-secondary">{t('studio.trend.table.older')}</span>}
                        {report.release && <span className="block wrap-anywhere">{t(report.release.takenBack ? 'studio.trend.releaseBack' : 'studio.trend.release', { version: report.release.version })}</span>}
                      </th>
                      {report.read
                        ? (
                          <>
                            <td className={cell}>{t(`studio.trend.result.${report.read.result}`)}</td>
                            <td className={cell}>{rightWords(t, report.read.numbers)}</td>
                            <td className={cell}>{costWords(t, report.read.numbers)}</td>
                            <td className={cell}>{timeOf(t, report.read.numbers)}</td>
                            <td className={cell}>{report.read.numbers.judges.slice(0, 5).map((judge) => <span key={keyOfJudge(judge)} dir="auto" className="block wrap-anywhere">{t('studio.trend.table.judge', { judge: written(judge.title), said: judgeWords(t, judge) })}</span>)}</td>
                            <td className={cell}>{changed.map((words) => <span key={words} dir="auto" className="block wrap-anywhere">{words}</span>)}</td>
                          </>
                        )
                        : <td colSpan={6} className={cell}>{t('studio.trend.unread')}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {found.length > most && <SecondaryButton onClick={() => setMost(most + PAGE)} className="w-fit" data-trend-more="">{t('studio.trend.table.more', { shown: formatNumber(most), all: formatNumber(found.length) })}</SecondaryButton>}
        </div>
      )}
    </details>
  )
}
