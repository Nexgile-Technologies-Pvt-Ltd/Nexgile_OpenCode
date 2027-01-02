/**
 * Run in cloud on a work item (HND-02 step 8), without React: what the button says, the dialog's choices and checks, the
 * words of a refused request and of a run's end, and who sees Stop. `RunInCloudButton`, `RunInCloudDialog` and
 * `CloudRunPanel` draw it; `cloud-run-model.test.ts` checks it.
 */
import { CLOUD_RUN_ERRORS, CLOUD_RUN_STEP_LIMITS, CLOUD_RUN_WAITING_LIMIT_KEY, isActiveCloudRunStatus, type CloudRun, type CloudRunHeldBy, type CloudRunOptions, type CloudRunStatus, type CreateCloudRunBody, type WorkItem, type WorkItemStatus } from '@nexgile/platform-client'
import { readAmount, twoWays } from '../typed-numbers'
import { budgetWords } from '../../budgets/refusal'
import { codeOf, invalidFields, retryAfterOf, statusOf } from '../../shell/errors'
import { newWorkspacePath, workspacePath } from '../../cloud/agents/agents-model'
import { confirmIn, keepStart, keptStart } from '../new-workspace'
import { workItemPath } from '../paths'
import { formatDollars } from '../../format'
import { specsProblem, type SpecsProblem } from '../specs-errors'

/** How often the panel reads an active run again (the item's own events also read it). */
export const CLOUD_RUN_POLL_MS = 5_000

/** The words of each status in the panel (announced politely when it changes). */
export const RUN_STATUS_KEYS: Readonly<Record<CloudRunStatus, string>> = {
  queued: 'specs.cloudRun.status.queued',
  starting: 'specs.cloudRun.status.starting',
  running: 'specs.cloudRun.status.running',
  needs_you: 'specs.cloudRun.status.needsYou',
  finished: 'specs.cloudRun.status.finished',
  failed: 'specs.cloudRun.status.failed',
  stopped: 'specs.cloudRun.status.stopped',
  refused: 'specs.cloudRun.status.refused',
}

/** Its thread has not begun: a workspace works on a few threads at a time. */
export function waitsForTurn(run: Pick<CloudRun, 'status' | 'threadState'>): boolean {
  return run.status === 'running' && run.threadState === 'queued'
}

/** A new thread is queued for a moment while its folder is made; only after that does it wait for other threads. */
const TURN_COMES_MS = 10_000

export function waitsForOthers(run: Pick<CloudRun, 'status' | 'threadState' | 'startedAt' | 'changes'>, now: number): boolean {
  const since = Math.max(...[run.startedAt, ...run.changes.map((change) => change.at)].map((at) => (at ? Date.parse(at) : 0)))
  return waitsForTurn(run) && now - since >= TURN_COMES_MS
}

/**
 * What the thread of a finished run does now: the workspace's agent, or a person there, may give it more to do. The run
 * stays Finished; its cost goes on.
 */
export function threadGoesOn(run: Pick<CloudRun, 'status' | 'threadState'>): 'works' | 'asks' | null {
  if (run.status !== 'finished') return null
  if (run.threadState === 'working' || run.threadState === 'queued') return 'works'
  return run.threadState === 'needs_you' || run.threadState === 'blocked' ? 'asks' : null
}

/** It has not begun: the tasks of its story wait for others, and it starts by itself when those are done. */
export const waitsForWork = (run: Pick<CloudRun, 'status' | 'waitsFor'>): boolean => run.status === 'queued' && run.waitsFor.length > 0

/** It has not begun: a limit of the organisation leaves no room, and it starts by itself when there is some. */
export const waitsForRoom = (run: Pick<CloudRun, 'status' | 'heldBy'>): CloudRunHeldBy | null => (run.status === 'queued' ? run.heldBy : null)

/** What the panel says about a run that waits for room. */
export const HELD_KEYS: Readonly<Record<CloudRunHeldBy, string>> = {
  active_runs: 'specs.cloudRun.panel.heldByRuns',
  daily_budget: 'specs.cloudRun.panel.heldByBudget',
}

/** The words of a run's status: a run is running for the server from its thread's first word, also when that is "queued". */
export function runStatusKey(run: Pick<CloudRun, 'status' | 'threadState' | 'waitsFor' | 'heldBy'>): string {
  if (waitsForWork(run)) return 'specs.cloudRun.status.waiting'
  if (waitsForRoom(run)) return 'specs.cloudRun.status.held'
  return RUN_STATUS_KEYS[waitsForTurn(run) ? 'queued' : run.status]
}

