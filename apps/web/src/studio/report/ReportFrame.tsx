/**
 * The page of a report for any days (SEE-4): its name, what somebody chose, the files and the table. The use of the agents and who builds have it both, with the way
 * from the one to the other. What a report says besides its table comes from the page itself.
 */
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, Download } from 'lucide-react'
import { STUDIO_USE_LIMITS as L } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { PAGE_DESCRIPTION, PAGE_TITLE, PROJECT_BACK } from '../../pages/page-headings'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { saveBlobAs } from '../../settings/audit-export'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { LoadingRows } from '../../shell/LoadingState'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { ShellLink } from '../../shell/ShellLink'
import { fileNameOf } from '../../specs/demands/model'
import { spreadsheetSeparator } from '../../specs/spreadsheet'
import { Problem } from '../changes/parts'
import { useRead } from '../changes/use-read'
import { STUDIO_PAGE } from '../layout'
import { studioBuildersPath, studioUsePath } from '../paths'
import { Refused, useStep } from '../release/parts'
import type { Asked, askedAbout } from './asked'
import { ReportBar, type ReportBarProps } from './ReportBar'
import { ReportTable, type ReportTableProps, type TableKind } from './ReportTable'
import { daysWords } from './words'

/** What was read, for whoever asks for the next one while it is being read. */
export interface Reading<Report> {
  report: Report | null
  /** `report` is about something else than what is chosen, which is being read, or could not be. */
  isOther: boolean
  error: unknown
  reading: boolean
  onRetry(): void
}
export type ReportPageOf = 'use' | 'builders'
/** Of a file for a person, always with a separator: without one, the file is for a program. */
export interface FileFor {
  as: 'csv' | 'xlsx'
  columns: string
  separator: ReturnType<typeof spreadsheetSeparator>
}
export interface ReportFrameProps<By extends string, Column extends string, Key, Sums> extends Reading<ReportTableProps<By, Column, Key, Sums>['report']>, Pick<ReportBarProps<By, Column>, 'by' | 'thenOf' | 'named'> {
  page: ReportPageOf
  orgSlug: string
  back: { href: string; words: string }
  title: string
  intro: string
  /** While the first one is read. */
  readingWords: string
  /** Its address and the memory of its columns. */
  address: ReturnType<typeof askedAbout<By, Column>>
  asked: Asked<By, Column>
  onAsked(next: Asked<By, Column>): void
  table: TableKind<By, Column, Key, Sums>
  /** Why there is no report, whatever the server would say. */
  closed?: string | null
  save(file: FileFor): Promise<Response>
  /** Between the days and the table, and below it. */
  above?: ReactNode
  empty: ReactNode
  below?(columns: readonly Column[], hasNumbers: boolean): ReactNode
}

