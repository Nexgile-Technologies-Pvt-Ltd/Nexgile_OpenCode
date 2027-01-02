/**
 * The Analyze tab of the side panel on a spec's requirements and bugfix documents (SAG-08 step 6): **Analyze
 * requirements** for people who may suggest, the status of the document's newest analysis as a polite live region,
 * and its findings grouped as the desktop's analysis groups them (inconsistencies, ambiguities, missing edge cases,
 * then structure and EARS form). The checks' findings come with the route's answer, before the agent runs; the
 * agent's follow when its turn ends. Each finding's place is a button that selects its block in the editor (keyboard
 * too); an agent finding whose rewrite became a suggestion has Show suggestion, and one without says "No fix proposed".
 *
 * Nothing here changes the document: a rewrite is an SPC-04 suggestion a person accepts or rejects.
 */
import { useEffect, useId, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import type { AgentJob, PlatformClient } from '@nexgile/platform-client'
import { serializeSpecDocWithLines } from '@nexgile/spec-editor/codec'
import { findingWords, type FindingWords } from '@nexgile/spec-editor/finding-words'
import type { SpecCheckFinding } from '@nexgile/spec-model/checks'
import { formatNumber } from '../../format'
import { Notice, PrimaryButton } from '../../pages/page-parts'
import { JobInLine, waitingJob } from '../../cloud/line/JobInLine'
import { placeFindings } from '../checks/placement'
import { revealRange } from '../editor/reveal'
import { showSpecSidePanel, type SpecDocumentContext } from '../editor/registries'
import { showSuggestion } from '../suggestions/SuggestionsPanel'
import { analyzeActionShown, analyzeSummary, findingGroups, findingLine, GROUP_KEYS, hasPlace, isAnalyzeReport, SEVERITY_KEYS, wordsSince, type ShownFinding } from './checks-model'
import { JobTrouble } from './JobTrouble'
import { isActive, jobErrorKey, STATUS_KEYS, type AgentProblem } from './model'
import { agentJobStoreFor, type AgentJobStore } from './store'
import { useJobEvents } from './useJobEvents'

export const ANALYZE_KINDS = ['analyze_requirements'] as const

export interface AnalyzePanelViewProps {
  /** The document's newest analysis; undefined while it is read. */
  job: AgentJob | null | undefined
  canStart: boolean
  busy: boolean
  problem: AgentProblem | null
  /** The words of the document as it is now; null while they are read, or when there is no text to read. */
  now?: FindingWords | null
  onStart(): void
  onGo(finding: ShownFinding): void
  onShowSuggestion(suggestionId: string): void
}

type T = (key: string, values?: Record<string, unknown>) => string

/** The polite status line: none yet, the agent at work, done with its numbers, or why its pass failed. */
export function analyzeStatusLine(job: AgentJob | null | undefined, t: T): string {
  if (job === undefined) return t('specs.agent.analyze.loading')
  if (job === null) return t('specs.agent.analyze.none')
  if (isActive(job)) return t('specs.agent.analyze.running', { status: t(STATUS_KEYS[job.status]) })
  const error = jobErrorKey(job)
  if (error) return t('specs.agent.analyze.agentFailed', { reason: t(error) })
  const report = isAnalyzeReport(job.result) ? job.result : null
  if (!report) return t('specs.agent.analyze.cleared')
  const s = analyzeSummary(report)
  return t('specs.agent.analyze.done', { checks: s.checks, agent: s.agent ?? 0, fixed: s.fixed })
}

export function AnalyzePanelView(p: AnalyzePanelViewProps) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const job = p.job
  const report = job && isAnalyzeReport(job.result) ? job.result : null
  const groups = report ? findingGroups(report) : []
  const summary = report ? analyzeSummary(report) : null
  const old = groups.reduce((n, g) => n + g.findings.filter((f) => wordsSince(f, p.now ?? null) !== null).length, 0)
  return (
    <section className="flex flex-col gap-2" aria-labelledby={`${id}-heading`} aria-busy={p.busy || job === undefined} data-analyze-panel="">
      <h2 id={`${id}-heading`} className="text-label-lg font-semibold">
        {t('specs.agent.analyze.heading')}
      </h2>
      <p className="text-label-sm text-foreground/70">{t('specs.agent.analyze.intro')}</p>
      {p.canStart && (
        <div>
          <PrimaryButton onClick={p.onStart} disabled={p.busy || isActive(job ?? null)} data-analyze-start="">
            {t('specs.agent.analyze.run')}
          </PrimaryButton>
        </div>
      )}
      <p role="status" aria-live="polite" className="text-label-sm" data-analyze-status={job === undefined ? 'loading' : (job?.status ?? 'none')}>
        {analyzeStatusLine(job, t)}
      </p>
      {job && <JobInLine projectId={job.projectId} jobId={waitingJob(job)} />}
      {job?.status === 'failed' && <JobTrouble projectId={job.projectId} errorCode={job.errorCode} at={job.createdAt} />}
      {p.problem && (
        <div data-analyze-problem={p.problem.key}>
          <Notice>{t(p.problem.key, p.problem.values)}</Notice>
        </div>
      )}
      {summary && (
        <p className="text-label-sm text-foreground/70" data-analyze-summary="">
          {t('specs.agent.analyze.summary', { requirements: summary.requirements, criteria: summary.criteria })}
        </p>
      )}
      {old > 0 && (
        <p className="text-label-sm" data-analyze-old={old}>
          {t('specs.agent.analyze.old', { count: old, number: formatNumber(old, { locale: i18n.language }) })}
        </p>
      )}
      {report && groups.length === 0 && (
        <p className="text-label-sm" data-analyze-empty="">
          {t('specs.agent.analyze.noFindings')}
        </p>
      )}
      {groups.map((group) => (
        <section key={group.group} aria-labelledby={`${id}-${group.group}`} data-analyze-group={group.group}>
          <h3 id={`${id}-${group.group}`} className="mb-1 text-label-sm font-medium">
            {t(GROUP_KEYS[group.group])} <span className="text-foreground/70">({formatNumber(group.findings.length)})</span>
          </h3>
          <ul className="flex flex-col gap-1.5">
            {group.findings.map((finding) => (
              <FindingRow key={finding.key} finding={finding} p={p} />
            ))}
          </ul>
        </section>
      ))}
      {summary && summary.truncated > 0 && (
        <p className="text-label-sm text-foreground/70" data-analyze-truncated={summary.truncated}>
          {t('specs.agent.analyze.truncated', { count: summary.truncated, number: formatNumber(summary.truncated, { locale: i18n.language }) })}
        </p>
      )}
    </section>
  )
}

