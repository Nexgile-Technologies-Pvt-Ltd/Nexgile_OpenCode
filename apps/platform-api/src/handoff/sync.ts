/**
 * Status sync (HND-02 step 7): the runner's `work_item_thread.changed` events move the run and its item.
 *
 * `registerHandoffEventSink` adds PLT-15's sink for that type. It runs in the transaction that stores the event, with
 * the organisation and workspace of the runner's credential (never the event's): the run is found by `runId` and must
 * be a run of that workspace, else the event is ignored and logged (`handoff.event_ignored`, reason `unknown_run` or
 * `wrong_workspace`); a change the run has already seen (the same state, pull request and branch, or an older event) is
 * `duplicate`. `applyThreadChange` is also what `handoff.resync` applies after re-reading a thread whose events were lost.
 *
 * What a change does:
 * - the run takes the thread's state, branch, pull request and what it spent; Working is `running`, Needs you and
 *   Blocked are `needs_you`, Finished and Resolved end it `finished`, Failed `failed` (`thread_failed`), Stopped
 *   `stopped` (`budget_reached` at its budget, `stopped_by_person`, else `thread_stopped`). A final run stays final, but
 *   one whose thread stopped because its workspace did is active again when that thread goes on: the runner resumes such
 *   a thread by itself after its start (RUN-08), and a person can press Resume (`wentOn`);
 * - the item gets SPC-10's changes of `workItemSyncFor` (step 1's table) as the run acting for the person who asked
 *   (`source: 'agent'`, `sourceRef: 'cloud-run:<runId>'`): the status, the pull request link, a comment. A person who
 *   changed the item's status since the run started turns the run's status sync off (`status_sync = 'off'`): links and
 *   comments go on, the status is theirs. A Done or Canceled item keeps its status.
 * - the runner reports Finished first and the branch's pull request a moment later (it looks the pull request up after
 *   the thread's report). So an open or draft pull request that arrives after Finished is the move to In review, and
 *   the comment "finished without a pull request" waits `NO_PR_GRACE_MS` for it: the change keeps the summary as the
 *   run's `error_message` and enqueues `handoff.resync` with `noPr`, which comments only when the run still has none
 *   and no pull request of its branch came to its item from the Git host either (`pullRequestOfItem`).
 * - a run that was asked to read only (mode `chat`) sets no status and waits for no pull request: its summary, which is
 *   its answer, is a comment on the item as soon as it finished.
 * - a pull request whose address names the run's repository (`/<owner>/<name>/pull/<n>`) is linked by its GitHub
 *   address, `https://github.com/<owner>/<name>/pull/<n>`, the address SPC-10 keeps for a pull request link.
 * - a cloud task's run (`startCloudTask`, no item) takes the run's changes only; a finish without a pull request keeps
 *   the summary as its `error_message`, with no comment to wait for.
 * - CWK-2: a change of an earlier round than the run is in says nothing any more. A pull request finishes the step that waited for
 *   it, and the runner's reports of the steps (`work_item_thread.steps`) go to steps.ts, those of a try in the running application
 *   (`work_item_thread.tried`) to tries.ts.
 * Text from the thread (the summary, a blocked reason, a comment, the run's message) is masked and cut to 2,000
 * characters (`workItemSyncText`). A refusal of SPC-10 (a comment that looks like a secret, an item assigned to someone
 * else meanwhile) is logged and leaves the rest of the change applied.
 */