export function ReportFrame<By extends string, Column extends string, Key, Sums>({
  page, orgSlug, back, title, intro, readingWords, address: { questionOf, askedPath, keptColumns, keepColumns }, asked, onAsked, by, thenOf, named, table, closed = null, save, above, empty, below, report, isOther, error, reading, onRetry,
}: ReportFrameProps<By, Column, Key, Sums>) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  const [kept, setKept] = useState(keptColumns)
  const columns = asked.columns ?? kept
  const file = useStep()
  const question = questionOf(asked)
  const hasNumbers = report !== null && table.isUsed(report.total)
  const saveAs = (as: 'csv' | 'xlsx') => void file.run(as, async () => {
    const res = await save({ as, columns: columns.join(), separator: spreadsheetSeparator() })
    saveBlobAs(await res.blob(), fileNameOf(res.headers.get('content-disposition'), `${page}.${as}`))
  })
  return (
    <div className={STUDIO_PAGE} {...{ [`data-${page}-page`]: '' }} data-ready={report && !reading && !isOther ? `${report.by} ${report.then ?? ''}`.trim() : undefined}>
      <header className="flex min-w-0 flex-col items-start gap-3">
        <ShellLink href={back.href} className={PROJECT_BACK}><ArrowLeft aria-hidden="true" className="size-4 text-accent rtl:rotate-180" />{back.words}</ShellLink>
        <div className="flex min-w-0 max-w-5xl flex-col gap-1">
          <h1 ref={heading} tabIndex={-1} className={PAGE_TITLE}>{title}</h1>
          <p className={PAGE_DESCRIPTION}>{intro}</p>
        </div>
        <ReportTabs open={page} orgSlug={orgSlug} />
      </header>
      <ReportBar
        title={title} asked={asked} onAsked={onAsked} by={by} thenOf={thenOf} byWords={table.byWords} named={named} columns={columns} shown={report?.days ?? null}
        onColumns={(next) => {
          keepColumns(next)
          setKept(keptColumns())
          if (asked.columns) onAsked({ ...asked, columns: null })
        }}
      >
        {(['csv', 'xlsx'] as const).map((as) => (
          <SecondaryButton key={as} onClick={() => saveAs(as)} disabled={file.busy !== null || !question || !hasNumbers || isOther || closed !== null} aria-busy={file.busy === as} className="gap-1.5" data-use-file={as}>
            <Download aria-hidden="true" className="size-4 shrink-0" />{t(file.busy === as ? 'studio.use.save.busy' : as === 'csv' ? 'studio.use.save.csv' : 'studio.use.save.xlsx')}
          </SecondaryButton>
        ))}
      </ReportBar>
      <Refused error={file.error} />
      {closed !== null ? <Notice tone="info">{closed}</Notice>
        : question === null ? <Notice tone="info">{t('studio.use.days.choose')}</Notice>
          : (
            <>
              {error !== null && <Problem error={error} reading={reading} onRetry={onRetry} />}
              {!report && error === null && <LoadingRows label={readingWords} />}
              {report && !(isOther && error !== null) && (
                <div aria-busy={isOther || undefined} className={`flex min-w-0 flex-col gap-4 ${isOther ? 'opacity-60' : ''}`}>
                  <p role="status" className="text-label-sm text-secondary" data-use-shown="">
                    {report.beside ? t('studio.use.beside.days', { days: daysWords(report.days), beside: daysWords(report.beside) }) : daysWords(report.days)}
                    {!report.beside && asked.beside !== 'nothing' && <span className="block">{t('studio.use.beside.unknown', { number: formatNumber(L.days) })}</span>}
                  </p>
                  {above}
                  {hasNumbers ? <ReportTable key={askedPath(orgSlug, { ...asked, columns: null })} kind={table} report={report} columns={columns} /> : empty}
                  {below?.(columns, hasNumbers)}
                </div>
              )}
            </>
          )}
    </div>
  )
}

const TABS = [['use', studioUsePath, 'studio.use.title'], ['builders', studioBuildersPath, 'studio.builders.title']] as const
/** From one report to the other. */
function ReportTabs({ open, orgSlug }: { open: ReportPageOf; orgSlug: string }) {
  const { t } = useTranslation()
  return (
    <nav aria-label={t('studio.use.reports')} className="flex w-full min-w-0 flex-wrap gap-x-1 border-b border-border">
      {TABS.map(([name, path, word]) => (
        <ShellLink key={name} href={path(orgSlug)} aria-current={name === open ? 'page' : undefined} data-report-tab={name} className={`-mb-px inline-flex min-h-10 items-center rounded-t-md border-b-2 px-3 text-label outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset max-sm:min-h-11 ${name === open ? 'border-accent font-semibold' : 'border-transparent'}`}>
          {t(word)}
        </ShellLink>
      ))}
    </nav>
  )
}

/** Every two minutes: a Runtime tells what changed within minutes, and people save all the time. */
const REFRESH_MS = 120_000
/**
 * Reads the report that `wanted` (JSON, so that an equal one asks for nothing new) is about; null reads nothing. What was read last stays while it is read again, and
 * when that fails. That of another choice stays, dimmed, only until the chosen one came.
 */
export function useReport<Question, Report>(wanted: string, read: (question: Question, signal: AbortSignal) => Promise<Report>): Reading<Report> & { /** Also of a choice before this one. */ lastError: unknown } {
  const { value, error, reading, again } = useRead(useCallback(async (signal: AbortSignal) => {
    const question = JSON.parse(wanted) as Question | null
    return question === null ? null : read(question, signal)
  }, [read, wanted]))
  const [kept, setKept] = useState<{ wanted: string; report: Report | null; tried: string; error: unknown }>({ wanted, report: null, tried: wanted, error: null })
  useEffect(() => {
    if (!reading) setKept((last) => ({ wanted: value ? wanted : last.wanted, report: value ?? last.report, tried: wanted, error }))
  }, [reading, value, error, wanted])
  usePeriodicRefresh(() => {
    if (!reading) again()
  }, REFRESH_MS)
  return { report: kept.report, isOther: kept.wanted !== wanted, error: kept.tried === wanted ? kept.error : null, reading, onRetry: again, lastError: kept.error }
}