export interface RunButtonState {
  /** `view` while the item has an active run: the button opens the run instead. */
  kind: 'run' | 'view'
  disabled: boolean
  /** Why it is disabled (the button's description). */
  reasonKey: string | null
  /** Running it is not the item's next step (its pull request waits for a review): the button does not stand out. */
  quiet?: boolean
}

/**
 * The button on the item: **View run** while a run is active (for anyone who sees the item), else **Run in cloud**,
 * disabled with its reason for a Done or Canceled item and for someone who may not change the item.
 */
export function runButtonState(input: { status: WorkItemStatus; canWrite: boolean; activeRunId: string | null }): RunButtonState {
  if (input.activeRunId) return { kind: 'view', disabled: false, reasonKey: null }
  if (input.status === 'done' || input.status === 'canceled') return { kind: 'run', disabled: true, reasonKey: 'specs.cloudRun.button.closed' }
  if (!input.canWrite) return { kind: 'run', disabled: true, reasonKey: 'specs.cloudRun.button.noRights' }
  return { kind: 'run', disabled: false, reasonKey: null, ...(input.status === 'in_review' ? { quiet: true } : {}) }
}

/** The person's workspaces that hold `repositoryId`. */
export function workspacesFor(options: Pick<CloudRunOptions, 'workspaces'>, repositoryId: string): CloudRunOptions['workspaces'] {
  return options.workspaces.filter(w => w.repositories.includes(repositoryId))
}

export interface DialogChoice {
  workspaceId: string
  repositoryId: string
}

type Choices = Pick<CloudRunOptions, 'workspaces' | 'defaultWorkspaceId' | 'repositories' | 'defaultRepositoryId'>

/**
 * The dialog's first choice: the repository where the work of the item's spec went so far, in the default workspace (the
 * person's most recently used one that holds a repository of the project) or another that holds it. Without such a
 * repository, the default workspace and the first of the project's repositories it holds; without a workspace, the
 * project's first repository.
 */
export function firstChoice(options: Choices): DialogChoice {
  const usual = options.defaultRepositoryId
  if (usual && workspacesFor(options, usual).length > 0) return { workspaceId: workspaceAfterRepository(options, usual, options.defaultWorkspaceId ?? ''), repositoryId: usual }
  const workspace = options.workspaces.find(w => w.id === options.defaultWorkspaceId) ?? options.workspaces[0]
  const repositoryId = options.repositories.find(r => workspace?.repositories.includes(r.id))?.id ?? options.repositories[0]?.id ?? ''
  return { workspaceId: workspace?.id ?? '', repositoryId }
}

/** After the repository changed: the workspace stays when it holds it, else the first that does (or none). */
export function workspaceAfterRepository(options: Pick<CloudRunOptions, 'workspaces' | 'defaultWorkspaceId'>, repositoryId: string, workspaceId: string): string {
  const holding = workspacesFor(options, repositoryId)
  if (holding.some(w => w.id === workspaceId)) return workspaceId
  return (holding.find(w => w.id === options.defaultWorkspaceId) ?? holding[0])?.id ?? ''
}

/** The budget as typed: a number above 0 and at most `max` (USD), else the words saying so. */
export function parseBudget(text: string, max: number): { value: number } | { problem: SpecsProblem } {
  const two = twoWays(text)
  if (two) return { problem: two }
  const typed = readAmount(text) ?? Number.NaN
  // In cents, before it is checked: less than half a cent is no budget
  const value = Math.round(typed * 100) / 100
  if (!Number.isFinite(value) || value <= 0 || typed > max) return { problem: { key: 'specs.cloudRun.errors.budgetInvalid', values: { max } } }
  return { value }
}

/** A refusal of the create route, with what the dialog offers next. */
export interface CreateProblem extends SpecsProblem {
  /** `view`: the item has a run (open it); `takeOver`: assigned to someone else; `force`: start although it waits. */
  next?: 'view' | 'takeOver' | 'force'
  /** The active run (409 `run_active`). */
  runId?: string
}

function details(error: unknown): Record<string, unknown> {
  const d = (error as { details?: unknown } | null)?.details
  return d && typeof d === 'object' && !Array.isArray(d) ? (d as Record<string, unknown>) : {}
}

const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null)