import type { OrgTx } from '@nexgile/db'
import type { CloudRunStatus } from '@nexgile/platform-client'
import { isWorkItemWaitReason, workItemNoPrComment, workItemStopReasonWords, workItemSyncFor, type WorkItemSync } from '@nexgile/shared/threads/work-items'
import type { ThreadState } from '@nexgile/shared/threads/state'
import { ApiError } from '../http/errors.ts'
import { registerRunnerEventSink } from '../modules/runners/event-sinks.ts'
import { readItem } from '../specs/work-items/records.ts'
import { uuidArray } from '../specs/work-items/rules.ts'
import { addComment, addLink, updateWorkItem } from '../specs/work-items/service.ts'
import { configuredHandoffEnv, finishRun, IN_TX, observeFinished, RESYNC_EVERY_MS, RESYNC_JOB, roomFreed, runText, type FinishInput, type HandoffEnv } from './service.ts'
import { noPullRequestCame, pullRequestCame, type RunStepsInput } from './steps.ts'
import { activeRunOfItem, closedToRuns, isFinal, isUuid, itemIdsOf, itemKeyOf, readRun, roundStartedAt, runActor, type RunRow } from './store.ts'
import { applyRunTry, applyStepsReport, roundReported, type RunTryInput } from './tries.ts'

/** A thread's change as the event (or a re-read) gives it. */
export interface ThreadChangeInput {
  runId: string
  threadId: string
  /** The round of the run it is about; absent: the first. */
  round?: number
  state: ThreadState
  pr?: { url: string; number: number; state: 'open' | 'draft' | 'merged' | 'closed' }
  branch?: string
  summary?: string
  stopReason?: string
  spentUsd: number
  /** What it may spend now, once a person approved more than the run's budget in the thread. */
  budgetUsd?: number
  at: string
}

export type SyncResult = 'applied' | 'unknown_run' | 'wrong_workspace' | 'duplicate'

/** How long a run that finished without a pull request waits for one before the item is told (`handoff.resync`, `noPr`). */
export const NO_PR_GRACE_MS = 60_000

