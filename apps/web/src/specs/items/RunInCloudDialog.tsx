/**
 * The **Run in cloud** dialog (HND-02 step 8), on WEB-07's `SettingsDialog` (a native `<dialog>`: the focus stays in it
 * and goes back to the button that opened it when it closes; Escape closes it unless a request is running).
 *
 * - It reads `specs.cloudRuns.options` when it opens: the person's workspaces (owner or editor) that hold one of the
 *   project's repositories, the default one (where they ran last, else the one used last), the repositories, the
 *   budgets and the items this one waits for that are not done.
 * - Fields: repository, workspace (only those holding the repository; none: **Create a workspace** opens WEB-04's page
 *   with the repository chosen and comes back here), base branch (empty: the repository's default), budget (USD, above
 *   0 and at most the maximum), model (CWK-7: Recommended, Strong or Quick, first what the item says; only where they mean
 *   different models), mode (Code, or Read only = `chat`) and "Open a pull request when done".
 * - Open items it waits for are listed as a warning, and the button reads **Start anyway** (`force`).
 * - One `Idempotency-Key` per submission (`Submitter`): a retry after a lost answer creates one run.
 * - A refusal is said in words (`createProblem`) with what comes next: **View run** for `run_active`, **Take over and
 *   run** for `assigned_to_other`, **Start anyway** for new open items it waits for.
 */