/** A person's runs of the last hour are used up: says after how many minutes the next one may start, when the server did. */
function tooManyRuns(error: unknown): CreateProblem {
  const seconds = retryAfterOf(error, 0)
  return seconds > 0 ? { key: 'specs.cloudRun.errors.rateLimitedFor', values: { minutes: Math.ceil(seconds / 60) } } : { key: 'specs.cloudRun.errors.rateLimited' }
}

/** The words of a refused Run in cloud, and what the dialog offers next. */
export function createProblem(error: unknown): CreateProblem {
  const code = codeOf(error)
  const d = details(error)
  switch (code) {
    case 'run_active':
      return { key: 'specs.cloudRun.errors.runActive', next: 'view', ...(str(d.runId) ? { runId: str(d.runId)! } : {}) }
    case 'assigned_to_other':
      return str(d.assigneeName) ? { key: 'specs.cloudRun.errors.assignedToOther', values: { name: str(d.assigneeName)! }, next: 'takeOver' } : { key: 'specs.cloudRun.errors.assignedToSomeone', next: 'takeOver' }
    case 'waits_for_open': {
      const keys = Array.isArray(d.keys) ? d.keys.filter((k): k is string => typeof k === 'string') : []
      return { key: 'specs.cloudRun.errors.waitsForOpen', values: { keys: keys.join(', ') }, next: 'force' }
    }
    case 'item_closed':
      return { key: 'specs.cloudRun.errors.itemClosed' }
    case 'budget_invalid':
      return { key: 'specs.cloudRun.errors.budgetInvalid', values: { max: typeof d.max === 'number' ? d.max : '' } }
    case 'feature_disabled':
      return { key: 'specs.cloudRun.errors.featureDisabled' }
    case 'quota_exceeded':
      if (d.limitKey === CLOUD_RUN_WAITING_LIMIT_KEY) return { key: 'specs.cloudRun.errors.waitingRuns', values: { limit: typeof d.limit === 'number' ? d.limit : '' } }
      return budgetWords(error) ?? { key: 'specs.cloudRun.errors.quotaExceeded' }
    case 'rate_limited':
      return tooManyRuns(error)
    case 'forbidden':
      return { key: 'specs.cloudRun.errors.workspaceForbidden', notAllowed: true }
    case 'not_found':
      return { key: 'specs.cloudRun.errors.workspaceNotFound', gone: true }
    case 'validation_failed':
      return { key: invalidFields(error).includes('baseBranch') ? 'specs.cloudRun.errors.branchInvalid' : 'specs.cloudRun.errors.repositoryNotInWorkspace' }
  }
  if (statusOf(error) === 429) return tooManyRuns(error)
  return specsProblem(error)
}

/** Why **Ask for a change** was refused (CWK-2). */
export function changeProblem(error: unknown): SpecsProblem {
  const d = details(error)
  switch (codeOf(error)) {
    case 'run_active':
      return { key: 'specs.cloudRun.change.runActive' }
    case 'run_takes_no_change':
      if (d.reason === 'merged') return { key: 'specs.cloudRun.change.merged' }
      if (d.reason === 'rounds') return { key: 'specs.cloudRun.change.rounds', values: { max: CLOUD_RUN_STEP_LIMITS.rounds - 1 } }
      return { key: d.reason === 'no_thread' ? 'specs.cloudRun.errors.threadGone' : 'specs.cloudRun.errors.takesNoChange' }
    case 'item_closed':
      return { key: 'specs.cloudRun.change.itemClosed' }
    case 'secret_in_comment':
      return { key: 'specs.cloudRun.change.secret' }
    case 'not_found':
      return { key: 'specs.cloudRun.change.gone', gone: true }
    case 'forbidden':
    case 'feature_disabled':
    case 'quota_exceeded':
      return createProblem(error)
  }
  return specsProblem(error)
}

/** Why a run ended (its `errorCode`), in words; null for a run that did not end on an error. */
export function runEndKey(run: Pick<CloudRun, 'status' | 'errorCode'>): string | null {
  if (run.status !== 'failed' && run.status !== 'stopped' && run.status !== 'refused') return null
  if (run.errorCode && Object.hasOwn(CLOUD_RUN_ERRORS, run.errorCode)) return CLOUD_RUN_ERRORS[run.errorCode as keyof typeof CLOUD_RUN_ERRORS]
  return 'specs.cloudRun.errors.other'
}

