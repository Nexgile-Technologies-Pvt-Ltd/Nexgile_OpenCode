/**
 * **Run with agent** on a test run's page (TST-4.3): the dialog that starts the test agent on the run's Untested
 * executions, and the agent's progress in the run's header with **Stop**. The rules are in `agent-run.ts`.
 *
 * - The dialog lists the Untested executions the person may record (the run's owner and project admins: all of them;
 *   others: theirs and nobody's), ticked; the test environment's address; the environment of the project's
 *   `.nexgile/browser.json` whose test accounts the agent signs in with (by fill name: it never sees a password); and
 *   setup notes. **Start** sends one `Idempotency-Key` per submission (`Submitter`), so a double press starts one agent
 *   run. A refused address names its host and links to the organisation's Network access page; a project whose AI
 *   connection cannot be used links to the AI settings (ACC-2).
 * - RUL-8 (`specs.rule_tests`): **Start** needs the person's word that the address is a test system, given again for
 *   another address. The environments come from the project's file when it can be read, and a production one cannot be
 *   chosen, nor its address be typed. One of the kind `local` cannot be chosen either: it is a developer's computer.
 * - The progress says what the agent runs now (`TC-2`, 2 of 3), what it cost of the run's limit, and how it ended;
 *   **Stop** (who started it, the run's owner, a project admin) stops the running case and leaves the rest Untested.
 */
import { LoadingStatus } from '../../shell/LoadingState'
import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { TEST_AGENT_LIMITS, TEST_RUN_LIMITS, type StartTestAgentRunBody, type TestAgentRunAnswer, type TestEnvironment, type TestExecutionSummary } from '@nexgile/platform-client'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useProjectWorkInLine } from '../../cloud/line/JobInLine'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { nameProps } from '../../shell/display'
import { useFlag } from '../../shell/flags'
import { JobTrouble } from '../agent/JobTrouble'
import { OrConnectAi } from '../agent/missing-ai'
import { MostCost, useWithoutPrice, WithoutPrice } from '../agent/without-price'
import { ShellLink } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { Submitter } from '../submission'
import { agentRunLive, agentRunProblem, agentRunSentence, checkAgentRun, closedEnvironmentKey, codePoints, productionOf, startAgentRunBody, usd, type AgentRunProblem, type AgentRunValues } from './agent-run'
import { faultOf } from './model'
import { FIELD, FieldFault, LABEL, TestsProblemNotice } from './parts'

/** The words of a refused start or stop, with its link. */
export function AgentRunProblemNotice({ problem, orgSlug }: { problem: AgentRunProblem | null; orgSlug: string }) {
  const { t } = useTranslation()
  if (!problem || problem.silent) return null
  if (!problem.network && !problem.setupAi) return <TestsProblemNotice problem={problem} />
  const notice = (
    <Notice>
      <span className="flex flex-col items-start gap-1" data-agent-problem={problem.key}>
        <span>{t(problem.key, problem.values)}</span>
        {problem.network && (
          <ShellLink href={problem.network.path} className="underline underline-offset-2" data-agent-network-link="">
            {t('specs.tests.agent.openNetwork')}
          </ShellLink>
        )}
        {problem.setupAi && (
          <ShellLink href={`/o/${encodeURIComponent(orgSlug)}/settings/ai`} className="underline underline-offset-2" data-agent-setup-link="">
            {t('specs.tests.agent.openAiSettings')}
          </ShellLink>
        )}
      </span>
    </Notice>
  )
  return <OrConnectAi problem={problem}>{notice}</OrConnectAi>
}

export interface RunWithAgentDialogProps {
  orgId: string
  projectId: string
  orgSlug: string
  runId: string
  client: SpecsClient
  /** The run's owner or a project admin: every Untested execution is theirs to record. */
  mayManage: boolean
  /** What the agent may cost at most; undefined with an older server. */
  mostUsd?: TestAgentRunAnswer['mostUsd']
  onClose(): void
  onStarted(answer: TestAgentRunAnswer): void
}

type Loaded = { status: 'loading' } | { status: 'failed' } | { status: 'ready'; items: TestExecutionSummary[]; more: boolean }

const keyNumber = (key: string) => Number(key.replace(/^TC-/, ''))

