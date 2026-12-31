/**
 * WHL-5, **Report of the run** (`/o/:orgSlug/specs/:projectKey/recovery/report?run=`; without `run` the newest one): what a long run left, where
 * the documents and the code do not say the same, what nobody could say, what is missing, and what comes next (docs/specs/recovery-runs.md#the-report).
 * It is counted again each time it is read, so what somebody decides elsewhere stands here too. Behind `specs.full_depth`.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Download, FileText } from 'lucide-react'
import { createIdempotencyKey, type PagesToTake, type RecoveryReport, type RecoveryReportLine, type RecoveryReportRun, type SpecProjectDetail } from '@nexgile/platform-client'
import { reportHead } from '@nexgile/spec-model/run-report-words'
import { formatDateTime, formatNumber } from '../../format'
import { PRIMARY_BUTTON_CLASS, SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../pages/page-parts'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { useFlag, useFlagOffByDefault } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { useShellSearch } from '../../shell/router'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { ProjectFrame } from '../components/ProjectFrame'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { useSheet } from '../components/sheet-address'
import { SPECS_LINK, SPECS_LINK_ACTION } from '../components/specs-styles'
import { DOCUMENT_FILES_FLAG } from '../doc-files/model'
import { openFileDialog } from '../doc-files/request'
import { useSendOf } from '../hooks/use-send'
import { useProjectEvents, type SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/ProjectHomePage'
import { recoveryPath, runReportPath, takeOverPath } from '../paths'
import { seesLess } from '../permissions'
import { groupsOf } from '../take-over/model'
import { readRecoveryQuery, recoveryProblem, type RecoveryProblem } from './model'
import { headline, isMoving, lineOf, reportProblem, RunReportStore, sayOf } from './run-report'
import { WhatComesNext, WhatIsMissing, WhatWasLeftOut, WhatWasWritten } from './RunReportCards'
import { LINE_SHEET, ReportLines } from './RunReportLines'
import { LineSheet } from './RunReportSheet'

const K = 'specs.recovery.report'
/** How often the report is read again while the agent works on it, and otherwise. */
const MOVING_REFRESH_MS = 4_000
const RESTING_REFRESH_MS = 60_000

interface PageProps {
  org: CurrentOrg
  project: SpecProjectDetail
  client: SpecsClient
}

/** The runs of the project that left a report; the page is about one of them, and the others stand at its end. */
function useRuns({ org, project, client }: PageProps) {
  const [state, setState] = useState<{ runs: RecoveryReportRun[] | null; problem: RecoveryProblem | null }>({ runs: null, problem: null })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let isHere = true
    client.call('specs.recovery.report.runs', { params: { orgId: org.orgId, projectId: project.id } }).then(
      (list) => isHere && setState({ runs: list.items, problem: null }),
      (error: unknown) => isHere && setState((now) => ({ ...now, problem: recoveryProblem(error) })),
    )
    return () => {
      isHere = false
    }
  }, [client, org.orgId, project.id, attempt])
  return { ...state, again: () => setAttempt((n) => n + 1) }
}

