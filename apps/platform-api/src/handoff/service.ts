/**
 * Run in cloud (HND-02 steps 4, 10 and 14): a work item runs as a thread in a cloud workspace of the person who asked.
 *
 * - `createCloudRun(env, tx, input)` checks the kill switch `specs.run_in_cloud`, the item (409 `item_closed`), the
 *   budget (422 `budget_invalid`), the workspace (404 when it is not one of the organisation's, 403 unless the person is
 *   its owner or an editor: a viewer only reads), the repository (one of the workspace's, connected to the item's
 *   project), the items it waits for (409 `waits_for_open` unless `force`); then, under the organisation's hand-off
 *   lock, one active run per item (409 `run_active`), SPC-10's claim (409 `assigned_to_other` unless `takeOver`), the
 *   person's hourly rate (429), the organisation's active runs and day's budget (limits.ts: a person's run is held until
 *   there is room, an automation's is refused with 402 `quota_exceeded`). It assigns an
 *   unassigned item to the person (a take-over reassigns it and tells the previous assignee), inserts the run `queued`
 *   and enqueues `handoff.dispatch` and `handoff.watchdog` (`handoff.waiting` for one that starts later), all in the caller's transaction. With `story` the run does
 *   several items and every check holds for each of them; with `wait` it is queued behind the items they wait for
 *   (stories.ts) instead of being refused.
 * - `finishRun` gives a run its final status in one place (with the `work_item.cloud_run_finished` audit row, and a
 *   comment on the item when the run never started); `observeFinished` counts and logs it after the commit.
 * - `stopCloudRun`: the person who asked, the workspace's owner or an Admin of the project; the run ends `stopped` and
 *   the runner is told to stop the thread (`threads:stopThread`) after the commit.
 * - CWK-2: a run that builds a work item gets its six steps when it is made (steps.ts); `finishRun` closes the one at work, and a
 *   person who asks for a change begins the next round of the same run (changes.ts).
 * - SPC-10's claim check `handoff.run_active`: while a run of an item is active, nobody but its requester (or the
 *   run acting for them) may move the item to In progress, whoever asks (web, MCP clients, the desktop).
 *
 * Logs, metrics and audit rows carry ids, keys, statuses, codes and amounts: never the brief, the task or thread text.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { createJobQueue, sqlState } from '@nexgile/db'
import { CLOUD_RUN_ACTIVE_LIMIT_KEY, CLOUD_RUN_DAILY_BUDGET_LIMIT_KEY, CLOUD_RUN_ERRORS, CLOUD_RUN_LIMITS, CLOUD_RUN_WAITING_LIMIT_KEY, type CloudRunMode, type CloudRunStatus, mayThere, type ModelWord, ownsIt } from '@nexgile/platform-client'
import type { PlatformCallActingFor } from '@nexgile/platform-client/internal'
import { CLOUD_TASK_PROMPT_MAX, cloudTaskThreadTitle, workItemSyncText } from '@nexgile/shared/threads/work-items'
import { handoffConfigOf } from '../agent-limits/limits.ts'
import type { AuditDetailsOf } from '../audit/catalogue.ts'
import type { AuditSink } from '../audit/sink.ts'
import { enqueueLookNow } from '../automations/actions/queue.ts'
import type { HandoffConfig } from '../config.ts'
import { heldThreads, ROOM_JOB as THREADS_ROOM_JOB } from '../cowork/threads/store.ts'
import { ApiError } from '../http/errors.ts'
import type { RepositoryRights } from '../modules/repository-rights/service.ts'
import type { RunnerCallDeps } from '../modules/runners/call-runner.ts'
import { mayNotThere, placeFor } from '../modules/runners/access.ts'
import type { Line } from '../modules/runners/line/line.ts'
import { leaveLine } from '../modules/runners/line/store.ts'
import { cloudSubject } from '../modules/runners/line/work.ts'
import type { Counter, Histogram } from '../observability/metrics.ts'
import type { Logger } from '../observability/logger.ts'
import type { SpecsRequestMeta } from '../specs/activity.ts'
import { effectiveRole, findLiveProject, runsProject } from '../specs/authz.ts'
import { runnerWorkspaceId } from '../specs/agent-jobs/runner-workspace.ts'
import { isArchivedSql } from '../specs/repo-sync/unread.ts'
import { claimCheckNames, registerClaimCheck } from '../specs/work-items/claims.ts'
import { openRequestsOf } from '../specs/project-requests/links.ts'
import { keyOfRequest } from '../specs/project-requests/store.ts'
import { dependenciesOf, keyOf, readItem, requireItem, type WorkItemRow } from '../specs/work-items/records.ts'
import { textArray, uuidArray } from '../specs/work-items/rules.ts'
import { addComment, setByTicket, updateWorkItem, type WorkItemsContext } from '../specs/work-items/service.ts'
import { lockOrgHandoff, noRoomFor, personRateDecision, personRunsLastHour, runsWaiting, type HandoffLimit, type NoRoom } from './limits.ts'
import { wordOf } from './models.ts'
import type { RunPullRequests } from './pull-requests.ts'
import { closeSteps, makeSteps } from './steps.ts'
import { activeRunOfItem, closedToRuns, heldRuns, isFinal, itemKeyOf, itemKeysOf, readRun, roundAskedAt, runActor, waitingRuns, type RunRow } from './store.ts'
import { repositoryArchived } from './workspaces.ts'
import { requireBudget } from '../modules/usage/budget-gate.ts'

export const DISPATCH_JOB = 'handoff.dispatch'
export const WATCHDOG_JOB = 'handoff.watchdog'
export const RESYNC_JOB = 'handoff.resync'
/** Looks whether what a queued run waits for is done; a change of an item asks at once (stories.ts), this one now and then. */
export const WAITING_JOB = 'handoff.waiting'
export const WAITING_EVERY_MS = 10 * 60_000
/** Starts the runs that a limit of the organisation held, as soon as there is room (stories.ts). */
export const ROOM_JOB = 'handoff.room'
/** A run's thread is read again when it sent nothing for this long (and checked this often). */
export const RESYNC_EVERY_MS = 10 * 60_000
/** PLT-02 attempts of one dispatch; after the last, a runner that cannot be reached ends the run `runner_unavailable`. */
export const DISPATCH_MAX_ATTEMPTS = 3
/** The watchdog ends a run still queued or starting this long after PLT-07's start timeout. */
export const WATCHDOG_GRACE_MS = 60_000
/** The service name of every runner call (PLT-15's `PLATFORM_SERVICES` entry). */
export const HANDOFF_SERVICE = 'handoff'
/** The claim check SPC-10 runs for every move to In progress. */
export const RUN_ACTIVE_CHECK = 'handoff.run_active'

