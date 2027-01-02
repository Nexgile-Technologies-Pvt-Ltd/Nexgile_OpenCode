/**
 * The cloud run dispatcher (HND-02 steps 5 and 6), in the worker role. Runs reach it through PLT-02's queue (the payload
 * holds ids only), never through a scan of `work_item_runs` (row-level security would hide other organisations' rows):
 *
 * - `handoff.dispatch` (`{ runId }`, dedupe key `handoff:<runId>`, 3 attempts): in the run's organisation it locks the
 *   row and does nothing unless it is `queued` (a job PLT-02's sweeper put back runs twice without a second thread).
 *   With `specs.run_in_cloud` off the run ends `refused` / `feature_disabled` with no runner call. It checks that the
 *   person who asked still exists and may work in the workspace, that the repository is still the workspace's and
 *   connected to the project, builds the thread's input (SPC-10's brief as that person reads it, the acceptance
 *   criteria, the spec's documents unless SPC-13 merged an export of the spec to the base branch, the project's documents
 *   they name (project-documents.ts), the item's address;
 *   for a cloud task's run, `startCloudTask`'s prompt and the sources it may use; for a story's run, the brief of the
 *   story with the tasks that are left: stories.ts) and marks the run `starting`. A run that waits for other work has no
 *   dispatch job until that is done (`handoff.waiting`). Then,
 *   outside the transaction, it reads the runner's own workspace id (`runnerWorkspaceId`, which wakes a stopped runner
 *   through PLT-07: RUN-08) and calls `threads:startWorkItemThread` through PLT-15's `callRunner` (`service:
 *   'handoff'`, acting for the person who asked, 30 seconds). The checkout's folder is `/data/workspace/<owner>/<repo>`
 *   (PLT-15's `WorkspaceInfo.repositories[].mountPath`).
 * - The runner's answer: `ok` makes the run `running` with its thread, project and branch (a task's prompt is then
 *   forgotten: `task_prompt` is set to null), links the thread to the item (SPC-10, origin `thread`) and enqueues
 *   `handoff.resync`; a refusal ends it `refused` with the runner's code and a comment on the item. A wake refused by
 *   PLT-11's quotas ends it `refused` / `quota_exceeded`; a deleted workspace `failed` / `workspace_gone`. A runner that cannot be reached puts the run back to `queued` and fails the PLT-02
 *   job, which PLT-02 retries with its backoff; after the third attempt the run ends `failed` / `runner_unavailable`.
 *   A retry never makes a second thread: the runner answers the first thread of the same `runId`. A round that began with a
 *   change a person asked for (changes.ts) is dispatched the same way, with the change: the runner gives it to that thread.
 *   A runner that says of no round that it reports its steps is one from before them: the run is then shown without (CWK-2).
 * - `handoff.watchdog` (`RUNNER_START_TIMEOUT_SECONDS + 60 s` after the request): a run still `queued` or `starting`
 *   then ends `failed` / `runner_unavailable`; a thread the dispatcher starts after that is stopped again.
 * - `handoff.resync` (every 10 minutes while the run is active): a run without an event for 10 minutes has its thread
 *   read again (`threads:getProject`, without waking the runner) and the change, the steps and the last try applied as events would be; a run
 *   whose workspace was deleted meanwhile ends `failed` / `workspace_gone` with a comment on the item. With
 *   `noPr` (`NO_PR_GRACE_MS` after a run finished without a pull request) it comments that on the item, unless the
 *   pull request was reported meanwhile (`commentFinishedWithoutPr`).
 * - `handoff.tried` (CWK-4, `{ runId, round }`): the results of the round's try as runs of test cases, and in the pull request (tries.ts).
 *
 * CWK-7: the request names the model of each agent of the run (`models.ts`), read when the round starts, and the run keeps them.
 *
 * Logs carry ids, keys, codes and durations: never the brief, the task or thread text.
 */
