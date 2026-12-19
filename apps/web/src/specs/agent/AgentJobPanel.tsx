/**
 * The Agent tab of the spec page's side panel (SAG-01 step 8): the document's newest agent job with its status (an
 * `aria-live="polite"` line), who started it, the time it has run, the model, its cost once final, the words of an
 * error, and Cancel for the person who asked or an Admin; the instruction box of Refine with agent and Ask agent;
 * and the run's suggestions under "Agent run by <name>, <model>" with Accept all from this run and Reject all from
 * this run (SPC-04's bulk decision with the ids of the run's pending suggestions, after a confirmation).
 *
 * Nothing here changes the document: the agent's answer becomes SPC-04 suggestions, which reach the editor through
 * SPC-02's sync, and a person accepts or rejects them.
 */
import { formatNumber } from '../../format'
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { AGENT_JOB_LIMITS, type AgentJob, type DecideSuggestionsResult, type PlatformClient } from '@nexgile/platform-client'
import { DangerButton, Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useSession } from '../../shell/session'
import type { SpecDocumentContext } from '../editor/registries'
import { suggestionErrorKey } from '../suggestions/errors'
import { bulkOutcome, shortText } from '../suggestions/panel-model'
import { suggestionRecordsFor, type SuggestionRecords } from '../suggestions/records'
import { agentActionsShown, canCancel, costWords, durationWords, elapsedSeconds, isActive, jobErrorKey, KIND_KEYS, NOT_READY_PROBLEMS, STATUS_KEYS, suggestionsOfRun, targetBody, type AgentProblem } from './model'
import { AgentSetupCard } from './AgentSetupCard'
import { needsSetup, readinessStoreFor, useAgentReadiness, useBecameReady } from './readiness'
import { agentJobStoreFor, type AgentJobStore, type Composing } from './store'
import { useOptionalCurrentOrg } from '../../shell/OrgRoute'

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
  /** The heading takes the focus when the instruction box closes. */
  headingRef?: React.Ref<HTMLHeadingElement>
  instructionRef?: React.Ref<HTMLTextAreaElement>
}

function JobFacts({ job, now, locale }: { job: AgentJob; now: number; locale: string }) {
  const { t } = useTranslation()
  const final = !isActive(job)
  const seconds = elapsedSeconds(job, now)
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 text-label-sm" data-agent-facts="">
      <dt className="text-foreground/70">{t('specs.agent.panel.startedBy')}</dt>
      <dd className="min-w-0 truncate" data-agent-requester="">{job.requestedByName ?? t('specs.suggestions.source.someone')}</dd>
      <dt className="text-foreground/70">{t(final ? 'specs.agent.panel.took' : 'specs.agent.panel.elapsed')}</dt>
      <dd data-agent-elapsed={seconds}>{durationWords(seconds, t)}</dd>
      {job.model && (
        <>
          <dt className="text-foreground/70">{t('specs.agent.panel.model')}</dt>
          <dd className="min-w-0 truncate" data-agent-model="">{job.model}</dd>
        </>
      )}
      {final && job.costUsd !== null && (
        <>
          <dt className="text-foreground/70">{t('specs.agent.panel.cost')}</dt>
          <dd data-agent-cost={job.costUsd}>{costWords(job.costUsd, locale)}</dd>
        </>
      )}
    </dl>
  )
}

/** "Draft: Running", "Refine: Done, 3 suggestions". */
function statusLine(job: AgentJob, t: (key: string, values?: Record<string, unknown>) => string): string {
  const kind = t(KIND_KEYS[job.kind] ?? 'specs.agent.panel.kindOther')
  const status = t(STATUS_KEYS[job.status])
  if (job.status === 'succeeded') return t('specs.agent.panel.statusDone', { kind, status, count: job.suggestionCount })
  return t('specs.agent.panel.statusLine', { kind, status })
}