function Report({ org, project, client, runId, others }: PageProps & { runId: string; others: readonly RecoveryReportRun[] }) {
  const { t } = useTranslation()
  const { orgId } = org
  const projectId = project.id
  const place = useMemo(() => ({ orgSlug: org.slug, projectKey: project.key }), [org.slug, project.key])
  const store = useMemo(() => {
    const at = { params: { orgId, projectId, runId } }
    return new RunReportStore({
      read: () => client.call('specs.recovery.report.get', at),
      decide: (body, idempotencyKey) => client.call('specs.recovery.report.decide', { ...at, body }, { idempotencyKey }),
      ask: (body, idempotencyKey) => client.call('specs.recovery.report.ask', { ...at, body }, { idempotencyKey }),
      order: (body) => client.call('specs.recovery.report.order', { ...at, body }),
      change: (body, idempotencyKey) => client.call('specs.recovery.report.change', { ...at, body }, { idempotencyKey }),
      weigh: (idempotencyKey) => client.call('specs.recovery.report.weigh', at, { idempotencyKey }),
    })
  }, [client, orgId, projectId, runId])
  const view = useSyncExternalStore(store.subscribe, store.get, store.get)
  const { report, problem } = view
  // BIG-2: how many pages wait without a flag, and which are taken over; the report stands without an answer
  const [pages, setPages] = useState<PagesToTake | null>(null)
  const [pagesProblem, setPagesProblem] = useState<RecoveryProblem | null>(null)
  const round = useRef(0)
  const isPart = seesLess(project)
  const readPages = useCallback(() => {
    // whoever sees a part of the project does not go through the pages of a run
    if (isPart) return
    const mine = ++round.current
    client.call('specs.pagesToTake.ofRun', { params: { orgId, projectId, runId } }).then(
      (read) => {
        if (mine !== round.current) return
        setPages(read)
        setPagesProblem(null)
      },
      (error: unknown) => mine === round.current && setPagesProblem(recoveryProblem(error)),
    )
  }, [client, orgId, projectId, runId, isPart])
  const readAgain = useCallback(() => {
    void store.read()
    readPages()
  }, [store, readPages])
  useEffect(() => {
    readAgain()
    return () => {
      round.current += 1
    }
  }, [readAgain])
  useProjectEvents(orgId, projectId, readAgain)
  usePeriodicRefresh(() => void store.read(), isMoving(view) ? MOVING_REFRESH_MS : RESTING_REFRESH_MS)

  const [said, setSaid] = useState('')
  // the same sentence twice is said again: a screen reader passes over a text that did not change
  const onSaid = useCallback((words: string) => setSaid((was) => (was === words ? `${words}\u00a0` : words)), [])
  const [asking, setAsking] = useState<ReadonlySet<string>>(new Set())
  const [problems, setProblems] = useState<ReadonlyMap<string, RecoveryProblem>>(new Map())
  const unnamed = t('specs.members.unnamed')
  const onAsk = useCallback(
    async (line: RecoveryReportLine) => {
      const person = line.mayKnow
      if (!person) return
      setAsking((now) => new Set(now).add(line.id))
      setProblems((now) => new Map([...now].filter(([id]) => id !== line.id)))
      try {
        await store.ask({ asks: [{ line: line.id, seen: line.seen, personId: person.id }] }, createIdempotencyKey())
        onSaid(t(`${K}.said.asked`, { name: person.name ?? unnamed }))
      } catch (error) {
        const found = reportProblem(error)
        setProblems((now) => new Map(now).set(line.id, found))
        if (found.stale) void store.read()
      } finally {
        setAsking((now) => new Set([...now].filter((id) => id !== line.id)))
      }
    },
    [store, onSaid, t, unnamed],
  )
  const sheet = useSheet()
  const filesOn = useFlag(DOCUMENT_FILES_FLAG, orgId)

  // while the run works its own page has the lines that wait for people (WritingBoard)
  if (report?.state === 'running' || (!report && problem?.key === `${K}.refused.notReady`)) return <NoReport place={place} runId={runId} isPart={isPart} />
  if (!report) {
    return problem ? <SpecsProblemNotice problem={problem} onRetry={readAgain} /> : <SkeletonRows rows={8} label={t(`${K}.loading`)} />
  }
  const say = sayOf((key, values) => t(key, values))
  const clean = pages?.mayTake ? groupsOf(pages.items).clean.length : 0
  const readHref = takeOverPath(org.slug, project.key, { run: runId })
  const ended = report.endedAt ? t(`${K}.runEnded`, { date: formatDateTime(report.endedAt) }) : t(`${K}.runWaits`)
  const shown = sheet?.kind === LINE_SHEET ? sheet : null
  const written = report.written.features + report.written.designs + report.written.gone
  return (
    <div className="@container flex min-w-0 flex-col gap-4" data-run-report={report.runId} data-report-early={report.early ?? undefined}>
      <header className="flex min-w-0 flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="flex min-w-0 flex-1 basis-96 flex-col gap-1">
          <h2 tabIndex={-1} className="text-2xl font-semibold tracking-tight text-balance outline-none wrap-anywhere" data-report-title="">{headline(report, (key, values) => t(key, values))}</h2>
          <p className="text-label-sm text-foreground/70 wrap-anywhere" data-report-head="">{reportHead({ ...report, early: null }, say).join(' ')}</p>
          <p className="text-label-sm text-foreground/70 wrap-anywhere" data-report-of="">
            {report.isPart ? ended : <ShellLink href={recoveryPath(org.slug, project.key, runId)} className={SPECS_LINK}>{ended}</ShellLink>}
            {report.before && <> <span data-report-fresh={report.before.fresh}>{report.before.fresh === 0 ? t(`${K}.before.none`, { date: formatDateTime(report.before.endedAt) }) : t(`${K}.before.fresh`, { count: report.before.fresh, formatted: formatNumber(report.before.fresh), date: formatDateTime(report.before.endedAt) })}</span> <ShellLink href={runReportPath(org.slug, project.key, report.before.runId)} className={SPECS_LINK}>{t(`${K}.before.open`)}</ShellLink></>}
          </p>
          {report.isPart && <p className="text-label-sm wrap-anywhere" data-report-part="">{t(`${K}.part`)}</p>}
        </div>
        {!report.isPart && <div className="flex min-w-0 flex-wrap items-center gap-2 pointer-coarse:[&>*]:min-h-11" data-print-hide="">
          {filesOn && <SecondaryButton className="gap-2" aria-haspopup="dialog" onClick={() => openFileDialog(orgId, { of: 'report', projectId, runId })} data-report-file=""><Download aria-hidden="true" className="size-4 shrink-0" />{t(`${K}.act.file`)}</SecondaryButton>}
          {written > 0 && <ShellLink href={readHref} className={SECONDARY_BUTTON_CLASS} data-report-read="">{t(`${K}.act.read`)}</ShellLink>}
          {clean > 0 && <ShellLink href={`${readHref}#take-over-clean`} className={`${PRIMARY_BUTTON_CLASS} gap-2`} data-report-accept={clean}><Check aria-hidden="true" className="size-4 shrink-0" />{t(`${K}.act.accept`, { count: clean, formatted: formatNumber(clean) })}</ShellLink>}
        </div>}
      </header>
      <p role="status" className="rounded-md border border-border bg-accent-tint px-3 py-2 text-label-sm wrap-anywhere empty:sr-only" data-report-status="">{said}</p>
      {problem && <SpecsProblemNotice problem={problem} onRetry={readAgain} />}
      {report.early && <WhatIsMissing report={report} place={place} />}
      <div className="grid min-w-0 items-start gap-4 @4xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <ReportLines report={report} place={place} asking={asking} problems={problems} onAsk={(line) => void onAsk(line)} orderState={<OrderState report={report} store={store} />} />
        <div className="flex min-w-0 flex-col gap-4">
          <WhatWasWritten report={report} place={place} />
          {!report.early && <WhatIsMissing report={report} place={place} />}
          <WhatWasLeftOut report={report} place={place} />
          {!report.isPart && <WhatComesNext {...{ report, org, project, client, store, pages, pagesProblem, readPages, onSaid }} />}
        </div>
      </div>
      {others.length > 0 && (
        <nav aria-label={t(`${K}.others`)} className="flex min-w-0 flex-wrap gap-x-4 gap-y-1 text-label-sm" data-report-others={others.length}>
          <span className="text-foreground/70">{t(`${K}.others`)}</span>
          {others.map((r) => <ShellLink key={r.runId} href={runReportPath(org.slug, project.key, r.runId)} className={SPECS_LINK}>{formatDateTime(r.endedAt ?? r.createdAt)}</ShellLink>)}
        </nav>
      )}
      {shown && <LineSheet sheet={shown} line={lineOf(report, shown.id)} {...{ report, place, org, projectId, client, store, onSaid }} isQueued={view.queued.has(shown.id)} notChanged={view.notChanged.get(shown.id) ?? null} />}
    </div>
  )
}