// ── the environment ─────────────────────────────────────────────────────────

export interface HandoffMetrics {
  /**
   * `handoff_cloud_runs_total{outcome,source,error_code}`: runs that reached a final status; `error_code` is one of
   * CLOUD_RUN_ERRORS, `none` or `other`, so the alert can leave out `quota_exceeded` and count `runner_unavailable`.
   */
  runs: Pick<Counter, 'inc'>
  /** `handoff_cloud_run_start_seconds`: from the request to the thread running. */
  startSeconds: Pick<Histogram, 'observe'>
  /** `handoff_sync_events_total{result}`. */
  syncEvents: Pick<Counter, 'inc'>
  /** `handoff_step_events_total{result}` (CWK-2). */
  stepEvents: Pick<Counter, 'inc'>
  /** `handoff_tries_total{result}` (CWK-4). */
  tries: Pick<Counter, 'inc'>
  /** `handoff_budget_refusals_total{limit}`. */
  budgetRefusals: Pick<Counter, 'inc'>
}

/** What the cloud run functions need. main.ts sets it once per process (`configureHandoff`); tests set their own. */
export interface HandoffEnv {
  db: Db
  config: HandoffConfig
  /** PLT-07's `RUNNER_START_TIMEOUT_SECONDS` (the watchdog's deadline is this plus a minute). */
  startTimeoutSeconds: number
  /** The web app's address, for the item's link in the thread's task and pull request. */
  publicUrl: string
  audit: AuditSink
  /** SPC-10's service context of jobs and runner events (audit, clock, notifier; no comment rate limit). */
  work: WorkItemsContext
  now: () => number
  logger: Logger
  metrics: HandoffMetrics
  /** OPS-16: `specs.run_in_cloud` (and DSI-1's `specs.contracts`, CWK-2's `specs.run_steps`, CWK-3's `specs.run_check`, `specs.knowledge` for the meetings it reads, `specs.tests` for the results of a try, CWK-7's `specs.model_words`) for the organisation (and the person). */
  flagEnabled: (key: 'specs.run_in_cloud' | 'specs.contracts' | 'specs.run_steps' | 'specs.run_check' | 'specs.knowledge' | 'specs.tests' | 'specs.model_words' | 'specs.terms' | 'specs.two_ways' | 'cloud.company_map', ctx: { orgId: string; userId?: string }) => boolean
  /** PLT-15's runner calls. */
  runnerCalls: Pick<RunnerCallDeps, 'callRunner'>
  /** CTL-5: what a person may read is asked at the Git hosts before a run begins in their name. */
  rights: Pick<RepositoryRights, 'beforeWork'>
  /** TIM-4: a run whose workspace cannot run now waits in line. Absent: it is refused. */
  line?: Line
  /** The pull requests of the runs, at their Git hosts (CWK-4). */
  pullRequests?: RunPullRequests
}

let active: HandoffEnv | null = null

/** Sets the environment of the cloud run functions and jobs (main.ts; tests). */
export function configureHandoff(env: HandoffEnv | null): void {
  active = env
}

export function handoffEnv(): HandoffEnv {
  if (!active) throw new Error('cloud runs are not configured (configureHandoff)')
  return active
}

export function configuredHandoffEnv(): HandoffEnv | null {
  return active
}

// ── helpers ─────────────────────────────────────────────────────────────────

/** Jobs are enqueued only in the transaction that inserts or changes their run, so this queue never connects itself. */
export const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('cloud runs enqueue their PLT-02 jobs in the transaction of the change only')
    },
  }),
)

const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })
const roundUsd = (n: number) => Math.round(n * 10_000) / 10_000

/** A run's text as it is kept (`error_message`): secrets masked, at most 2,000 characters. */
export const runText = (text: string | null | undefined): string | null => {
  const t = text?.trim()
  return t ? workItemSyncText(t) : null
}

/** The audit target of a run's event: its work item; none for a cloud task's run. */
export const runTarget = (run: Pick<RunRow, 'workItemId'>): { target?: { type: 'work_item'; id: string } } =>
  run.workItemId ? { target: { type: 'work_item', id: run.workItemId } } : {}

/** PLT-15's `actingFor` of a run: SAG-04's automation, else the person who asked. */
export function actingForOf(run: Pick<RunRow, 'requestedBy' | 'automationRunId' | 'source'>): PlatformCallActingFor {
  if (run.source === 'automation' && run.automationRunId) return { automation: run.automationRunId }
  if (!run.requestedBy) throw new Error('cloud run has no requester')
  return { userId: run.requestedBy }
}

/** The audit details of a run's event (ids, key, status, codes and amounts); a cloud task's run has no key. */
export function runAuditDetails(run: RunRow, extra: Partial<AuditDetailsOf<'work_item.cloud_run_finished'>> = {}): AuditDetailsOf<'work_item.cloud_run_finished'> {
  const item = itemKeyOf(run)
  return {
    runId: run.id,
    ...(item ? { item } : {}),
    status: run.status,
    source: run.source,
    ...(run.errorCode ? { errorCode: run.errorCode } : {}),
    ...(run.spentUsd !== null ? { spentUsd: roundUsd(run.spentUsd) } : {}),
    ...extra,
  }
}

