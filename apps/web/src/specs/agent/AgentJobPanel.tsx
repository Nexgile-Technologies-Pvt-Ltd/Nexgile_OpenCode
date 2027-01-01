/**
 * The Agent tab of the spec page's side panel (SAG-01 step 8): the document's newest agent job with its status (an
 * `aria-live="polite"` line), who started it, the time it has run, the model, its cost once final, the words of an
 * error, and Cancel for the person who asked or an Admin; the instruction box of Refine with agent and Ask agent;
 * and the run's suggestions under "Agent run by <name>, <model>" with Accept all from this run and Reject all from
 * this run (SPC-04's bulk decision with the ids of the run's pending suggestions, after a confirmation).
 *
 * GRN-6.2: Draft with agent opens the same box (its words say Draft), and the box of Draft and Refine has "Use these
 * sources" (SourcesPicker.tsx) while `specs.agent_job_sources` is on. A finished draft or refine that had to guess
 * says how many guesses it left as comments next to its suggestions ("Draft: Done, 3 suggestions, 2 guesses"), with
 * a button that opens the Comments tab. DPH-4: one in full depth says how many questions it left at their requirements,
 * and which requirements of its plan the text does not have.
 *
 * TIM-2: with `specs.full_depth` the box has the choice between Recommended, Strong and Quick (`ModelWordPicker`), and the name of the model stands
 * under Details of the job and nowhere else.
 *
 * Nothing here changes the document: the agent's answer becomes SPC-04 suggestions, which reach the editor through
 * SPC-02's sync, and a person accepts or rejects them.
 */
import { LoadingStatus } from '../../shell/LoadingState'
import { formatNumber } from '../../format'
import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { AGENT_JOB_LIMITS, type AgentJob, DraftJobReport, type DecideSuggestionsResult, type ModelWord, type PlatformClient } from '@nexgile/platform-client'
import { DangerButton, Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useJobInLine, waitingJob } from '../../cloud/line/JobInLine'
import type { LineOfWork } from '../../cloud/line/WorkInLine'
import { useSession } from '../../shell/session'
import type { SpecDocumentContext } from '../editor/registries'
import { WriteRequestLink } from '../change-requests/WriteRequestLink'
import { useDecideRight } from '../suggestions/decide'
import { decisionErrorKey } from '../suggestions/errors'
import { bulkOutcome, shortText } from '../suggestions/panel-model'
import { suggestionRecordsFor, type SuggestionRecords } from '../suggestions/records'
import { agentActionsShown, canCancel, costWords, durationWords, elapsedSeconds, isActive, jobErrorKey, KIND_KEYS, namedSourceProblem, NOT_READY_PROBLEMS, STATUS_KEYS, suggestionsOfRun, targetBody, type AgentProblem } from './model'
import { AgentSetupCard } from './AgentSetupCard'
import { JobTrouble } from './JobTrouble'
import { OrConnectAi } from './missing-ai'
import { needsSetup, readinessStoreFor, useAgentReadiness, useBecameReady, useSetupInChat } from './readiness'
import { agentJobStoreFor, type AgentJobStore, type Composing } from './store'
import { useJobEvents } from './useJobEvents'
import { useOptionalCurrentOrg } from '../../shell/OrgRoute'
import { useFlag, useSetFlag } from '../../shell/flags'
import { mayChooseModel } from '../model-words/model-words'
import { ModelWordPicker } from '../model-words/ModelWordPicker'
import { useModelWords } from '../model-words/use-model-words'
import { ModelDetails } from './chat/ModelDetails'
import { showSpecSidePanel } from '../editor/registries'
import { shownText } from '../editor/shown-text'
import { COMMENTS_PANEL_ID } from '../comments/attach'
import { HeldTexts } from '../restricted/HeldTexts'
import { SourcesPicker } from './SourcesPicker'
import { sourcesBody, toggleSource, type PickableSource } from './sources'
import { serverNow } from '../../server-clock'

export type RunDecision = 'accept' | 'reject'

