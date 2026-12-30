/**
 * The use of the agents of all Runtimes for any days, `/o/:orgSlug/studio/all-runtimes/use` (SEE-4, docs/agents/all-runtimes.md): what was used, what it cost, how
 * fast it was and how it ended, by Runtime, area, unit, agent, model, cost centre, person or time. The address has everything that somebody chose.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, Download, Server } from 'lucide-react'
import { roleAllows, STUDIO_USE_LIMITS as L, type StudioUseReport } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { PAGE_DESCRIPTION, PAGE_TITLE, PROJECT_BACK } from '../../../pages/page-headings'
import { Notice, SecondaryButton } from '../../../pages/page-parts'
import { saveBlobAs } from '../../../settings/audit-export'
import { usePeriodicRefresh } from '../../../settings/components/use-periodic-refresh'
import { LoadingRows } from '../../../shell/LoadingState'
import { useCurrentOrg } from '../../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../../shell/page-heading'
import { platform } from '../../../shell/platform'
import { navigateShell, useShellSearch } from '../../../shell/router'
import { ShellLink } from '../../../shell/ShellLink'
import { useShellTitle } from '../../../shell/titles'
import { fileNameOf } from '../../../specs/demands/model'
import { spreadsheetSeparator } from '../../../specs/spreadsheet'
import { Problem } from '../../changes/parts'
import { useRead } from '../../changes/use-read'
import { STUDIO_PAGE } from '../../layout'
import { studioAllRuntimesPath, studioRuntimesPath } from '../../paths'
import { Refused, useStep } from '../../release/parts'
import { useWhileOn } from '../../while-on'
import type { AllRuntimesClient } from '../AllRuntimesPage'
import { askedOf, askedPath, keepColumns, keptColumns, namesPeople, questionOf, type Asked } from './asked'
import { UseBar } from './UseBar'
import { Holes, TellsLess, UseNotes } from './UseNotes'
import { UseTable } from './UseTable'
import { daysWords, isUsed } from './words'

/** A Runtime tells what changed within minutes. */
const REFRESH_MS = 120_000

export interface UseViewProps {
  client: AllRuntimesClient
  orgId: string
  orgSlug: string
  /** An Owner or an Admin: nothing is left out for them, and they may take the report apart by person. */
  seesAll: boolean
  asked: Asked
  onAsked(next: Asked): void
  report: StudioUseReport | null
  /** `report` is about something else than what is chosen, which is being read, or could not be. */
  isOther: boolean
  error: unknown
  reading: boolean
  onRetry(): void
}

export function UseView({ client, orgId, orgSlug, seesAll, asked, onAsked, report, isOther, error, reading, onRetry }: UseViewProps) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  useShellTitle('studio.use.title')
  const [kept, setKept] = useState(keptColumns)
  const columns = asked.columns ?? kept
  const file = useStep()
  const question = questionOf(asked)
  const isClosed = namesPeople(asked) && !seesAll
  const hasNumbers = report !== null && report.lines.some(({ sums }) => isUsed(sums))
  const save = (as: 'csv' | 'xlsx') => void file.run(as, async () => {
    if (!question) return
    // always with a separator: without one, the file is for a program
    const res = await client.download('studio.allRuntimes.useFile', { params: { orgId }, query: { ...question, as, columns: columns.join(), separator: spreadsheetSeparator() } })
    saveBlobAs(await res.blob(), fileNameOf(res.headers.get('content-disposition'), `use.${as}`))
  })
  return (
    <div className={STUDIO_PAGE} data-use-page="" data-ready={report && !reading && !isOther ? `${report.by} ${report.then ?? ''}`.trim() : undefined}>
      <header className="flex min-w-0 flex-col items-start gap-3">
        <ShellLink href={studioAllRuntimesPath(orgSlug)} className={PROJECT_BACK}><ArrowLeft aria-hidden="true" className="size-4 text-accent rtl:rotate-180" />{t('studio.use.back')}</ShellLink>
        <div className="flex min-w-0 max-w-5xl flex-col gap-1">
          <h1 ref={heading} tabIndex={-1} className={PAGE_TITLE}>{t('studio.use.title')}</h1>
          <p className={PAGE_DESCRIPTION}>{t('studio.use.intro')}</p>
        </div>
      </header>
      <UseBar
        asked={asked} onAsked={onAsked} columns={columns} seesPeople={seesAll} shown={report?.days ?? null}
        onColumns={(next) => {
          keepColumns(next)
          setKept(keptColumns())
          if (asked.columns) onAsked({ ...asked, columns: null })
        }}
      >
        {(['csv', 'xlsx'] as const).map((as) => (
          <SecondaryButton key={as} onClick={() => save(as)} disabled={file.busy !== null || !hasNumbers || isOther || isClosed} aria-busy={file.busy === as} className="gap-1.5" data-use-file={as}>
            <Download aria-hidden="true" className="size-4 shrink-0" />{t(file.busy === as ? 'studio.use.save.busy' : as === 'csv' ? 'studio.use.save.csv' : 'studio.use.save.xlsx')}
          </SecondaryButton>
        ))}
      </UseBar>
      <Refused error={file.error} />
      {isClosed ? <Notice tone="info">{t('studio.use.people.closed')}</Notice>
        : question === null ? <Notice tone="info">{t('studio.use.days.choose')}</Notice>
          : (
            <>
              {error !== null && <Problem error={error} reading={reading} onRetry={onRetry} />}
              {!report && error === null && <LoadingRows label={t('studio.use.reading')} />}
              {report && !(isOther && error !== null) && (
                <div aria-busy={isOther || undefined} className={`flex min-w-0 flex-col gap-4 ${isOther ? 'opacity-60' : ''}`}>
                  <p role="status" className="text-label-sm text-secondary" data-use-shown="">
                    {report.beside ? t('studio.use.beside.days', { days: daysWords(report.days), beside: daysWords(report.beside) }) : daysWords(report.days)}
                    {!report.beside && asked.beside !== 'nothing' && <span className="block">{t('studio.use.beside.unknown', { number: formatNumber(L.days) })}</span>}
                  </p>
                  <Holes holes={report.holes} />
                  {hasNumbers ? <UseTable key={askedPath(orgSlug, { ...asked, columns: null })} report={report} columns={columns} /> : <Empty orgSlug={orgSlug} hasRuntimes={report.hasRuntimes} />}
                  <TellsLess tellsLess={report.tellsLess} moreTellsLess={report.moreTellsLess} />
                  {hasNumbers && <UseNotes report={report} columns={columns} seesAll={seesAll} />}
                </div>
              )}
            </>
          )}
    </div>
  )
}

