/**
 * Results (SHL-5, docs/specs/measurements.md#results), `/o/:orgSlug/specs/:projectKey/results` and `/o/:orgSlug/specs/results`: how long it takes from a
 * first text to merged code, how much comes back, how much is tested, and what agents cost. Six numbers for a month, a quarter or a
 * year beside the period before, then all projects that the person sees as a whole.
 *
 * - The page of a project opens the list behind a number in a side sheet; the page of the organisation leads to the projects, sorted by it.
 * - The cards and the table come in two answers: one that fails or takes long leaves the other. A single number that could not be counted
 *   says so on its card.
 * - The period and the order stand in the address, so a reload, a second tab and a link show the same.
 * - **Save as PDF** is made by the server; **Copy as text** says the same words here.
 * - Nobody is measured: no person is named on the page, in the text or in the file.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronLeft, ChevronRight, Copy, Download, FolderOpen, UserX } from 'lucide-react'
import { RESULT_PERIODS, type OrgResults, type ProjectResults, type ResultNumberName, type ResultsQuery, type SpecProjectDetail } from '@nexgile/platform-client'
import { resultPeriodName, resultPeriodWords, type ResultPeriod, type ResultPeriodKind } from '@nexgile/shared/specs/project-results'
import { formatDateTime } from '../../format'
import { RequestError } from '../../notifications/RequestError'
import { Notice } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { saveBlobAs } from '../../settings/audit-export'
import { useFlag } from '../../shell/flags'
import NotFoundPage from '../../shell/NotFoundPage'
import { useCurrentOrg, type CurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { navigateShell, useShellSearch } from '../../shell/router'
import { PageBar, type PageBarActions } from '../components/PageBar'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { ProjectFrame } from '../components/ProjectFrame'
import { SheetLink } from '../components/SideSheet'
import { useSpecsTitle } from '../components/page-title'
import { SpecsProblemNotice } from '../components/parts'
import { keepSheet, useSheet } from '../components/sheet-address'
import { SPECS_AREA, SPECS_LINK, SPECS_PAGE, SPECS_SELECT } from '../components/specs-styles'
import { keptPaper } from '../connections/evidence'
import { fileNameOf } from '../file-name'
import { useOneAction } from '../hooks/useOneAction'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/WithProject'
import { resultsPath } from '../paths'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { askOf, isHardlyCounted, neighbours, ofKind, pointNames, readResultsView, RESULT_SHEET, resultsSearch, resultsText, shownNumbers, sortProjects, type ResultsView } from './model'
import { ResultCards, type CardLink } from './ResultCards'
import { numberOfSheet, ResultSheet } from './ResultSheet'
import { ResultsTable } from './ResultsTable'

type ResultsClient = SpecsClient & Pick<typeof platform, 'download'>

type Asked = Pick<ResultsQuery, 'period' | 'from'>
interface Counted<T> {
  /** Of the period that is asked for; null while it is counted for the first time. */
  results: T | null
  problem: SpecsProblem | null
  isCounting: boolean
  retry(): void
}

/** Counts again when the period changes; what comes late for another period is dropped. */
function useCounted<T>(key: string, read: () => Promise<T>): Counted<T> {
  const [state, setState] = useState<{ key: string; results: T | null; problem: SpecsProblem | null; isCounting: boolean }>({ key, results: null, problem: null, isCounting: true })
  const latest = useRef({ key, read, running: null as string | null })
  latest.current.key = key
  latest.current.read = read
  const count = useCallback(() => {
    const { key: mine, running } = latest.current
    // pressed twice: it is being counted already
    if (running === mine) return
    latest.current.running = mine
    setState((was) => ({ key: mine, results: was.key === mine ? was.results : null, problem: null, isCounting: true }))
    const done = (next: { results: T } | { problem: SpecsProblem }) => {
      if (latest.current.running === mine) latest.current.running = null
      if (latest.current.key !== mine) return
      setState((was) => ({ key: mine, results: was.results, problem: null, isCounting: false, ...next }))
    }
    latest.current.read().then((results) => done({ results }), (error: unknown) => done({ problem: specsProblem(error) }))
  }, [])
  useEffect(count, [count, key])
  const isOfKey = state.key === key
  return { results: isOfKey ? state.results : null, problem: isOfKey ? state.problem : null, isCounting: !isOfKey || state.isCounting, retry: count }
}

/** The view that the address asks for, and how the page changes it. */
function useResultsView(): { view: ResultsView; now: number; show(next: Partial<ResultsView>): void } {
  const search = useShellSearch()
  // one moment for as long as the page is open: the period of today does not turn into another one under somebody who reads it
  const [now] = useState(() => serverNow())
  const view = useMemo(() => readResultsView(search, now), [search, now])
  const show = (next: Partial<ResultsView>) => navigateShell(`${window.location.pathname}${keepSheet(resultsSearch({ ...view, ...next }, now))}`, { replace: next.period === undefined })
  return { view, now, show }
}