export interface AgentJobPanelViewProps {
  status: 'loading' | 'ready'
  job: AgentJob | null
  now: number
  locale: string
  composing: Composing | null
  instruction: string
  busy: boolean
  problem: AgentProblem | null
  /** The person asked for the job shown. To the others a job whose text waits for that person looks like one without a change (TRC-9). */
  asked: boolean
  /** The person may cancel the job shown (they asked for it, or they are an Admin). */
  canCancel: boolean
  /** The person may start a job here (Draft and Refine with agent show in the toolbar). */
  canStart: boolean
  /** The person may accept and reject suggestions. */
  canDecide: boolean
  /** The pending suggestions of the job shown. */
  runPending: number
  confirming: RunDecision | null
  /** What the last decision on the run did, or why it failed (i18n keys). */
  outcome: ReadonlyArray<{ key: string; values: Record<string, unknown> }>
  decideError: string | null
  /** The way on after it, when there is one (SCP-3's form of a change request). */
  decideErrorAction?: ReactNode
  onInstruction(text: string): void
  onSubmit(): void
  onCloseComposer(): void
  onCancel(): void
  onConfirm(decision: RunDecision | null): void
  onDecideRun(decision: RunDecision): void
  /**
   * ACC-2: the setup card, when the project's agent has no AI connection it can use. It shows instead of the
   * instruction box, and a refusal that says the same is not shown twice.
   */
  setup?: ReactNode
  /** ACC-2: the card went away on this page: "The agent is ready." */
  setupDone?: boolean
  /** GRN-6.2: "Use these sources" in the box of Draft and Refine (absent while `specs.agent_job_sources` is off). */
  sources?: ReactNode
  /** TIM-2: how strong the model shall be, in the box; absent while there is nothing to choose. */
  strength?: ReactNode
  /** TIM-2: the model's name stands under Details. */
  hasDetails?: boolean
  /** GRN-6.2: opens the Comments tab, where the guesses of the job shown are. */
  onOpenComments?(): void
  /** TIM-4: the job waits in line for a free workspace: its card, in the place of the words for a queued job and of Cancel. */
  waits?: LineOfWork
  /** The heading takes the focus when the instruction box closes. */
  /** TRC-9: the job's text from restricted sources that waits for the person, or what became of it. */
  held?: React.ReactNode
  headingRef?: React.Ref<HTMLHeadingElement>
  instructionRef?: React.Ref<HTMLTextAreaElement>
}

function JobFacts({ job, now, locale, hasDetails }: { job: AgentJob; now: number; locale: string; hasDetails: boolean }) {
  const { t } = useTranslation()
  const final = !isActive(job)
  // it did its work, and nobody says what that cost: a model without a price
  const isUnknown = job.status === 'succeeded' && job.costUsd === 0
  const seconds = elapsedSeconds(job, now)
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 text-label-sm" data-agent-facts="">
      <dt className="text-foreground/70">{t('specs.agent.panel.startedBy')}</dt>
      <dd className="min-w-0 truncate" data-agent-requester="">{job.requestedByName ?? t('specs.suggestions.source.someone')}</dd>
      <dt className="text-foreground/70">{t(final ? 'specs.agent.panel.took' : job.startedAt ? 'specs.agent.panel.elapsed' : 'specs.agent.panel.waiting')}</dt>
      <dd data-agent-elapsed={seconds}>{durationWords(seconds, t)}</dd>
      {job.model && !hasDetails && (
        <>
          <dt className="text-foreground/70">{t('specs.agent.panel.model')}</dt>
          <dd className="min-w-0 truncate" data-agent-model="">{job.model}</dd>
        </>
      )}
      {final && job.costUsd !== null && (job.costUsd > 0 || isUnknown) && (
        <>
          <dt className="text-foreground/70">{t('specs.agent.panel.cost')}</dt>
          <dd data-agent-cost={isUnknown ? 'unknown' : job.costUsd}>{isUnknown ? t('specs.agent.price.notKnown') : costWords(job.costUsd, locale)}</dd>
        </>
      )}
    </dl>
  )
}

