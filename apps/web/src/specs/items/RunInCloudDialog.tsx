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
 * - The button also works without a workspace: it makes one, whose page shows what the
 *   repository brings along and comes back here, where the run starts by itself (`keepRun`, `keptRun`).
 * - It says when no AI provider is connected (`run-model.tsx`), and waits for one where the workspace is made for the run.
 * - One `Idempotency-Key` per submission (`Submitter`): a retry after a lost answer creates one run.
 * - A refusal is said in words (`createProblem`) with what comes next: **View run** for `run_active`, **Take over and
 *   run** for `assigned_to_other`, **Start anyway** for new open items it waits for.
 */
import { LoadingStatus } from '../../shell/LoadingState'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { CloudRun, CloudRunMode, CloudRunOptions, CreateCloudRunBody, ModelWord, WorkItemAssumption, WorkItemOddity } from '@nexgile/platform-client'
import { amountText } from '../typed-numbers'
import { createProblem as workspaceProblem } from '../../cloud/agents/new-workspace'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { serverNow } from '../../server-clock'
import { navigateShell } from '../../shell/router'
import { SpecsProblemNotice } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useModelWords, type ModelWordsHere } from '../model-words/use-model-words'
import { confirmIn, tabStorage, workspaceMaker } from '../new-workspace'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { Submitter } from '../submission'
import { choiceFor, createProblem, forgetRun, isAboutFolded, keepRun, keptRun, parseBudget, runInWorkspaceHref, type CreateProblem } from './cloud-run-model'
import { runSentences, type Words } from './model'
import { mustConnectFirst, RunNeedsModel, useRunModel } from './run-model'
import { RunInCloudFields } from './RunInCloudFields'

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
  return { ...choice, baseBranch: '', budget: amountText(options.defaultBudgetUsd), mode: 'code', openPullRequest: options.openPullRequestDefault }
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

/** The fields as they were when the person pressed the button and a workspace had to be made first. */
export const fieldsOf = (body: CreateCloudRunBody): RunFields => ({
  workspaceId: body.workspaceId,
  repositoryId: body.repositoryId,
  baseBranch: body.baseBranch ?? '',
  budget: body.budgetUsd === undefined ? '' : amountText(body.budgetUsd),
  mode: body.mode ?? 'code',
  openPullRequest: body.openPullRequest ?? true,
  ...(body.model ? { model: body.model } : {}),
})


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
  modelWords?: ModelWordsHere | null
  /** REG-4: what the item's requirements rest on that nobody confirmed. */
  assumptions?: readonly WorkItemAssumption[]
  /** IMP-7: what looks wrong in the item's code; the run is told of it. */
  oddities?: readonly WorkItemOddity[]
  onChange(next: Partial<RunFields>): void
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
  /** Back from the page of the workspace that was made for this: what the button was pressed for, once. */
  const [kept] = useState(() => (preferWorkspaceId && typeof window !== 'undefined' ? keptRun(tabStorage(), itemKey, preferWorkspaceId, serverNow())?.body ?? null : null))
  const [newWorkspace] = useState(() => workspaceMaker(client, orgId))
  const open = useRef(true)
  const params = useMemo(() => ({ orgId, key: itemKey }), [orgId, itemKey])
  const modelWords = useModelWords(client, orgId, projectId)
  const runModel = useRunModel(orgId)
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
        setValues(v => v ?? (kept && options.workspaces.some(w => w.id === kept.workspaceId) ? fieldsOf(kept) : initialFields(options, preferWorkspaceId)))
      },
      (error) => {
        if (live) setLoad({ kind: 'failed', problem: specsProblem(error) })
      },
    )
    return () => {
      live = false
    }
  }, [client, params, attempt, preferWorkspaceId, kept])

  const options = load.kind === 'ready' ? load.options : null
  const activeRunId = problem?.next === 'view' ? (problem.runId ?? options?.activeRunId ?? null) : (options?.activeRunId ?? null)
  const waits = (options?.waitsForOpen.length ?? 0) > 0
  const ready = !!options && !!values && values.repositoryId !== '' && !activeRunId && !mustConnectFirst(runModel, values.workspaceId)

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
    if (values.workspaceId === '') return makeWorkspace(values, budget.value, options)
    const outcome = await submitter.submit(createBody(values, budget.value, flags.current))
    if (!open.current || outcome.kind === 'busy') return
    setBusy(false)
    if (outcome.kind === 'done') {
      forgetRun(tabStorage()) // one that waits for a workspace of an earlier press is done with
      onStarted(outcome.value.run)
      return
    }
    const found = createProblem(outcome.error)
    if (!found.silent) setProblem(found)
  }

  /** A workspace for the repository; its page comes back to the item once the person confirmed what the repository brings along. */
  async function makeWorkspace(chosen: RunFields, budgetUsd: number, { repositories }: CloudRunOptions) {
    try {
      const workspaceId = await newWorkspace({ id: chosen.repositoryId, fullName: repositories.find(r => r.id === chosen.repositoryId)?.fullName ?? '' })
      if (!open.current) return
      keepRun(tabStorage(), { itemKey, body: createBody({ ...chosen, workspaceId }, budgetUsd, flags.current) }, serverNow())
      navigateShell(confirmIn(orgSlug, workspaceId, runInWorkspaceHref(orgSlug, projectKey, itemKey, workspaceId)))
    } catch (error) {
      if (!open.current) return
      const { key, values: words } = workspaceProblem(error)
      setProblem({ key, ...(words ? { values: words } : {}) })
      setBusy(false)
    }
  }

  // The button was pressed before the workspace was there, so nobody presses it again. Not when something came up since: that is read first
  const goesOn = !!kept && ready && values.workspaceId === kept.workspaceId && (!waits || kept.force === true)
  const wentOn = useRef(false)
  useEffect(() => {
    if (kept) forgetRun(tabStorage())
  }, [kept])
  useEffect(() => {
    if (!goesOn || wentOn.current) return
    wentOn.current = true
    flags.current = { ...(kept.takeOver ? { takeOver: true } : {}), ...(kept.force ? { force: true } : {}) }
    void start()
  })

  const fields: RunInCloudFormProps | null = options && values && !activeRunId ? {
    orgSlug, projectKey, itemKey, options, values, budgetProblem, busy, modelWords, assumptions, oddities,
    itemModel: model,
    onChange: (next) => {
      setValues(v => (v ? { ...v, ...next } : v))
      if ('budget' in next) setBudgetProblem(null)
      if (problem && !problem.next) setProblem(null)
    },
  } : null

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
      description={<>{lead && <p className="mb-2 [overflow-wrap:anywhere]">{lead}</p>}<p>{runSentences(about, values).map(one => t(one.key, one.values)).join(' ')}</p></>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void start()}
      actions={actions}
    >
      {load.kind === 'loading' && <LoadingStatus>{t('specs.cloudRun.dialog.loading')}</LoadingStatus>}
      {load.kind === 'failed' && <SpecsProblemNotice problem={load.problem} onRetry={() => setAttempt(n => n + 1)} />}
      {options && activeRunId && <Notice tone="info"><span data-run-active="">{t('specs.cloudRun.errors.runActive')}</span></Notice>}
      {fields && fields.options.repositories.length > 0 && <RunNeedsModel model={runModel} workspaceId={fields.values.workspaceId} />}
      {fields && <RunInCloudFields {...fields} showFolded={isAboutFolded(problem)} />}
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