function refusedAt(env: HandoffEnv, orgId: string, limit: HandoffLimit): void {
  env.metrics.budgetRefusals.inc({ limit })
  env.logger.info('Cloud run refused at a limit', { event: 'handoff.run_refused', org_id: orgId, limit })
}

/** Words of a run that never started, for the comment on its item. */
const NOT_STARTED_WORDS: Readonly<Record<string, string>> = {
  runner_unavailable: "the workspace's runner did not start or answer in time",
  quota_exceeded: "the organisation's plan does not allow starting the workspace now",
  feature_disabled: 'Run in cloud is turned off for now',
  workspace_unavailable: 'the workspace cannot run now',
  workspace_gone: 'the workspace was deleted',
  requester_gone: 'the person who asked for it was deleted',
  repository_gone: 'the repository is no longer in the workspace or connected to the project',
  repository_archived: 'the repository is archived on its Git host, so nothing can be pushed there',
}

/** The most one run may spend, and what it may spend unless somebody chooses: no more than the organisation's runs together in a day. */
export function budgetBounds(config: Pick<HandoffConfig, 'defaultBudgetUsd' | 'maxBudgetUsd' | 'orgDailyBudgetUsd'>): { defaultBudgetUsd: number; maxBudgetUsd: number } {
  const maxBudgetUsd = Math.min(config.maxBudgetUsd, config.orgDailyBudgetUsd)
  return { defaultBudgetUsd: Math.min(config.defaultBudgetUsd, maxBudgetUsd), maxBudgetUsd }
}

/** The budget a run keeps (the default when none is given, rounded to cents); 422 `budget_invalid` unless above 0 and at most the maximum. */
export function runBudget(bounds: { defaultBudgetUsd: number; maxBudgetUsd: number }, budgetUsd: number | undefined): number {
  const max = bounds.maxBudgetUsd
  const budget = Math.round((budgetUsd ?? bounds.defaultBudgetUsd) * 100) / 100
  if (!Number.isFinite(budget) || !(budget > 0) || budget > max) {
    throw new ApiError('budget_invalid', `The budget must be above 0 and at most ${max} USD.`, { details: { max } })
  }
  return budget
}

/** A person's hourly rate (429); the caller holds the organisation's hand-off lock. */
async function checkPersonRate(env: HandoffEnv, tx: OrgTx, userId: string, nowMs: number): Promise<void> {
  const rate = personRateDecision(await personRunsLastHour(tx, userId, nowMs), nowMs, env.config.personRunsPerHour)
  if (rate.allowed) return
  refusedAt(env, tx.orgId, 'person_rate')
  throw new ApiError('rate_limited', undefined, { headers: { 'Retry-After': String(rate.retryAfterSeconds) }, details: { retryAfterSeconds: rate.retryAfterSeconds } })
}

/** The runs that wait are bounded too (402): each has its look every ten minutes. */
export async function checkMayWait(env: HandoffEnv, tx: OrgTx): Promise<void> {
  const used = await runsWaiting(tx)
  if (used < CLOUD_RUN_LIMITS.waitingPerOrg) return
  refusedAt(env, tx.orgId, 'waiting_runs')
  throw new ApiError('quota_exceeded', 'As many cloud runs of the organisation wait as may: stop one, or wait until one starts.', {
    details: { limitKey: CLOUD_RUN_WAITING_LIMIT_KEY, limit: CLOUD_RUN_LIMITS.waitingPerOrg, used },
  })
}

/** 402 `quota_exceeded` for an automation's run. */
function refuseForRoom(env: HandoffEnv, orgId: string, room: NoRoom): never {
  refusedAt(env, orgId, room.heldBy)
  if (room.heldBy === 'active_runs') {
    throw new ApiError('quota_exceeded', 'The organisation has as many cloud runs going as it may: wait for one to end, or stop one.', {
      details: { limitKey: CLOUD_RUN_ACTIVE_LIMIT_KEY, limit: room.limit, used: room.used },
    })
  }
  throw new ApiError('quota_exceeded', "The organisation's cloud runs reached today's budget.", {
    details: { limitKey: CLOUD_RUN_DAILY_BUDGET_LIMIT_KEY, limit: room.limit, used: roundUsd(room.used), resetsAt: room.resetsAt!.toISOString() },
  })
}

/** What the dedupe key of a job of a run's round begins with: a key is taken for good, and a later round has jobs of its own. */
export const roundKey = (runId: string, round: number): string => (round > 1 ? `${runId}:r${round}` : runId)

/** The `handoff.dispatch` and `handoff.watchdog` jobs of a run's round, in the transaction that asks for it. */
export async function enqueueRunJobs(env: HandoffEnv, tx: OrgTx, id: string, nowMs: number, round: number): Promise<void> {
  const key = roundKey(id, round)
  await IN_TX.enqueue({ kind: DISPATCH_JOB, payload: { runId: id, round }, dedupeKey: `handoff:${key}`, maxAttempts: DISPATCH_MAX_ATTEMPTS }, tx)
  await enqueueWatchdog(tx, id, nowMs + startDeadlineMs(env), round, `handoff-watchdog:${key}`)
}

/** So long a run has to start, from the request or from its place in the line. */
export const startDeadlineMs = (env: Pick<HandoffEnv, 'startTimeoutSeconds'>): number => env.startTimeoutSeconds * 1000 + WATCHDOG_GRACE_MS

export async function enqueueWatchdog(tx: OrgTx, runId: string, deadline: number, round: number, dedupeKey = `handoff-watchdog:${roundKey(runId, round)}:${deadline}`): Promise<void> {
  await IN_TX.enqueue({ kind: WATCHDOG_JOB, payload: { runId, deadline, round }, dedupeKey, maxAttempts: 3, runAt: new Date(deadline) }, tx)
}