function FindingRow({ finding, p }: { finding: ShownFinding; p: AnalyzePanelViewProps }) {
  const { t } = useTranslation()
  const id = useId()
  const place = finding.criterionId
    ? t('specs.agent.analyze.goCriterion', { id: finding.criterionId })
    : finding.requirementId
      ? t('specs.agent.analyze.goRequirement', { id: finding.requirementId })
      : finding.line !== undefined
        ? t('specs.agent.analyze.goLine', { line: finding.line + 1 })
        : null
  const since = wordsSince(finding, p.now ?? null)
  return (
    <li className="flex flex-col gap-0.5 rounded-md px-1 py-0.5 text-label-sm" data-finding={finding.key} data-finding-from={finding.from} data-finding-severity={finding.severity}>
      <div className="flex flex-wrap items-baseline gap-1.5">
        <span className={`spec-check-badge spec-check-badge-${finding.severity}`}>{t(SEVERITY_KEYS[finding.severity] ?? SEVERITY_KEYS.info!)}</span>
        <span className="text-foreground/70">{t(finding.from === 'agent' ? 'specs.agent.analyze.fromAgent' : 'specs.agent.analyze.fromChecks')}</span>
        {place && hasPlace(finding) && since !== 'gone' && (
          <button type="button" className="rounded underline underline-offset-2 hover:bg-foreground/[0.06]" aria-describedby={`${id}-message`} onClick={() => p.onGo(finding)} data-finding-go="">
            {place}
          </button>
        )}
      </div>
      <p id={`${id}-message`} className="whitespace-pre-wrap break-words">{finding.message}</p>
      {since && (
        <p className="text-foreground/70" data-finding-since={since}>
          {t(since === 'gone' ? 'specs.agent.analyze.wordsGone' : 'specs.agent.analyze.wordsChanged')}
        </p>
      )}
      {finding.hint && <p className="text-foreground/70">{finding.hint}</p>}
      {finding.suggestionId && (
        <div className="flex flex-wrap items-baseline gap-1.5">
          <span className="text-foreground/70">{t('specs.agent.analyze.fixProposed')}</span>
          <button type="button" className="rounded underline underline-offset-2 hover:bg-foreground/[0.06]" aria-describedby={`${id}-message`} onClick={() => p.onShowSuggestion(finding.suggestionId!)} data-finding-suggestion={finding.suggestionId}>
            {t('specs.agent.analyze.showSuggestion')}
          </button>
        </div>
      )}
      {finding.noFix && (
        <p className="text-foreground/70" data-finding-no-fix="">
          {t('specs.agent.analyze.noFix')}
        </p>
      )}
    </li>
  )
}