function Empty({ orgSlug, hasRuntimes }: { orgSlug: string; hasRuntimes: boolean }) {
  const { t } = useTranslation()
  return (
    <section className="flex flex-col items-center gap-3 rounded-2xl border border-border bg-raised px-4 py-10 text-center shadow-lift-1" data-use-none={hasRuntimes ? 'days' : 'runtimes'}>
      <span className="grid size-12 place-items-center rounded-2xl border border-accent/15 bg-accent-tint text-accent"><Server aria-hidden="true" className="size-6" strokeWidth={1.75} /></span>
      <h2 className="text-label-lg font-semibold">{t(hasRuntimes ? 'studio.use.none' : 'studio.use.none.noRuntime')}</h2>
      <p className="max-w-md text-label text-secondary">{t(hasRuntimes ? 'studio.use.none.more' : 'studio.use.none.noRuntimeMore')}</p>
      {!hasRuntimes && <ShellLink href={studioRuntimesPath(orgSlug)} className="inline-flex min-h-6 items-center text-label font-medium text-accent hover:text-foreground">{t('studio.use.none.toRuntimes')}</ShellLink>}
    </section>
  )
}

function OpenUse({ client }: { client: AllRuntimesClient }) {
  const { orgId, slug, role } = useCurrentOrg()
  const query = useShellSearch()
  const asked = useMemo(() => askedOf(query), [query])
  const seesAll = roleAllows(role, 'studio.runtime.manage')
  // the columns are chosen here, and ask for nothing new
  const wanted = JSON.stringify(namesPeople(asked) && !seesAll ? null : questionOf(asked))
  const { value, error, reading, again } = useRead(useCallback(async (signal: AbortSignal) => {
    const question = JSON.parse(wanted) as ReturnType<typeof questionOf>
    return question && client.call('studio.allRuntimes.use', { params: { orgId }, query: question }, { signal })
  }, [client, orgId, wanted]))
  // What was read last stays while it is read again, and when that fails. That of another choice stays, dimmed, only until the chosen one came
  const [kept, setKept] = useState<{ wanted: string; report: StudioUseReport | null; tried: string; error: unknown }>({ wanted, report: null, tried: wanted, error: null })
  useEffect(() => {
    if (!reading) setKept((last) => ({ wanted: value ? wanted : last.wanted, report: value ?? last.report, tried: wanted, error }))
  }, [reading, value, error, wanted])
  usePeriodicRefresh(() => {
    if (!reading) again()
  }, REFRESH_MS)
  const off = useWhileOn(kept.error, orgId)
  if (off) return off
  return (
    <UseView
      client={client} orgId={orgId} orgSlug={slug} seesAll={seesAll} asked={asked} onAsked={(next) => navigateShell(askedPath(slug, next), { replace: true })} report={kept.report} isOther={kept.wanted !== wanted}
      error={kept.tried === wanted ? kept.error : null} reading={reading} onRetry={again}
    />
  )
}

/** Another organisation starts anew: nothing of the one before shows. */
export default function UsePage({ client = platform }: { client?: AllRuntimesClient }) {
  return <OpenUse key={useCurrentOrg().orgId} client={client} />
}