/** A run or a thread from outside takes no place any more: the ones that a limit held may start. In the transaction that ended it. */
export async function roomFreed(tx: OrgTx, reason: string): Promise<void> {
  if ((await heldRuns(tx, 1)).length > 0) await IN_TX.enqueue({ kind: ROOM_JOB, payload: { orgId: tx.orgId }, dedupeKey: `handoff-room:${reason}`, maxAttempts: 3 }, tx)
  if ((await heldThreads(tx, 1)).length > 0) await IN_TX.enqueue({ kind: THREADS_ROOM_JOB, payload: { orgId: tx.orgId }, dedupeKey: `cowork-threads-room:${reason}`, maxAttempts: 3 }, tx)
}

/** The next look at what a queued run waits for, in the transaction that made or looked at it. */
export async function enqueueWaitingCheck(tx: OrgTx, id: string, n: number, nowMs: number, round: number): Promise<void> {
  await IN_TX.enqueue({ kind: WAITING_JOB, payload: { runId: id, n, round }, dedupeKey: `handoff-waiting:${roundKey(id, round)}:${n}`, maxAttempts: 3, runAt: new Date(nowMs + WAITING_EVERY_MS) }, tx)
}

/** The most sources an automation's run may name. */
export const SOURCE_SLUGS_MAX = 100
const SOURCE_SLUG = /^[a-z0-9][a-z0-9._-]{0,99}$/i

/**
 * `enabled_source_slugs` as a Postgres array literal: null when none were given (the session's default), `{}` for no
 * source at all, else each slug once; 422 for a malformed or too long list.
 */
export function sourceSlugs(slugs: readonly string[] | undefined): string | null {
  if (slugs === undefined) return null
  if (!Array.isArray(slugs) || slugs.length > SOURCE_SLUGS_MAX || !slugs.every((x) => typeof x === 'string' && SOURCE_SLUG.test(x))) {
    throw invalid('enabledSourceSlugs', `must be at most ${SOURCE_SLUGS_MAX} source slugs (letters, digits, '.', '_' and '-')`)
  }
  return `{${[...new Set(slugs)].map((x) => `"${x}"`).join(',')}}`
}

// ── create ──────────────────────────────────────────────────────────────────

export interface CreateCloudRunInput {
  /** The item's key or id. */
  key: string
  /** The story of the spec that the run does as a whole: `key` is the first of its tasks, `itemIds` are the others. */
  story?: { id: string; title: string; itemIds: readonly string[] }
  /** Queue the run behind the items that its own wait for, instead of refusing it. */
  wait?: boolean
  /** The same for runs that are asked for at once: they count as one in the person's hourly rate. */
  requestId?: string
  /** One of a request whose first run passed that rate. */
  rateChecked?: boolean
  workspaceId: string
  repositoryId: string
  baseBranch?: string
  budgetUsd?: number
  mode?: CloudRunMode
  /** CWK-7: how hard it is; absent: as its items say. */
  model?: ModelWord
  openPullRequest?: boolean
  takeOver?: boolean
  force?: boolean
  /** The person who asked, or the person an automation runs as (SAG-04). */
  requestedBy: string
  source: 'person' | 'automation'
  automationRunId?: string
  /** CWK-6: a label on the item asked for it (source `automation`): it waits for a place, and whoever has the item keeps it. */
  byLabel?: boolean
  /** An automation's restrictions: the only sources the thread's session may use. */
  enabledSourceSlugs?: readonly string[]
  meta?: SpecsRequestMeta
  /** The request's SPC-10 context (its notifier tells a previous assignee of a take-over). */
  work?: WorkItemsContext
}

interface WorkspaceRow {
  id: string
  kind: string
  state: string
  desiredState: string
}

/** 404 unless the workspace is an interactive one of the organisation; 403 unless `userId` is its owner or an editor. */
export async function checkWorkspace(tx: OrgTx, workspaceId: string, userId: string): Promise<void> {
  const rows = await tx.named('handoff.workspace')<WorkspaceRow>`
    select id, kind, state, desired_state as "desiredState" from workspaces where id = ${workspaceId} and org_id = ${tx.orgId}`
  const ws = rows[0]
  if (!ws || ws.kind !== 'interactive' || ws.state === 'deleted' || ws.state === 'deleting' || ws.desiredState === 'deleted') throw new ApiError('not_found')
  const place = await placeFor(tx, workspaceId, userId)
  if (!mayThere(place, 'cowork.threads.start')) throw mayNotThere(place, 'cowork.threads.start', "Only the workspace's owner and its editors can run work in it.")
}

/** The repository when it is one of the workspace's and connected to the project (not removed), else null. `archived`: nothing can be pushed there. */
export async function runRepository(tx: OrgTx, input: { workspaceId: string; repositoryId: string; projectId: string }): Promise<{ id: string; fullName: string; defaultBranch: string | null; archived: boolean } | null> {
  const rows = await tx.named('handoff.repository')<{ id: string; fullName: string; defaultBranch: string | null; archived: boolean }>`
    select r.id, r.full_name as "fullName", r.default_branch as "defaultBranch", ${isArchivedSql(tx)} as archived
    from workspace_repositories wr
      join repositories r on r.id = wr.repository_id and r.org_id = wr.org_id
    where wr.org_id = ${tx.orgId} and wr.workspace_id = ${input.workspaceId} and wr.repository_id = ${input.repositoryId} and r.removed_at is null and r.provider <> 'import'
      and exists (select 1 from spec_project_repositories c where c.org_id = r.org_id and c.project_id = ${input.projectId} and c.git_repository_id = r.id)`
  return rows[0] ?? null
}