import type { OrgTx } from '@nexgile/db'
import { WorkItemThreadStepsData, WorkItemThreadTriedData } from '@nexgile/platform-client/internal'
import { threadRunStepsSchema, workItemThreadSteps, workItemThreadTry } from '@nexgile/shared/threads/run-steps'
import { workItemThreadChange, WORK_ITEM_THREAD_REFUSALS, type StartWorkItemThreadRequest, type StartWorkItemThreadResult } from '@nexgile/shared/threads/work-items'
import { ApiError } from '../http/errors.ts'
import type { JobContext, JobRegistry } from '../jobs/registry.ts'
import { BUDGET_ENDED } from '../modules/usage/runner-spending.ts'
import { RunnerCallError, type RunnerCallTarget } from '../modules/runners/call-runner.ts'
import { repositoryFolder } from '../modules/runners/repository-folders.ts'
import { WorkspaceUnavailableError } from '../modules/runners/errors.ts'
import { cloudSubject, placeOrRest, timeSinceLine, type Place } from '../modules/runners/line/work.ts'
import type { RunModels } from '../modules/ai-settings/model-words.ts'
import { placeFor } from '../modules/runners/access.ts'
import { askedOf } from './asked.ts'
import { runContracts } from './contracts.ts'
import { runMeetings } from './meetings.ts'
import { forWorkspace, modelsForRound } from './models.ts'
import { runProjectDocuments } from './project-documents.ts'
import { TWO_WAYS_FLAG } from '../specs/two-ways.ts'
import { forgetRunnerWorkspace, runnerWorkspaceId } from '../specs/agent-jobs/runner-workspace.ts'
import { isArchived, isReadOnly } from '../specs/authz.ts'
import { buildBrief } from '../specs/work-items/brief.ts'
import { dependenciesOf, itemJson, keyOf, readItem } from '../specs/work-items/records.ts'
import { addLink } from '../specs/work-items/service.ts'
import {
  actingForOf,
  DISPATCH_JOB,
  DISPATCH_MAX_ATTEMPTS,
  endRun,
  enqueueWatchdog,
  finishRun,
  HANDOFF_SERVICE,
  handoffEnv,
  observeFinished,
  RESYNC_EVERY_MS,
  RESYNC_JOB,
  runAuditDetails,
  runRepository,
  ROOM_JOB,
  roundKey,
  runTarget,
  startDeadlineMs,
  stopRunnerThread,
  WAITING_JOB,
  WATCHDOG_JOB,
  type FinishInput,
  type HandoffEnv,
} from './service.ts'
import { asksForCheck, dropSteps, type RunStepsInput } from './steps.ts'
import { isFinal, isUuid, itemIdsOf, itemKeyOf, readRun, readTaskPrompt, roundAskedAt, runActor, type RunRow } from './store.ts'
import { applyRunTry, applyStepsReport, triedJob, TRIED_JOB, type RunTryInput } from './tries.ts'
import { roomJob, waitingJob } from './stories.ts'
import { applyThreadChange, commentFinishedWithoutPr, type ThreadChangeInput } from './sync.ts'
import { mayThere } from '@nexgile/platform-client'

/** Calls of a runner time out after this (step 6). */
export const RUNNER_CALL_TIMEOUT_MS = 30_000
/** Runs are re-read for at most this long after they were asked for (a run waiting longer stays as its last event left it). */
export const RESYNC_MAX_AGE_MS = 7 * 86_400_000

// ── dispatch ────────────────────────────────────────────────────────────────

interface Go {
  kind: 'go'
  run: RunRow
  request: StartWorkItemThreadRequest
  /** DSI-1: the spec whose API contracts the thread gets as files. */
  specId: string | null
}

type PhaseOne = { kind: 'skip' } | { kind: 'ended'; row: RunRow } | Go

const ended = async (env: HandoffEnv, tx: OrgTx, run: RunRow, f: FinishInput): Promise<PhaseOne> => ({ kind: 'ended', row: await finishRun(env, tx, run, f) })

/**
 * What the run's base branch holds of the spec (SPC-13): nothing (no export of it was merged there), an older copy
 * (#1816: a document was written, changed or added in Specs since; a merged export leaves each document's text as the
 * repository's sync state), or the documents as they are now.
 */
async function specInBranch(tx: OrgTx, run: RunRow, specId: string, baseBranch: string | null): Promise<'none' | 'older' | 'current'> {
  const rows = await tx.named('handoff.spec_exported')<{ connectionId: string }>`
    select e.repository_id as "connectionId" from spec_exports e join spec_project_repositories c on c.id = e.repository_id and c.org_id = e.org_id
    where e.org_id = ${tx.orgId} and e.project_id = ${run.projectId} and c.git_repository_id = ${run.repositoryId} and e.status = 'merged'
      and ${specId}::uuid = any(e.spec_ids) and (${baseBranch}::text is null or e.base_branch = ${baseBranch})
    limit 1`
  const connectionId = rows[0]?.connectionId
  if (!connectionId) return 'none'
  // the text is compared here, so it does not leave the database for the question
  const changed = await tx.named('handoff.spec_changed_since_export')<{ id: string }>`
    select d.id from spec_documents d
    where d.org_id = ${tx.orgId} and d.spec_id = ${specId} and d.kind <> 'contract' and d.deleted_at is null and d.markdown ~ '[^[:space:]]'
      and not exists (select 1 from spec_sync_states s
                      where s.org_id = d.org_id and s.document_id = d.id and s.repository_id = ${connectionId} and s.base_markdown = d.markdown)
    limit 1`
  return changed.length > 0 ? 'older' : 'current'
}

/**
 * The thread's input, as the person who asked reads the item now; for a cloud task's run (no item), its prompt with
 * the repository and base branch. Null when there is nothing to start (the item or the prompt is gone).
 */