// ── the two buttons ─────────────────────────────────────────────────────────

interface TextOf {
  name: string
  counted: Counted<ProjectResults | OrgResults>
  /** Of the organisation, in the order of the table. */
  text(): string
  /** Makes the file for this period. */
  file(query: Asked & { paper: 'a4' | 'letter' }): Promise<Response>
}

/** Marks the text once, when it comes: a function of each drawing took the keyboard back here from every other button. */
const mark = (field: HTMLTextAreaElement | null) => field?.select()

function useTakeAway({ counted, text, file }: Omit<TextOf, 'name'>, period: ResultPeriod) {
  const { t } = useTranslation()
  const { busy, problem, run, setProblem } = useOneAction(specsProblem)
  const [said, setSaid] = useState('')
  const [byHand, setByHand] = useState<string | null>(null)
  const ask = askOf(period)
  const key = `${ask.period}:${ask.from}`
  // what was said of another period is over
  useEffect(() => {
    setSaid('')
    setByHand(null)
    setProblem(null)
  }, [key, setProblem])
  const notNow = counted.results ? undefined : t('specs.results.notCounted')
  const actions: PageBarActions = [
    {
      id: 'copy', label: t('specs.results.copy'), icon: Copy, notNow, data: { 'data-results-copy': '' },
      onSelect: () => {
        const words = text()
        setSaid('')
        setByHand(null)
        const refused = () => setByHand(words)
        if (!navigator.clipboard) return refused()
        navigator.clipboard.writeText(words).then(() => setSaid(t('specs.results.copied')), refused)
      },
    },
    {
      id: 'pdf', label: t('specs.results.save'), icon: Download, primary: true, busy, notNow, data: { 'data-results-save': '' },
      onSelect: () => {
        setSaid('')
        void run(async () => {
          const res = await file({ ...ask, paper: keptPaper() })
          const name = fileNameOf(res.headers.get('content-disposition'), 'results.pdf')
          saveBlobAs(await res.blob(), name)
          setSaid(t('specs.results.saved', { name }))
        })
      },
    },
  ]
  const news = (
    <>
      <p role="status" className={said === '' && !busy ? 'sr-only' : 'text-label-sm wrap-anywhere'} data-results-said="">{busy ? t('specs.results.saving') : said}</p>
      {problem && <RequestError problem={problem} />}
      {byHand !== null && (
        <div className="flex min-w-0 flex-col gap-2" data-results-by-hand="">
          <Notice>{t('specs.results.copyRefused')}</Notice>
          <textarea readOnly rows={8} value={byHand} aria-label={t('specs.results.copy')} ref={mark} className={SPECS_AREA} />
        </div>
      )}
    </>
  )
  return { actions, news }
}

// ── the page ────────────────────────────────────────────────────────────────

const PERIOD_WORDS: Record<ResultPeriodKind, { name: string; about: string }> = {
  month: { name: 'specs.results.period.month', about: 'specs.results.about.month' },
  quarter: { name: 'specs.results.period.quarter', about: 'specs.results.about.quarter' },
  year: { name: 'specs.results.period.year', about: 'specs.results.about.year' },
}
const STEP = 'inline-flex size-8 shrink-0 items-center justify-center rounded-md border border-border bg-background text-foreground hover:bg-fill-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent aria-disabled:opacity-40 aria-disabled:hover:bg-background pointer-coarse:size-11'

/**
 * Which months, what they are compared with, and the way to others. A time that has just begun has little to show: then the one before it, which
 * people look for on the first days of a year, is offered by its name.
 */