/** The keys of the open items outside `items` that one of them waits for; SGN-5: what it waits for from other projects counts too. */
export async function openWaitsOf(tx: OrgTx, items: ReadonlyArray<Pick<WorkItemRow, 'id'>>): Promise<string[]> {
  const own = new Set(items.map((item) => item.id))
  const keys = new Set<string>()
  for (const { id } of items) {
    for (const d of (await dependenciesOf(tx, id)).waitsFor) if (!own.has(d.id) && d.status !== 'done' && d.status !== 'canceled') keys.add(d.key)
    for (const request of await openRequestsOf(tx, id)) keys.add(keyOfRequest(request))
  }
  return [...keys]
}

/** Those of `open` that are in a run which itself waits, directly or behind other runs, for an item of `own`: they would wait for each other forever. */
async function inCircle(tx: OrgTx, projectId: string, own: ReadonlySet<string>, open: readonly string[]): Promise<string[]> {
  const waiting = await waitingRuns(tx, projectId)
  const waitsForOwn = (key: string, seen: Set<string>): boolean => {
    const run = waiting.find((r) => itemKeysOf(r).includes(key))
    if (!run || seen.has(run.id)) return false
    seen.add(run.id)
    return run.waitsFor.some((next) => own.has(next) || waitsForOwn(next, seen))
  }
  return open.filter((key) => waitsForOwn(key, new Set()))
}

/**
 * Create a run in `tx` (a transaction of its organisation): every check and refusal of steps 4 and 10, the claim, the
 * row, the dispatch and watchdog jobs and the `work_item.cloud_run_requested` audit row. The caller's transaction
 * commits them together.
 */
export async function createCloudRun(env: HandoffEnv, tx: OrgTx, input: CreateCloudRunInput): Promise<RunRow> {
  if (!env.flagEnabled('specs.run_in_cloud', { orgId: tx.orgId, userId: input.requestedBy })) {
    throw new ApiError('feature_disabled', undefined, { details: { flag: 'specs.run_in_cloud' } })
  }
  const loc = await requireItem(tx, input.key)
  const items: WorkItemRow[] = []
  for (const id of [loc.id, ...(input.story?.itemIds ?? [])]) {
    const row = await readItem(tx, id, { forUpdate: true })
    if (!row) throw new ApiError('not_found')
    if (row.status === 'done' || row.status === 'canceled') {
      throw new ApiError('item_closed', `${keyOf(row)} is ${row.status === 'done' ? 'done' : 'canceled'}: it cannot run in the cloud.`, { details: { status: row.status } })
    }
    items.push(row)
  }
  const item = items[0]!
  const config = await handoffConfigOf(tx, env.config)
  const budget = runBudget(input.source === 'person' ? budgetBounds(config) : config, input.budgetUsd)
  const slugs = sourceSlugs(input.enabledSourceSlugs)
  await checkWorkspace(tx, input.workspaceId, input.requestedBy)
  const repository = await runRepository(tx, { workspaceId: input.workspaceId, repositoryId: input.repositoryId, projectId: item.projectId })
  if (!repository) throw invalid('body.repositoryId', "must be one of the workspace's repositories that is connected to the item's project")
  if (repository.archived) throw repositoryArchived([repository.fullName])
  const open = await openWaitsOf(tx, items)
  if (open.length > 0 && !input.force && !input.wait) {
    throw new ApiError('waits_for_open', `${keyOf(item)} waits for items that are not done: ${open.slice(0, 10).join(', ')}.`, {
      details: { keys: open.slice(0, 100) },
    })
  }

  const nowMs = env.now()
  await lockOrgHandoff(tx)
  for (const row of items) {
    const running = await activeRunOfItem(tx, row.id)
    if (running) throw runActive(running)
  }
  const takenOver = input.byLabel ? [] : items.filter((row) => row.assigneeId && row.assigneeId !== input.requestedBy)
  const [other] = takenOver
  if (other && !input.takeOver) {
    const name = other.assigneeFormer ? 'Former member' : (other.assigneeName ?? null)
    throw new ApiError('assigned_to_other', `${keyOf(other)} is assigned to ${name ?? 'someone else'}. Take it over to run it.`, { details: { assigneeId: other.assigneeId, assigneeName: name } })
  }
  const forced = (input.force ? open : input.wait ? await inCircle(tx, item.projectId, new Set(items.map(keyOf)), open) : []).slice(0, 1000)
  const waitsFor = open.filter((key) => !forced.includes(key)).slice(0, 1000)
  const waits = !input.force && waitsFor.length > 0
  if (input.source === 'person' && !input.rateChecked) await checkPersonRate(env, tx, input.requestedBy, nowMs)
  await requireBudget(tx, { userId: input.requestedBy, work: 'cloud_run' })
  // one that waits for other work takes no place yet: it looks for one when that is done
  const room = waits ? null : await noRoomFor(config, tx, budget, nowMs)
  if (room && input.source === 'automation' && !input.byLabel) refuseForRoom(env, tx.orgId, room)
  if (waits || room) await checkMayWait(env, tx)

  // The claim: an unassigned item is the person's from now; a take-over reassigns it and tells the previous assignee. A label takes nothing over.
  const work = input.work ?? env.work
  for (const row of items) {
    if (row.assigneeId === input.requestedBy || (row.assigneeId && input.byLabel) || setByTicket(row).has('assignee')) continue
    await updateWorkItem(tx, work, { userId: input.requestedBy, source: 'person', ...(input.meta ? { meta: input.meta } : {}) }, row.id, { assigneeId: input.requestedBy }, { ignoreVersion: true })
  }

  const id = Bun.randomUUIDv7()
  const at = new Date(nowMs)
  try {
    await tx.named('handoff.runs.insert')`
      insert into work_item_runs (id, org_id, project_id, work_item_id, workspace_id, repository_id, base_branch, requested_by, source, automation_run_id,
                                  budget_usd, mode, open_pull_request, forced_waits, enabled_source_slugs, story_id, story_title, waits_for, held_by, request_id, model_word, status, created_at, updated_at)
      values (${id}, ${tx.orgId}, ${item.projectId}, ${item.id}, ${input.workspaceId}, ${repository.id}, ${input.baseBranch ?? null}, ${input.requestedBy},
              ${input.source}, ${input.automationRunId ?? null}, ${budget}, ${input.mode ?? 'code'}, ${input.openPullRequest ?? true},
              ${textArray(forced)}::text[], ${slugs}::text[], ${input.story?.id ?? null}, ${input.story?.title ?? null}, ${textArray(waits ? waitsFor : [])}::text[], ${room?.heldBy ?? null}, ${input.requestId ?? null}, ${input.model ?? wordOf(items)}, 'queued', ${at}, ${at})`
  } catch (err) {
    // The partial unique index (one run not final per item). The item's lock above orders requests, so only a run
    // inserted outside this function gets here.
    if (sqlState(err) === '23505') throw new ApiError('run_active', 'This item has a cloud run that has not ended.')
    throw err
  }
  if (items.length > 1) {
    await tx.named('handoff.runs.insert_items')`
      insert into work_item_run_items (org_id, run_id, item_id, position)
      select ${tx.orgId}, ${id}, t.item_id, t.n from unnest(${uuidArray(items.slice(1).map((row) => row.id))}::uuid[]) with ordinality as t(item_id, n)`
  }
  // CWK-2: one that only reads builds nothing, so it has no steps
  if ((input.mode ?? 'code') === 'code' && env.flagEnabled('specs.run_steps', { orgId: tx.orgId, userId: input.requestedBy })) await makeSteps(env, tx, { id, openPullRequest: input.openPullRequest ?? true }, 1, input.requestedBy, at)
  if (waits || room) await enqueueWaitingCheck(tx, id, 1, nowMs, 1)
  else await enqueueRunJobs(env, tx, id, nowMs, 1)
  const run = await readRun(tx, id)
  if (!run) throw new Error('work_item_runs: the insert returned no row')
  const actor = input.source === 'person' ? { type: 'user' as const, id: input.requestedBy } : { type: 'system' as const, id: 'automation' }
  const meta = { requestId: input.meta?.requestId ?? null, ip: input.meta?.ip ?? null, userAgent: input.meta?.userAgent ?? null }
  await env.audit.record(
    {
      action: 'work_item.cloud_run_requested',
      orgId: tx.orgId,
      actor,
      target: { type: 'work_item', id: item.id },
      outcome: 'success',
      details: { ...runAuditDetails(run), workspaceId: run.workspaceId, repositoryId: run.repositoryId, budgetUsd: run.budgetUsd, mode: run.mode, ...(run.model === 'recommended' ? {} : { model: run.model }), ...(forced.length ? { forcedWaits: forced.length } : {}), ...(items.length > 1 ? { items: items.length } : {}), ...(waits ? { waitsFor: waitsFor.length } : {}) },
      ...meta,
    },
    tx,
  )
  for (const row of takenOver) {
    await env.audit.record(
      {
        action: 'work_item.cloud_run_taken_over',
        orgId: tx.orgId,
        actor,
        target: { type: 'work_item', id: row.id },
        outcome: 'success',
        details: { runId: run.id, item: keyOf(row), previousAssigneeId: row.assigneeId! },
        ...meta,
      },
      tx,
    )
  }
  env.logger.info('Cloud run requested', {
    event: 'handoff.run_requested',
    run_id: run.id,
    org_id: run.orgId,
    item: itemKeyOf(run),
    workspace_id: run.workspaceId,
    source: run.source,
    budget_usd: run.budgetUsd,
    took_over: takenOver.length > 0,
    forced_waits: forced.length,
    items: items.length,
    waits: waits ? waitsFor.length : 0,
    held_by: room?.heldBy ?? null,
  })
  return run
}