/** "Draft: Running", "Refine: Done, 3 suggestions", and with GRN-6.2's guesses "Draft: Done, 3 suggestions, 2 guesses". */
export function statusLine(job: AgentJob, t: (key: string, values?: Record<string, unknown>) => string): string {
  const kind = t(KIND_KEYS[job.kind] ?? 'specs.agent.panel.kindOther')
  const status = t(STATUS_KEYS[job.status])
  if (job.textWaits) return t('specs.restricted.jobWaits', { kind })
  if (job.status === 'succeeded' && job.guessCount > 0)
    return t('specs.agent.panel.statusDoneGuesses', {
      kind,
      status,
      suggestions: t('specs.agent.panel.suggestionCount', { count: job.suggestionCount }),
      guesses: t('specs.agent.panel.guessCount', { count: job.guessCount }),
    })
  if (job.status === 'succeeded') return t('specs.agent.panel.statusDone', { kind, status, count: job.suggestionCount })
  return t('specs.agent.panel.statusLine', { kind, status })
}

/** DPH-4: what a page in full depth left to people: the questions that nobody answered, and the requirements of its plan that it does not have. */
function LeftToPeople({ report, onOpenComments }: { report: DraftJobReport; onOpenComments: (() => void) | undefined }) {
  const { t } = useTranslation()
  return (
    <>
      {report.questions > 0 && (
        <div className="flex flex-col items-start gap-1" data-agent-questions={report.questions}>
          <p className="text-label-sm text-foreground/80">{t('specs.agent.panel.questions', { count: report.questions })}</p>
          {onOpenComments && (
            <SecondaryButton className="h-7 px-2 text-label-sm" onClick={onOpenComments} data-agent-open-questions="">
              {t('specs.agent.panel.openComments')}
            </SecondaryButton>
          )}
        </div>
      )}
      {report.missing.length > 0 && (
        <div className="flex flex-col gap-0.5" data-agent-missing={report.missing.length}>
          <p className="text-label-sm text-foreground/80">{t('specs.agent.panel.missing', { count: report.missing.length })}</p>
          <ul className="list-disc pl-4 text-label-sm">
            {report.missing.map((title) => <li key={title} className="break-words">{title}</li>)}
          </ul>
        </div>
      )}
    </>
  )
}

/** The words of the box: Draft's, or Refine's (Ask agent's names the passage). */
function composerKeys(composing: Composing): { label: string; hint: string; submit: string } {
  if (composing.kind === 'draft') return { label: 'specs.agent.instruction.labelDraft', hint: 'specs.agent.instruction.hintDraft', submit: 'specs.agent.instruction.submitDraft' }
  return { label: composing.selection ? 'specs.agent.instruction.labelSelection' : 'specs.agent.instruction.label', hint: 'specs.agent.instruction.hint', submit: 'specs.agent.instruction.submit' }
}