async function buildRequest(env: HandoffEnv, tx: OrgTx, run: RunRow, repository: { fullName: string; defaultBranch: string | null }, models: RunModels | null | undefined): Promise<StartWorkItemThreadRequest | null> {
  if (!run.requestedBy) return null
  const requesterName = async () => {
    const who = await tx.named('handoff.requester_name')<{ name: string | null }>`select display_name as name from users where id = ${run.requestedBy}`
    return who[0]?.name?.trim() || 'A person'
  }
  const automation = run.automationRunId ? await tx.named('handoff.automation_of_run')<{ id: string }>`select automation_id as id from automation_runs where org_id = ${tx.orgId} and id = ${run.automationRunId}` : []
  const common = {
    folder: await repositoryFolder(tx, run.workspaceId, { id: run.repositoryId, fullName: repository.fullName }),
    from: [`person:${run.requestedBy}`, ...automation.map(({ id }) => `automation:${id}`)],
    budgetUsd: run.budgetUsd,
    mode: run.mode,
    openPullRequest: run.openPullRequest,
    ...(run.enabledSourceSlugs ? { enabledSourceSlugs: run.enabledSourceSlugs } : {}),
    ...(models === undefined ? {} : { models: forWorkspace(models) }),
  }
  if (!run.workItemId) {
    const prompt = await readTaskPrompt(tx, run.id)
    if (!prompt) return null
    return {
      ...common,
      task: { runId: run.id, prompt, repository: repository.fullName, ...(run.baseBranch ? { baseBranch: run.baseBranch } : {}), requestedBy: await requesterName() },
    }
  }
  const asked = await askedOf(tx, run)
  if (!asked) return null
  const { items, item, spec, story, criteria, subItems } = asked
  const json = itemJson(item)
  // one query at a time: queries sent together on one transaction's connection could hang it until the pool's idle
  // timeout (Bun 1.3.10's SQL), and the job worker stalled after it
  const deps = await dependenciesOf(tx, item.id)
  const requestedBy = await requesterName()
  const org = await tx.named('handoff.org_slug')<{ slug: string }>`select slug from organizations where id = ${tx.orgId}`
  const waitsFor = story ? deps.waitsFor.filter((d) => !items.some((row) => row.id === d.id)) : deps.waitsFor
  const brief = await buildBrief(tx, { item: json, spec, criteria, waitsFor, ...(story ? { story } : { subItems }) }, run.requestedBy, { logger: env.logger, words: { flagEnabled: env.flagEnabled, now: env.now }, twoWays: env.flagEnabled(TWO_WAYS_FLAG, { orgId: tx.orgId, ...(run.requestedBy ? { userId: run.requestedBy } : {}) }) })
  const acceptance = asked.lines.map((line) => line.text)
  const baseBranch = run.baseBranch ?? repository.defaultBranch
  const inBranch = spec ? await specInBranch(tx, run, spec.id, baseBranch) : 'none'
  const projectDocuments = await runProjectDocuments(tx, run, { specId: spec?.id ?? null, baseBranch, texts: [brief, ...(spec?.documents.map((d) => d.markdown) ?? [])] })
  // CWK-2: read by the agents that make the plan of the first round
  const meetings = run.steps.some((step) => step.step === 'plan') && env.flagEnabled('specs.knowledge', { orgId: tx.orgId, userId: run.requestedBy })
    ? await runMeetings(tx, { projectId: run.projectId, requestedBy: run.requestedBy, itemIds: items.map((row) => row.id), specId: spec?.id ?? null })
    : {}
  const base = env.publicUrl.replace(/\/+$/, '')
  const key = keyOf(item)
  const url = `${base}/o/${encodeURIComponent(org[0]?.slug ?? tx.orgId)}/specs/${encodeURIComponent(run.projectKey)}/items/${encodeURIComponent(key)}`
  const change = run.round > 1 ? run.changes.find((c) => c.round === run.round) : undefined
  return {
    ...common,
    ...(run.steps.length > 0 ? { steps: true } : {}),
    ...(asksForCheck(run) ? { check: true } : {}),
    ...(change ? { change: { round: change.round, text: change.text, askedBy: change.askedByName?.trim() || 'A person' } } : {}),
    input: {
      item: { id: item.id, key, url, runId: run.id },
      title: story?.title ?? item.title,
      ...(!story && item.type === 'bug' ? { isBug: true } : {}),
      brief,
      acceptance,
      ...(spec && inBranch !== 'current' ? { specDocuments: spec.documents.map((d) => ({ kind: d.kind, markdown: d.markdown })) } : {}),
      ...(spec && inBranch === 'older' ? { specDocumentsNewer: true } : {}),
      ...projectDocuments,
      ...meetings,
      repository: repository.fullName,
      ...(run.baseBranch ? { baseBranch: run.baseBranch } : {}),
      requestedBy,
      ...(run.forcedWaits.length > 0 ? { forcedWaits: run.forcedWaits } : {}),
    },
  }
}