export function PeriodLine({ name, view, results, now, isRunning, onPeriod }: { name: string; view: ResultsView; results: ProjectResults | OrgResults | null; now: number; isRunning: boolean; onPeriod(period: ResultPeriod): void }) {
  const { t, i18n } = useTranslation()
  const words = { t, locale: i18n.language || 'en' }
  const { period } = view
  const said = (p: ResultPeriod) => resultPeriodWords(p.kind, `${resultPeriodName(p)}-01`, words)
  const { earlier, later } = neighbours(period, results?.since ?? null, now)
  const about = useRef<HTMLParagraphElement>(null)
  const offered = isRunning && results && isHardlyCounted(results.numbers) ? earlier : null
  // at an end a button stays where it is and keeps the focus: `aria-disabled`, not `disabled`
  return (
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <p ref={about} tabIndex={-1} className="min-w-0 rounded-sm text-label-sm wrap-anywhere text-foreground/80 outline-none focus-visible:ring-2 focus-visible:ring-accent" data-results-period={`${period.kind}:${resultPeriodName(period)}`}>
        {t(PERIOD_WORDS[period.kind].about, { name, period: said(period) })}
        {isRunning && <span className="text-muted-foreground"> {t(offered ? 'specs.results.about.begun' : 'specs.results.about.running')}</span>}
        {offered && (
          <>
            {' '}
            <button
              type="button"
              className={`text-accent ${SPECS_LINK}`}
              onClick={() => {
                onPeriod(offered)
                // the button goes away with what it offered
                about.current?.focus()
              }}
              data-results-offered=""
            >
              {t('specs.results.about.before', { period: said(offered) })}
            </button>
          </>
        )}
      </p>
      <div role="group" aria-label={t('specs.results.period.label')} className="flex max-w-full min-w-0 items-center gap-1.5">
        <button type="button" aria-disabled={!earlier} onClick={() => earlier && onPeriod(earlier)} className={STEP} aria-label={earlier ? t('specs.results.period.earlier', { period: said(earlier) }) : t('specs.results.period.noEarlier')} title={earlier ? said(earlier) : t('specs.results.period.noEarlier')} data-results-earlier=""><ChevronLeft aria-hidden="true" className="size-4 rtl:rotate-180" /></button>
        <select aria-label={t('specs.results.period.length')} value={period.kind} onChange={(event) => onPeriod(ofKind(period, RESULT_PERIODS.find((k) => k === event.target.value) ?? 'quarter', now))} className={`${SPECS_SELECT} min-w-0 pointer-coarse:h-11`} data-results-length="">
          {RESULT_PERIODS.map((kind) => <option key={kind} value={kind}>{t(PERIOD_WORDS[kind].name)}</option>)}
        </select>
        <button type="button" aria-disabled={!later} onClick={() => later && onPeriod(later)} className={STEP} aria-label={later ? t('specs.results.period.later', { period: said(later) }) : t('specs.results.period.noLater')} title={later ? said(later) : t('specs.results.period.noLater')} data-results-later=""><ChevronRight aria-hidden="true" className="size-4 rtl:rotate-180" /></button>
      </div>
    </div>
  )
}

function PeopleLine() {
  const { t } = useTranslation()
  return <p className="flex min-w-0 items-start gap-2 text-label-sm text-muted-foreground" data-results-people=""><UserX aria-hidden="true" className="mt-0.5 size-4 shrink-0" /><span className="min-w-0">{t('specs.results.noPeople')} {t('specs.results.trendSays')}</span></p>
}

const useCountedAt = (counted: Counted<ProjectResults | OrgResults>) => {
  const { t, i18n } = useTranslation()
  const madeAt = counted.results?.madeAt
  return madeAt ? t('specs.results.countedAt', { at: formatDateTime(madeAt, { locale: i18n.language || 'en' }) }) : null
}

const LINK = 'rounded-sm no-underline outline-none after:absolute after:inset-0 after:rounded-xl'

function ProjectResultsView({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: ResultsClient }) {
  const { t, i18n } = useTranslation()
  const words = { t, locale: i18n.language || 'en' }
  const heading = usePageHeadingFocus()
  const { view, now, show } = useResultsView()
  const { period, sort } = view
  const ask = askOf(period)
  const key = `${ask.period}:${ask.from}`
  const own = useCounted(key, () => client.call('specs.results.get', { params: { orgId: org.orgId, projectId: project.id }, query: ask }))
  const all = useCounted(key, () => client.call('specs.results.org', { params: { orgId: org.orgId }, query: ask }))
  const usesAi = useFlag('cloud.ai', org.orgId)
  const ownShown = shownNumbers(own.results?.numbers ?? null, usesAi)
  const { actions, news } = useTakeAway(
    {
      counted: own,
      text: () => (own.results ? resultsText({ name: project.name, results: own.results }, [], 0, words, ownShown) : ''),
      file: (query) => client.download('specs.results.file', { params: { orgId: org.orgId, projectId: project.id }, query }),
    },
    period,
  )
  const sheet = useSheet()
  const number = numberOfSheet(sheet)
  const points = pointNames(period, words)
  const linkOf: CardLink = (name, label) => <SheetLink sheet={{ kind: RESULT_SHEET, id: name }} className={LINK} data-result-open={name}>{label}</SheetLink>
  const title = t('specs.results.title')
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="results" title={title} bar={<PageBar title={title} headingRef={heading} fact={useCountedAt(own)} actions={actions} waits={own.results === null && own.isCounting} />}>
      <section aria-label={title} aria-busy={own.isCounting} className="@container flex min-w-0 flex-col gap-4" data-results-page={project.key}>
        <PeriodLine name={project.name} view={view} results={own.results} now={now} isRunning={period.end.getTime() > now} onPeriod={(next) => show({ period: next })} />
        {news}
        {own.isCounting && <p role="status" className="sr-only">{t('specs.results.counting')}</p>}
        {own.problem ? <SpecsProblemNotice problem={own.problem} onRetry={own.retry} retrying={own.isCounting} /> : <ResultCards shown={ownShown} numbers={own.results?.numbers ?? null} points={points} linkOf={linkOf} isCounting={own.isCounting} onRetry={own.retry} />}
        <ResultsTable shown={shownNumbers(all.results?.numbers ?? null, usesAi)} results={all.results} problem={all.problem} isRetrying={all.isCounting} onRetry={all.retry} current={project.id} sort={sort} onSort={(next) => show({ sort: next })} hrefOf={(p) => `${resultsPath(org.slug, p.key)}${resultsSearch(view, now)}`} />
        <PeopleLine />
      </section>
      {sheet && number && <ResultSheet shown={ownShown} key={`${number}:${key}`} place={{ orgId: org.orgId, orgSlug: org.slug, projectId: project.id, projectKey: project.key }} sheet={sheet} number={number} period={period} results={own.results} points={points} client={client} />}
    </ProjectFrame>
  )
}