export function AgentJobPanelView(props: AgentJobPanelViewProps) {
  const { t } = useTranslation()
  const { job, composing } = props
  const errorKey = job ? jobErrorKey(job) : null
  const left = job?.status === 'succeeded' ? DraftJobReport.safeParse(job.result).data : undefined
  const tooLong = props.instruction.length > AGENT_JOB_LIMITS.instructionChars
  const words = composing ? composerKeys(composing) : null
  const composerOpen = composing !== null && !props.setup
  const problem = props.problem !== null && !(props.setup && NOT_READY_PROBLEMS.has(props.problem.key)) && (
    <div data-agent-problem={props.problem.key}>
      <OrConnectAi problem={props.problem}><Notice>{t(props.problem.key, props.problem.values)}</Notice></OrConnectAi>
    </div>
  )
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!tooLong && !props.busy) props.onSubmit()
  }
  return (
    <section className="flex flex-col gap-2" aria-labelledby="spec-agent-heading" aria-busy={props.busy || props.status === 'loading'} data-agent-panel="">
      <h2 id="spec-agent-heading" ref={props.headingRef} tabIndex={-1} className="text-label-lg font-semibold outline-none">
        {t('specs.agent.panel.heading')}
      </h2>
      {props.setup}
      {props.setupDone && !props.setup && (
        <div data-agent-setup-done="">
          <Notice tone="info">{t('specs.agent.setup.ready')}</Notice>
        </div>
      )}
      {!composerOpen && problem}
      {composerOpen && (
        <form className="flex min-w-0 flex-col gap-1.5 rounded-md border border-border p-2" onSubmit={submit} aria-labelledby="spec-agent-instruction-label" data-agent-instruction={composing.kind ?? 'refine'}>
          <label id="spec-agent-instruction-label" htmlFor="spec-agent-instruction" className="text-label-sm font-medium">
            {t(words!.label)}
          </label>
          {composing.selection && (
            <blockquote className="border-l-2 border-border pl-2 text-label-sm text-foreground/80" data-agent-selection="">
              {shortText(shownText(composing.selection.exact, t))}
            </blockquote>
          )}
          <textarea
            id="spec-agent-instruction"
            ref={props.instructionRef}
            rows={4}
            value={props.instruction}
            onChange={(e) => props.onInstruction(e.target.value)}
            aria-describedby={tooLong ? 'spec-agent-instruction-hint spec-agent-instruction-error' : 'spec-agent-instruction-hint'}
            aria-invalid={tooLong ? true : undefined}
            className={`min-h-20 rounded-md border bg-background px-2 py-1.5 text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent ${tooLong ? 'border-destructive' : 'border-border'}`}
          />
          <p id="spec-agent-instruction-hint" className="text-label-sm text-foreground/70">
            {t(words!.hint)}
          </p>
          {tooLong && (
            <p id="spec-agent-instruction-error" className="text-label-sm text-destructive" data-agent-instruction-error="">
              {t('specs.agent.instruction.tooLong', { max: formatNumber(AGENT_JOB_LIMITS.instructionChars, { locale: props.locale }), count: formatNumber(props.instruction.length, { locale: props.locale }) })}
            </p>
          )}
          {props.sources}
          {props.strength}
          {/* Beside the button that was pressed: above a box as tall as the window nobody sees it. */}
          {problem}
          <div className="flex flex-wrap gap-1.5">
            <PrimaryButton type="submit" className="h-7 px-2 text-label-sm" disabled={props.busy || tooLong} data-agent-submit="">
              {t(words!.submit)}
            </PrimaryButton>
            <SecondaryButton className="h-7 px-2 text-label-sm" onClick={props.onCloseComposer} data-agent-instruction-cancel="">
              {t('specs.agent.instruction.cancel')}
            </SecondaryButton>
          </div>
        </form>
      )}
      {props.status === 'loading' && <LoadingStatus>{t('specs.agent.panel.loading')}</LoadingStatus>}
      {props.status === 'ready' && job === null && composing === null && (
        <p className="text-label-sm text-foreground/70" data-agent-empty="">
          {t(props.canStart ? 'specs.agent.panel.empty' : 'specs.agent.panel.emptyReader')}
        </p>
      )}
      {job !== null && (
        <div className="flex flex-col gap-1.5 rounded-md border border-border p-2" data-agent-job={job.id} data-agent-job-status={job.status}>
          <p className="text-label-sm font-medium" role="status" aria-live="polite" data-agent-status="">
            {statusLine(job, t)}
          </p>
          {isActive(job) && (props.waits?.card ?? <p className="text-label-sm text-foreground/80" data-agent-wait="">{t(job.startedAt ? 'specs.agent.panel.runningHint' : 'specs.agent.panel.queuedHint')}</p>)}
          <JobFacts job={job} now={props.now} locale={props.locale} hasDetails={props.hasDetails === true} />
          {props.hasDetails && <ModelDetails of={job.id} model={job.model} by={job.answerModel} />}
          {errorKey && (
            <p className="text-label-sm text-destructive" data-agent-error={job.errorCode ?? ''}>
              {t(errorKey)}
            </p>
          )}
          {errorKey && <JobTrouble projectId={job.projectId} errorCode={job.errorCode} at={job.createdAt} hasCard={props.canStart} />}
          {job.status === 'succeeded' && !props.held && job.suggestionCount === 0 && job.skippedCount === 0 && <p className="text-label-sm text-foreground/80" data-agent-no-change="">{t(props.asked ? 'specs.agent.panel.noChange' : 'specs.agent.panel.noSuggestions')}</p>}
          {job.status === 'succeeded' && job.guessCount > 0 && (
            <div className="flex flex-col items-start gap-1" data-agent-guesses={job.guessCount}>
              <p className="text-label-sm text-foreground/80">{t('specs.agent.panel.guesses', { count: job.guessCount })}</p>
              {props.onOpenComments && (
                <SecondaryButton className="h-7 px-2 text-label-sm" onClick={props.onOpenComments} data-agent-open-comments="">
                  {t('specs.agent.panel.openComments')}
                </SecondaryButton>
              )}
            </div>
          )}
          {left && <LeftToPeople report={left} onOpenComments={props.onOpenComments} />}
          {job.skippedCount > 0 && (
            <p className="text-label-sm text-foreground/80" data-agent-skipped={job.skippedCount}>
              {t('specs.agent.panel.skipped', { count: job.skippedCount })}
            </p>
          )}
          {props.canCancel && !props.waits?.card && (
            <div>
              <DangerButton className="h-7 px-2 text-label-sm" disabled={props.busy} onClick={props.onCancel} data-agent-cancel="">
                {t('specs.agent.panel.cancel')}
              </DangerButton>
            </div>
          )}
        </div>
      )}
      {props.waits?.live}
      {props.held}
      {job !== null && props.runPending > 0 && (
        <div className="flex flex-col gap-1.5 rounded-md border border-border p-2" role="group" aria-labelledby="spec-agent-run" data-agent-run={job.id}>
          <h3 id="spec-agent-run" className="text-label-sm font-semibold" data-agent-run-header="">
            {job.model && !props.hasDetails
              ? t('specs.agent.panel.runHeader', { name: job.requestedByName ?? t('specs.suggestions.source.someone'), model: job.model })
              : t('specs.agent.panel.runHeaderNoModel', { name: job.requestedByName ?? t('specs.suggestions.source.someone') })}
          </h3>
          <p className="text-label-sm text-foreground/80" data-agent-run-pending={props.runPending}>
            {t('specs.agent.panel.runPending', { count: props.runPending })}
          </p>
          {props.canDecide &&
            (props.confirming === null ? (
              <div className="flex flex-wrap gap-1.5">
                <SecondaryButton className="h-7 px-2 text-label-sm" disabled={props.busy} onClick={() => props.onConfirm('accept')} data-agent-run-accept="">
                  {t('specs.agent.panel.acceptRun')}
                </SecondaryButton>
                <SecondaryButton className="h-7 px-2 text-label-sm" disabled={props.busy} onClick={() => props.onConfirm('reject')} data-agent-run-reject="">
                  {t('specs.agent.panel.rejectRun')}
                </SecondaryButton>
              </div>
            ) : (
              <div className="flex flex-col gap-1.5" role="group" aria-labelledby="spec-agent-run-confirm" data-agent-run-confirm={props.confirming}>
                <p id="spec-agent-run-confirm" className="text-label-sm">
                  {t(props.confirming === 'accept' ? 'specs.suggestions.panel.confirmAccept' : 'specs.suggestions.panel.confirmReject', { count: props.runPending })}
                </p>
                <div className="flex gap-1.5">
                  <SecondaryButton className="h-7 px-2 text-label-sm" disabled={props.busy} onClick={() => props.onDecideRun(props.confirming!)} data-agent-run-confirm-yes="">
                    {t(props.confirming === 'accept' ? 'specs.suggestions.panel.accept' : 'specs.suggestions.panel.reject')}
                  </SecondaryButton>
                  <SecondaryButton className="h-7 px-2 text-label-sm" disabled={props.busy} onClick={() => props.onConfirm(null)} data-agent-run-confirm-no="">
                    {t('specs.suggestions.panel.cancel')}
                  </SecondaryButton>
                </div>
              </div>
            ))}
        </div>
      )}
      {props.decideError !== null && (
        <div data-agent-run-error={props.decideError}>
          <Notice>{t(props.decideError)} {props.decideErrorAction}</Notice>
        </div>
      )}
      <div className="text-label-sm text-foreground/80" role="status" data-agent-run-outcome="">
        {props.outcome.map((o) => t(o.key, o.values)).join(' ')}
      </div>
    </section>
  )
}