/** The round a job is for; a job from before CWK-2 names none. */
const roundOf = (payload: Record<string, unknown>): number => (Number.isInteger(payload.round) ? Number(payload.round) : 1)

async function dispatch(payload: Record<string, unknown>, ctx: JobContext): Promise<void> {
  const env = handoffEnv()
  const runId = String(payload.runId ?? '')
  const orgId = ctx.orgId
  if (!orgId || !isUuid(runId)) {
    ctx.log.warn('Cloud run dispatch without a run', { event: 'handoff.dispatch_invalid' })
    return
  }
  const one: PhaseOne = await env.db.withOrg(
    orgId,
    async (tx): Promise<PhaseOne> => {
      const run = await readRun(tx, runId, { lock: true })
      if (!run || run.status !== 'queued' || run.waitsFor.length > 0 || run.heldBy || roundOf(payload) !== run.round) return { kind: 'skip' }
      if (!env.flagEnabled('specs.run_in_cloud', { orgId, ...(run.requestedBy ? { userId: run.requestedBy } : {}) })) {
        return ended(env, tx, run, { status: 'refused', errorCode: 'feature_disabled', commentOnItem: true })
      }
      if (!run.requestedBy) return ended(env, tx, run, { status: 'failed', errorCode: 'requester_gone' })
      if (await isArchived(tx, run.projectId)) return ended(env, tx, run, { status: 'failed', errorCode: 'repository_gone' })
      if (await isReadOnly(tx, run.projectId)) return ended(env, tx, run, { status: 'refused', errorCode: 'project_read_only' })
      if (await workspaceGone(tx, run.workspaceId)) return ended(env, tx, run, { status: 'failed', errorCode: 'workspace_gone', commentOnItem: true })
      if (!mayThere(await placeFor(tx, run.workspaceId, run.requestedBy), 'cowork.threads.start')) {
        return ended(env, tx, run, { status: 'refused', errorCode: 'workspace_unavailable', errorMessage: 'The person who asked can no longer work in this workspace.', commentOnItem: true })
      }
      const repository = await runRepository(tx, { workspaceId: run.workspaceId, repositoryId: run.repositoryId, projectId: run.projectId })
      if (!repository) return ended(env, tx, run, { status: 'failed', errorCode: 'repository_gone', commentOnItem: true })
      if (repository.archived) return ended(env, tx, run, { status: 'failed', errorCode: 'repository_archived', commentOnItem: true })
      const models = await modelsForRound(env, tx, run)
      const request = await buildRequest(env, tx, run, repository, models)
      if (!request) return { kind: 'skip' }
      await tx.named('handoff.runs.starting')`update work_item_runs set status = 'starting', models = ${models ?? null}::jsonb, updated_at = ${new Date(env.now())} where id = ${run.id} and org_id = ${tx.orgId}`
      return { kind: 'go', run: { ...run, status: 'starting' }, request, specId: request.input && run.workItemId ? ((await readItem(tx, run.workItemId))?.specId ?? null) : null }
    },
    { name: 'handoff.dispatch' },
  )
  if (one.kind === 'ended') {
    observeFinished(env, one.row)
    return
  }
  if (one.kind !== 'go') return
  // DSI-1: read outside the run's lock (their references are followed on a thread of its own)
  if (one.specId && one.request.input && env.flagEnabled('specs.contracts', { orgId, ...(one.run.requestedBy ? { userId: one.run.requestedBy } : {}) })) {
    one.request.input = { ...one.request.input, ...(await contractsOf(env, one)) }
  }
  await start(env, ctx, one)
}

/** The run's API contracts; none when they cannot be read now (the run starts without, and the log says so). */
async function contractsOf(env: HandoffEnv, go: Go): Promise<Awaited<ReturnType<typeof runContracts>>> {
  try {
    return await runContracts(env, go.run, go.specId!)
  } catch (err) {
    env.logger.warn('A cloud run starts without its API contracts', { event: 'handoff.contracts_unread', run_id: go.run.id, org_id: go.run.orgId, reason: err instanceof Error ? err.name : 'Error' })
    return {}
  }
}

/** The workspace was deleted (or is being deleted), or is not the organisation's. */
async function workspaceGone(tx: OrgTx, workspaceId: string): Promise<boolean> {
  const ws = await tx.named('handoff.dispatch_workspace')<{ state: string; desiredState: string }>`
    select state, desired_state as "desiredState" from workspaces where id = ${workspaceId} and org_id = ${tx.orgId}`
  return !ws[0] || ws[0].state === 'deleted' || ws[0].state === 'deleting' || ws[0].desiredState === 'deleted'
}