/** Selects a finding's block in the editor (the document as it is now) and moves the focus there. */
export function revealFinding(editor: SpecDocumentContext['editor'], finding: ShownFinding, kind: SpecDocumentContext['kind']): boolean {
  if (!editor || editor.isDestroyed) return false
  const state = editor.state
  const serialized = serializeSpecDocWithLines(state.doc)
  const line = findingLine(finding, serialized.markdown)
  if (line === null) return false
  const probe = { code: 'ANALYZE', source: 'analysis', severity: finding.severity, file: kind, line: line + 1, message: finding.message } as SpecCheckFinding
  const placed = placeFindings([probe], { doc: state.doc, ...serialized })[0]
  if (!placed || placed.from === null || placed.to === null) return false
  revealRange(editor, { from: placed.from, to: placed.to })
  return true
}

export interface AnalyzePanelDeps {
  client: Pick<PlatformClient, 'call'>
  /** Tests: the store. */
  store?: AgentJobStore
}

/** The store of the document's analyses (shared with the toolbar button). */
export function analyzeStoreFor(client: Pick<PlatformClient, 'call'>, ctx: Pick<SpecDocumentContext, 'orgId' | 'projectId' | 'documentId'>): AgentJobStore {
  return agentJobStoreFor(client, ctx, ANALYZE_KINDS)
}

/** Starts an analysis of the open document's spec (the toolbar button and the tab's own button). */
export function startAnalysis(store: AgentJobStore, ctx: Pick<SpecDocumentContext, 'specId'>): void {
  if (!ctx.specId) return
  void store.start({ kind: 'analyze_requirements', specId: ctx.specId })
}

/** How long after the last change of the text the findings are compared with it again. */
const COMPARED_AFTER_MS = 600

/** The words of the open document as it is now, read again a moment after each change; null while `isWanted` is false. */
function useWordsNow(editor: SpecDocumentContext['editor'], isWanted: boolean): FindingWords | null {
  const [now, setNow] = useState<FindingWords | null>(null)
  useEffect(() => {
    if (!editor || !isWanted) return setNow(null)
    let timer: ReturnType<typeof setTimeout> | undefined
    const read = () => {
      if (!editor.isDestroyed) setNow(findingWords(serializeSpecDocWithLines(editor.state.doc).markdown))
    }
    const later = ({ transaction }: { transaction: { docChanged: boolean } }) => {
      if (!transaction.docChanged) return
      clearTimeout(timer)
      timer = setTimeout(read, COMPARED_AFTER_MS)
    }
    read()
    editor.on('update', later)
    return () => {
      clearTimeout(timer)
      editor.off('update', later)
    }
  }, [editor, isWanted])
  return now
}

export function AnalyzePanel({ ctx, deps }: { ctx: SpecDocumentContext; deps: AnalyzePanelDeps }) {
  const store = deps.store ?? analyzeStoreFor(deps.client, ctx)
  const snap = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot)
  // a store made before the page (another tab's job) is read again when the tab opens
  useEffect(() => {
    if (snap.job !== undefined) void store.load()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the tab opens
  }, [store])
  useJobEvents(ctx, store)
  const report = isAnalyzeReport(snap.job?.result) ? snap.job.result : null
  const now = useWordsNow(ctx.editor, !!report && [...report.deterministic.findings, ...(report.agent?.findings ?? [])].some((f) => f.words))
  return (
    <AnalyzePanelView
      now={now}
      job={snap.job}
      canStart={analyzeActionShown(ctx)}
      busy={snap.busy}
      problem={snap.problem}
      onStart={() => startAnalysis(store, ctx)}
      onGo={(finding) => void revealFinding(ctx.editor, finding, ctx.kind)}
      onShowSuggestion={(suggestionId) => {
        if (!showSuggestion(ctx.editor, suggestionId)) showSpecSidePanel('suggestions')
      }}
    />
  )
}