export interface CreateCloudTaskInput {
  projectId: string
  /** The task (1 to `CLOUD_TASK_PROMPT_MAX` characters); its first line is the run's and the thread's title. */
  prompt: string
  workspaceId: string
  repositoryId: string
  baseBranch?: string
  budgetUsd?: number
  mode?: CloudRunMode
  /** CWK-7: how hard it is (absent: Recommended). */
  model?: ModelWord
  openPullRequest?: boolean
  /** The person the automation runs as. */
  requestedBy: string
  automationRunId?: string
  enabledSourceSlugs?: readonly string[]
}

/**
 * A cloud task's run (`startCloudTask` without a work item, SAG-04) in `tx`: the kill switch, the budget, the workspace
 * (404, 403 as step 4), the repository (one of the workspace's, connected to the project), the active runs and the
 * day's budget under the hand-off lock; then the run `queued` with no item (its prompt kept in `task_prompt` until the
 * thread has it), the dispatch and watchdog jobs and `work_item.cloud_run_requested` (no target: there is no item).
 */
export async function createCloudTaskRun(env: HandoffEnv, tx: OrgTx, input: CreateCloudTaskInput): Promise<RunRow> {
  if (!env.flagEnabled('specs.run_in_cloud', { orgId: tx.orgId, userId: input.requestedBy })) {
    throw new ApiError('feature_disabled', undefined, { details: { flag: 'specs.run_in_cloud' } })
  }
  const prompt = typeof input.prompt === 'string' ? input.prompt.trim() : ''
  if (!prompt || prompt.length > CLOUD_TASK_PROMPT_MAX) throw invalid('prompt', `must be 1 to ${CLOUD_TASK_PROMPT_MAX} characters`)
  const config = await handoffConfigOf(tx, env.config)
  const budget = runBudget(config, input.budgetUsd)
  const slugs = sourceSlugs(input.enabledSourceSlugs)
  await checkWorkspace(tx, input.workspaceId, input.requestedBy)
  const repository = await runRepository(tx, { workspaceId: input.workspaceId, repositoryId: input.repositoryId, projectId: input.projectId })
  if (!repository) throw invalid('repositoryId', "must be one of the workspace's repositories that is connected to the project")
  if (repository.archived) throw repositoryArchived([repository.fullName])

  const nowMs = env.now()
  await requireBudget(tx, { userId: input.requestedBy, work: 'cloud_run' })
  await lockOrgHandoff(tx)
  const room = await noRoomFor(config, tx, budget, nowMs)
  if (room) refuseForRoom(env, tx.orgId, room)
  const id = Bun.randomUUIDv7()
  const at = new Date(nowMs)
  await tx.named('handoff.runs.insert_task')`
    insert into work_item_runs (id, org_id, project_id, work_item_id, task_title, task_prompt, enabled_source_slugs, workspace_id, repository_id, base_branch,
                                requested_by, source, automation_run_id, budget_usd, mode, open_pull_request, model_word, status, created_at, updated_at)
    values (${id}, ${tx.orgId}, ${input.projectId}, null, ${cloudTaskThreadTitle(prompt)}, ${prompt}, ${slugs}::text[], ${input.workspaceId}, ${repository.id},
            ${input.baseBranch ?? null}, ${input.requestedBy}, 'automation', ${input.automationRunId ?? null}, ${budget}, ${input.mode ?? 'code'},
            ${input.openPullRequest ?? true}, ${input.model ?? 'recommended'}, 'queued', ${at}, ${at})`
  await enqueueRunJobs(env, tx, id, nowMs, 1)
  const run = await readRun(tx, id)
  if (!run) throw new Error('work_item_runs: the insert returned no row')
  await env.audit.record(
    {
      action: 'work_item.cloud_run_requested',
      orgId: tx.orgId,
      actor: { type: 'system', id: 'automation' },
      outcome: 'success',
      details: { ...runAuditDetails(run), workspaceId: run.workspaceId, repositoryId: run.repositoryId, budgetUsd: run.budgetUsd, mode: run.mode, ...(run.model === 'recommended' ? {} : { model: run.model }) },
    },
    tx,
  )
  env.logger.info('Cloud run requested', { event: 'handoff.run_requested', run_id: run.id, org_id: run.orgId, item: null, task: true, workspace_id: run.workspaceId, source: run.source, budget_usd: run.budgetUsd })
  return run
}