const detailOf = (err: unknown): string => {
  if (err instanceof RunnerCallError) return `${err.reason}${err.detail ? `:${err.detail}` : ''}`.slice(0, 200)
  if (err instanceof ApiError) return err.code
  return err instanceof Error ? err.name : 'error'
}

/** PLT-07's reasons a wake is refused for good (not worth a retry). */
const WAKE_REFUSED = new Set(['owner_left', 'suspended', 'feature_disabled', 'no_provider'])

/** How a failed runner call ends the run, or null when PLT-02 should try again. */
export function endForCallError(err: unknown): FinishInput | null {
  if (err instanceof RunnerCallError) {
    if (err.reason === 'workspace_unavailable') {
      if (err.detail === 'quota') return { status: 'refused', errorCode: 'quota_exceeded', commentOnItem: true }
      if (err.detail === 'deleted' || err.detail === 'not_found') return { status: 'failed', errorCode: 'workspace_gone', commentOnItem: true }
      if (err.detail && WAKE_REFUSED.has(err.detail)) return { status: 'refused', errorCode: 'workspace_unavailable', errorMessage: err.message, commentOnItem: true }
      return null
    }
    if (err.detail === BUDGET_ENDED) return { status: 'refused', errorCode: 'quota_exceeded', errorMessage: err.message, commentOnItem: true }
    if (err.reason === 'refused' || err.reason === 'runner_error') return { status: 'failed', errorCode: 'start_failed', errorMessage: err.message, commentOnItem: true }
    return null
  }
  if (err instanceof ApiError) return { status: 'failed', errorCode: 'runner_unavailable', commentOnItem: true }
  return null
}

/** Puts a starting run back to `queued` (its PLT-02 job will be tried again). */
async function requeue(env: HandoffEnv, run: RunRow): Promise<void> {
  await env.db.withOrg(run.orgId, (tx) => toQueued(env, tx, run.id), { name: 'handoff.runs.requeue' })
}

async function toQueued(env: HandoffEnv, tx: OrgTx, runId: string): Promise<void> {
  await tx.named('handoff.runs.requeue')`update work_item_runs set status = 'queued', updated_at = ${new Date(env.now())} where id = ${runId} and org_id = ${tx.orgId} and status = 'starting'`
}

/** A failed runner call: the run ends when the failure is for good or this was the last attempt, else PLT-02 retries. */
async function callFailed(env: HandoffEnv, ctx: JobContext, run: RunRow, err: unknown): Promise<void> {
  const end = endForCallError(err) ?? (ctx.attempt >= ctx.maxAttempts ? { status: 'failed' as const, errorCode: 'runner_unavailable', commentOnItem: true } : null)
  const detail = detailOf(err)
  if (end) {
    await endRun(env, run.orgId, run.id, end, { onlyIf: (r) => r.status === 'starting' || r.status === 'queued' })
    ctx.log.warn('Cloud run did not start', { event: 'handoff.start_failed', run_id: run.id, org_id: run.orgId, attempt: ctx.attempt, error_code: end.errorCode ?? null, detail })
    return
  }
  ctx.log.info('Cloud run: the runner could not be reached, trying again', { event: 'handoff.start_retry', run_id: run.id, org_id: run.orgId, attempt: ctx.attempt, detail })
  await requeue(env, run)
  throw err
}

const isRefusal = (code: unknown): code is (typeof WORK_ITEM_THREAD_REFUSALS)[number] => typeof code === 'string' && (WORK_ITEM_THREAD_REFUSALS as readonly string[]).includes(code)

/** From the request of a run's round to its thread working on it. */
const startMs = (row: RunRow, nowMs: number): number => Math.max(0, (row.round > 1 ? nowMs : (row.startedAt?.getTime() ?? nowMs)) - (row.releasedAt ?? roundAskedAt(row)).getTime())

/** TIM-4: a place for the run's workspace, or null: it waits in line, queued as before, and the job of its dispatch goes on with it. */
async function placeForRun(env: HandoffEnv, run: RunRow): Promise<Place | null> {
  try {
    return await placeOrRest(
      { db: env.db, now: env.now, logger: env.logger, line: env.line },
      run.orgId,
      run.workspaceId,
      {
        subject: cloudSubject(run.id),
        kind: 'cloud',
        rank: run.source === 'automation' ? 3 : 2,
        userId: run.requestedBy,
        projectId: run.projectId,
        resume: { kind: DISPATCH_JOB, payload: { runId: run.id, round: run.round }, maxAttempts: DISPATCH_MAX_ATTEMPTS },
        reason: 'platform_call',
        actor: { type: 'system', id: `platform:${HANDOFF_SERVICE}` },
      },
      async (tx) => {
        const current = await readRun(tx, run.id, { lock: true })
        if (current?.status !== 'starting' || current.round !== run.round) return false
        await toQueued(env, tx, run.id)
        return true
      },
    )
  } catch (err) {
    if (err instanceof WorkspaceUnavailableError) throw new RunnerCallError('workspace_unavailable', `The workspace's runner is not available: ${err.reason}`, err.reason, { cause: err })
    throw err
  }
}