function OrgResultsView({ org, client }: { org: CurrentOrg; client: ResultsClient }) {
  const { t, i18n } = useTranslation()
  const words = { t, locale: i18n.language || 'en' }
  const heading = usePageHeadingFocus()
  const { view, now, show } = useResultsView()
  const { period, sort } = view
  const ask = askOf(period)
  const all = useCounted(`${ask.period}:${ask.from}`, () => client.call('specs.results.org', { params: { orgId: org.orgId }, query: ask }))
  const shown = shownNumbers(all.results?.numbers ?? null, useFlag('cloud.ai', org.orgId))
  const { actions, news } = useTakeAway(
    {
      counted: all,
      text: () => (all.results ? resultsText({ name: org.personal ? t('specs.results.yourProjects') : org.name, results: all.results }, sortProjects(all.results.projects, sort, words.locale), all.results.moreProjects, words, shown) : ''),
      file: (query) => client.download('specs.results.orgFile', { params: { orgId: org.orgId }, query }),
    },
    period,
  )
  const table = useRef<HTMLHeadingElement>(null)
  const title = t('specs.results.title')
  useSpecsTitle(title, null, 0)
  const byNumber = (name: ResultNumberName) => {
    show({ sort: { by: name, isDown: true } })
    table.current?.focus({ preventScroll: true })
    table.current?.scrollIntoView({ block: 'start' })
  }
  const linkOf: CardLink = (name, label) => <button type="button" onClick={() => byNumber(name)} className={`text-start font-medium ${LINK}`} data-result-open={name}>{label}</button>
  const isEmpty = all.results !== null && all.results.projects.length === 0
  return (
    <div className={SPECS_PAGE} data-results-page="">
      {/* no frame of a project around it: the bar is as wide as what stands below it */}
      <div className="min-w-0 [&>.page-bar]:px-0!"><PageBar title={title} headingRef={heading} fact={useCountedAt(all)} actions={actions} waits={all.results === null && all.isCounting} /></div>
      <section aria-label={title} aria-busy={all.isCounting} className="@container flex min-w-0 flex-col gap-4">
        <PeriodLine name={t('specs.results.allOf', { org: org.name })} view={view} results={all.results} now={now} isRunning={period.end.getTime() > now} onPeriod={(next) => show({ period: next })} />
        {news}
        {all.isCounting && <p role="status" className="sr-only">{t('specs.results.counting')}</p>}
        {isEmpty ? (
          <ProjectEmpty icon={FolderOpen} data-results-empty=""><p className="text-label-sm text-muted-foreground">{t('specs.results.noProjects')}</p></ProjectEmpty>
        ) : all.problem ? (
          <SpecsProblemNotice problem={all.problem} onRetry={all.retry} retrying={all.isCounting} />
        ) : (
          <>
            <ResultCards shown={shown} numbers={all.results?.numbers ?? null} points={pointNames(period, words)} linkOf={linkOf} isCounting={all.isCounting} onRetry={all.retry} />
            <ResultsTable shown={shown} results={all.results} problem={null} isRetrying={false} onRetry={all.retry} current={null} sort={sort} onSort={(next) => show({ sort: next })} hrefOf={(p) => `${resultsPath(org.slug, p.key)}${resultsSearch({ ...view, sort: { by: 'name', isDown: false } }, now)}`} headingRef={table} />
          </>
        )}
        <PeopleLine />
      </section>
    </div>
  )
}

export function OrgResultsPage({ client = platform }: { client?: ResultsClient }) {
  const org = useCurrentOrg()
  return <OrgResultsView key={org.orgId} org={org} client={client} />
}

export default function ResultsPage({ projectKey, client = platform }: { projectKey: string; client?: ResultsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => (project.kind === 'programme' ? <NotFoundPage /> : <ProjectResultsView key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />)} />
}