/** Whether the agent gave the lines their order, and the button for one that did not work. */
function OrderState({ report, store }: { report: RecoveryReport; store: RunReportStore }) {
  const { t } = useTranslation()
  const send = useSendOf(reportProblem, () => void store.read())
  const { state } = report.order
  const waits = report.counts.differs.open + report.counts.nobody.open
  if (waits < 2 || (state === 'weighed' && !send.problem)) return null
  return (
    <div className="flex min-w-0 flex-col gap-2 text-label-sm text-foreground/70" data-print-hide="" data-report-order={state}>
      <p>{t(`${K}.order.${state}`)}{state !== 'working' && report.allowed.includes('order') && <> <button type="button" disabled={send.busy} className={`${SPECS_LINK_ACTION} text-foreground`} onClick={() => void send.send(async () => void (await store.weigh(createIdempotencyKey())))} data-report-weigh="">{t(`${K}.order.weigh`)}</button></>}</p>
      <SpecsProblemNotice problem={send.problem} />
    </div>
  )
}

function NoReport({ place, runId, isPart }: { place: { orgSlug: string; projectKey: string }; runId: string | null; isPart: boolean }) {
  const { t } = useTranslation()
  return (
    <ProjectEmpty icon={FileText} data-run-report-none="">
      <p className="max-w-xl text-label-sm text-muted-foreground">{t(runId ? `${K}.refused.notReady` : `${K}.none`)}</p>
      {!isPart && <ShellLink href={recoveryPath(place.orgSlug, place.projectKey, runId ?? undefined)} className={`${SPECS_LINK} text-label-sm text-accent`}>{t(runId ? `${K}.toRun` : `${K}.toRuns`)}</ShellLink>}
    </ProjectEmpty>
  )
}

/** The page below its frame. */
export function RunReportHere(props: PageProps) {
  const { t } = useTranslation()
  const search = useShellSearch()
  const asked = useMemo(() => readRecoveryQuery(search).run, [search])
  const { runs, problem, again } = useRuns(props)
  const runId = asked ?? runs?.[0]?.runId ?? null
  // the address names the run already: its report does not wait for the list of the others
  if (!runId) return problem ? <SpecsProblemNotice problem={problem} onRetry={again} /> : runs ? <NoReport place={{ orgSlug: props.org.slug, projectKey: props.project.key }} runId={null} isPart={seesLess(props.project)} /> : <SkeletonRows rows={8} label={t(`${K}.loading`)} />
  return <Report key={runId} {...props} runId={runId} others={(runs ?? []).filter((r) => r.runId !== runId)} />
}

function RunReport(props: PageProps) {
  const { t } = useTranslation()
  const isOn = useFlagOffByDefault('specs.full_depth', props.org.orgId)
  return (
    <ProjectFrame orgSlug={props.org.slug} project={props.project} current="specs" title={t(`${K}.pageTitle`)} agentWaits>
      {isOn === 'wait' ? <SkeletonRows rows={8} label={t(`${K}.loading`)} /> : isOn === 'off' ? <ProjectEmpty icon={FileText} data-run-report-off=""><p className="text-label-sm text-muted-foreground">{t(`${K}.off`)}</p></ProjectEmpty> : <RunReportHere {...props} />}
    </ProjectFrame>
  )
}

export default function RunReportPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <RunReport key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}