/** How long after a run finished its pull request may still be on its way (the platform's `NO_PR_GRACE_MS`, and some). */
export const PULL_REQUEST_GRACE_MS = 75_000

/** Whether a run finished a moment ago without a pull request: one, or the video of its last step, may still come, so the page reads it again soon. */
export function endedJustNow(run: Pick<CloudRun, 'status' | 'mode' | 'prUrl' | 'finishedAt'>, now: number): boolean {
  if (run.status !== 'finished' || run.mode === 'chat' || run.prUrl || !run.finishedAt) return false
  return now - Date.parse(run.finishedAt) < PULL_REQUEST_GRACE_MS
}

/**
 * Whether a finished run's pull request is still being looked up: the runner reports Finished first and the branch's
 * pull request a moment later. Until then the page says so, instead of "without a pull request". Not when nobody asked for one: its last step says that.
 */
export function awaitsPullRequest(run: Pick<CloudRun, 'status' | 'mode' | 'prUrl' | 'finishedAt' | 'steps'>, now: number): boolean {
  return endedJustNow(run, now) && !run.steps.some((step) => step.step === 'pull_request' && step.reason === 'not_wanted')
}

/**
 * Who sees **Stop** on an active run: the person who asked, and an Admin or owner of the project (`members.manage`).
 * The workspace's owner may stop it too; the route decides, and refuses anyone else with 403.
 */
export function canStop(run: Pick<CloudRun, 'status' | 'requestedBy'>, me: string, allowed: readonly string[]): boolean {
  return isActiveCloudRunStatus(run.status) && (run.requestedBy === me || allowed.includes('members.manage'))
}

/**
 * The run's workspace (WEB-05), opened on the project of the run, where the thread's card is. A workspace of several
 * repositories has a project for each, and by itself it opens on the one a person used last. The run knows its project by
 * the id; the project's page finds it by that too and goes on under the project's own address, with the thread open beside its chat:
 * the chat opens at its end, and what the thread asks stands further up. Null for somebody who
 * cannot open that workspace: it is a person's own, and most who see the item would only read "Page not found".
 */
export function openThreadHref(orgSlug: string, run: Pick<CloudRun, 'workspaceId' | 'workspaceName' | 'mayOpen' | 'threadId' | 'runnerProjectId'>): string | null {
  if (!run.threadId || run.workspaceName === null || !run.mayOpen) return null
  const path = workspacePath(orgSlug, run.workspaceId)
  return run.runnerProjectId ? `${path}?route=${encodeURIComponent(`projects/project/${run.runnerProjectId}`)}&thread=${encodeURIComponent(run.threadId)}` : path
}

/**
 * Where a run refused for an untrusted checkout is put right: the workspace's page, which has its owner trust the
 * repository and comes back to the item with the dialog open on that workspace. Null for any other end.
 */
export function trustHref(orgSlug: string, projectKey: string, run: Pick<CloudRun, 'errorCode' | 'itemKey' | 'workspaceId' | 'workspaceName' | 'mayOpen'>): string | null {
  if (run.errorCode !== 'folder_not_trusted' || run.itemKey === null || run.workspaceName === null || !run.mayOpen) return null
  return confirmIn(orgSlug, run.workspaceId, runInWorkspaceHref(orgSlug, projectKey, run.itemKey, run.workspaceId))
}

/** Where a run refused for paused threads is put right: the workspace, which offers Resume. Null for any other end. */
export function resumeHref(orgSlug: string, run: Pick<CloudRun, 'errorCode' | 'workspaceId' | 'workspaceName' | 'mayOpen'>): string | null {
  return run.errorCode === 'paused' && run.workspaceName !== null && run.mayOpen ? workspacePath(orgSlug, run.workspaceId) : null
}

/** The newest active run of a list (newest first), or null. */
export function activeRunOf(runs: readonly CloudRun[]): CloudRun | null {
  return runs.find(r => isActiveCloudRunStatus(r.status)) ?? null
}

/** The item page's query that opens the dialog (the way back from a new workspace). */
export const RUN_IN_CLOUD_PARAM = 'runInCloud'
/** The workspace WEB-04 just created, added to the way back (the dialog picks it). */
export const CREATED_WORKSPACE_PARAM = 'workspace'

/** The item page with the dialog open. */
export function runInCloudHref(orgSlug: string, projectKey: string, itemKey: string): string {
  return `${workItemPath(orgSlug, projectKey, itemKey)}?${RUN_IN_CLOUD_PARAM}=1`
}