import { LoadingStatus } from '../../shell/LoadingState'
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { CloudRun, CloudRunMode, CloudRunOptions, CreateCloudRunBody, ModelWord, ProjectModelWords, WorkItemAssumption, WorkItemOddity } from '@nexgile/platform-client'
import { WORKSPACE_STATE_KEYS } from '../../cloud/agents/state-labels'
import { Notice, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { nameProps } from '../../shell/display'
import { ShellLink, SpecsProblemNotice } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { mayChooseModel } from '../model-words/model-words'
import { ModelWordSelect } from '../model-words/ModelWordSelect'
import { useModelWords } from '../model-words/use-model-words'
import { projectSettingsPath } from '../paths'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { Submitter } from '../submission'
import { AssumptionList } from './ItemAssumptions'
import { OddityList } from './ItemOddities'
import { choiceFor, createProblem, createWorkspaceHref, parseBudget, workspaceAfterRepository, workspacesFor, type CreateProblem } from './cloud-run-model'
import type { Words } from './model'

export interface RunFields {
  workspaceId: string
  repositoryId: string
  baseBranch: string
  budget: string
  mode: CloudRunMode
  openPullRequest: boolean
  /** CWK-7: absent: nobody chose one here, so what the item says holds. */
  model?: ModelWord | null
}

/** The fields as the dialog opens them. */
export function initialFields(options: CloudRunOptions, preferWorkspaceId: string | null = null): RunFields {
  const choice = choiceFor(options, preferWorkspaceId)
  return { ...choice, baseBranch: '', budget: String(options.defaultBudgetUsd), mode: 'code', openPullRequest: options.openPullRequestDefault }
}

/** What `specs.cloudRuns.create` is sent for the fields (the budget already checked). */
export function createBody(fields: RunFields, budgetUsd: number, flags: { takeOver?: boolean; force?: boolean } = {}): CreateCloudRunBody {
  const base = fields.baseBranch.trim()
  return {
    workspaceId: fields.workspaceId,
    repositoryId: fields.repositoryId,
    ...(base ? { baseBranch: base } : {}),
    budgetUsd,
    mode: fields.mode,
    // A run that only reads has nothing to open one for
    openPullRequest: fields.mode !== 'chat' && fields.openPullRequest,
    ...(fields.model ? { model: fields.model } : {}),
    ...(flags.takeOver ? { takeOver: true } : {}),
    ...(flags.force ? { force: true } : {}),
  }
}

const field = 'h-9 rounded-md border border-border bg-background px-2 text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent'

export interface RunInCloudFormProps {
  orgSlug: string
  projectKey: string
  itemKey: string
  options: CloudRunOptions
  values: RunFields
  /** The budget as typed is not a number in range (shown under the field). */
  budgetProblem: SpecsProblem | null
  busy: boolean
  /** CWK-7: what the item says, and what stands behind the words; without them no choice is shown. */
  itemModel?: ModelWord
  modelWords?: ProjectModelWords | null
  /** REG-4: what the item's requirements rest on that nobody confirmed. */
  assumptions?: readonly WorkItemAssumption[]
  /** IMP-7: what looks wrong in the item's code; the run is told of it. */
  oddities?: readonly WorkItemOddity[]
  onChange(next: Partial<RunFields>): void
}

/** The dialog's fields (unit tests render them with `react-dom/server`). */
export function RunInCloudForm({ orgSlug, projectKey, itemKey, options, values, budgetProblem, busy, itemModel = 'recommended', modelWords = null, assumptions = [], oddities = [], onChange }: RunInCloudFormProps) {
  const { t } = useTranslation()
  const id = useId()
  const repository = options.repositories.find(r => r.id === values.repositoryId) ?? null
  const holding = workspacesFor(options, values.repositoryId)
  const [fixedHere, changedHere, left] = [oddities.filter(o => o.fixedHere), oddities.filter(o => o.changedHere), oddities.filter(o => !o.fixedHere && !o.changedHere)]
  const newWorkspace = createWorkspaceHref(orgSlug, projectKey, itemKey, repository?.fullName ?? null)
  if (options.repositories.length === 0) {
    return (
      <p className="text-label-sm" data-run-no-repositories="">
        {t('specs.cloudRun.dialog.noRepositories')}{' '}
        <ShellLink href={projectSettingsPath(orgSlug, projectKey, 'repositories')} className="underline underline-offset-2">{t('specs.cloudRun.dialog.repositorySettings')}</ShellLink>
      </p>
    )
  }
  return (
    <fieldset disabled={busy} className="flex min-w-0 flex-col gap-3" data-run-in-cloud-form="">
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-repository`} className="text-label-sm font-medium">{t('specs.cloudRun.dialog.repository')}</label>
        <select
          id={`${id}-repository`}
          className={field}
          value={values.repositoryId}
          onChange={(event) => {
            const repositoryId = event.target.value
            onChange({ repositoryId, workspaceId: workspaceAfterRepository(options, repositoryId, values.workspaceId) })
          }}
          data-run-field="repository"
        >
          {options.repositories.map(r => <option key={r.id} value={r.id}>{r.fullName}</option>)}
        </select>
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-workspace`} className="text-label-sm font-medium">{t('specs.cloudRun.dialog.workspace')}</label>
        {holding.length === 0 ? (
          <p id={`${id}-workspace`} className="text-label-sm" data-run-no-workspace="">
            {t('specs.cloudRun.dialog.noWorkspace', { repository: repository?.fullName ?? '' })}
          </p>
        ) : (
          <select id={`${id}-workspace`} className={field} value={values.workspaceId} aria-describedby={`${id}-workspace-hint`} onChange={event => onChange({ workspaceId: event.target.value })} data-run-field="workspace">
            {holding.map(w => (
              <option key={w.id} value={w.id}>
                {w.state === 'running' ? w.name : t('specs.cloudRun.dialog.workspaceOption', { name: w.name, state: t(WORKSPACE_STATE_KEYS[w.state]) })}
              </option>
            ))}
          </select>
        )}
        {holding.length > 0 && <p id={`${id}-workspace-hint`} className="text-label-sm text-foreground/70">{t('specs.cloudRun.dialog.workspaceHint')}</p>}
        <ShellLink href={newWorkspace} className="self-start text-label-sm underline underline-offset-2" data-run-create-workspace="">{t('specs.cloudRun.dialog.createWorkspace')}</ShellLink>
      </div>

      <TextField
        id={`${id}-base`}
        label={t('specs.cloudRun.dialog.baseBranch')}
        hint={t(values.mode === 'chat' ? 'specs.cloudRun.dialog.baseBranchReadOnly' : 'specs.cloudRun.dialog.baseBranchHint', { branch: repository?.defaultBranch ?? 'main' })}
        value={values.baseBranch}
        maxLength={255}
        autoComplete="off"
        spellCheck={false}
        placeholder={repository?.defaultBranch ?? 'main'}
        className="font-mono"
        onChange={event => onChange({ baseBranch: event.target.value })}
        data-run-field="baseBranch"
      />

      <TextField
        id={`${id}-budget`}
        label={t('specs.cloudRun.dialog.budget')}
        hint={t('specs.cloudRun.dialog.budgetHint', { max: options.maxBudgetUsd })}
        error={budgetProblem ? t(budgetProblem.key, budgetProblem.values) : null}
        value={values.budget}
        inputMode="decimal"
        autoComplete="off"
        onChange={event => onChange({ budget: event.target.value })}
        data-run-field="budget"
      />

      {mayChooseModel(modelWords) && (
        <div className="flex flex-col gap-1.5" data-run-field="model">
          <ModelWordSelect id={`${id}-model`} value={values.model ?? itemModel} words={modelWords} selectClass={field} onChange={model => onChange({ model })} />
        </div>
      )}

      <fieldset className="flex flex-col gap-1 text-label-sm">
        <legend className="mb-1 font-medium">{t('specs.cloudRun.dialog.mode')}</legend>
        <label className="flex items-start gap-2">
          <input type="radio" name={`${id}-mode`} value="code" checked={values.mode === 'code'} onChange={() => onChange({ mode: 'code' })} className="mt-0.5" data-run-mode="code" />
          <span>{t('specs.cloudRun.dialog.modeCode')}</span>
        </label>
        <label className="flex items-start gap-2">
          <input type="radio" name={`${id}-mode`} value="chat" checked={values.mode === 'chat'} onChange={() => onChange({ mode: 'chat' })} className="mt-0.5" data-run-mode="chat" />
          <span>{t('specs.cloudRun.dialog.modeChat')}</span>
        </label>
      </fieldset>

      {values.mode !== 'chat' && (
        <label className="flex items-center gap-2 text-label-sm">
          <input type="checkbox" checked={values.openPullRequest} onChange={event => onChange({ openPullRequest: event.target.checked })} data-run-field="openPullRequest" />
          {t('specs.cloudRun.dialog.openPullRequest')}
        </label>
      )}

      {options.waitsForOpen.length > 0 && (
        <div className="flex flex-col gap-1 rounded-md border border-border bg-foreground/[0.03] p-3 text-label-sm" data-run-waits-for="">
          <p className="font-medium">{t('specs.cloudRun.dialog.waitsFor')}</p>
          <ul className="flex flex-col gap-0.5">
            {options.waitsForOpen.slice(0, 20).map(d => (
              <li key={d.key} className="flex flex-wrap gap-2">
                <span className="font-mono">{d.key}</span>
                <span className="min-w-0 break-words" {...nameProps(d.title, 120)} />
              </li>
            ))}
          </ul>
          {options.waitsForOpen.length > 20 && <p>{t('specs.cloudRun.dialog.waitsForMore', { count: options.waitsForOpen.length - 20 })}</p>}
        </div>
      )}
      {assumptions.length > 0 && (
        <div className="flex min-w-0 flex-col gap-1.5 rounded-md border border-border bg-foreground/[0.03] p-3 text-label-sm" data-run-assumptions={assumptions.length}>
          <p className="font-medium">{t('specs.cloudRun.dialog.assumptions')}</p>
          <AssumptionList orgSlug={orgSlug} projectKey={projectKey} assumptions={assumptions.slice(0, 20)} />
          {assumptions.length > 20 && <p>{t('specs.cloudRun.dialog.assumptionsMore', { count: assumptions.length - 20 })}</p>}
        </div>
      )}
      {fixedHere.length > 0 && (
        <div className="flex min-w-0 flex-col gap-1.5 rounded-md border border-border bg-foreground/[0.03] p-3 text-label-sm" data-run-fixes={fixedHere.length}>
          <p className="font-medium">{t('specs.oddities.item.fixes')}</p>
          <OddityList orgSlug={orgSlug} projectKey={projectKey} oddities={fixedHere} />
        </div>
      )}
      {changedHere.length > 0 && (
        <div className="flex min-w-0 flex-col gap-1.5 rounded-md border border-border bg-foreground/[0.03] p-3 text-label-sm" data-run-changes={changedHere.length}>
          <p className="font-medium">{t('specs.oddities.item.changes')}</p>
          <OddityList orgSlug={orgSlug} projectKey={projectKey} oddities={changedHere} />
        </div>
      )}
      {left.length > 0 && (
        <div className="flex min-w-0 flex-col gap-1.5 rounded-md border border-border bg-foreground/[0.03] p-3 text-label-sm" data-run-oddities={left.length}>
          <p className="font-medium">{t('specs.oddities.item.run')}</p>
          <OddityList orgSlug={orgSlug} projectKey={projectKey} oddities={left} />
        </div>
      )}
    </fieldset>
  )
}