export function AgentJobPanelView(props: AgentJobPanelViewProps) {
  const { t } = useTranslation()
  const { job, composing } = props
  const errorKey = job ? jobErrorKey(job) : null
  const tooLong = props.instruction.length > AGENT_JOB_LIMITS.instructionChars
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
      {props.problem !== null && !(props.setup && NOT_READY_PROBLEMS.has(props.problem.key)) && (
        <div data-agent-problem={props.problem.key}>
          <Notice>{t(props.problem.key, props.problem.values)}</Notice>
        </div>
      )}
      {composing !== null && !props.setup && (
        <form className="flex flex-col gap-1.5 rounded-md border border-border p-2" onSubmit={submit} aria-labelledby="spec-agent-instruction-label" data-agent-instruction="">
          <label id="spec-agent-instruction-label" htmlFor="spec-agent-instruction" className="text-label-sm font-medium">
            {t(composing.selection ? 'specs.agent.instruction.labelSelection' : 'specs.agent.instruction.label')}
          </label>
          {composing.selection && (
            <blockquote className="border-l-2 border-border pl-2 text-label-sm text-foreground/80" data-agent-selection="">
              {shortText(composing.selection.exact)}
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
            {t('specs.agent.instruction.hint')}
          </p>
          {tooLong && (
            <p id="spec-agent-instruction-error" className="text-label-sm text-destructive" data-agent-instruction-error="">
              {t('specs.agent.instruction.tooLong', { max: formatNumber(AGENT_JOB_LIMITS.instructionChars, { locale: props.locale }), count: formatNumber(props.instruction.length, { locale: props.locale }) })}
            </p>
          )}
          <div className="flex flex-wrap gap-1.5">
            <PrimaryButton type="submit" className="h-7 px-2 text-label-sm" disabled={props.busy || tooLong} data-agent-submit="">
              {t('specs.agent.instruction.submit')}
            </PrimaryButton>
            <SecondaryButton className="h-7 px-2 text-label-sm" onClick={props.onCloseComposer} data-agent-instruction-cancel="">
              {t('specs.agent.instruction.cancel')}
            </SecondaryButton>
          </div>
        </form>
      )}
      {props.status === 'loading' && <p className="text-label-sm text-foreground/70">{t('specs.agent.panel.loading')}</p>}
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
          <JobFacts job={job} now={props.now} locale={props.locale} />
          {errorKey && (
            <p className="text-label-sm text-destructive" data-agent-error={job.errorCode ?? ''}>
              {t(errorKey)}
            </p>
          )}
          {job.status === 'succeeded' && job.suggestionCount === 0 && <p className="text-label-sm text-foreground/80" data-agent-no-change="">{t('specs.agent.panel.noChange')}</p>}
          {job.skippedCount > 0 && (
            <p className="text-label-sm text-foreground/80" data-agent-skipped={job.skippedCount}>
              {t('specs.agent.panel.skipped', { count: job.skippedCount })}
            </p>
          )}
          {props.canCancel && (
            <div>
              <DangerButton className="h-7 px-2 text-label-sm" disabled={props.busy} onClick={props.onCancel} data-agent-cancel="">
                {t('specs.agent.panel.cancel')}
              </DangerButton>
            </div>
          )}
        </div>
      )}
      {job !== null && props.runPending > 0 && (
        <div className="flex flex-col gap-1.5 rounded-md border border-border p-2" role="group" aria-labelledby="spec-agent-run" data-agent-run={job.id}>
          <h3 id="spec-agent-run" className="text-label-sm font-semibold" data-agent-run-header="">
            {job.model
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
          <Notice>{t(props.decideError)}</Notice>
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
  const [confirming, setConfirming] = useState<RunDecision | null>(null)
  const [deciding, setDeciding] = useState(false)
  const [outcome, setOutcome] = useState<ReadonlyArray<{ key: string; values: Record<string, unknown> }>>([])
  const [decideError, setDecideError] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())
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

  const job = state.job ?? null
  const active = isActive(job)
  useEffect(() => {
    setNow(Date.now())
    if (!active) return
    const timer = setInterval(() => setNow(Date.now()), TICK_MS)
    return () => clearInterval(timer)
  }, [active])

  // the run's suggestions: read again when the job shown changes or ends
  useEffect(() => {
    void records.refresh()
  }, [records, job?.id, state.finishedVersion])

  // the instruction box takes the focus when it opens; a new box starts empty
  const composing = state.composing
  useEffect(() => {
    if (!composing) return
    setInstruction('')
    box.current?.focus()
  }, [composing])

  const jobId = job?.id ?? null
  // eslint-disable-next-line react-hooks/exhaustive-deps -- recordsVersion: the list changes with it
  const runPending = useMemo(() => (jobId ? suggestionsOfRun(records.list(), jobId) : []), [records, recordsVersion, jobId])

  const onSubmit = useCallback(() => {
    const body = targetBody(ctx)
    if (!body || !composing) return
    const text = instruction.trim()
    void store
      .start({ kind: 'refine', ...body, ...(text ? { instruction: text } : {}), ...(composing.selection ? { selection: composing.selection } : {}) })
      .then((started) => {
        if (started && alive.current) heading.current?.focus()
      })
  }, [composing, ctx, instruction, store])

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
          if (alive.current) setDecideError(suggestionErrorKey(error))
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
  const setup =
    canStart && needsSetup(readiness) && readiness.readiness ? (
      <AgentSetupCard client={client} orgId={orgId} orgSlug={org?.slug ?? ''} readiness={readiness.readiness} onChanged={() => readinessStoreFor(client, orgId, projectId).load()} />
    ) : null

  return (
    <AgentJobPanelView
      status={state.job === undefined ? 'loading' : 'ready'}
      job={job}
      now={now}
      locale={i18n.language || 'en'}
      composing={composing}
      instruction={instruction}
      busy={state.busy || deciding}
      problem={state.problem}
      canCancel={job !== null && canCancel(job, userId, ctx.allowed)}
      canStart={canStart}
      setup={setup}
      setupDone={setupDone}
      canDecide={ctx.allowed.includes('suggestion.decide')}
      runPending={runPending.length}
      confirming={confirming}
      outcome={outcome}
      decideError={decideError}
      onInstruction={setInstruction}
      onSubmit={onSubmit}
      onCloseComposer={() => {
        store.closeComposer()
        heading.current?.focus()
      }}
      onCancel={() => void store.cancel()}
      onConfirm={setConfirming}
      onDecideRun={onDecideRun}
      headingRef={heading}
      instructionRef={box}
    />
  )
}