export function runActive(run: RunRow): ApiError {
  const who = run.requestedBy ? (run.requestedByName ?? 'someone') : 'Deleted user'
  return new ApiError('run_active', `This item has a cloud run that has not ended (started by ${who}).`, {
    details: { runId: run.id, requestedBy: run.requestedBy, requestedByName: run.requestedBy ? run.requestedByName : null, status: run.status },
  })
}

// ── finish ──────────────────────────────────────────────────────────────────

/** How long a run's round took until `endMs`: from the request, or from when what it waited for was done; none for one that only waited. */
const durationOf = (run: RunRow, endMs: number): number => (run.waitsFor.length > 0 || run.heldBy ? 0 : Math.max(0, endMs - (run.releasedAt ?? roundAskedAt(run)).getTime()))

export interface FinishInput {
  status: Extract<CloudRunStatus, 'finished' | 'failed' | 'stopped' | 'refused'>
  errorCode?: string | null
  /** The runner's message or the thread's text: masked and cut here. */
  errorMessage?: string | null
  /** Say on the item why (as the run, acting for the person who asked): it did not start, or (once started) it failed. */
  commentOnItem?: boolean
}

/**
 * Gives `run` (locked by the caller in `tx`) its final status and writes `work_item.cloud_run_finished`. Returns the new
 * row; call `observeFinished` after the transaction commits.
 */
export async function finishRun(env: HandoffEnv, tx: OrgTx, run: RunRow, f: FinishInput): Promise<RunRow> {
  const at = new Date(env.now())
  const message = runText(f.errorMessage)
  await tx.named('handoff.runs.finish')`
    update work_item_runs set status = ${f.status}, error_code = coalesce(${f.errorCode ?? null}, error_code),
      error_message = coalesce(${message}, error_message), task_prompt = null, finished_at = ${at}, updated_at = ${at}
    where id = ${run.id} and org_id = ${tx.orgId}`
  await closeSteps(tx, run, f.status, at)
  const row = await readRun(tx, run.id)
  if (!row) throw new Error('work_item_runs: the finished run is gone')
  await leaveLine(tx, cloudSubject(run.id), at)
  if (run.waitsFor.length === 0 && !run.heldBy) await roomFreed(tx, `${run.id}:${env.now()}`)
  // the automation's run ends with it, not at its watchdog's next look: the item's label and what waits for its place go on at once (CWK-6)
  if (run.automationRunId) await enqueueLookNow(tx, run.automationRunId, `cloud:${run.id}:${env.now()}`)
  await env.audit.record(
    {
      action: 'work_item.cloud_run_finished',
      orgId: tx.orgId,
      actor: { type: 'system', id: HANDOFF_SERVICE },
      ...runTarget(row),
      outcome: 'success',
      details: runAuditDetails(row, { durationMs: durationOf(row, at.getTime()) }),
    },
    tx,
  )
  const actor = runActor(row)
  if (f.commentOnItem && actor && row.workItemId && !(await closedToRuns(tx, row.projectId))) {
    const why = (row.errorCode && NOT_STARTED_WORDS[row.errorCode]) || message || 'the runner refused it'
    const what = f.status === 'refused' ? 'was refused' : row.startedAt ? 'failed' : 'did not start'
    const body = runText(`The cloud run ${what}: ${why}${/[.!?]$/.test(why) ? '' : '.'}`) as string
    try {
      await addComment(tx, env.work, actor, row.workItemId, { body })
    } catch (err) {
      // A refusal of the comment (a secret shape in the runner's message, the item's comment limit) leaves the run as it is
      if (!(err instanceof ApiError)) throw err
      env.logger.info('Cloud run: the comment on the item was refused', { event: 'handoff.comment_refused', run_id: row.id, org_id: row.orgId, code: err.code })
    }
  }
  return row
}