export function RunWithAgentDialog({ orgId, projectId, orgSlug, runId, client, mayManage, mostUsd, onClose, onStarted }: RunWithAgentDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const isUnpriced = useWithoutPrice(projectId)
  const [loaded, setLoaded] = useState<Loaded>({ status: 'loading' })
  const [values, setValues] = useState<AgentRunValues>({ executionIds: [], environmentUrl: '', browserEnvironment: '', notes: '', testSystem: false })
  // RUL-8: the environments of the project's file, so a production one cannot be chosen; the platform reads the file again before the agent opens a page
  const guarded = useFlag('specs.rule_tests', orgId)
  const [environments, setEnvironments] = useState<readonly TestEnvironment[]>([])
  // the list takes the place of the name's field, unless the person is writing in it
  const [listed, setListed] = useState(false)
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<AgentRunProblem | null>(null)
  const [reload, setReload] = useState(0)
  const open = useRef(true)
  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
    }
  }, [])

  // the Untested executions the person may record: all of them for the run's owner and admins, else theirs and nobody's
  useEffect(() => {
    let live = true
    setLoaded({ status: 'loading' })
    const page = (tester?: 'me' | 'none') =>
      client.call('specs.testRuns.executions', { params: { orgId, runId }, query: { result: 'untested', limit: TEST_RUN_LIMITS.pageMax, groupBy: 'none', ...(tester ? { tester } : {}) } })
    void (mayManage ? Promise.all([page()]) : Promise.all([page('me'), page('none')])).then(
      (pages) => {
        if (!live) return
        const seen = new Set<string>()
        const items = pages.flatMap((p) => p.items).filter((e) => !seen.has(e.id) && seen.add(e.id)).sort((a, b) => keyNumber(a.caseKey) - keyNumber(b.caseKey))
        const shown = items.slice(0, TEST_AGENT_LIMITS.executionsPerRun)
        setLoaded({ status: 'ready', items: shown, more: items.length > shown.length || pages.some((p) => p.nextCursor !== null) })
        setValues((v) => ({ ...v, executionIds: shown.map((e) => e.id) }))
      },
      () => live && setLoaded({ status: 'failed' }),
    )
    return () => {
      live = false
    }
  }, [client, orgId, runId, mayManage, reload])

  useEffect(() => {
    if (!guarded) return
    let live = true
    client.call('specs.testAccounts.environments', { params: { orgId, projectId } }).then(
      (answer) => {
        if (!live) return
        setEnvironments(answer.environments)
        setListed(answer.environments.length > 0 && document.activeElement?.id !== `${id}-env`)
      },
      // without the file the name is typed, as before
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [client, guarded, id, orgId, projectId])
  const guard = guarded ? { environments } : null

  const submitter = useMemo(
    () => new Submitter<StartTestAgentRunBody, TestAgentRunAnswer>((body, idempotencyKey) => client.call('specs.testRuns.agentRun', { params: { orgId, runId }, body }, { idempotencyKey })),
    [client, orgId, runId],
  )
  const faults = [...(touched ? checkAgentRun(values, guard) : []), ...(problem?.faults ?? [])]
  // a production address says so while it is typed
  const production = productionOf(values, guard)
  const urlFault = faultOf(faults, 'environmentUrl') ?? (production ? { field: 'environmentUrl', key: 'specs.tests.agent.errors.production', values: { name: production.name } } : undefined)
  const confirmFault = faultOf(faults, 'testSystem')
  const envFault = faultOf(faults, 'browserEnvironment')
  const notesFault = faultOf(faults, 'notes')
  const executionsFault = faultOf(faults, 'executionIds')
  const items = loaded.status === 'ready' ? loaded.items : []
  const ticked = new Set(values.executionIds)
  const notesLength = codePoints(values.notes.trim())

  async function submit(event?: FormEvent) {
    event?.preventDefault()
    if (submitter.busy || loaded.status !== 'ready') return
    setTouched(true)
    if (checkAgentRun(values, guard).length > 0) {
      setProblem(null)
      return
    }
    setBusy(true)
    setProblem(null)
    // in the run's order, whatever order they were ticked in
    const body = startAgentRunBody({ ...values, executionIds: items.filter((e) => ticked.has(e.id)).map((e) => e.id) })
    const outcome = await submitter.submit(body)
    if (!open.current) return
    setBusy(false)
    if (outcome.kind === 'done') onStarted(outcome.value)
    else if (outcome.kind === 'failed') setProblem(agentRunProblem(outcome.error))
  }

  const tick = (executionId: string, on: boolean) => {
    setProblem((p) => (p?.faults?.some((f) => f.field === 'executionIds') ? null : p))
    setValues((v) => ({ ...v, executionIds: on ? [...v.executionIds.filter((x) => x !== executionId), executionId] : v.executionIds.filter((x) => x !== executionId) }))
  }
  const field = (name: 'environmentUrl' | 'browserEnvironment' | 'notes', value: string) => {
    setProblem((p) => (p?.faults?.some((f) => f.field === name) ? null : p))
    // what was confirmed was the address before
    setValues((v) => ({ ...v, [name]: value, ...(name === 'environmentUrl' && value.trim() !== v.environmentUrl.trim() ? { testSystem: false } : {}) }))
  }
  /** An environment of the file, with its address where none was typed yet. */
  const pickEnvironment = (name: string) => {
    const url = environments.find((e) => e.name === name)?.url
    field('browserEnvironment', name)
    if (url && values.environmentUrl.trim() === '') field('environmentUrl', url)
  }
  const formFaults = (problem?.faults ?? []).filter((f) => !['environmentUrl', 'browserEnvironment', 'notes', 'executionIds', 'testSystem'].includes(f.field))

  return (
    <SettingsDialog
      name="run-with-agent"
      title={t('specs.tests.agent.dialogTitle')}
      description={t('specs.tests.agent.dialogDescription', { minutes: Math.round(TEST_AGENT_LIMITS.executionTimeoutMs / 60_000) })}
      busy={busy}
      wide
      onClose={onClose}
      onSubmit={(event) => void submit(event)}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || loaded.status !== 'ready'} aria-disabled={busy || loaded.status !== 'ready'} data-agent-start="">
            {busy ? t('specs.tests.agent.starting') : t('specs.tests.agent.start', { count: ticked.size })}
          </PrimaryButton>
        </>
      }
    >
      <fieldset className="flex min-w-0 flex-col gap-1" aria-describedby={executionsFault ? `${id}-executions-fault` : undefined}>
        <legend className={LABEL}>{t('specs.tests.agent.executions')}</legend>
        {loaded.status === 'loading' && <LoadingStatus>{t('specs.tests.agent.loadingExecutions')}</LoadingStatus>}
        {loaded.status === 'failed' && (
          <div className="flex flex-col items-start gap-1">
            <p role="alert" className="text-label-sm text-destructive">{t('specs.tests.agent.executionsFailed')}</p>
            <SecondaryButton className="h-7 px-2 text-label-sm" onClick={() => setReload((n) => n + 1)} data-agent-executions-retry="">{t('specs.project.retry')}</SecondaryButton>
          </div>
        )}
        {loaded.status === 'ready' && items.length === 0 && <p className="text-label-sm text-foreground/70" data-agent-none="">{t('specs.tests.agent.noneUntested')}</p>}
        {items.length > 0 && (
          <>
            <div className="flex flex-wrap items-center gap-3 text-label-sm">
              <span aria-live="polite" data-agent-ticked={ticked.size}>{t('specs.tests.agent.ticked', { count: ticked.size, total: items.length })}</span>
              <button type="button" className="underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60" disabled={busy || ticked.size === items.length} onClick={() => setValues((v) => ({ ...v, executionIds: items.map((e) => e.id) }))} data-agent-tick-all="">
                {t('specs.tests.agent.tickAll')}
              </button>
              <button type="button" className="underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60" disabled={busy || ticked.size === 0} onClick={() => setValues((v) => ({ ...v, executionIds: [] }))} data-agent-tick-none="">
                {t('specs.tests.agent.tickNone')}
              </button>
            </div>
            <ul className="flex max-h-56 flex-col divide-y divide-border overflow-y-auto rounded-md border border-border" data-agent-executions="">
              {items.map((e) => (
                <li key={e.id} className="px-2 py-1.5">
                  <label className="flex min-w-0 items-start gap-2 text-label-sm">
                    <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={ticked.has(e.id)} disabled={busy} onChange={(event) => tick(e.id, event.target.checked)} data-agent-execution={e.caseKey} />
                    <span className="shrink-0 font-mono">{e.caseKey}</span>
                    <span className="min-w-0 break-words" {...nameProps(e.caseTitle, 300)} />
                  </label>
                </li>
              ))}
            </ul>
            {loaded.status === 'ready' && loaded.more && <p className="text-label-sm text-foreground/70" data-agent-more="">{t('specs.tests.agent.firstHundred', { max: TEST_AGENT_LIMITS.executionsPerRun })}</p>}
          </>
        )}
        <FieldFault id={`${id}-executions-fault`} fault={executionsFault} />
      </fieldset>

      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-url`} className={LABEL}>{t('specs.tests.agent.environmentUrl')}</label>
        <input
          id={`${id}-url`}
          type="url"
          inputMode="url"
          autoComplete="url"
          autoFocus
          className={`${FIELD} h-9 ${urlFault ? 'border-destructive' : ''}`}
          value={values.environmentUrl}
          disabled={busy}
          maxLength={TEST_AGENT_LIMITS.environmentUrlChars + 50}
          placeholder={t('specs.tests.agent.environmentUrlPlaceholder')}
          aria-invalid={urlFault ? true : undefined}
          aria-describedby={`${id}-url-hint${urlFault ? ` ${id}-url-fault` : ''}`}
          onChange={(event) => field('environmentUrl', event.target.value)}
          data-agent-url=""
        />
        <p id={`${id}-url-hint`} className="text-label-sm text-foreground/70">{t('specs.tests.agent.environmentUrlHint')}</p>
        <FieldFault id={`${id}-url-fault`} fault={urlFault} />
        {problem?.network && (
          <ShellLink href={problem.network.path} className="self-start text-label-sm underline underline-offset-2" data-agent-network-link="">
            {t('specs.tests.agent.openNetwork')}
          </ShellLink>
        )}
      </div>

      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-env`} className={LABEL}>{t('specs.tests.agent.browserEnvironment')}</label>
        {listed ? (
          <select
            id={`${id}-env`}
            className={`${FIELD} h-9 max-w-64 ${envFault ? 'border-destructive' : ''}`}
            value={values.browserEnvironment}
            disabled={busy}
            aria-invalid={envFault ? true : undefined}
            aria-describedby={`${id}-env-hint${envFault ? ` ${id}-env-fault` : ''}`}
            onChange={(event) => pickEnvironment(event.target.value)}
            data-agent-environment-choice=""
          >
            <option value="">{t('specs.tests.agent.noEnvironment')}</option>
            {values.browserEnvironment && !environments.some((e) => e.name === values.browserEnvironment) && <option value={values.browserEnvironment}>{values.browserEnvironment}</option>}
            {environments.map((e) => {
              const closed = closedEnvironmentKey(e)
              return <option key={e.name} value={e.name} disabled={closed !== null}>{closed ? t(closed, { name: e.name }) : e.name}</option>
            })}
          </select>
        ) : (
          <input
            id={`${id}-env`}
            autoComplete="off"
            className={`${FIELD} h-9 max-w-64 ${envFault ? 'border-destructive' : ''}`}
            value={values.browserEnvironment}
            disabled={busy}
            maxLength={64}
            placeholder={t('specs.tests.agent.browserEnvironmentPlaceholder')}
            aria-invalid={envFault ? true : undefined}
            aria-describedby={`${id}-env-hint${envFault ? ` ${id}-env-fault` : ''}`}
            onChange={(event) => field('browserEnvironment', event.target.value)}
            data-agent-browser-environment=""
          />
        )}
        <p id={`${id}-env-hint`} className="text-label-sm text-foreground/70">{t('specs.tests.agent.browserEnvironmentHint')}</p>
        <FieldFault id={`${id}-env-fault`} fault={envFault} />
      </div>

      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-notes`} className={LABEL}>{t('specs.tests.agent.notes')}</label>
        <textarea
          id={`${id}-notes`}
          rows={4}
          className={`${FIELD} h-auto min-h-20 py-1.5 ${notesFault ? 'border-destructive' : ''}`}
          value={values.notes}
          disabled={busy}
          placeholder={t('specs.tests.agent.notesHint')}
          aria-invalid={notesFault ? true : undefined}
          aria-describedby={`${id}-notes-count${notesFault ? ` ${id}-notes-fault` : ''}`}
          onChange={(event) => field('notes', event.target.value)}
          data-agent-notes=""
        />
        <p id={`${id}-notes-count`} className={`text-label-sm ${notesLength > TEST_AGENT_LIMITS.notesChars ? 'text-destructive' : 'text-foreground/70'}`} data-agent-notes-count={notesLength}>
          {t('specs.tests.agent.notesCount', { count: notesLength, max: TEST_AGENT_LIMITS.notesChars })}
        </p>
        <FieldFault id={`${id}-notes-fault`} fault={notesFault} />
      </div>

      {guarded && (
        <div className="flex flex-col gap-1">
          <label className="flex min-w-0 items-start gap-2 text-label-sm">
            <input
              type="checkbox"
              className="mt-0.5 size-4 shrink-0"
              checked={values.testSystem}
              disabled={busy}
              aria-invalid={confirmFault ? true : undefined}
              aria-describedby={`${id}-confirm-hint${confirmFault ? ` ${id}-confirm-fault` : ''}`}
              onChange={(event) => {
                setProblem((p) => (p?.faults?.some((f) => f.field === 'testSystem') ? null : p))
                setValues((v) => ({ ...v, testSystem: event.target.checked }))
              }}
              data-agent-test-system=""
            />
            <span className="min-w-0 break-words">{t('specs.tests.agent.confirm')}</span>
          </label>
          <p id={`${id}-confirm-hint`} className="text-label-sm text-foreground/70">{t('specs.tests.agent.confirmHint')}</p>
          <FieldFault id={`${id}-confirm-fault`} fault={confirmFault} />
        </div>
      )}

      {ticked.size > 0 && (mostUsd || isUnpriced) && (
        <p className="text-label-sm text-foreground/70" data-agent-most="">
          {isUnpriced || !mostUsd ? <WithoutPrice of="cost" /> : <MostCost usd={Math.min(mostUsd.run, ticked.size * mostUsd.perCase)} perCase={ticked.size > 1 ? mostUsd.perCase : undefined} />}
        </p>
      )}
      {formFaults.map((f) => (
        <p key={f.field} role="alert" className="text-label-sm text-destructive" data-agent-fault={f.field}>{t(f.key, f.values)}</p>
      ))}
      {touched && checkAgentRun(values, guard).length > 0 && <p role="alert" className="text-label-sm text-destructive" data-agent-check="">{t('specs.tests.agent.errors.fixFields')}</p>}
      <AgentRunProblemNotice problem={problem && !problem.faults ? problem : problem?.setupAi ? problem : null} orgSlug={orgSlug} />
    </SettingsDialog>
  )
}

export interface AgentRunPanelProps {
  answer: TestAgentRunAnswer
  projectId?: string
  orgSlug: string
  /** An execution's case key, when the page knows it. */
  keyOf(executionId: string): string | null
  stopping: boolean
  problem: AgentRunProblem | null
  onStop(): void
  /** The agent was taken out of the line for a workspace: the page reads again. */
  onChanged?: () => void
}

/** The agent's progress in the run's header: what it runs now, how far it is, what it cost, how it ended; and Stop. */
export function AgentRunPanel({ answer, projectId, orgSlug, keyOf, stopping, problem, onStop, onChanged }: AgentRunPanelProps) {
  const { t } = useTranslation()
  const isUnpriced = useWithoutPrice(projectId ?? null)
  const a = answer.agentRun
  const live = agentRunLive(a)
  const waits = useProjectWorkInLine({ projectId: projectId ?? '', work: projectId && a && live ? { type: 'test_run', projectId, testRunId: a.runId, agentRunId: a.id } : null, often: a?.status === 'queued' ? 'now' : 'seldom', ...(onChanged ? { onChanged } : {}) })
  if (!a) return null
  const sentence = agentRunSentence(a, keyOf, t('specs.tests.assignee.former'))
  // cases had their turn, and nobody says what that cost
  const isUnknown = a.costUsd === 0 && (a.done > 0 || (live && isUnpriced))
  return (
    <div className={`flex flex-col gap-2 rounded-md border p-2 ${live ? 'border-accent/50 bg-accent/[0.06]' : 'border-border'}`} role="region" aria-label={t('specs.tests.agent.panelLabel')} data-agent-run={a.status} data-agent-run-error={a.errorCode ?? ''}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 text-label-sm" role="status" aria-live="polite" data-agent-run-status="">
          {live && <span className="mr-1.5 inline-block size-2 animate-pulse rounded-full bg-accent-solid align-middle" aria-hidden="true" />}
          {t(sentence.key, sentence.values)}
        </p>
        {answer.mayStop && live && !waits.card && (
          <SecondaryButton className="h-7 px-2 text-label-sm" disabled={stopping} aria-disabled={stopping} onClick={onStop} data-agent-stop="">
            {stopping ? t('specs.tests.agent.stopping') : t('specs.tests.agent.stop')}
          </SecondaryButton>
        )}
      </div>
      {waits.card}
      {waits.live}
      <p className="text-label-sm text-foreground/70" data-agent-run-cost={isUnknown ? 'unknown' : usd(a.costUsd)}>
        {isUnknown ? t(live ? 'specs.tests.agent.costUnknown' : 'specs.tests.agent.costEndedUnknown') : t(live ? 'specs.tests.agent.cost' : 'specs.tests.agent.costEnded', { cost: usd(a.costUsd), max: usd(a.maxCostUsd) })}
        {a.startedBy?.name ? ` ${t('specs.tests.agent.startedBy', { name: a.startedBy.name })}` : ''}
      </p>
      {projectId && a.status === 'failed' && <JobTrouble projectId={projectId} errorCode={a.errorCode} at={a.createdAt} />}
      <AgentRunProblemNotice problem={problem} orgSlug={orgSlug} />
    </div>
  )
}