async function start(env: HandoffEnv, ctx: JobContext, go: Go): Promise<void> {
  let place: Place | null
  try {
    place = await placeForRun(env, go.run)
  } catch (err) {
    return callFailed(env, ctx, go.run, err)
  }
  if (!place) return
  try {
    await startInPlace(env, ctx, go, place)
  } finally {
    place.stop()
  }
}

async function startInPlace(env: HandoffEnv, ctx: JobContext, go: Go, place: Place): Promise<void> {
  const { run } = go
  const target: RunnerCallTarget = { orgId: run.orgId, workspaceId: run.workspaceId }
  const actingFor = actingForOf(run)
  let answer: StartWorkItemThreadResult | null
  try {
    const ws = await runnerWorkspaceId(env.runnerCalls, target, { service: HANDOFF_SERVICE, actingFor, timeoutMs: RUNNER_CALL_TIMEOUT_MS })
    try {
      answer = await env.runnerCalls.callRunner<StartWorkItemThreadResult>(target, 'threads:startWorkItemThread', [ws.id, go.request], { service: HANDOFF_SERVICE, actingFor, timeoutMs: RUNNER_CALL_TIMEOUT_MS })
    } catch (err) {
      if (err instanceof RunnerCallError && err.reason === 'runner_error' && /workspace not found/i.test(err.message)) forgetRunnerWorkspace(run.workspaceId)
      throw err
    }
  } catch (err) {
    return callFailed(env, ctx, run, err)
  }
  if (!answer || typeof answer !== 'object' || typeof answer.ok !== 'boolean') {
    await endRun(env, run.orgId, run.id, { status: 'failed', errorCode: 'start_failed', errorMessage: 'The runner gave no answer to the start.', commentOnItem: true })
    return
  }
  if (!answer.ok) {
    const code = isRefusal(answer.code) ? answer.code : 'start_failed'
    await endRun(env, run.orgId, run.id, { status: 'refused', errorCode: code, errorMessage: typeof answer.message === 'string' ? answer.message : null, commentOnItem: true })
    ctx.log.info('Cloud run refused by the runner', { event: 'handoff.start_refused', run_id: run.id, org_id: run.orgId, code })
    return
  }
  const reports = answer.round === run.round
  if (run.round > 1 && !reports) {
    await endRun(env, run.orgId, run.id, { status: 'failed', errorCode: 'start_failed', errorMessage: 'The workspace did not take the change.', commentOnItem: true })
    ctx.log.warn('Cloud run: the runner took no change', { event: 'handoff.change_not_taken', run_id: run.id, org_id: run.orgId, round: run.round })
    return
  }
  const threadId = String(answer.threadId).slice(0, 200)
  const projectId = String(answer.projectId).slice(0, 200)
  const branch = typeof answer.branch === 'string' && answer.branch ? answer.branch.slice(0, 300) : null
  const out = await env.db.withOrg(
    run.orgId,
    async (tx) => {
      const current = await readRun(tx, run.id, { lock: true })
      if (!current) return null
      // Stopped by a person, or ended by the watchdog, while the runner was being reached: the thread is stopped again.
      if (isFinal(current.status)) return { late: true as const, row: current }
      const at = new Date(env.now())
      await tx.named('handoff.runs.running')`
        update work_item_runs set
          thread_id = coalesce(thread_id, ${threadId}), runner_project_id = ${projectId}, branch = coalesce(branch, ${branch}),
          status = case when status in ('queued', 'starting') then 'running' else status end,
          task_prompt = null, started_at = coalesce(started_at, ${at}), updated_at = ${at}
        where id = ${run.id} and org_id = ${tx.orgId}`
      if (current.steps.length > 0 && !reports) await dropSteps(tx, run.id)
      const row = (await readRun(tx, run.id)) as RunRow
      const actor = runActor(row)
      // the thread of a later round is on its items since the first
      for (const itemId of actor && row.threadId && row.round === 1 ? itemIdsOf(row) : []) {
        try {
          await addLink(tx, env.work, actor!, itemId, { kind: 'thread', workspaceId: row.workspaceId, threadId: row.threadId! }, 'thread')
        } catch (err) {
          if (!(err instanceof ApiError)) throw err
          ctx.log.info('Cloud run: the thread was not linked to the item', { event: 'handoff.item_change_refused', run_id: row.id, org_id: row.orgId, change: 'link', code: err.code })
        }
      }
      await env.audit.record(
        {
          action: 'work_item.cloud_run_started',
          orgId: tx.orgId,
          actor: { type: 'system', id: HANDOFF_SERVICE },
          ...runTarget(row),
          outcome: 'success',
          details: runAuditDetails(row, { workspaceId: row.workspaceId, durationMs: startMs(row, at.getTime()) }),
        },
        tx,
      )
      await ctx.queue.enqueue({ kind: RESYNC_JOB, payload: { runId: row.id, n: 1, round: row.round }, dedupeKey: `handoff-resync:${roundKey(row.id, row.round)}:1`, maxAttempts: 3, runAt: new Date(at.getTime() + RESYNC_EVERY_MS) }, tx)
      return { late: false as const, row }
    },
    { name: 'handoff.runs.running' },
  )
  await place.began()
  if (!out) return
  if (out.late) {
    await stopRunnerThread(env, { ...out.row, threadId, runnerProjectId: projectId })
    ctx.log.info('Cloud run ended before its thread started: the thread was stopped', { event: 'handoff.late_thread_stopped', run_id: run.id, org_id: run.orgId, status: out.row.status })
    return
  }
  const durationMs = startMs(out.row, env.now())
  env.metrics.startSeconds.observe({}, durationMs / 1000)
  ctx.log.info('Cloud run started', { event: 'handoff.run_started', run_id: run.id, org_id: run.orgId, item: itemKeyOf(run), workspace_id: run.workspaceId, thread_id: threadId, attempt: ctx.attempt, duration_ms: durationMs })
}