/** A run's error code as a metric label: a catalogued code, `none`, or `other` (bounded, never free text). */
export function metricErrorCode(code: string | null): string {
  if (!code) return 'none'
  return Object.hasOwn(CLOUD_RUN_ERRORS, code) ? code : 'other'
}

/** Metrics and the `handoff.run_finished` log line of a run that just ended (after its transaction committed). */
export function observeFinished(env: HandoffEnv, row: RunRow): void {
  const durationMs = durationOf(row, row.finishedAt?.getTime() ?? env.now())
  env.metrics.runs.inc({ outcome: row.status, source: row.source, error_code: metricErrorCode(row.errorCode) })
  env.logger.info('Cloud run finished', {
    event: 'handoff.run_finished',
    run_id: row.id,
    org_id: row.orgId,
    item: itemKeyOf(row),
    workspace_id: row.workspaceId,
    thread_id: row.threadId,
    status: row.status,
    error_code: row.errorCode,
    spent_usd: row.spentUsd,
    duration_ms: durationMs,
  })
}

/** Ends `runId` in its own transaction when it is not final yet (and `onlyIf` agrees); returns the row it ended. */
export async function endRun(env: HandoffEnv, orgId: string, runId: string, f: FinishInput, opts: { onlyIf?: (run: RunRow) => boolean } = {}): Promise<RunRow | null> {
  const row = await env.db.withOrg(
    orgId,
    async (tx) => {
      const run = await readRun(tx, runId, { lock: true })
      if (!run || isFinal(run.status) || (opts.onlyIf && !opts.onlyIf(run))) return null
      return finishRun(env, tx, run, f)
    },
    { name: 'handoff.runs.end' },
  )
  if (row) observeFinished(env, row)
  return row
}

// ── stop ────────────────────────────────────────────────────────────────────

export interface StopBy {
  userId: string
  meta?: SpecsRequestMeta
}

/**
 * Stop a run: the person who asked, the workspace's owner, or an Admin of the item's project (an organisation owner or
 * admin is one); 403 `forbidden` for anyone else who can see it. A final run is answered as it is. `stopped` is true
 * when this call ended it: then call `observeFinished` and `stopRunnerThread` after the commit.
 */
export async function stopCloudRun(env: HandoffEnv, tx: OrgTx, runId: string, by: StopBy): Promise<{ run: RunRow; stopped: boolean }> {
  const run = await readRun(tx, runId, { lock: true })
  if (!run) throw new ApiError('not_found')
  if (run.requestedBy !== by.userId && !ownsIt(await placeFor(tx, run.workspaceId, by.userId))) {
    const project = await findLiveProject(tx, run.projectId)
    const role = project ? await effectiveRole(tx, { userId: by.userId }, project) : null
    if (!role) throw new ApiError('not_found')
    if (!runsProject(role)) throw new ApiError('forbidden', "Only the person who started the run, the workspace's owner or an Admin of the project can stop it.")
  }
  if (isFinal(run.status)) return { run, stopped: false }
  const row = await finishRun(env, tx, run, { status: 'stopped', errorCode: 'stopped_by_person' })
  await env.audit.record(
    {
      action: 'work_item.cloud_run_stopped',
      orgId: tx.orgId,
      actor: { type: 'user', id: by.userId },
      ...runTarget(row),
      outcome: 'success',
      details: runAuditDetails(row),
      requestId: by.meta?.requestId ?? null,
      ip: by.meta?.ip ?? null,
      userAgent: by.meta?.userAgent ?? null,
    },
    tx,
  )
  return { run: row, stopped: true }
}

/**
 * Tells the run's runner to stop its thread (`threads:stopThread`), without waking a stopped runner (a stopped runner
 * runs no thread). Best effort: a runner that cannot be reached is logged. True when the runner said it stopped it.
 */
export async function stopRunnerThread(env: HandoffEnv, run: Pick<RunRow, 'id' | 'orgId' | 'workspaceId' | 'threadId' | 'runnerProjectId' | 'requestedBy' | 'automationRunId' | 'source'>): Promise<boolean> {
  if (!run.threadId || !run.runnerProjectId || (!run.requestedBy && !run.automationRunId)) return false
  const target = { orgId: run.orgId, workspaceId: run.workspaceId }
  const opts = { service: HANDOFF_SERVICE, actingFor: actingForOf(run), wake: false, timeoutMs: 10_000 }
  try {
    const ws = await runnerWorkspaceId(env.runnerCalls, target, opts)
    await env.runnerCalls.callRunner(target, 'threads:stopThread', [ws.id, run.runnerProjectId, run.threadId], opts)
    return true
  } catch (err) {
    env.logger.info('Cloud run: the runner was not told to stop the thread', { event: 'handoff.stop_unsent', run_id: run.id, org_id: run.orgId, reason: (err as { reason?: string }).reason ?? 'error' })
    return false
  }
}

// ── SPC-10's claim check ────────────────────────────────────────────────────

/**
 * Registers `handoff.run_active` once per process: while an item has an active run, a move to In progress by anyone but
 * the run's requester (directly, or the run acting for them) answers 409 `run_active`.
 */
export function registerHandoffClaimCheck(): () => void {
  if (claimCheckNames().includes(RUN_ACTIVE_CHECK)) return () => {}
  return registerClaimCheck(RUN_ACTIVE_CHECK, async (tx, item, actor) => {
    const run = await activeRunOfItem(tx, item.id)
    if (!run || run.requestedBy === actor.userId) return null
    return runActive(run)
  })
}