export interface AgentJobPanelDeps {
  client: Pick<PlatformClient, 'call'>
  store?: AgentJobStore
  records?: SuggestionRecords
}

/** How often the elapsed time moves while a job is not final. */
const TICK_MS = 1000

export function AgentJobPanel({ ctx, deps }: { ctx: SpecDocumentContext; deps: AgentJobPanelDeps }) {
  const { i18n } = useTranslation()
  const { client } = deps
  const { orgId, projectId, documentId } = ctx
  const store = useMemo(() => deps.store ?? agentJobStoreFor(client, { orgId, projectId, documentId }), [client, documentId, orgId, projectId, deps.store])
  const state = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot)
  const records = useMemo(() => deps.records ?? suggestionRecordsFor(client, ctx.orgId, ctx.documentId), [client, ctx.documentId, ctx.orgId, deps.records])
  const recordsVersion = useSyncExternalStore(records.subscribe, records.version, records.version)
  const session = useSession()
  const userId = session.session?.user.id ?? null
  const [instruction, setInstruction] = useState('')
  const [picked, setPicked] = useState<readonly PickableSource[]>([])
  // the sources as the last request named them: a refusal names one by its place there
  const [sent, setSent] = useState<readonly PickableSource[]>([])
  const [confirming, setConfirming] = useState<RunDecision | null>(null)
  const [deciding, setDeciding] = useState(false)
  const [outcome, setOutcome] = useState<ReadonlyArray<{ key: string; values: Record<string, unknown> }>>([])
  const [decideError, setDecideError] = useState<string | null>(null)
  const [now, setNow] = useState(serverNow)
  const heading = useRef<HTMLHeadingElement>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  // the newest job when the tab opens (one started in another tab shows too)
  useEffect(() => {
    void store.load()
  }, [store])
  useJobEvents(ctx, store)

  const job = state.job ?? null
  const active = isActive(job)
  useEffect(() => {
    setNow(serverNow())
    if (!active) return
    const timer = setInterval(() => setNow(serverNow()), TICK_MS)
    return () => clearInterval(timer)
  }, [active])

  // the run's suggestions: read again when the job shown changes or ends
  useEffect(() => {
    void records.refresh()
  }, [records, job?.id, state.finishedVersion])

  // the instruction box takes the focus when it opens; a new box starts empty, without sources
  const composing = state.composing
  useEffect(() => {
    if (!composing) return
    setInstruction('')
    setPicked([])
    box.current?.focus()
  }, [composing])

  const jobId = job?.id ?? null
  // TRC-9: what became of the job's text stays until another job is shown
  const [heldJob, setHeldJob] = useState<string | null>(null)
  if (job?.textWaits && heldJob !== job.id) setHeldJob(job.id)
  // eslint-disable-next-line react-hooks/exhaustive-deps -- recordsVersion: the list changes with it
  const runPending = useMemo(() => (jobId ? suggestionsOfRun(records.list(), jobId) : []), [records, recordsVersion, jobId])

  // GRN-6.2: the sources picked go with the job while the kill switch is on
  const sourcesOn = useFlag('specs.agent_job_sources', orgId)
  // TIM-2: how strong the model shall be; without words to choose from the server takes Recommended
  const hasDetails = useSetFlag('specs.full_depth', orgId)
  const modelWords = useModelWords(client, orgId, composing && hasDetails ? projectId : null, 'agent')
  const [word, setWord] = useState<ModelWord>('recommended')
  const strengthId = useId()
  const chosenWord = mayChooseModel(modelWords) ? word : null
  const onSubmit = useCallback(() => {
    const body = targetBody(ctx)
    if (!body || !composing) return
    const text = instruction.trim()
    setSent(sourcesOn ? picked : [])
    void store
      .start({
        kind: composing.kind ?? 'refine',
        ...body,
        ...(text ? { instruction: text } : {}),
        ...(composing.selection ? { selection: composing.selection } : {}),
        ...(sourcesOn ? sourcesBody(picked) : {}),
        ...(chosenWord ? { model: chosenWord } : {}),
      })
      .then((started) => {
        if (started && alive.current) heading.current?.focus()
      })
  }, [chosenWord, composing, ctx, instruction, picked, sourcesOn, store])

  const right = useDecideRight(client, ctx)
  const onDecideRun = useCallback(
    (decision: RunDecision) => {
      setConfirming(null)
      const ids = runPending.map((s) => s.id)
      if (ids.length === 0) return
      setDeciding(true)
      setDecideError(null)
      setOutcome([])
      void client
        .call('specs.suggestions.decide', { params: { orgId: ctx.orgId, documentId: ctx.documentId }, body: { decision, ids } })
        .then((result: DecideSuggestionsResult) => {
          if (alive.current) setOutcome(bulkOutcome(result, decision))
        })
        .catch((error: unknown) => {
          if (alive.current) setDecideError(decisionErrorKey(error))
        })
        .finally(() => {
          if (alive.current) setDeciding(false)
          void records.refresh()
        })
    },
    [client, ctx.documentId, ctx.orgId, records, runPending],
  )

  // ACC-2: those who may start a job see the setup card while the agent has no AI connection it can use
  const canStart = agentActionsShown(ctx)
  const readiness = useAgentReadiness(client, orgId, projectId, canStart)
  const setupDone = useBecameReady(readiness)
  const org = useOptionalCurrentOrg()
  const isInChat = useSetupInChat(readiness)
  const setup =
    canStart && needsSetup(readiness) && readiness.readiness ? (
      // nothing starts here either way, and what the platform refuses for it is not said again
      isInChat ? <></> : <AgentSetupCard client={client} orgId={orgId} orgSlug={org?.slug ?? ''} readiness={readiness.readiness} onChanged={() => readinessStoreFor(client, orgId, projectId).reload()} />
    ) : null

  const asked = job !== null && job.requestedBy === userId
  const waits = useJobInLine({ client, projectId, jobId: asked ? waitingJob(job) : null, onChanged: () => void store.load() })

  return (
    <AgentJobPanelView
      status={state.job === undefined ? 'loading' : 'ready'}
      job={job}
      now={now}
      locale={i18n.language || 'en'}
      composing={composing}
      instruction={instruction}
      busy={state.busy || deciding}
      problem={namedSourceProblem(state.problem, sent)}
      asked={asked}
      waits={waits}
      canCancel={job !== null && canCancel(job, userId, ctx.allowed)}
      canStart={canStart}
      setup={setup}
      setupDone={setupDone}
      canDecide={right === 'yes'}
      runPending={runPending.length}
      confirming={confirming}
      outcome={outcome}
      decideError={decideError}
      decideErrorAction={<WriteRequestLink errorKey={decideError} suggestionIds={runPending.map((s) => s.id)} documentId={ctx.documentId} />}
      onInstruction={setInstruction}
      onSubmit={onSubmit}
      onCloseComposer={() => {
        store.closeComposer()
        heading.current?.focus()
      }}
      onCancel={() => void store.cancel()}
      onConfirm={setConfirming}
      onDecideRun={onDecideRun}
      sources={sourcesOn && composing ? <SourcesPicker client={client} orgId={orgId} projectId={projectId} documentId={documentId} picked={picked} disabled={state.busy} onToggle={(source) => setPicked((now) => toggleSource(now, source))} /> : undefined}
      strength={
        mayChooseModel(modelWords) && (
          <div className="flex flex-col gap-1" data-agent-strength={word}>
            <ModelWordPicker id={strengthId} value={word} words={modelWords} work="build" disabled={state.busy} selectClass="h-8 rounded-md border border-border bg-background px-2 text-label-sm" onChange={(next) => setWord(next ?? 'recommended')} />
          </div>
        )
      }
      hasDetails={hasDetails}
      onOpenComments={() => showSpecSidePanel(COMMENTS_PANEL_ID)}
      held={
        job && (job.textWaits || heldJob === job.id) ? (
          <HeldTexts
            key={job.id}
            client={client}
            orgId={orgId}
            projectId={projectId}
            jobId={job.id}
            onDecided={() => {
              // sent: its suggestions are there; without the sources: a new job writes
              void store.load()
              void records.refresh()
            }}
          />
        ) : undefined
      }
      headingRef={heading}
      instructionRef={box}
    />
  )
}