// ── watchdog ────────────────────────────────────────────────────────────────

async function watchdog(payload: Record<string, unknown>, ctx: JobContext): Promise<void> {
  const env = handoffEnv()
  const runId = String(payload.runId ?? '')
  const orgId = ctx.orgId
  if (!orgId || !isUuid(runId)) return
  const waits = await env.db.withOrg(
    orgId,
    async (tx) => {
      const since = await timeSinceLine(tx, cloudSubject(runId), new Date(env.now()))
      if (!since || since.getTime() + startDeadlineMs(env) <= env.now()) return false
      await enqueueWatchdog(tx, runId, since.getTime() + startDeadlineMs(env), roundOf(payload))
      return true
    },
    { name: 'handoff.watchdog' },
  )
  if (waits) return
  const row = await endRun(env, orgId, runId, { status: 'failed', errorCode: 'runner_unavailable', commentOnItem: true }, { onlyIf: (r) => r.round === roundOf(payload) && (r.status === 'queued' || r.status === 'starting') })
  if (row) ctx.log.warn('Cloud run did not start in time', { event: 'handoff.run_unavailable', run_id: runId, org_id: orgId, item: itemKeyOf(row) })
}

// ── resync ──────────────────────────────────────────────────────────────────

/** The thread of a run as `threads:getProject` lists it, as a change; null when the project does not list it. */
function changeOfProject(project: unknown, threadId: string, at: Date): ThreadChangeInput | null {
  const threads = (project as { threads?: unknown } | null)?.threads
  if (!Array.isArray(threads)) return null
  const thread = threads.find((t) => (t as { id?: unknown })?.id === threadId)
  if (!thread) return null
  return workItemThreadChange(thread as Parameters<typeof workItemThreadChange>[0], at)
}

/** The steps of the run in what `threads:getProject` answered, and its last try in the running application; null: a thread without any, or what cannot be read. */
function stepsOfProject(project: unknown, threadId: string, at: Date): { steps: RunStepsInput | null; tried: RunTryInput | null } | null {
  const threads = (project as { threads?: unknown } | null)?.threads
  const thread = Array.isArray(threads) ? threads.find((t) => (t as { id?: unknown })?.id === threadId) : undefined
  const { success, data: runSteps } = threadRunStepsSchema.safeParse((thread as { runSteps?: unknown } | undefined)?.runSteps)
  if (!success) return null
  const record = { ...(thread as { id: string; workItem?: { runId: string } }), runSteps }
  const steps = WorkItemThreadStepsData.safeParse(workItemThreadSteps(record, at))
  const tried = WorkItemThreadTriedData.safeParse(workItemThreadTry(record))
  return { steps: steps.success ? steps.data : null, tried: tried.success ? tried.data : null }
}