const PR_PATH = /^\/([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)\/pull\/(\d+)\/?$/

/**
 * The address a run links for its thread's pull request: `https://github.com/<repository>/pull/<number>` when the
 * reported address's path is that pull request of the run's repository (case aside), else the address as reported
 * (SPC-10 then accepts it only on github.com).
 */
export function prLinkUrl(repository: string | null, pr: { url: string; number: number }): string {
  if (!repository) return pr.url
  let path: string
  try {
    const u = new URL(pr.url)
    if (u.protocol !== 'https:') return pr.url
    path = u.pathname
  } catch {
    return pr.url
  }
  const m = PR_PATH.exec(path)
  if (!m || `${m[1]}/${m[2]}`.toLowerCase() !== repository.toLowerCase() || Number(m[3]) !== pr.number) return pr.url
  return `https://github.com/${repository}/pull/${pr.number}`
}

/** The run's status for a thread state. */
export function runStatusFor(state: ThreadState): CloudRunStatus {
  switch (state) {
    case 'working':
    case 'queued':
      return 'running'
    case 'needs_you':
    case 'blocked':
      return 'needs_you'
    case 'finished':
    case 'resolved':
      return 'finished'
    case 'failed':
      return 'failed'
    case 'stopped':
      return 'stopped'
  }
}

/** The final status, code and message a thread's change ends a run with, or null when it does not end it. */
export function runEndFor(change: Pick<ThreadChangeInput, 'state' | 'summary' | 'stopReason'>): FinishInput | null {
  const status = runStatusFor(change.state)
  if (status === 'finished') return { status }
  if (status === 'failed') return { status, errorCode: 'thread_failed', errorMessage: change.summary || workItemStopReasonWords(change.stopReason) || null }
  if (status === 'stopped') {
    const code = change.stopReason === 'cost_limit' ? 'budget_reached' : change.stopReason === 'person' ? 'stopped_by_person' : 'thread_stopped'
    // the coordinator says why it stopped a thread in its summary ("Stopped by the coordinator: …"): that says more than the reason's words
    const why = change.stopReason === 'coordinator' && change.summary ? change.summary : workItemStopReasonWords(change.stopReason) || change.summary
    return { status, errorCode: code, errorMessage: why || null }
  }
  return null
}

/** What makes two changes the same for a run (the event is idempotent by run, state and pull request). */
export function changeKey(c: Pick<ThreadChangeInput, 'state' | 'pr' | 'branch' | 'stopReason'>): string {
  return [c.state, c.pr?.url ?? '', c.pr?.state ?? '', c.branch ?? '', c.stopReason ?? ''].join('|').slice(0, 2100)
}

/** Whether the workspace, not a person, a budget or the coordinator, stopped the thread of a run that ended with it. */
export function cutOff(run: Pick<RunRow, 'status' | 'errorCode' | 'syncKey'>): boolean {
  return run.status === 'stopped' && run.errorCode === 'thread_stopped' && !!run.syncKey?.endsWith('|app_closed')
}

/** The states that say that a thread which was cut off works again, or did so until it was done. */
const WENT_ON: ReadonlySet<ThreadState> = new Set<ThreadState>(['working', 'queued', 'needs_you', 'blocked', 'finished'])

/** Makes a run that was cut off active again, unless its item has a newer run that is. Returns the run as it is then. */
async function wentOn(env: HandoffEnv, tx: OrgTx, run: RunRow): Promise<RunRow> {
  const now = new Date(env.now())
  for (const itemId of itemIdsOf(run)) if (await activeRunOfItem(tx, itemId)) return run
  await tx.named('handoff.runs.went_on')`
    update work_item_runs set status = 'running', error_code = null, error_message = null, finished_at = null, updated_at = ${now}
    where id = ${run.id} and org_id = ${tx.orgId}`
  env.logger.info('Cloud run: its thread goes on after its workspace came back', { event: 'handoff.went_on', run_id: run.id, org_id: run.orgId })
  // the checks of a quiet run end with the run: one that is still to come goes on, else they start again
  if (run.finishedAt && now.getTime() - run.finishedAt.getTime() >= RESYNC_EVERY_MS) {
    await IN_TX.enqueue({ kind: RESYNC_JOB, payload: { runId: run.id, n: now.getTime(), round: run.round }, dedupeKey: `handoff-resync:${run.id}:${now.getTime()}`, maxAttempts: 3, runAt: new Date(now.getTime() + RESYNC_EVERY_MS) }, tx)
  }
  return (await readRun(tx, run.id)) as RunRow
}

const THREAD_STATES: ReadonlySet<string> = new Set(['working', 'queued', 'needs_you', 'finished', 'blocked', 'failed', 'stopped', 'resolved'])

/** Whether a person changed the item's status since `since` (SPC-10's history, source `person`). */
async function personChangedStatus(tx: OrgTx, itemId: string, since: Date): Promise<boolean> {
  const rows = await tx.named('handoff.person_status')<{ id: string }>`
    select id from work_item_events
    where org_id = ${tx.orgId} and item_id = ${itemId} and field = 'status' and source = 'person' and at > ${since} limit 1`
  return rows.length > 0
}

function refusedChange(env: HandoffEnv, run: RunRow, what: string, err: unknown): void {
  if (!(err instanceof ApiError)) throw err
  env.logger.info('Cloud run: a change of the item was refused', { event: 'handoff.item_change_refused', run_id: run.id, org_id: run.orgId, item: itemKeyOf(run), change: what, code: err.code })
}

/**
 * The tasks among `itemIds` whose link to the pull request at `url` was taken away and is not there again: the pull
 * request's description leaves the task out (`leftOut` of `specs/github/apply.ts`, #1835), or a person unlinked it.
 */
async function withoutPullRequest(tx: OrgTx, itemIds: readonly string[], url: string): Promise<Set<string>> {
  if (itemIds.length === 0) return new Set()
  const rows = await tx.named('handoff.items_without_pr')<{ itemId: string }>`
    select item_id as "itemId" from work_item_links
    where org_id = ${tx.orgId} and kind = 'pull_request' and item_id = any(${uuidArray(itemIds)}::uuid[]) and lower(ref->>'url') = lower(${url})
    group by item_id having bool_and(unlinked_at is not null)`
  return new Set(rows.map((r) => r.itemId))
}

/**
 * SPC-10's changes of one sync, as the run acting for its requester (a cloud task's run has no item to change). The further
 * tasks of a story's run get its pull request and go to In progress and In review with it; that it asks something or is
 * blocked, and its comments, are said once, on the first task. A further task whose link to the run's pull request was
 * taken away no longer follows the run: the pull request does not do it, and it is neither linked nor moved again.
 * In a project that is archived, or whose system was switched off, no item changes any more: the run itself says why it ended.
 */
async function applyToItems(env: HandoffEnv, tx: OrgTx, run: RunRow, sync: WorkItemSync): Promise<void> {
  if (!(sync.status || sync.comment || sync.linkPr) || (await closedToRuns(tx, run.projectId))) return
  await applyToItem(env, tx, run, sync)
  const actor = runActor(run)
  if (!actor) return
  const url = sync.linkPr ?? run.prUrl
  const left = url ? await withoutPullRequest(tx, run.moreItems.map((more) => more.id), url) : new Set<string>()
  for (const { id } of run.moreItems) {
    if (left.has(id)) continue
    if (sync.linkPr) {
      try {
        await addLink(tx, env.work, actor, id, { kind: 'pull_request', url: sync.linkPr }, 'thread')
      } catch (err) {
        refusedChange(env, run, 'link', err)
      }
    }
    if (!sync.status || sync.status === 'blocked' || (await personChangedStatus(tx, id, roundStartedAt(run)))) continue
    const item = await readItem(tx, id)
    if (!item || item.status === 'done' || item.status === 'canceled' || item.status === sync.status) continue
    try {
      await updateWorkItem(tx, env.work, actor, id, { status: sync.status }, { ignoreVersion: true })
    } catch (err) {
      refusedChange(env, run, 'status', err)
    }
  }
}

async function applyToItem(env: HandoffEnv, tx: OrgTx, run: RunRow, sync: WorkItemSync): Promise<void> {
  const actor = runActor(run)
  const itemId = run.workItemId
  if (!actor || !itemId) return
  if (sync.linkPr) {
    try {
      await addLink(tx, env.work, actor, itemId, { kind: 'pull_request', url: sync.linkPr }, 'thread')
    } catch (err) {
      refusedChange(env, run, 'link', err)
    }
  }
  if (sync.status && run.statusSync === 'on') {
    if (await personChangedStatus(tx, itemId, roundStartedAt(run))) {
      await tx.named('handoff.runs.status_sync_off')`update work_item_runs set status_sync = 'off', updated_at = ${new Date(env.now())} where id = ${run.id} and org_id = ${tx.orgId}`
      env.logger.info('Cloud run: a person set the status, the run no longer does', { event: 'handoff.status_sync_off', run_id: run.id, org_id: run.orgId, item: itemKeyOf(run) })
    } else {
      const item = await readItem(tx, itemId)
      if (item && item.status !== 'done' && item.status !== 'canceled') {
        try {
          // CWK-6: a run that a label started works on an item that is somebody else's, and it stays theirs
          const kept = run.source === 'automation' && item.assigneeId && item.assigneeId !== actor.userId ? { assigneeId: item.assigneeId } : {}
          await updateWorkItem(tx, env.work, actor, itemId, { status: sync.status, ...kept, ...(sync.blockedReason ? { blockedReason: sync.blockedReason } : {}) }, { ignoreVersion: true })
        } catch (err) {
          refusedChange(env, run, 'status', err)
        }
      }
    }
  }
  if (sync.comment) {
    try {
      await addComment(tx, env.work, actor, itemId, { body: sync.comment })
    } catch (err) {
      refusedChange(env, run, 'comment', err)
    }
  }
}

/**
 * Applies a thread's change in `tx` (a transaction of the run's organisation), for the runner of `workspaceId`.
 * Returns what it did and the run it ended (call `observeFinished` for it after the commit).
 */
export async function applyThreadChange(env: HandoffEnv, tx: OrgTx, workspaceId: string, change: ThreadChangeInput): Promise<{ result: SyncResult; run: RunRow | null; ended: RunRow | null }> {
  if (!isUuid(change.runId) || !THREAD_STATES.has(change.state)) return { result: 'unknown_run', run: null, ended: null }
  let run = await readRun(tx, change.runId, { lock: true })
  if (!run) return { result: 'unknown_run', run: null, ended: null }
  if (run.workspaceId.toLowerCase() !== workspaceId.toLowerCase()) return { result: 'wrong_workspace', run, ended: null }
  if (run.threadId && run.threadId !== change.threadId) return { result: 'unknown_run', run, ended: null }
  if ((change.round ?? 1) !== run.round) return { result: 'duplicate', run, ended: null }
  const atMs = Date.parse(change.at)
  const at = new Date(Number.isFinite(atMs) ? atMs : env.now())
  const spent = Number.isFinite(change.spentUsd) ? Math.max(0, Math.round(change.spentUsd * 10_000) / 10_000) : null
  // the run's budget is what the panel shows and what the organisation's day reserves: it grows with an approval, and
  // never past what its column holds
  const budget = change.budgetUsd !== undefined && Number.isFinite(change.budgetUsd) && change.budgetUsd > run.budgetUsd ? Math.min(Math.round(change.budgetUsd * 100) / 100, 99_999_999) : null
  const key = changeKey(change)
  if ((run.lastEventAt && at.getTime() < run.lastEventAt.getTime()) || key === run.syncKey) {
    // the same change again (or an older one): what it spent may still be newer
    if (spent !== null && (!run.lastEventAt || at.getTime() >= run.lastEventAt.getTime())) {
      await tx.named('handoff.runs.spent')`update work_item_runs set spent_usd = ${spent}, budget_usd = coalesce(${budget}::numeric, budget_usd), last_event_at = ${at}, updated_at = ${new Date(env.now())} where id = ${run.id} and org_id = ${tx.orgId}`
    }
    return { result: 'duplicate', run, ended: null }
  }
  if (cutOff(run) && WENT_ON.has(change.state)) run = await wentOn(env, tx, run)

  const seen = run.threadState && THREAD_STATES.has(run.threadState) ? (run.threadState as ThreadState) : null
  const pr = change.pr ? { url: prLinkUrl(run.repository, change.pr), state: change.pr.state } : undefined
  // The pull request the runner reports after Finished: In review, as if it had come with Finished
  const prAfterFinish = change.state === 'finished' && !!pr && (pr.state === 'open' || pr.state === 'draft') && !run.prUrl && (seen === 'finished' || seen === 'resolved')
  const readOnly = run.mode === 'chat'
  const sync = workItemSyncFor(prAfterFinish ? 'working' : seen, {
    state: change.state,
    ...(pr ? { pr } : {}),
    ...(change.summary ? { summary: change.summary } : {}),
    ...(change.stopReason ? { stopReason: change.stopReason } : {}),
    ...(readOnly ? { readOnly: true } : {}),
  })
  const final = isFinal(run.status)
  // It ended with its project, and the runner says it only now that the project is open again: no person stopped it
  if (change.state === 'stopped' && (run.errorCode === 'project_archived' || run.errorCode === 'project_read_only')) delete sync.comment
  const next = final ? run.status : runStatusFor(change.state)
  const end = final ? null : runEndFor(change)
  // "Finished without a pull request" waits for the pull request's report (`handoff.resync` with `noPr` says it). A run
  // that only reads has none to wait for: its answer goes to the item at once
  const finishedWithoutPr = change.state === 'finished' && !pr && sync.comment !== undefined
  if (finishedWithoutPr && !readOnly) delete sync.comment
  const noPrCheck = finishedWithoutPr && !run.prUrl && (end?.status === 'finished' || run.status === 'finished')
  const nowAt = new Date(env.now())
  // Its AI model did not answer, and it asks again by itself: why stands on the run until it goes on
  const waits = change.state === 'working' && isWorkItemWaitReason(change.stopReason) ? { code: change.stopReason, message: runText(change.summary) } : { code: null, message: null }
  await tx.named('handoff.runs.thread_change')`
    update work_item_runs set
      error_code = case when ${final} then error_code else ${waits.code} end, error_message = case when ${final} then error_message else ${waits.message} end,
      thread_state = ${change.state}, thread_id = coalesce(thread_id, ${change.threadId}), branch = coalesce(${change.branch ?? null}, branch),
      pr_url = coalesce(${pr?.url ?? null}, pr_url), spent_usd = coalesce(${spent}::numeric, spent_usd), budget_usd = coalesce(${budget}::numeric, budget_usd), last_event_at = ${at}, sync_key = ${key},
      status = ${end ? run.status : next}, started_at = coalesce(started_at, ${nowAt}), updated_at = ${nowAt}
    where id = ${run.id} and org_id = ${tx.orgId}`
  if (noPrCheck) {
    await tx.named('handoff.runs.no_pr_summary')`update work_item_runs set error_message = ${runText(change.summary)} where id = ${run.id} and org_id = ${tx.orgId}`
    // a cloud task's run keeps the summary (its automation reads it) but has no item to comment on
    if (run.workItemId && !readOnly) await IN_TX.enqueue({ kind: RESYNC_JOB, payload: { runId: run.id, noPr: true, round: run.round }, dedupeKey: `handoff-no-pr:${run.id}:${at.getTime()}`, maxAttempts: 3, runAt: new Date(nowAt.getTime() + NO_PR_GRACE_MS) }, tx)
  } else if (prAfterFinish && run.status === 'finished') {
    // the summary kept for the comment that is no longer said
    await tx.named('handoff.runs.pr_after_finish')`update work_item_runs set error_message = null where id = ${run.id} and org_id = ${tx.orgId}`
  }
  let current = (await readRun(tx, run.id)) as RunRow
  if (pr) await pullRequestCame(tx, current, nowAt)
  // a thread that waits for a person takes no place
  if (current.status === 'needs_you' && run.status !== 'needs_you') await roomFreed(tx, `${run.id}:${at.getTime()}`)
  let ended: RunRow | null = null
  if (end) {
    ended = await finishRun(env, tx, current, { ...end, errorMessage: runText(end.errorMessage) })
    current = ended
  }
  await applyToItems(env, tx, current, sync)
  if (pr) await roundReported(tx, current)
  return { result: 'applied', run: current, ended }
}

/**
 * The pull request of the run's branch that the Git host's sync linked to an item of the run since its round started, or null. The runner says it
 * too, as a rule; its report is lost when its workspace went away with it.
 */
async function pullRequestOfItem(tx: OrgTx, run: RunRow): Promise<{ url: string; number: number } | null> {
  if (!run.repository || !run.branch) return null
  const rows = await tx.named('handoff.runs.pr_of_item')<{ url: string; number: number }>`
    select ref->>'url' as url, (ref->>'number')::int as number from work_item_links
    where org_id = ${tx.orgId} and item_id = any(${uuidArray(itemIdsOf(run))}::uuid[]) and kind = 'pull_request' and unlinked_at is null
      and ref->>'headRef' = ${run.branch} and lower(ref->>'repo') = lower(${run.repository}) and ref->>'takesBack' is null and created_at >= ${roundStartedAt(run)}
    order by created_at desc, id desc limit 1`
  return rows[0] ?? null
}

/**
 * `handoff.resync` with `noPr`, `NO_PR_GRACE_MS` after a run finished without a pull request: the item gets the comment
 * "The cloud run finished without a pull request: <summary>" unless the run has one by now, or its thread works again.
 * A pull request of its branch that only the Git host reported is the run's from now on. Returns whether it commented.
 */
export async function commentFinishedWithoutPr(env: HandoffEnv, tx: OrgTx, runId: string, round: number): Promise<boolean> {
  const run = await readRun(tx, runId, { lock: true })
  if (!run || run.round !== round || run.status !== 'finished' || run.prUrl || (run.threadState !== 'finished' && run.threadState !== 'resolved')) return false
  const at = new Date(env.now())
  const known = await pullRequestOfItem(tx, run)
  if (known) {
    await tx.named('handoff.runs.pr_from_item')`
      update work_item_runs set pr_url = ${prLinkUrl(run.repository, known)}, error_message = null, updated_at = ${at} where id = ${run.id} and org_id = ${tx.orgId}`
    const now = (await readRun(tx, run.id)) as RunRow
    await pullRequestCame(tx, now, at)
    await roundReported(tx, now)
    return false
  }
  await noPullRequestCame(tx, run, at)
  const actor = runActor(run)
  if (!actor || !run.workItemId || (await closedToRuns(tx, run.projectId))) return false
  try {
    await addComment(tx, env.work, actor, run.workItemId, { body: workItemNoPrComment(run.errorMessage) })
  } catch (err) {
    refusedChange(env, run, 'comment', err)
    return false
  }
  return true
}

/**
 * Registers the sinks of `work_item_thread.changed`, `.steps` and `.tried` (main.ts, once per process). Without a
 * configured environment (an app built without main.ts) the events are only stored.
 */
export function registerHandoffEventSink(): () => void {
  const removeChanges = registerThreadChangeSink()
  const removeSteps = registerRunStepsSink()
  const removeTries = registerRunTrySink()
  return () => {
    removeChanges()
    removeSteps()
    removeTries()
  }
}

function registerThreadChangeSink(): () => void {
  return registerRunnerEventSink(['work_item_thread.changed'], async (event, ctx) => {
    const env = configuredHandoffEnv()
    if (!env) return
    const data = event.data as unknown as ThreadChangeInput
    const { result, run, ended } = await applyThreadChange(env, ctx.tx, ctx.workspaceId, data)
    env.metrics.syncEvents.inc({ result })
    if (result !== 'applied') {
      env.logger.info('Cloud run event ignored', {
        event: 'handoff.event_ignored',
        reason: result,
        event_id: event.id,
        org_id: ctx.orgId,
        workspace_id: ctx.workspaceId,
        run_id: isUuid(String(data.runId ?? '')) ? data.runId : null,
        ...(run ? { item: itemKeyOf(run) } : {}),
      })
    }
    if (ended) observeFinished(env, ended)
  })
}

function registerRunStepsSink(): () => void {
  return registerRunnerEventSink(['work_item_thread.steps'], async (event, ctx) => {
    const env = configuredHandoffEnv()
    if (!env) return
    const data = event.data as unknown as RunStepsInput
    const { result, run } = await applyStepsReport(env, ctx.tx, ctx.workspaceId, data)
    env.metrics.stepEvents.inc({ result })
    if (result === 'applied') return
    env.logger.info('Cloud run steps ignored', {
      event: 'handoff.steps_ignored',
      reason: result,
      event_id: event.id,
      org_id: ctx.orgId,
      workspace_id: ctx.workspaceId,
      run_id: isUuid(String(data.runId ?? '')) ? data.runId : null,
      ...(run ? { item: itemKeyOf(run) } : {}),
    })
  })
}

function registerRunTrySink(): () => void {
  return registerRunnerEventSink(['work_item_thread.tried'], async (event, ctx) => {
    const env = configuredHandoffEnv()
    if (!env) return
    const data = event.data as unknown as RunTryInput
    const { result, run } = await applyRunTry(env, ctx.tx, ctx.workspaceId, data)
    env.metrics.tries.inc({ result: result === 'applied' ? data.state : result })
    if (result === 'applied') return
    env.logger.info('Cloud run try ignored', {
      event: 'handoff.try_ignored',
      reason: result,
      event_id: event.id,
      org_id: ctx.orgId,
      workspace_id: ctx.workspaceId,
      run_id: isUuid(String(data.runId ?? '')) ? data.runId : null,
      ...(run ? { item: itemKeyOf(run) } : {}),
    })
  })
}