/**
 * A run that did not get to its end can be tried again by who may change the item, while the item still has the work to do. Another run of
 * it that is at work by then is said by the dialog. A run of a whole story is not one of its item alone.
 */
export function mayTryAgain(run: Pick<CloudRun, 'status' | 'itemKeys'>, item: Pick<WorkItem, 'status'>, mayEdit: boolean): boolean {
  if (!mayEdit || run.itemKeys.length > 1) return false
  return (run.status === 'failed' || run.status === 'stopped' || run.status === 'refused') && item.status !== 'done' && item.status !== 'canceled' && item.status !== 'in_review'
}

/** Whether the address asks for the dialog, and the workspace to pick (a workspace created for it). */
export function runInCloudRequest(search: string): { open: boolean; workspaceId: string | null } {
  const params = new URLSearchParams(search)
  if (params.get(RUN_IN_CLOUD_PARAM) !== '1') return { open: false, workspaceId: null }
  const workspaceId = params.get(CREATED_WORKSPACE_PARAM)
  return { open: true, workspaceId: workspaceId && /^[0-9a-f-]{36}$/i.test(workspaceId) ? workspaceId : null }
}

/** **Create a workspace**: WEB-04's page with the repository chosen, coming back to this item with the dialog open. */
export function createWorkspaceHref(orgSlug: string, projectKey: string, itemKey: string, repository: string | null): string {
  return newWorkspacePath(orgSlug, { ...(repository ? { repository } : {}), returnTo: runInCloudHref(orgSlug, projectKey, itemKey) })
}

/** The first choice, preferring a workspace the person just created when it holds a repository of the project. */
export function choiceFor(options: Choices, preferWorkspaceId: string | null): DialogChoice {
  const preferred = preferWorkspaceId ? options.workspaces.find(w => w.id === preferWorkspaceId) : undefined
  if (!preferred) return firstChoice(options)
  const usual = options.defaultRepositoryId
  return firstChoice({ ...options, defaultWorkspaceId: preferred.id, defaultRepositoryId: usual && preferred.repositories.includes(usual) ? usual : null })
}

/** What the run spent against its budget. */
export function costValues(run: Pick<CloudRun, 'spentUsd' | 'budgetUsd'>): { spent: string; budget: string } {
  return { spent: formatDollars(run.spentUsd ?? 0), budget: formatDollars(run.budgetUsd) }
}

/* While a new workspace gets ready, its owner confirms what the repository brings along, and comes back to the item (`new-workspace.ts`). */

const KEPT_RUN = 'nexgile.run-in-cloud'

export interface KeptRun {
  itemKey: string
  body: CreateCloudRunBody
}

export const keepRun = (storage: Pick<Storage, 'setItem'> | null, run: KeptRun, now: number): void => keepStart(storage, KEPT_RUN, run, now)

/** What the person pressed the button for, for this item and workspace; null when it is somebody else's address, or an old one. */
export function keptRun(storage: Pick<Storage, 'getItem'> | null, itemKey: string, workspaceId: string, now: number): KeptRun | null {
  const kept = keptStart(storage, KEPT_RUN, now) as Partial<KeptRun> | null
  if (!kept || kept.itemKey !== itemKey || kept.body?.workspaceId !== workspaceId || typeof kept.body.repositoryId !== 'string') return null
  return { itemKey, body: kept.body }
}

/** It is asked for once: whoever loads the page again starts nothing a second time. */
export const forgetRun = (storage: Pick<Storage, 'removeItem'> | null): void => storage?.removeItem(KEPT_RUN)

/** The item's page, with the dialog open on the workspace that was made for it. */
export const runInWorkspaceHref = (orgSlug: string, projectKey: string, itemKey: string, workspaceId: string): string =>
  `${runInCloudHref(orgSlug, projectKey, itemKey)}&${CREATED_WORKSPACE_PARAM}=${workspaceId}`

const FOLDED_PROBLEMS: ReadonlySet<string> = new Set(['workspaceForbidden', 'workspaceNotFound', 'branchInvalid', 'repositoryNotInWorkspace'].map(name => `specs.cloudRun.errors.${name}`))
/** The refusal is about a choice that is folded away. */
export const isAboutFolded = (problem: Pick<SpecsProblem, 'key'> | null): boolean => problem !== null && FOLDED_PROBLEMS.has(problem.key)