async function resync(payload: Record<string, unknown>, ctx: JobContext): Promise<void> {
  const env = handoffEnv()
  const runId = String(payload.runId ?? '')
  const orgId = ctx.orgId
  const n = Number.isInteger(payload.n) ? Number(payload.n) : 1
  if (!orgId || !isUuid(runId)) return
  if (payload.noPr === true) {
    const commented = await env.db.withOrg(orgId, (tx) => commentFinishedWithoutPr(env, tx, runId, roundOf(payload)), { name: 'handoff.no_pr' })
    ctx.log.info('Cloud run: checked for a pull request after it finished', { event: 'handoff.no_pr_checked', run_id: runId, org_id: orgId, commented })
    return
  }
  const read = await env.db.withOrg(orgId, async (tx) => {
    const r = await readRun(tx, runId)
    return r ? { run: r, gone: await workspaceGone(tx, r.workspaceId) } : null
  }, { name: 'handoff.resync_read' })
  // the checks of an earlier round end with it: the later one has its own
  if (!read || isFinal(read.run.status) || roundOf(payload) !== read.run.round) return
  const run = read.run
  // a workspace deleted while its run was active runs no thread again: the run ends as a dispatch to it would
  if (read.gone) {
    const ended = await endRun(env, orgId, runId, { status: 'failed', errorCode: 'workspace_gone', commentOnItem: true })
    if (ended) ctx.log.info('Cloud run: its workspace was deleted', { event: 'handoff.workspace_gone', run_id: runId, org_id: orgId, item: itemKeyOf(ended) })
    return
  }
  const nowMs = env.now()
  const lastSeen = (run.lastEventAt ?? run.startedAt ?? run.createdAt).getTime()
  if (run.threadId && run.runnerProjectId && (run.requestedBy || run.automationRunId) && nowMs - lastSeen >= RESYNC_EVERY_MS) {
    const target = { orgId, workspaceId: run.workspaceId }
    const opts = { service: HANDOFF_SERVICE, actingFor: actingForOf(run), wake: false, timeoutMs: RUNNER_CALL_TIMEOUT_MS }
    try {
      const ws = await runnerWorkspaceId(env.runnerCalls, target, opts)
      const project = await env.runnerCalls.callRunner<unknown>(target, 'threads:getProject', [ws.id, run.runnerProjectId], opts)
      const change = changeOfProject(project, run.threadId, new Date(nowMs))
      if (change) {
        const applied = await env.db.withOrg(orgId, (tx) => applyThreadChange(env, tx, run.workspaceId, change), { name: 'handoff.resync_apply' })
        env.metrics.syncEvents.inc({ result: applied.result === 'applied' ? 'resynced' : applied.result })
        if (applied.ended) observeFinished(env, applied.ended)
        const { steps, tried } = stepsOfProject(project, run.threadId, new Date(nowMs)) ?? {}
        if (tried) await env.db.withOrg(orgId, (tx) => applyRunTry(env, tx, run.workspaceId, tried), { name: 'handoff.resync_try' })
        if (steps) await env.db.withOrg(orgId, (tx) => applyStepsReport(env, tx, run.workspaceId, steps), { name: 'handoff.resync_steps' })
        ctx.log.info('Cloud run read again', { event: 'handoff.resynced', run_id: run.id, org_id: orgId, result: applied.result })
      }
    } catch (err) {
      // a stopped runner runs no thread; the next check looks again
      ctx.log.info('Cloud run: the thread could not be read again', { event: 'handoff.resync_failed', run_id: run.id, org_id: orgId, detail: detailOf(err) })
    }
  }
  if (nowMs - roundAskedAt(run).getTime() >= RESYNC_MAX_AGE_MS) return
  await env.db.withOrg(
    orgId,
    async (tx) => {
      const current = await readRun(tx, runId)
      if (!current || isFinal(current.status) || current.round !== run.round) return
      await ctx.queue.enqueue({ kind: RESYNC_JOB, payload: { runId, n: n + 1, round: run.round }, dedupeKey: `handoff-resync:${roundKey(runId, run.round)}:${n + 1}`, maxAttempts: 3, runAt: new Date(nowMs + RESYNC_EVERY_MS) }, tx)
    },
    { name: 'handoff.resync_next' },
  )
}

/** The worker's cloud run jobs: dispatch, watchdog, resync, the look at what a queued run waits for, the start of those that a limit held, and what is made of a try in the running application. */
export function registerHandoffJobs(registry: JobRegistry): void {
  const sample = '01a2273d-97a2-7000-9e62-918f72541c99'
  if (!registry.has(DISPATCH_JOB)) registry.register(DISPATCH_JOB, { samplePayload: { runId: sample }, maxAttempts: DISPATCH_MAX_ATTEMPTS, handler: dispatch })
  if (!registry.has(WATCHDOG_JOB)) registry.register(WATCHDOG_JOB, { samplePayload: { runId: sample, deadline: 1_764_000_000_000 }, maxAttempts: 3, handler: watchdog })
  if (!registry.has(WAITING_JOB)) registry.register(WAITING_JOB, { samplePayload: { runId: sample, n: 1 }, maxAttempts: 3, handler: waitingJob })
  if (!registry.has(ROOM_JOB)) registry.register(ROOM_JOB, { samplePayload: { orgId: sample }, maxAttempts: 3, handler: roomJob })
  if (!registry.has(TRIED_JOB)) registry.register(TRIED_JOB, { samplePayload: { runId: sample, round: 1 }, maxAttempts: 5, handler: triedJob })
  if (!registry.has(RESYNC_JOB)) registry.register(RESYNC_JOB, { samplePayload: { runId: sample, n: 1 }, maxAttempts: 3, handler: resync })
}