export interface RunInCloudDialogProps {
  client: SpecsClient
  orgId: string
  orgSlug: string
  projectId: string
  projectKey: string
  itemKey: string
  /** CWK-7: the word that the item names its model by; absent: Recommended. */
  model?: ModelWord
  /** What the run does with the item (`runWords`). */
  about: Words
  /** What stands before it: why this item, when the person asked for the next one (CWK-8). */
  lead?: ReactNode
  /** A workspace the person just created for this (WEB-04's way back): picked when it holds a repository. */
  preferWorkspaceId?: string | null
  /** REG-4: while there are any, the dialog lists them and its button says **Start anyway**. */
  assumptions?: readonly WorkItemAssumption[]
  oddities?: readonly WorkItemOddity[]
  onClose(): void
  /** The run was created (202): the dialog is closed by the page. */
  onStarted(run: CloudRun): void
  /** **View run**: the item's active run. */
  onView(runId: string | null): void
}

type Load = { kind: 'loading' } | { kind: 'ready'; options: CloudRunOptions } | { kind: 'failed'; problem: SpecsProblem }

export function RunInCloudDialog({ client, orgId, orgSlug, projectId, projectKey, itemKey, model, about, lead, preferWorkspaceId = null, assumptions, oddities, onClose, onStarted, onView }: RunInCloudDialogProps) {
  const { t } = useTranslation()
  const [load, setLoad] = useState<Load>({ kind: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [values, setValues] = useState<RunFields | null>(null)
  const [budgetProblem, setBudgetProblem] = useState<SpecsProblem | null>(null)
  const [problem, setProblem] = useState<CreateProblem | null>(null)
  const [busy, setBusy] = useState(false)
  // what the person agreed to after a refusal (taking the item over, starting although it waits), kept for the next try
  const flags = useRef<{ takeOver?: boolean; force?: boolean }>({})
  const open = useRef(true)
  const params = useMemo(() => ({ orgId, key: itemKey }), [orgId, itemKey])
  const modelWords = useModelWords(client, orgId, projectId)
  const [submitter] = useState(() => new Submitter<CreateCloudRunBody, { run: CloudRun }>((body, idempotencyKey) => client.call('specs.cloudRuns.create', { params, body }, { idempotencyKey })))

  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
    }
  }, [])

  useEffect(() => {
    let live = true
    setLoad({ kind: 'loading' })
    client.call('specs.cloudRuns.options', { params }).then(
      (options) => {
        if (!live) return
        setLoad({ kind: 'ready', options })
        setValues(v => v ?? initialFields(options, preferWorkspaceId))
      },
      (error) => {
        if (live) setLoad({ kind: 'failed', problem: specsProblem(error) })
      },
    )
    return () => {
      live = false
    }
  }, [client, params, attempt, preferWorkspaceId])

  const options = load.kind === 'ready' ? load.options : null
  const activeRunId = problem?.next === 'view' ? (problem.runId ?? options?.activeRunId ?? null) : (options?.activeRunId ?? null)
  const waits = (options?.waitsForOpen.length ?? 0) > 0
  const ready = !!options && !!values && values.workspaceId !== '' && values.repositoryId !== '' && !activeRunId

  async function start(extra: { takeOver?: boolean; force?: boolean } = {}) {
    if (!values || !options || busy) return
    const budget = parseBudget(values.budget, options.maxBudgetUsd)
    if ('problem' in budget) {
      setBudgetProblem(budget.problem)
      return
    }
    setBudgetProblem(null)
    flags.current = { ...flags.current, ...extra, ...(waits ? { force: true } : {}) }
    setBusy(true)
    setProblem(null)
    const outcome = await submitter.submit(createBody(values, budget.value, flags.current))
    if (!open.current || outcome.kind === 'busy') return
    setBusy(false)
    if (outcome.kind === 'done') {
      onStarted(outcome.value.run)
      return
    }
    const found = createProblem(outcome.error)
    if (!found.silent) setProblem(found)
  }

  let actions
  if (activeRunId) {
    actions = (
      <>
        <SecondaryButton onClick={onClose}>{t('specs.cloudRun.dialog.close')}</SecondaryButton>
        <PrimaryButton onClick={() => onView(activeRunId)} data-run-view="">{t('specs.cloudRun.button.view')}</PrimaryButton>
      </>
    )
  } else if (problem?.next === 'takeOver') {
    actions = (
      <>
        <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.cloudRun.dialog.cancel')}</SecondaryButton>
        <PrimaryButton onClick={() => void start({ takeOver: true })} disabled={busy} data-run-take-over="">{t('specs.cloudRun.dialog.takeOver')}</PrimaryButton>
      </>
    )
  } else if (problem?.next === 'force') {
    actions = (
      <>
        <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.cloudRun.dialog.cancel')}</SecondaryButton>
        <PrimaryButton onClick={() => void start({ force: true })} disabled={busy} data-run-force="">{t('specs.cloudRun.dialog.startAnyway')}</PrimaryButton>
      </>
    )
  } else {
    actions = (
      <>
        <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.cloudRun.dialog.cancel')}</SecondaryButton>
        <PrimaryButton type="submit" disabled={!ready || busy} aria-disabled={!ready || busy} data-run-start="">
          {busy ? t('specs.cloudRun.dialog.starting') : waits || (assumptions?.length ?? 0) > 0 ? t('specs.cloudRun.dialog.startAnyway') : t('specs.cloudRun.button.run')}
        </PrimaryButton>
      </>
    )
  }

  return (
    <SettingsDialog
      name="run-in-cloud"
      wide
      title={t('specs.cloudRun.dialog.title', { key: itemKey })}
      description={<>{lead && <p className="mb-2 [overflow-wrap:anywhere]">{lead}</p>}<p>{values?.mode === 'chat' ? t('specs.cloudRun.dialog.descriptionReadOnly') : t(about.key, about.values)}</p></>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void start()}
      actions={actions}
    >
      {load.kind === 'loading' && <LoadingStatus>{t('specs.cloudRun.dialog.loading')}</LoadingStatus>}
      {load.kind === 'failed' && <SpecsProblemNotice problem={load.problem} onRetry={() => setAttempt(n => n + 1)} />}
      {options && activeRunId && <Notice tone="info"><span data-run-active="">{t('specs.cloudRun.errors.runActive')}</span></Notice>}
      {options && values && !activeRunId && (
        <RunInCloudForm
          orgSlug={orgSlug}
          projectKey={projectKey}
          itemKey={itemKey}
          options={options}
          values={values}
          budgetProblem={budgetProblem}
          busy={busy}
          itemModel={model}
          modelWords={modelWords}
          assumptions={assumptions}
          oddities={oddities}
          onChange={(next) => {
            setValues(v => (v ? { ...v, ...next } : v))
            if ('budget' in next) setBudgetProblem(null)
            if (problem && !problem.next) setProblem(null)
          }}
        />
      )}
      {/* A run that is active and whose id the answer left out can't be opened from here, so the words stay */}
      {problem && !activeRunId && (
        <div data-run-problem={problem.key}>
          <Notice>{t(problem.key, problem.values)}</Notice>
        </div>
      )}
      {busy && <p role="status" className="sr-only">{t('specs.cloudRun.dialog.starting')}</p>}
    </SettingsDialog>
  )
}
