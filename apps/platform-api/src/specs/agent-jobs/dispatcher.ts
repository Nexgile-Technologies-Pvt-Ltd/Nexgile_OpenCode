/**
 * The agent job dispatcher (SAG-01 step 5), in the worker role. Jobs reach it through PLT-02's queue (the payload
 * holds ids only), never through a scan of `agent_jobs` (row-level security would hide other organisations' rows):
 *
 * - `specs.agent_job.dispatch` (`{ jobId }`, dedupe key `agent-job:<jobId>`, 4 attempts): in the job's organisation it
 *   locks the row and does nothing unless it is `queued` (a job PLT-02's sweeper put back runs twice without a second
 *   runner call). With `specs.agent_drafting` off the job ends `refused` / `feature_disabled` with no runner call, and
 *   without a default AI connection that reaches the project's agent workspace (ACC-2, `readiness.ts`) it ends
 *   `refused` / `no_ai_connection` (the reason in `error_detail`) with no runner call. ACC-5: an organisation with no
 *   default connection that uses Nexgile's own model is ready on it, and the runner request names that connection
 *   (`llmConnection: org-platform-default`, never the workspace's default).
 *   Under the organisation's agent-jobs lock it counts the jobs `dispatched` or `running`: at
 *   `SPECS_AGENT_ORG_CONCURRENT_JOBS` the job stays `queued` and the same kind is enqueued again 10 seconds later
 *   (`agent-job:<jobId>:<n>`). Otherwise it builds the prompt from the stored Markdown (pending suggestions excluded),
 *   marks the job `dispatched` and enqueues its watchdog; then, outside the transaction, it finds or makes the
 *   project's agent workspace (PLT-07's `createAgentWorkspace`, kept in `spec_projects.agent_workspace_id`; one made
 *   earlier first takes the project's connected repositories when they changed, `setAgentWorkspaceRepositories`),
 *   opens the `specs:agentJobFinished` subscription and calls `specs:runAgentJob` (PLT-15, `service: 'specs-agent'`,
 *   acting for the person who asked or the automation; `wake` true, so a stopped runner is started). When the runner
 *   answers, the job is `running` and the PLT-02 job completes; the wait goes on in this process (`waitForResult`).
 * - A runner that cannot be reached puts the job back to `queued` and fails the PLT-02 job, which PLT-02 retries with
 *   its backoff (`min(2^attempts × 10 s, 1 h)`); after the 4th attempt the job ends `failed` / `runner_unavailable`.
 * - The wait reads the job's status every 2 seconds (a cancel stops the runner's turn) and the kill switch every 10
 *   (off: the turn is stopped and the job ends `canceled` / `feature_disabled`). The answer becomes suggestions
 *   through the kind's `onResult`; a failed turn ends with its code (`cost_limit`, `timeout`, `turn_failed`), and the
 *   job keeps the model, tokens and cost.
 * - KB-1.2: a kind that takes the Specs read tools (draft and refine) gets them while `specs.agent_job_tools` and
 *   `specs.mcp` are on for the organisation and the person who asked: its prompt names the tools, the organisation's
 *   slug and the project's key, and the runner request carries `mcp` (SPECS_AGENT_MCP_URL and a `specs:read` token of
 *   that person through HND-06's `issueInternalAgentToken`, living the job's timeout plus a minute and at most 15
 *   minutes). The token is revoked when the wait ends (answer, failure, cancel, timeout or kill switch) and on every
 *   path that does not reach the wait; a token that cannot be issued leaves the job without tools. It is never logged.
 * - `specs.agent_job.watchdog` (`timeoutMs + 60 s` after dispatch): a job still `dispatched` or `running` then ends `failed` / `lost`.
 *   A job that runs has a second one, which comes after two minutes without a sign of life of the instance that waits for it (it was killed)
 *   and gives the job to the next one. That one joins the turn, or gets its answer, which the runner keeps for a while; a job that asks its
 *   agent several times (DPH-5) goes on with what it stored (turns.ts).
 * - `specs.agent_job.retention` (daily): rows older than a year are deleted, organisation by organisation.
 *
 * Logs carry ids, codes, counts, durations and cost: never a prompt, an instruction, a document or an answer.
 */
import { createJobQueue, forModel, patiently, throughOutage, withoutFiles, type ModelReader, type OrgTx, type OutageOptions } from '@nexgile/db'
import { agentLimit } from '../../agent-limits/limits.ts'
import { checkoutSubmodules, submodulesNote } from '../../code-index/submodules.ts'
import type { AgentJobErrorCode, RepositoryNotRead } from '@nexgile/platform-client'
import type { PlatformCallActingFor } from '@nexgile/platform-client/internal'
import { SPEC_AGENT_CODE_SNIPPETS_MAX, SPEC_AGENT_CODE_SNIPPETS_MAX_CHARS, type SpecAgentCodeSnippet, type SpecAgentJobRequest, type SpecAgentJobResult, type SpecAgentJobStop, type SpecAgentJobTools, type SpecAgentKnowledgeSnippet, type SpecAgentSystem } from '@nexgile/spec-model'
import { ApiError } from '../../http/errors.ts'
import { hasAccount } from '../../modules/identity/has-account.ts'
import { INTERNAL_AGENT_TOKEN_MAX_TTL_SECONDS, issueInternalAgentToken, revokeInternalAgentToken } from '../../modules/oauth/internal-agent.ts'
import { hasReadableKnowledge } from '../../knowledge/authz.ts'
import { keptAmong, noteFiles } from '../../knowledge/labels/kept.ts'
import { modelOfConnection } from '../../knowledge/labels/model.ts'
import { chatWordsOn, modelByWord, modelOfJob, namedModel, type NamedModel } from '../agent-chat/models.ts'
import { askableSystems, systemsForPrompt, systemsOn } from '../../knowledge/systems/service.ts'
import { KNOWLEDGE_OUTLINE_FLAG } from '../../knowledge/outline/switch.ts'
import { trustOn } from '../../knowledge/trust/switch.ts'
import { validityOn } from '../../knowledge/validity/switch.ts'
import type { JobContext, JobRegistry } from '../../jobs/registry.ts'
import { SPEC_AGENT_BUDGET_ENDED, SPEC_AGENT_MISTAKES } from '@nexgile/shared/specs/agent-chat-runner'
import { isOwnerRow } from '../../authz/own-roles.ts'
import { HOSTED_RUNNER_SLUG } from '../../modules/ai-settings/hosted-model.ts'
import { textArray } from '../../modules/oauth/clients.ts'
import { RunnerCallError, type RunnerCallTarget } from '../../modules/runners/call-runner.ts'
import { REPOSITORY_MOUNT_ROOT } from '../../modules/runners/control.ts'
import { WorkspaceUnavailableError } from '../../modules/runners/errors.ts'
import type { RunnerServices } from '../../modules/runners/index.ts'
import { leaveLine } from '../../modules/runners/line/store.ts'
import { jobSubject, type Place } from '../../modules/runners/line/work.ts'
import type { Logger } from '../../observability/logger.ts'
import { AgentJobTargetGone, registerDocumentJobKinds } from './document-kinds.ts'
import { registerAgentCheckKinds } from './kinds/index.ts'
import { registerFeatureUpdateKind } from './kinds/feature-update.ts'
import { registerRequirementFormKind } from './kinds/requirement-form.ts'
import { holdReply } from './held-reply.ts'
import { placeForJob, placeSince } from './in-line.ts'
import { activeRunningJobs, lockOrgAgentJobs } from './limits.ts'
import { narrowFacts, type PersonScope } from './person-scope.ts'
import { agentReadiness } from './readiness.ts'
import { forgetRunnerWorkspace, isUnreachableForGood, runnerWorkspaceId, unreachableCode, type RunnerWorkspace } from './runner-workspace.ts'
import {
  actingForOf,
  agentJobKind,
  agentJobsEnv,
  DISPATCH_JOB,
  DISPATCH_MAX_ATTEMPTS,
  finishJob,
  observeFinished,
  RETENTION_JOB,
  keepJobUsage,
  stopRunnerJob,
  turnUsage,
  WATCHDOG_JOB,
  type AgentJobBuildContext,
  type AgentJobOutcome,
  type AgentJobRequestPlan,
  type AgentJobsEnv,
  type FinishInput,
  type RunnerQuestions,
} from './service.ts'
import { allowedSpecsActions, findLiveProject, isArchived, ownsProjectRow } from '../authz.ts'
import { FULL_DEPTH_FLAG } from '../full-depth.ts'
import { TWO_WAYS_FLAG } from '../two-ways.ts'
import { peopleOf, restrictedAmong } from '../restricted/files.ts'
import { RESTRICTED_FLAG } from '../restricted/switch.ts'
import { RULE_CERTAINTY_FLAG } from '../rule-certainty.ts'
import { promptTerms, usableTerms } from '../terms.ts'
import { connectedRepositories, opensOnDemand, readingSplit } from './project-repositories.ts'
import { promptJobSources, storedJobSourcesOf } from './sources.ts'
import { openPointsOn } from '../open-points/service.ts'
import { readJob, type AgentJobRow } from './store.ts'
import { LOST_AT_MOST, ROOM_AT_MOST_MS, runTurns, signOfLife, type TurnRunner } from './turns.ts'
import { isOfTurns, jobWatch, readStatus, startOf, turnsSession, worksOn } from './watch.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** A job over the concurrency limit is looked at again this much later. */
export const CONCURRENCY_RETRY_MS = 10_000
/** When a job that was handed on is dispatched again: the instance that stops has let go of it by then. */
const HAND_ON_MS = 1_000
/** The watchdog ends a job this long after its timeout. */
export const WATCHDOG_GRACE_MS = 60_000
/** The in-process wait gives the runner's own timeout this much more before it gives up. */
export const WAIT_GRACE_MS = 30_000
/** Rows are kept this long (spend reports), then deleted. */
export const RETENTION_DAYS = 365
/** SAG-08: a check's report (customer content) is cleared this long after the job ended; its counts stay. */
export const RESULT_RETENTION_DAYS = 90
/** SAG-08: how long `specs:runAgentJob` may take to answer when the runner makes a checkout first. */
export const CHECKOUT_CALL_TIMEOUT_MS = 300_000
const COMMIT = /^[0-9a-f]{40}([0-9a-f]{24})?$/
const RETENTION_BATCH = 500

const PUSH = 'specs:agentJobFinished'

/** KB-1.2: a job's `specs:read` token lives its timeout plus a minute, at most 15 minutes (HND-06's limit). */
export function agentJobTokenSeconds(jobTimeoutMs: number): number {
  return Math.min(INTERNAL_AGENT_TOKEN_MAX_TTL_SECONDS, Math.ceil(jobTimeoutMs / 1000) + 60)
}

// ── waits in this process ───────────────────────────────────────────────────

const waits = new Set<Promise<void>>()

/** Resolves when every wait this process started has ended (tests, shutdown). */
export async function agentJobWaitsIdle(): Promise<void> {
  while (waits.size > 0) await Promise.allSettled([...waits])
}

/** Waits that run now in this process. */
export const agentJobWaits = (): number => waits.size

function track(p: Promise<void>): void {
  waits.add(p)
  void p.finally(() => waits.delete(p))
}

/** A job whose answer this process waits for. */
interface HeldJob {
  env: AgentJobsEnv
  job: AgentJobRow
  /** Its answer is here and is being kept: it is no longer handed on. */
  answered: boolean
  /** Another instance waits for it from now on: this one neither ends nor stops it. */
  handedOn: boolean
  /** Ends this process's subscription. */
  abort: AbortController
}

const held = new Map<string, HeldJob>()
let shuttingDown = false

/**
 * Shutdown (a deployment): a job whose answer has not come goes back to the queue instead of being lost. Its turn goes
 * on in its runner, and the instance that dispatches it again joins that turn (`specs:runAgentJob` of a job that runs).
 * Answers that are here already are kept first. Best effort: the watchdog ends what is left.
 */
export async function handOnAgentJobs(): Promise<void> {
  shuttingDown = true
  await Promise.all([...held.values()].map(handOn))
  await agentJobWaitsIdle()
}

/** Tests: this instance is killed. It waits for nothing any more, and nobody is told. */
export async function killAgentJobWaitsForTests(): Promise<void> {
  for (const h of held.values()) {
    h.handedOn = true
    h.abort.abort()
  }
  await agentJobWaitsIdle()
}

/** Tests: an instance that waits for answers again after `handOnAgentJobs`. */
export function resetAgentJobShutdownForTests(): void {
  shuttingDown = false
}

/** The job waits for the next instance. `lost`: how often it was lost, with an instance that was killed or with the line to its runner. */
async function putBack(env: Pick<AgentJobsEnv, 'db' | 'now'>, tx: OrgTx, jobId: string, lost = 0): Promise<void> {
  await tx.named('specs.agent_jobs.hand_on')`update agent_jobs set status = 'queued', started_at = null, runner_session_id = null where id = ${jobId} and org_id = ${tx.orgId}`
  const at = env.now()
  // a number no earlier wait of the job used: the dedupe keys of its next waits and its next watchdog follow from it
  const wait = Math.floor(at / 1000)
  await createJobQueue(env.db).enqueue(
    { kind: DISPATCH_JOB, payload: { jobId, wait, ...(lost > 0 ? { lost } : {}) }, dedupeKey: `agent-job:${jobId}:${wait}`, maxAttempts: DISPATCH_MAX_ATTEMPTS, runAt: new Date(at + HAND_ON_MS) },
    tx,
  )
}

/**
 * The line to the runner was cut while the job's turn ran there, for example because the machine was too busy to answer. The turn goes on and
 * its answer is kept, so the job goes back to the queue and joins it again. False when that happened too often: whoever cuts it each time is
 * not waited for without end.
 */
async function waitAnew(h: HeldJob, lostBefore: number, reason: string | null): Promise<boolean> {
  const lost = lostBefore + 1
  if (h.answered || h.handedOn || lost > LOST_AT_MOST) return false
  const { env, job } = h
  const isBack = await asked(env, job, () =>
    env.db.withOrg(
      job.orgId,
      async (tx) => {
        const current = await readJob(tx, job.id, { lock: true })
        if (current?.status !== 'running') return false
        await putBack(env, tx, job.id, lost)
        return true
      },
      { name: 'specs.agent_jobs.hand_on' },
    ),
  )
  if (!isBack) return false
  h.handedOn = true
  env.logger.warn('Agent job: the line to its runner was cut; it waits for the same turn again', { event: 'specs.agent_job.line_cut', job_id: job.id, org_id: job.orgId, lost, reason })
  return true
}

async function handOn(h: HeldJob): Promise<void> {
  if (h.answered || h.handedOn) return
  h.handedOn = true
  const { env, job } = h
  try {
    await env.db.withOrg(
      job.orgId,
      async (tx) => {
        const current = await readJob(tx, job.id, { lock: true })
        if (current?.status !== 'running') return
        await putBack(env, tx, job.id)
      },
      { name: 'specs.agent_jobs.hand_on' },
    )
    env.logger.info('Agent job handed on: this instance stops before its answer', { event: 'specs.agent_job.handed_on', job_id: job.id, org_id: job.orgId })
  } catch (err) {
    env.logger.warn('Agent job could not be handed on', { event: 'specs.agent_job.hand_on_failed', job_id: job.id, org_id: job.orgId, error: err instanceof Error ? err.name : 'error' })
  } finally {
    h.abort.abort()
  }
}

// ── helpers ─────────────────────────────────────────────────────────────────

const saysItIsAway = (env: AgentJobsEnv, job: { id: string; orgId: string }): OutageOptions => ({
  onAway: (err) => env.logger.warn('Agent job: the database did not answer; it is asked again', { event: 'specs.agent_job.db_away', job_id: job.id, org_id: job.orgId, reason: err.reason, query: err.queryName }),
})

/** The agent's answer is paid for: a database that is away for a moment is asked again (`run` may run twice). */
const asked = <T>(env: AgentJobsEnv, job: { id: string; orgId: string }, run: () => Promise<T>): Promise<T> => throughOutage(run, saysItIsAway(env, job))

/** Ends `jobId` in its own transaction when it is not final yet; returns the row it ended (for `observeFinished`). */
async function endJob(env: AgentJobsEnv, orgId: string, jobId: string, f: FinishInput, opts: { onlyIf?: (job: AgentJobRow) => boolean } = {}): Promise<AgentJobRow | null> {
  const row = await asked(env, { id: jobId, orgId }, () =>
    env.db.withOrg(
      orgId,
      async (tx) => {
        const job = await readJob(tx, jobId, { lock: true })
        if (!job || job.finishedAt || (opts.onlyIf && !opts.onlyIf(job))) return null
        return finishJob(env, tx, job, f)
      },
      { name: 'specs.agent_jobs.finish' },
    ),
  )
  if (row) observeFinished(env, row)
  return row
}

/** Puts a dispatched job back to `queued` (its PLT-02 job will be tried again). */
async function requeue(env: AgentJobsEnv, orgId: string, jobId: string): Promise<void> {
  await env.db.withOrg(
    orgId,
    (tx) => tx.named('specs.agent_jobs.requeue')`update agent_jobs set status = 'queued', runner_session_id = null where id = ${jobId} and org_id = ${tx.orgId} and status = 'dispatched'`,
    { name: 'specs.agent_jobs.requeue' },
  )
}

/** The value of a `specs:agentJobFinished` push: `(workspaceId, result)` from a runner, or the result itself. */
export function resultOfPush(value: unknown): SpecAgentJobResult | null {
  const v = Array.isArray(value) ? value[value.length - 1] : value
  if (!v || typeof v !== 'object') return null
  const r = v as Partial<SpecAgentJobResult>
  if (typeof r.jobId !== 'string' || typeof r.ok !== 'boolean' || !r.usage || typeof r.usage !== 'object') return null
  return r as SpecAgentJobResult
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, Math.max(0, ms)))

// ── dispatch ────────────────────────────────────────────────────────────────

interface Prepared {
  job: AgentJobRow
  /** How often it was lost, with an instance that was killed or with the line to its runner. */
  lost: number
  plan: AgentJobRequestPlan
  /** SRC-15: the AI connection it runs on: all that is read for it is read for that model. */
  model: ModelReader
  workspaceId: string | null
  ownerUserId: string | null
  /** `owner/name` of the project's repositories (SAG-07's code search). */
  repositoryNames: string[]
  repositoryIds: string[]
  /** RPO-5.1: the project's other repositories, which the agent opens on demand. */
  readingIds: string[]
  readingNames: string[]
  /** The repositories the project's agent workspace has now (empty without one). */
  workspaceRepositoryIds: string[]
  workspaceReadingIds: string[]
  /** BRN-4: the agent workspace of only the repositories the person who asked may read (null: the project's own). */
  accessKey: string | null
  /** BRN-4: the project's repositories not read for that person. */
  notRead: RepositoryNotRead[]
  /** ACC-5: the turn runs on Nexgile's own model (the request names its connection). */
  hostedModel?: boolean
}

type PhaseOne = { kind: 'skip' } | { kind: 'requeued' } | { kind: 'ended'; row: AgentJobRow } | ({ kind: 'go' } & Prepared)

/** What a project's agent work runs on: its agent workspace, whose it is, and the repositories it reads. */
export interface ProjectRunnerFacts {
  workspaceId: string | null
  ownerUserId: string | null
  /** The main repositories, which the workspace checks out: the first five connected that are not set to be opened on demand. */
  repositoryIds: string[]
  repositoryNames: string[]
  /** RPO-5.1: the others, opened when a chat or a job needs one (empty while `specs.open_repository` is off). */
  readingIds: string[]
  readingNames: string[]
  /** The connected repositories the agent cannot read at all: the others while `specs.open_repository` is off. */
  unreadNames: string[]
  /** What the workspace has now, by the same two kinds. */
  workspaceRepositoryIds: string[]
  workspaceReadingIds: string[]
}

export async function projectRunnerFacts(tx: OrgTx, projectId: string, onDemand: boolean): Promise<ProjectRunnerFacts> {
  const [project] = await tx.named('specs.agent_jobs.project')<{ workspaceId: string | null; createdBy: string | null; kind: string }>`
    select agent_workspace_id as "workspaceId", created_by as "createdBy", kind from spec_projects where org_id = ${tx.orgId} and id = ${projectId}`
  // The owner: the project's creator while still an owner, else its longest-standing owner. The organisation's
  // knowledge project (DRD-8) has no members: the organisation's longest-standing owner.
  const owners = project?.kind === 'org_knowledge' ? await tx.named('specs.agent_jobs.org_owners')<{ userId: string }>`
    select m.user_id as "userId" from memberships m where m.org_id = ${tx.orgId} and ${isOwnerRow(tx)} and ${hasAccount(tx, tx.fragment`m.user_id`)} order by m.created_at, m.user_id limit 1` : await tx.named('specs.agent_jobs.project_owners')<{ userId: string }>`
    select m.user_id as "userId" from spec_project_members m where m.org_id = ${tx.orgId} and m.project_id = ${projectId} and ${ownsProjectRow(tx, tx.fragment`m`)} and ${hasAccount(tx, tx.fragment`m.user_id`)} order by m.created_at, m.user_id`
  const ownerUserId = owners.find((o) => o.userId === project?.createdBy)?.userId ?? owners[0]?.userId ?? null
  const { main, reading } = readingSplit(await connectedRepositories(tx, projectId))
  const workspaceId = project?.workspaceId ?? null
  const held = workspaceId
    ? await tx.named('specs.agent_jobs.workspace_repositories')<{ id: string; reading: boolean }>`
        select repository_id::text as id, reading from workspace_repositories where org_id = ${tx.orgId} and workspace_id = ${workspaceId} order by position, repository_id`
    : []
  const opened = onDemand ? reading : []
  return {
    workspaceId,
    ownerUserId,
    repositoryIds: main.map((r) => r.id),
    repositoryNames: main.map((r) => r.fullName),
    readingIds: opened.map((r) => r.id),
    readingNames: opened.map((r) => r.fullName),
    unreadNames: onDemand ? [] : reading.map((r) => r.fullName),
    workspaceRepositoryIds: held.filter((r) => !r.reading).map((r) => r.id),
    workspaceReadingIds: held.filter((r) => r.reading).map((r) => r.id),
  }
}

/**
 * BRN-4: the repositories the person who asked for a job may have it read, when their organisation limits the agent
 * to them (person-scope.ts); null for an automation's job, a drift check, or with the setting off.
 */
async function jobScopeOf(env: AgentJobsEnv, orgId: string, jobId: string): Promise<PersonScope | null> {
  if (!env.personScope) return null
  const job = await env.db.withOrg(orgId, (tx) => readJob(tx, jobId), { name: 'specs.agent_jobs.scope_job' })
  if (!job || job.status !== 'queued' || job.source !== 'person' || !job.requestedBy) return null
  return env.personScope({ orgId, projectId: job.projectId, userId: job.requestedBy })
}

/** BRN-4: the job prompt's last lines when some repositories are not read for the person who asked. */
export function notReadNote(notRead: readonly RepositoryNotRead[]): string {
  const names = notRead.map((n) => n.fullName.replace(/[^A-Za-z0-9._/-]/g, '')).join(', ')
  return `\n\nNot read for the person who asked: ${names}. The organisation lets you read only the repositories that person can open at their Git host, so their code is not in your working folder. Never guess or describe their code.`
}

/** What `followProjectRepositories` compares: the project's repositories and the workspace's, by kind. */
export type FollowedRepositories = Pick<ProjectRunnerFacts, 'repositoryIds' | 'readingIds' | 'workspaceRepositoryIds' | 'workspaceReadingIds'>

/** Whether the project's agent workspace holds other repositories than the project's connected ones (of either kind). */
export function agentWorkspaceRepositoriesDiffer(facts: FollowedRepositories): boolean {
  const differ = (wanted: readonly string[], has: readonly string[]) => {
    const want = new Set(wanted.map((id) => id.toLowerCase()))
    const held = new Set(has.map((id) => id.toLowerCase()))
    return want.size !== held.size || [...want].some((id) => !held.has(id))
  }
  return differ(facts.repositoryIds, facts.workspaceRepositoryIds) || differ(facts.readingIds, facts.workspaceReadingIds)
}

/**
 * Give the project's agent workspace the project's connected repositories when they differ (a repository connected
 * or disconnected after the workspace was made). A failure is logged and the job or turn goes on with what the
 * workspace has: a check on a repository it lacks then ends as before (`checkout_failed`).
 *
 * Null: the project has no agent workspace any more, and the caller makes one. A repository may not be where the workspace was (MCH-10).
 */
export async function followProjectRepositories(
  runners: Pick<RunnerServices, 'setAgentWorkspaceRepositories'>,
  logger: Logger,
  orgId: string,
  workspaceId: string,
  facts: FollowedRepositories,
  ids: Record<string, string>,
): Promise<string | null> {
  if (!agentWorkspaceRepositoriesDiffer(facts)) return workspaceId
  try {
    const change = await runners.setAgentWorkspaceRepositories(orgId, workspaceId, facts.repositoryIds, facts.readingIds)
    if (change.isGone) {
      logger.info('The project agent workspace makes room for one where its repositories may be', { event: 'specs.agent_workspace.other_place', org_id: orgId, workspace_id: workspaceId, ...ids })
      return null
    }
    logger.info('The project agent workspace took the project\'s repositories', { event: 'specs.agent_workspace.repositories_changed', org_id: orgId, workspace_id: workspaceId, added: change.added.length, removed: change.removed.length, ...ids })
  } catch (err) {
    logger.warn('The project agent workspace could not take the project\'s repositories', { event: 'specs.agent_workspace.repositories_failed', org_id: orgId, workspace_id: workspaceId, detail: detailOf(err), ...ids })
  }
  return workspaceId
}

async function dispatch(payload: Record<string, unknown>, ctx: JobContext): Promise<void> {
  const leftOut = await leftOutOfJob(agentJobsEnv(), ctx.orgId, String(payload.jobId ?? ''))
  await withoutFiles(leftOut, () => dispatchJob(payload, ctx))
}

/** TRC-9: the files that a job does not get: its person left them out, or its kind takes none that is restricted in its project. */
async function leftOutOfJob(env: AgentJobsEnv, orgId: string | null, jobId: string): Promise<string[]> {
  if (!orgId || !UUID.test(jobId)) return []
  const row = await env.db.withOrg(
    orgId,
    async (tx) =>
      (await tx.named('specs.agent_jobs.left_out')<{ files: string[]; kind: string; projectId: string; userId: string | null; result: AgentJobRow['result'] }>`
        select left_out_files as files, kind, result, project_id as "projectId", requested_by as "userId" from agent_jobs where org_id = ${tx.orgId} and id = ${jobId} and status = 'queued'`)[0],
    { name: 'specs.agent_jobs.left_out' },
  )
  const userId = row?.userId
  if (!row || !userId || !agentJobKind(row.kind)?.openFilesOnly || !env.flagEnabled(RESTRICTED_FLAG, { orgId, userId })) return row?.files ?? []
  // a file that the person may not read does not reach their job anyway
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const all = await tx.named('specs.agent_jobs.files_at_hand')<{ id: string }>`select id from knowledge_files where org_id = ${tx.orgId} and status <> 'deleted' and (project_id = ${row.projectId} or project_id is null)`
      const about = (await agentJobKind(row.kind)?.aboutFile?.(tx, row)) ?? null
      const files = [...new Set([...row.files, ...(await restrictedAmong(tx, row.projectId, await peopleOf(tx, row.projectId), all.map((f) => f.id).filter((id) => id !== about))).map((f) => f.id)])]
      if (files.length > 0) await tx.named('specs.agent_jobs.leave_out')`update agent_jobs set left_out_files = ${textArray(files)}::uuid[] where org_id = ${tx.orgId} and id = ${jobId}`
      return files
    },
    { userId, name: 'specs.agent_jobs.leave_out' },
  )
}

/** Jobs that wait for a place for longer than this one: they found none, and look again (`wait`). The ids are made in order. */
async function waitedLonger(tx: OrgTx, jobId: string): Promise<number> {
  const [row] = await tx.named('specs.agent_jobs.waited_longer')<{ n: number }>`
    select count(*)::int as n from jobs q join agent_jobs j on j.org_id = q.org_id and j.id::text = q.payload ->> 'jobId'
    where q.org_id = ${tx.orgId} and q.kind = ${DISPATCH_JOB} and q.status = 'queued' and q.payload ->> 'wait' is not null and j.status = 'queued' and j.id < ${jobId}`
  return row?.n ?? 0
}

async function dispatchJob(payload: Record<string, unknown>, ctx: JobContext): Promise<void> {
  const env = agentJobsEnv()
  const jobId = String(payload.jobId ?? '')
  const orgId = ctx.orgId
  if (!orgId || !UUID.test(jobId)) {
    ctx.log.warn('Agent job dispatch without a job', { event: 'specs.agent_job.dispatch_invalid' })
    return
  }
  const wait = Number.isInteger(payload.wait) ? Number(payload.wait) : 0
  const lost = Number.isInteger(payload.lost) ? Number(payload.lost) : 0
  // BRN-4: before the transaction (it may ask GitHub): a job a person asked for reads what that person may read
  const scope = await jobScopeOf(env, orgId, jobId)
  const one: PhaseOne = await env.db.withOrg(
    orgId,
    async (tx): Promise<PhaseOne> => {
      const job = await readJob(tx, jobId, { lock: true })
      if (!job || job.finishedAt) await leaveLine(tx, jobSubject(jobId), ctx.now(), 'gone')
      if (!job || job.status !== 'queued') return { kind: 'skip' }
      const kind = agentJobKind(job.kind)
      if (!kind) return { kind: 'ended', row: await finishJob(env, tx, job, { status: 'failed', errorCode: 'turn_failed', errorDetail: 'unknown_kind' }) }
      if (!env.flagEnabled('specs.agent_drafting', { orgId, ...(job.requestedBy ? { userId: job.requestedBy } : {}) })) {
        return { kind: 'ended', row: await finishJob(env, tx, job, { status: 'refused', errorCode: 'feature_disabled' }) }
      }
      if (!job.requestedBy) return { kind: 'ended', row: await finishJob(env, tx, job, { status: 'failed', errorCode: 'target_gone', errorDetail: 'requester_deleted' }) }
      const askedBy = job.requestedBy
      // it may have waited for a long time: nobody reads in a project that was deleted meanwhile
      if (await isArchived(tx, job.projectId)) return { kind: 'ended', row: await finishJob(env, tx, job, { status: 'failed', errorCode: 'target_gone', errorDetail: 'project_deleted' }) }
      if (!(await worksOn(tx, job))) return { kind: 'ended', row: await finishJob(env, tx, job, { status: 'refused', errorCode: 'project_read_only' }) }
      // ACC-2: no default AI connection that reaches the project's agent workspace: no runner is woken
      const readiness = await agentReadiness(tx, job.projectId, { flagOn: true, canFix: false, hosted: env.hostedModel ?? null })
      if (!readiness.ready) {
        return { kind: 'ended', row: await finishJob(env, tx, job, { status: 'refused', errorCode: 'no_ai_connection', ...(readiness.reason ? { errorDetail: readiness.reason } : {}) }) }
      }
      await lockOrgAgentJobs(tx)
      // Whoever waits looks every ten seconds. The next step of a long run asks in the moment in which the last one ended, and would take
      // each place before anybody else saw it: a new job lets those that waited longer go first, for one round.
      const before = wait === 0 ? await waitedLonger(tx, jobId) : 0
      if ((await activeRunningJobs(tx)) + before >= (await agentLimit(tx, 'jobsAtOnce', env.config.orgConcurrentJobs))) {
        const n = wait + 1
        // a workspace that waits for it would wait for the other jobs
        await leaveLine(tx, jobSubject(jobId), ctx.now(), 'gone')
        await ctx.queue.enqueue(
          { kind: DISPATCH_JOB, payload: { jobId, wait: n }, dedupeKey: `agent-job:${jobId}:${n}`, maxAttempts: DISPATCH_MAX_ATTEMPTS, runAt: new Date(ctx.now().getTime() + CONCURRENCY_RETRY_MS) },
          tx,
        )
        return { kind: 'requeued' }
      }
      const facts = narrowFacts(await projectRunnerFacts(tx, job.projectId, opensOnDemand(env.flagEnabled, orgId)), job.source === 'person' ? scope : null)
      let plan: AgentJobRequestPlan
      let model: ModelReader
      let byWord: NamedModel | null
      try {
        const specsTools = await specsToolsOf(env, tx, job)
        // GRN-6.2: a draft or refine is asked where it had to guess while `specs.agent_job_guesses` is on for the person who asked
        const guesses = Boolean(kind.takesSources && job.requestedBy && env.flagEnabled('specs.agent_job_guesses', { orgId: job.orgId, userId: job.requestedBy }))
        // SRC-6: what the prompt says of files is what that person may read of them; SRC-15: and what this model may have
        const onHosted = readiness.hostedModel === 'in_use'
        const modelWords = env.flagEnabled('specs.model_words', { orgId, userId: askedBy })
        // CWK-7: there is one Nexgile model only
        const isWorded = job.modelWord && modelWords && !onHosted
        if (kind.modelOf && modelWords && !onHosted) {
          const given = await kind.modelOf(tx, job)
          // TIM-3: whoever gave it finds another one, or waits
          if (given === 'gone') return { kind: 'ended', row: await finishJob(env, tx, job, { status: 'failed', errorCode: 'turn_failed', errorDetail: 'model_not_offered' }) }
          byWord = given && namedModel(given)
        } else if (isWorded && chatWordsOn(env.flagEnabled, { orgId, userId: askedBy })) {
          // TIM-2: what takes a person's sources writes a page, and the job keeps what its word stood for
          const now = await modelOfJob(tx, job, { word: job.modelWord!, work: kind.work ?? (kind.takesSources ? 'build' : 'other') })
          byWord = now?.named ?? null
          if (now) await tx.named('specs.agent_jobs.answer_model')`update agent_jobs set answer_model = ${JSON.stringify(now.stored)}::text::jsonb where id = ${job.id} and org_id = ${tx.orgId}`
        } else byWord = isWorded ? await modelByWord(tx, job.projectId, { word: job.modelWord!, work: kind.work ?? 'other' }) : null
        model = await modelOfConnection(tx, onHosted ? HOSTED_RUNNER_SLUG : byWord?.llmConnection)
        plan = await tx.readForModel(model, () => tx.readFilesAs({ userId: askedBy }, async () => kind.buildRequest(tx, job, {
          repositoryAvailable: facts.repositoryIds.length > 0,
          modelWords,
          openOnDemand: facts.unreadNames.length === 0,
          specsTools,
          sources: await sourcesOf(env, tx, job, specsTools),
          drawings: env.flagEnabled('specs.knowledge_drawings', { orgId, userId: askedBy }),
          pastVersions: env.flagEnabled('specs.past_versions', { orgId, userId: askedBy }) && env.flagEnabled('specs.knowledge', { orgId, userId: askedBy }),
          guesses,
          namedSources: await namesSources(env, tx, job, Boolean(kind.takesSources)),
          openPoints: await namesOpenPoints(env, tx, job, Boolean(kind.takesSources)),
          // REG-4: what nobody could tell the agent is an assumption, with or without knowledge files
          assumptions: Boolean(kind.takesSources && job.requestedBy && env.openPoints && openPointsOn(env.openPoints, orgId, job.requestedBy)),
          // SSK-2.2: the team's writing rules of the target's kind, unless the kill switch is off
          skillRules: env.flagEnabled('specs.skill_rules', { orgId, userId: askedBy }),
          fullDepth: env.flagEnabled(FULL_DEPTH_FLAG, { orgId, userId: askedBy }),
          twoWays: env.flagEnabled(TWO_WAYS_FLAG, { orgId, userId: askedBy }),
          // DSI-4: the project's terms that occur in what the job works on, unless the kill switch is off
          terms: (about) => promptTerms(tx, env, { ...about, projectId: job.projectId, userId: askedBy }),
          allTerms: () => usableTerms(tx, env, job.projectId, askedBy),
          // IMP-3: which rules of its features the spec changes; RUL-2: and which of them are uncertain
          ruleStates: env.flagEnabled('specs.rule_states', { orgId, userId: askedBy }) ? { at: ctx.now(), certainty: env.flagEnabled(RULE_CERTAINTY_FLAG, { orgId, userId: askedBy }) } : null,
        })))
        const picked = storedJobSourcesOf(job.sources).flatMap((s) => (s.kind === 'knowledgeFile' ? [s.id] : []))
        const kept = await tx.readForModel(model, () => tx.readFilesAs({ userId: askedBy }, () => keptAmong(tx, picked)))
        if (kept.length > 0) await noteFiles(tx, { jobId: job.id }, { kept })
      } catch (err) {
        if (err instanceof AgentJobTargetGone) return { kind: 'ended', row: await finishJob(env, tx, job, { status: 'failed', errorCode: err.code, errorDetail: err.detail }) }
        throw err
      }
      await tx.named('specs.agent_jobs.dispatched')`update agent_jobs set status = 'dispatched' where id = ${job.id} and org_id = ${tx.orgId}`
      const deadline = ctx.now().getTime() + env.config.jobTimeoutMs + WATCHDOG_GRACE_MS
      await ctx.queue.enqueue(
        { kind: WATCHDOG_JOB, payload: { jobId, deadline }, dedupeKey: `agent-job-watchdog:${jobId}:${wait}:${ctx.attempt}`, maxAttempts: 3, runAt: new Date(deadline) },
        tx,
      )
      return { kind: 'go', lost, job: { ...job, status: 'dispatched' }, plan: byWord && !plan.model ? { ...plan, model: byWord } : plan, model, ...facts, ...(readiness.hostedModel === 'in_use' ? { hostedModel: true } : {}) }
    },
    { name: 'specs.agent_jobs.dispatch' },
  )
  if (one.kind === 'ended') {
    observeFinished(env, one.row)
    if (one.row.status === 'refused') {
      const noConnection = one.row.errorCode === 'no_ai_connection'
      ctx.log.info(noConnection ? 'Agent job refused: the project has no AI connection to use' : 'Agent job refused: the kill switch is off', {
        event: 'specs.agent_job.refused',
        job_id: jobId,
        org_id: orgId,
        limit: noConnection ? 'no_ai_connection' : 'feature_disabled',
        ...(noConnection && one.row.errorDetail ? { reason: one.row.errorDetail } : {}),
      })
    }
    return
  }
  if (one.kind !== 'go') return
  await run(env, ctx, one)
}

/**
 * TRC-1: whether a draft or refine is asked which knowledge files its text rests on: the kill switches are on for the
 * person who asked, and there is a file they may read (without one the prompt is what it was before).
 */
async function namesSources(env: AgentJobsEnv, tx: OrgTx, job: AgentJobRow, writes: boolean): Promise<boolean> {
  if (!writes || !job.requestedBy) return false
  const who = { orgId: tx.orgId, userId: job.requestedBy }
  return env.flagEnabled('specs.requirement_sources', who) && env.flagEnabled('specs.knowledge', who) && (await hasReadableKnowledge(tx, job.requestedBy, job.projectId))
}

/** REG-1: whether a draft or refine is asked to name an open point where its sources contradict each other. */
async function namesOpenPoints(env: AgentJobsEnv, tx: OrgTx, job: AgentJobRow, writes: boolean): Promise<boolean> {
  if (!writes || !job.requestedBy || !env.openPoints) return false
  const who = { orgId: tx.orgId, userId: job.requestedBy }
  return openPointsOn(env.openPoints, who.orgId, who.userId) && env.flagEnabled('specs.knowledge', who) && (await hasReadableKnowledge(tx, job.requestedBy, job.projectId))
}

/** The organisation's other systems that a job may ask: one that a person started who has a role on the whole project (knowledge/systems/service.ts). */
async function systemsOfJob(env: AgentJobsEnv, tx: OrgTx, job: AgentJobRow): Promise<SpecAgentSystem[]> {
  if (job.source !== 'person' || !job.requestedBy || !systemsOn(env.flagEnabled, tx.orgId, job.requestedBy)) return []
  const project = await findLiveProject(tx, job.projectId)
  if (!project) return []
  const { role, areas, guest } = await allowedSpecsActions(tx, { userId: job.requestedBy }, project)
  return role && !areas && !guest ? systemsForPrompt(await askableSystems(tx, project.id, job.requestedBy, Date.now())) : []
}

/**
 * KB-1.2: the Specs read tools a job's kind may give its turn: the organisation's slug and the project's key, and
 * whether the knowledge tools answer. Null without an MCP address or a person who asked, or while
 * `specs.agent_job_tools` or `specs.mcp` is off for the organisation and that person.
 */
async function specsToolsOf(env: AgentJobsEnv, tx: OrgTx, job: AgentJobRow): Promise<SpecAgentJobTools | null> {
  if (!env.mcpUrl || !job.requestedBy) return null
  const who = { orgId: tx.orgId, userId: job.requestedBy }
  if (!env.flagEnabled('specs.agent_job_tools', who) || !env.flagEnabled('specs.mcp', who)) return null
  const [names] = await tx.named('specs.agent_jobs.tools_names')<{ key: string; orgSlug: string }>`
    select p.key, o.slug as "orgSlug" from spec_projects p join organizations o on o.id = p.org_id where p.org_id = ${tx.orgId} and p.id = ${job.projectId}`
  if (!names?.key || !names.orgSlug) return null
  const systems = await systemsOfJob(env, tx, job)
  return { ...(systems.length > 0 ? { systems } : {}), organisation: names.orgSlug, project: names.key, knowledge: env.flagEnabled('specs.knowledge', who), outline: env.flagEnabled(KNOWLEDGE_OUTLINE_FLAG, who), validity: validityOn(tx.orgId), trust: trustOn(tx.orgId) }
}

/**
 * GRN-6.1: the sources the person picked, read again as them (sources.ts): those they may no longer read, or that are
 * gone, are left out and counted. Null for a job without any, without a person who asked, or while
 * `specs.agent_job_sources` is off for the organisation and that person (the job goes on without them).
 */
async function sourcesOf(env: AgentJobsEnv, tx: OrgTx, job: AgentJobRow, tools: SpecAgentJobTools | null): Promise<AgentJobBuildContext['sources']> {
  const stored = storedJobSourcesOf(job.sources)
  if (stored.length === 0 || !job.requestedBy) return null
  const who = { orgId: tx.orgId, userId: job.requestedBy }
  if (!env.flagEnabled('specs.agent_job_sources', who)) return null
  return promptJobSources(tx, { userId: job.requestedBy, projectId: job.projectId, knowledgeOn: env.flagEnabled('specs.knowledge', who) }, stored, tools)
}

/**
 * KB-1.2: a `specs:read` token of the person who asked, for a plan that takes the Specs tools; null without, or when
 * it cannot be issued (the job then runs without tools: its prompt says what to do when they are missing).
 */
async function jobToken(env: AgentJobsEnv, ctx: JobContext, { job, plan, model }: Pick<Prepared, 'job' | 'plan' | 'model'>): Promise<string | null> {
  if (!plan.specsTools || !env.mcpUrl || !job.requestedBy) return null
  try {
    const issued = await issueInternalAgentToken(env.db, {
      userId: job.requestedBy,
      orgId: job.orgId,
      projectId: job.projectId,
      scopes: ['specs:read'],
      ttlSeconds: agentJobTokenSeconds(env.config.jobTimeoutMs),
      now: new Date(env.now()),
      jobId: job.id,
      model,
    })
    return issued.accessToken
  } catch (err) {
    ctx.log.warn('Agent job: its Specs tools token could not be issued, the job goes on without the tools', { event: 'specs.agent_job.tools_token_failed', job_id: job.id, org_id: job.orgId, error: err instanceof Error ? err.name : 'error' })
    return null
  }
}

/** KB-1.2: revokes a job's token (the job ended); a failure is logged and the token expires on its own. */
async function revokeJobToken(env: AgentJobsEnv, job: Pick<AgentJobRow, 'id' | 'orgId'>, token: string | null): Promise<void> {
  if (!token) return
  try {
    await revokeInternalAgentToken(env.db, token, new Date(env.now()))
  } catch (err) {
    env.logger.warn('Agent job: its Specs tools token could not be revoked, it expires on its own', { event: 'specs.agent_job.tools_token_revoke_failed', job_id: job.id, org_id: job.orgId, error: err instanceof Error ? err.name : 'error' })
  }
}

/** Ends the job on the last attempt, or at once when no other try can help; else puts it back and fails the PLT-02 job (retried with backoff). */
async function unreachable(env: AgentJobsEnv, ctx: JobContext, job: AgentJobRow, err: unknown, detail: string): Promise<void> {
  if (isUnreachableForGood(err) || ctx.attempt >= ctx.maxAttempts) {
    await endJob(env, job.orgId, job.id, { status: 'failed', errorCode: unreachableCode(err), errorDetail: detail })
    ctx.log.warn('Agent job: the runner could not be reached', { event: 'specs.agent_job.runner_unavailable', job_id: job.id, org_id: job.orgId, attempt: ctx.attempt, detail })
    return
  }
  await requeue(env, job.orgId, job.id)
  throw err
}

const detailOf = (err: unknown): string => {
  if (err instanceof RunnerCallError) return `${err.reason}${err.detail ? `:${err.detail}` : ''}`.slice(0, 200)
  if (err instanceof WorkspaceUnavailableError) return err.reason
  if (err instanceof ApiError) return err.code
  return err instanceof Error ? err.name : 'error'
}

/**
 * SAG-02: the knowledge snippets of a draft or refine job, searched as the person who asked in a transaction of its
 * own (after the dispatch: a failed search must not undo it), and the file versions they quote kept in
 * `agent_jobs.knowledge_used`. The kill switch off, no hit, or a search that fails: none, and the job goes on.
 */
async function knowledgeOf(env: AgentJobsEnv, job: AgentJobRow, p: Prepared): Promise<{ knowledge: SpecAgentKnowledgeSnippet[]; knowledgeNotChecked: string[] }> {
  const input = p.plan.knowledgeSearch
  const none = { knowledge: [], knowledgeNotChecked: [] }
  if (!input || !env.searchKnowledge) return none
  const search = env.searchKnowledge
  try {
    return await forModel(p.model, () => env.db.withOrg(
      job.orgId,
      async (tx) => {
        const found = await search(tx, input)
        if (found.kept.length > 0) await noteFiles(tx, { jobId: job.id }, { kept: found.kept })
        if (found.used.length > 0) {
          // an array is bound inside an object: Bun's driver sends a bare array as a PostgreSQL array
          await tx.named('specs.agent_jobs.knowledge_used')`update agent_jobs set knowledge_used = ${{ used: found.used }}::jsonb -> 'used' where id = ${job.id} and org_id = ${tx.orgId}`
        }
        return { knowledge: found.snippets, knowledgeNotChecked: found.notChecked }
      },
      { userId: input.viewerId, name: 'specs.agent_jobs.knowledge' },
    ))
  } catch (err) {
    env.logger.warn('Agent job: the knowledge search failed, the job goes on without it', { event: 'specs.agent_job.knowledge_search_failed', job_id: job.id, org_id: job.orgId, error: err instanceof Error ? err.name : 'error' })
    return none
  }
}

/**
 * SAG-07: passages of the project's code for a design target, searched in the agent workspace's index once the
 * workspace runs (at most 5 hits and 6,000 characters). No index to use, no hit, or a search that fails: none, and
 * the job goes on.
 */
async function codeOf(env: AgentJobsEnv, job: AgentJobRow, workspaceId: string, p: Prepared, actingFor: PlatformCallActingFor): Promise<SpecAgentCodeSnippet[]> {
  const search = p.plan.codeSearch
  if (!search || !env.searchCode || p.repositoryNames.length === 0) return []
  try {
    const hits = await env.searchCode({
      orgId: job.orgId,
      projectId: job.projectId,
      workspaceId,
      repositories: p.repositoryNames,
      query: search.query,
      maxHits: SPEC_AGENT_CODE_SNIPPETS_MAX,
      maxChars: SPEC_AGENT_CODE_SNIPPETS_MAX_CHARS,
      actingFor,
    })
    return hits ?? []
  } catch (err) {
    env.logger.warn('Agent job: the code search failed, the job goes on without code', { event: 'specs.agent_job.code_search_failed', job_id: job.id, org_id: job.orgId, error: err instanceof Error ? err.name : 'error' })
    return []
  }
}

/**
 * SAG-06: the plan's `prepare`, or DBR-3.2's `collect` (the prompt made outside the transaction). Null when the job ended
 * or was put back (then the PLT-02 job is failed, to be tried again).
 */
async function preparedPrompt(env: AgentJobsEnv, ctx: JobContext, job: AgentJobRow, prepare: () => Promise<string | AgentJobOutcome>): Promise<string | null> {
  try {
    const made = await prepare()
    if (typeof made === 'string') return made
    await endJob(env, job.orgId, job.id, endOf(made))
    return null
  } catch (err) {
    // `collect` asks the runner
    if (err instanceof RunnerCallError) {
      await unreachable(env, ctx, job, err, detailOf(err))
      return null
    }
    if (err instanceof AgentJobTargetGone) {
      await endJob(env, job.orgId, job.id, { status: 'failed', errorCode: err.code, errorDetail: err.detail })
      return null
    }
    if (ctx.attempt >= ctx.maxAttempts) {
      await endJob(env, job.orgId, job.id, { status: 'failed', errorCode: 'turn_failed', errorDetail: `prepare:${detailOf(err)}` })
      ctx.log.warn('Agent job: its prompt could not be made', { event: 'specs.agent_job.prepare_failed', job_id: job.id, org_id: job.orgId, attempt: ctx.attempt, detail: detailOf(err) })
      return null
    }
    await requeue(env, job.orgId, job.id)
    throw err
  }
}

/** The prompt with what the searches found: the plan's own when they found nothing. */
async function promptWithContext(env: AgentJobsEnv, job: AgentJobRow, workspaceId: string, p: Prepared, actingFor: PlatformCallActingFor): Promise<string> {
  const { knowledge, knowledgeNotChecked } = await knowledgeOf(env, job, p)
  const codeSnippets = await codeOf(env, job, workspaceId, p, actingFor)
  if (knowledge.length === 0 && knowledgeNotChecked.length === 0 && codeSnippets.length === 0) return p.plan.prompt
  if (p.plan.render) return p.plan.render({ knowledge, knowledgeNotChecked, codeSnippets })
  return codeSnippets.length > 0 && p.plan.codeSearch ? p.plan.codeSearch.render(codeSnippets) : p.plan.prompt
}

/** RPO-11: what the job is told of the submodules in its checkouts; nothing for a job without a working folder. */
async function submodulesOfJob(env: AgentJobsEnv, orgId: string, workspaceId: string, p: Prepared): Promise<string> {
  if (p.plan.noFiles || p.repositoryIds.length === 0) return ''
  return submodulesNote(await env.db.withOrg(orgId, (tx) => checkoutSubmodules(tx, workspaceId, p.repositoryIds), { name: 'specs.agent_jobs.submodules' }))
}

async function run(env: AgentJobsEnv, ctx: JobContext, p: Prepared): Promise<void> {
  const { job } = p
  // SAG-06: before any runner is woken (a pull request that is gone ends the job here)
  const prepared = p.plan.prepare ? await preparedPrompt(env, ctx, job, () => forModel(p.model, p.plan.prepare!)) : undefined
  if (prepared === null) return
  // The project's agent workspace, made on its first job (owned by the project's owner, with its repositories);
  // BRN-4: or the one of only the repositories the person who asked may read
  let workspaceId = p.workspaceId
  if (p.accessKey) {
    if (!p.ownerUserId) return void (await endJob(env, job.orgId, job.id, { status: 'failed', errorCode: 'runner_unavailable', errorDetail: 'no_project_owner' }))
    try {
      workspaceId = (await env.runners.createAgentWorkspace({ orgId: job.orgId, ownerUserId: p.ownerUserId, specProjectId: job.projectId, repositoryIds: p.repositoryIds, readingRepositoryIds: p.readingIds, accessKey: p.accessKey })).id
    } catch (err) {
      return unreachable(env, ctx, job, err, `workspace:${detailOf(err)}`)
    }
  } else if (!workspaceId || !(workspaceId = await followProjectRepositories(env.runners, env.logger, job.orgId, workspaceId, p, { job_id: job.id }))) {
    if (!p.ownerUserId) return void (await endJob(env, job.orgId, job.id, { status: 'failed', errorCode: 'runner_unavailable', errorDetail: 'no_project_owner' }))
    try {
      const ws = await env.runners.createAgentWorkspace({ orgId: job.orgId, ownerUserId: p.ownerUserId, specProjectId: job.projectId, repositoryIds: p.repositoryIds, readingRepositoryIds: p.readingIds })
      workspaceId = ws.id
      await env.db.withOrg(
        job.orgId,
        (tx) => tx.named('specs.agent_jobs.keep_workspace')`update spec_projects set agent_workspace_id = ${ws.id} where org_id = ${tx.orgId} and id = ${job.projectId}`,
        { name: 'specs.agent_jobs.keep_workspace' },
      )
    } catch (err) {
      return unreachable(env, ctx, job, err, `workspace:${detailOf(err)}`)
    }
  }
  let place: Place | null
  try {
    place = await placeForJob(env, job, workspaceId)
  } catch (err) {
    return unreachable(env, ctx, job, err, detailOf(err))
  }
  if (!place) return
  try {
    await askRunner(env, ctx, p, workspaceId, prepared, place)
  } finally {
    place.stop()
  }
}

/** `run` once its workspace may run: the runner's part of it. */
async function askRunner(env: AgentJobsEnv, ctx: JobContext, p: Prepared, workspaceId: string, prepared: string | undefined, place: Place): Promise<void> {
  const { job } = p
  const target: RunnerCallTarget = { orgId: job.orgId, workspaceId }
  const actingFor = actingForOf(job)
  let runnerWs: RunnerWorkspace
  try {
    runnerWs = await runnerWorkspaceId(env.runnerCalls, target, { service: 'specs-agent', actingFor })
  } catch (err) {
    return unreachable(env, ctx, job, err, detailOf(err))
  }
  const { collect, converse } = p.plan
  if (converse) return converseWith(env, ctx, p, { workspaceId, target, actingFor, runnerWs, place }, converse)
  const runner: RunnerQuestions = { ask: (channel, payload, timeoutMs) => env.runnerCalls.callRunner(target, channel, [runnerWs.id, payload], { service: 'specs-agent', actingFor, timeoutMs }) }
  const collected = collect ? await preparedPrompt(env, ctx, job, () => forModel(p.model, () => collect(runner))) : undefined
  if (collected === null) return
  const prompt = collected ?? (prepared ?? (await promptWithContext(env, job, workspaceId, p, actingFor))) + (p.notRead.length > 0 ? notReadNote(p.notRead) : '') + (await submodulesOfJob(env, job.orgId, workspaceId, p))
  // KB-1.2: the Specs read tools, as the person who asked; revoked when the wait ends, or below when there is none
  const token = await jobToken(env, ctx, p)
  if (p.plan.needsTools && !token) return void (await endJob(env, job.orgId, job.id, { status: 'failed', errorCode: 'turn_failed', errorDetail: 'no_tools' }))
  let waiting = false
  try {
    await callAndWait(env, ctx, p, { workspaceId, target, actingFor, runnerWs, prompt, token, place, onWait: () => (waiting = true) })
  } finally {
    if (!waiting) await revokeJobToken(env, job, token)
  }
}

interface RunnerTurn {
  workspaceId: string
  target: RunnerCallTarget
  actingFor: PlatformCallActingFor
  runnerWs: RunnerWorkspace
  prompt: string
  /** KB-1.2: the job's `specs:read` token, or null for a turn without the Specs tools. */
  token: string | null
  /** TIM-4: its place in the line, until it began. */
  place: Place
  /** Called when the wait took the job (and the token: it revokes it when it ends). */
  onWait(): void
}

/** The job is `running` from now on; null when it ended meanwhile. */
async function hasBegun(env: AgentJobsEnv, job: AgentJobRow, { workspaceId, session, baseCommit }: { workspaceId: string; session: string; baseCommit: string | null }): Promise<AgentJobRow | null> {
  return asked(env, job, () =>
    env.db.withOrg(
      job.orgId,
      async (tx) => {
        const current = await readJob(tx, job.id, { lock: true })
        // written already, by a try whose answer was lost with the connection
        if (current?.status === 'running' && current.runnerSessionId === session) return current
        if (!current || current.status !== 'dispatched') return null
        await tx.named('specs.agent_jobs.running')`
          update agent_jobs set status = 'running', started_at = ${new Date(env.now())}, workspace_id = ${workspaceId}, runner_session_id = ${session},
            base_commit = coalesce(${baseCommit}, base_commit)
          where id = ${job.id} and org_id = ${tx.orgId}`
        return readJob(tx, job.id)
      },
      { name: 'specs.agent_jobs.running' },
    ),
  )
}

/** Keeps the wait for a job in this process, until it has an end; `lost` when it breaks. */
function keepWaiting(env: AgentJobsEnv, hold: HeldJob, runnerWsId: string, wait: Promise<void>, onEnd: () => Promise<void> | undefined): void {
  const { job } = hold
  held.set(job.id, hold)
  track(
    wait
      .catch(async (err) => {
        env.logger.error('Agent job wait failed', { event: 'specs.agent_job.wait_failed', job_id: job.id, org_id: job.orgId, error: err instanceof Error ? err.name : 'error' })
        // nobody waits for the answer any more: the job says so now, not at the watchdog's time (which ends it when this fails too)
        await stopRunnerJob(env, job, runnerWsId)
        await endJob(env, job.orgId, job.id, { status: 'failed', errorCode: 'lost', errorDetail: `wait:${detailOf(err)}` }).catch(() => {})
      })
      .finally(() => {
        if (held.get(job.id) === hold) held.delete(job.id)
        return onEnd()
      }),
  )
}

/** DPH-5: the runner's part of a job that asks several times (turns.ts). */
async function converseWith(env: AgentJobsEnv, ctx: JobContext, p: Prepared, turn: Omit<RunnerTurn, 'prompt' | 'token' | 'onWait'>, converse: NonNullable<AgentJobRequestPlan['converse']>): Promise<void> {
  const { job } = p
  const { workspaceId, target, actingFor, runnerWs } = turn
  const started = await hasBegun(env, job, { workspaceId, session: turnsSession(ctx), baseCommit: null })
  if (!started) return
  await turn.place.began()
  ctx.log.info('Agent job dispatched', { event: 'specs.agent_job.dispatched', job_id: job.id, org_id: job.orgId, kind: job.kind, attempt: ctx.attempt, specs_tools: 'off' })
  const abort = new AbortController()
  const pushes = env.runnerCalls.subscribeRunner(target, PUSH, { service: 'specs-agent', actingFor, signal: abort.signal })[Symbol.asyncIterator]()
  const hold: HeldJob = { env, job: started, answered: false, handedOn: false, abort }
  const runner: TurnRunner = {
    begin: (request) => beginTurn(env, target, actingFor, runnerWs.id, { ...modelOf(p), ...request }),
    stop: (turnId) => env.runnerCalls.callRunner<Partial<SpecAgentJobStop> | null>(target, 'specs:cancelAgentJob', [runnerWs.id, turnId], { service: 'specs-agent', actingFor, wake: false, timeoutMs: 10_000 }),
    results: {
      async next() {
        const step = await pushes.next()
        return step.done ? { done: true, value: undefined } : { done: false, value: resultOfPush(step.value) }
      },
      async return() {
        await pushes.return?.()
        return { done: true, value: undefined }
      },
    },
  }
  const wait = async () => {
    const over = await runTurns(env, started, runner, hold, (turns) => forModel(p.model, () => converse(turns)))
    if (over) await endJob(env, job.orgId, job.id, 'end' in over ? over.end : endOf(over.outcome))
  }
  const isOver = signOfLife(env, job, { mark: { turns: turnsSession(ctx) }, lost: p.lost })
  keepWaiting(env, hold, runnerWs.id, wait().finally(isOver), () => undefined)
  // The shutdown began while this job was being dispatched
  if (shuttingDown) await handOn(hold)
}

interface Begun {
  sessionId?: unknown
  checkout?: { commit?: unknown; error?: unknown }
  toolsReachable?: unknown
}

async function beginTurn(env: AgentJobsEnv, target: RunnerCallTarget, actingFor: PlatformCallActingFor, runnerWsId: string, request: SpecAgentJobRequest): Promise<Begun | null> {
  // A checkout fetches first (up to 90 s, its worktree up to 120 s more)
  const begin = (body: SpecAgentJobRequest) =>
    env.runnerCalls.callRunner<Begun | null>(target, 'specs:runAgentJob', [runnerWsId, body], { service: 'specs-agent', actingFor, timeoutMs: body.checkout ? CHECKOUT_CALL_TIMEOUT_MS : 60_000 })
  return begin(request).catch((err: unknown) => {
    // a runner from before PAS-1 does not know the field, and nothing began there
    if (!request.thinking || !(err instanceof RunnerCallError) || !/unknown field: thinking/.test(err.message)) throw err
    const { thinking: _, ...known } = request
    return begin(known)
  })
}

/** What a turn of the job runs on, and how long its model thinks first. */
const modelOf = (p: Prepared): Pick<SpecAgentJobRequest, 'llmConnection' | 'model' | 'thinking'> => ({
  // ACC-5: Nexgile's own model is never the workspace's default connection: the request names it
  ...(p.hostedModel ? { llmConnection: HOSTED_RUNNER_SLUG } : (p.plan.model ?? {})),
  ...(p.plan.thinking ? { thinking: p.plan.thinking } : {}),
})

/** The runner call of `run`, then the wait in this process. */
async function callAndWait(env: AgentJobsEnv, ctx: JobContext, p: Prepared, turn: RunnerTurn): Promise<void> {
  const { job } = p
  const { workspaceId, target, actingFor, runnerWs, prompt, token } = turn
  const request: SpecAgentJobRequest = {
    jobId: job.id,
    prompt,
    maxCostUsd: job.maxCostUsd,
    timeoutMs: env.config.jobTimeoutMs,
    // SAG-08: a check reads a detached checkout at a known commit, which the runner makes for the turn; other kinds
    // work in the runner's checkouts folder (RUN-03 checks each repository out below it), the one working folder a
    // runner accepts besides its temporary folder; the engine workspace's own folder (`rootPath`) is its config.
    // SAG-05's Suggest themes reads no file (`noFiles`): no working folder at all
    ...(p.plan.checkout ? { checkout: p.plan.checkout } : p.repositoryIds.length > 0 && !p.plan.noFiles ? { workingDirectory: REPOSITORY_MOUNT_ROOT } : {}),
    ...(token && env.mcpUrl ? { mcp: { url: env.mcpUrl, token } } : {}),
    ...modelOf(p),
  }
  // The subscription is opened before the call, so the answer cannot arrive before it.
  const abort = new AbortController()
  const it = env.runnerCalls.subscribeRunner(target, PUSH, { service: 'specs-agent', actingFor, signal: abort.signal })[Symbol.asyncIterator]()
  const first = it.next()
  first.catch(() => {})
  let sessionId: string
  let baseCommit: string | null = null
  let toolsReachable: boolean | null = null
  try {
    const answer = await beginTurn(env, target, actingFor, runnerWs.id, request)
    const checkoutError = answer?.checkout?.error
    if (typeof checkoutError === 'string') {
      abort.abort()
      await endJob(env, job.orgId, job.id, { status: 'failed', errorCode: 'checkout_failed', errorDetail: checkoutError === 'fetch_failed' ? 'fetch_failed' : 'ref_not_found' })
      return
    }
    if (typeof answer?.sessionId !== 'string' || !answer.sessionId) throw new RunnerCallError('runner_error', 'specs:runAgentJob answered no session', 'no_session')
    sessionId = answer.sessionId
    const commit = answer.checkout?.commit
    if (typeof commit === 'string' && COMMIT.test(commit)) baseCommit = commit
    if (typeof answer.toolsReachable === 'boolean') toolsReachable = answer.toolsReachable
    if (p.plan.needsTools && toolsReachable === false) {
      abort.abort()
      await endJob(env, job.orgId, job.id, { status: 'failed', errorCode: 'turn_failed', errorDetail: 'no_tools' })
      await stopRunnerJob(env, { ...job, workspaceId }, runnerWs.id)
      return
    }
  } catch (err) {
    abort.abort()
    if (err instanceof RunnerCallError && err.reason === 'runner_error') {
      if (/workspace not found/i.test(err.message)) forgetRunnerWorkspace(workspaceId)
      await endJob(env, job.orgId, job.id, { status: 'failed', errorCode: 'turn_failed', errorDetail: detailOf(err) })
      return
    }
    return unreachable(env, ctx, job, err, detailOf(err))
  }
  const started = await hasBegun(env, job, { workspaceId, session: sessionId.slice(0, 200), baseCommit })
  if (!started) {
    // Cancelled (or ended by the watchdog) while the runner was being reached: stop the turn it just began.
    abort.abort()
    await stopRunnerJob(env, { ...job, workspaceId }, runnerWs.id)
    return
  }
  await turn.place.began()
  // KB-1.2: off (no tools for this job), on (the runner reached the Specs server), or unreachable (it did not)
  const specsTools = !request.mcp ? 'off' : toolsReachable === false ? 'unreachable' : 'on'
  ctx.log.info('Agent job dispatched', { event: 'specs.agent_job.dispatched', job_id: job.id, org_id: job.orgId, kind: job.kind, attempt: ctx.attempt, specs_tools: specsTools })
  turn.onWait()
  const hold: HeldJob = { env, job: started, answered: false, handedOn: false, abort }
  const isOver = signOfLife(env, job, { mark: { since: startOf(started) }, lost: p.lost })
  keepWaiting(
    env,
    hold,
    runnerWs.id,
    waitForResult(env, started, runnerWs.id, { it, first, abort }, p.plan, hold, p.lost).finally(isOver),
    // The turn of a job that was handed on goes on with its token, which expires on its own
    () => (hold.handedOn ? undefined : revokeJobToken(env, job, token)),
  )
  // The shutdown began while this job was being dispatched
  if (shuttingDown) await handOn(hold)
}

// ── the wait ────────────────────────────────────────────────────────────────

interface Subscription {
  it: AsyncIterator<unknown>
  first: Promise<IteratorResult<unknown>>
  abort: AbortController
}

async function waitForResult(env: AgentJobsEnv, job: AgentJobRow, runnerWsId: string, sub: Subscription, plan: AgentJobRequestPlan, hold: HeldJob, lost: number): Promise<void> {
  const pollMs = env.waitPollMs ?? 2_000
  const watch = jobWatch(env, job)
  const deadline = Date.now() + env.config.jobTimeoutMs + WAIT_GRACE_MS
  let next = sub.first
  try {
    for (;;) {
      const left = deadline - Date.now()
      if (left <= 0) {
        await stopRunnerJob(env, job, runnerWsId)
        await endJob(env, job.orgId, job.id, { status: 'failed', errorCode: 'timeout', errorDetail: 'no_answer' })
        return
      }
      const step = await Promise.race([
        next.then(
          (r) => ({ type: 'value' as const, r }),
          (e: unknown) => ({ type: 'error' as const, e }),
        ),
        sleep(Math.min(pollMs, left)).then(() => ({ type: 'tick' as const })),
      ])
      if (hold.handedOn) return
      if (step.type === 'value') {
        if (step.r.done) {
          if (await waitAnew(hold, lost, 'subscription_closed')) return
          await stopRunnerJob(env, job, runnerWsId)
          await endJob(env, job.orgId, job.id, { status: 'failed', errorCode: 'lost', errorDetail: 'subscription_closed' })
          return
        }
        const result = resultOfPush(step.r.value)
        if (!result || result.jobId !== job.id) {
          next = sub.it.next()
          continue
        }
        hold.answered = true
        sub.abort.abort()
        await processResult(env, job, result, plan)
        return
      }
      if (step.type === 'error') {
        if (step.e instanceof RunnerCallError && step.e.reason === 'disconnected' && (await waitAnew(hold, lost, step.e.detail))) return
        await stopRunnerJob(env, job, runnerWsId)
        await endJob(env, job.orgId, job.id, { status: 'failed', errorCode: 'lost', errorDetail: detailOf(step.e) })
        return
      }
      const over = await watch()
      if (!over) continue
      if (over === 'handed_on') {
        // the next instance waits for this very turn: it is not stopped, and its token lives on
        hold.handedOn = true
        return
      }
      await stopRunnerJob(env, job, runnerWsId)
      if (over === 'feature_disabled' || over === 'project_read_only') await endJob(env, job.orgId, job.id, { status: 'canceled', errorCode: over })
      return
    }
  } finally {
    sub.abort.abort()
    void sub.it.return?.().catch(() => {})
  }
}

/** How a job ends with what its kind made of it. */
function endOf(outcome: AgentJobOutcome) {
  const counts = { suggestionCount: outcome.suggestionCount ?? 0, skippedCount: outcome.skippedCount ?? 0, guessCount: outcome.guessCount ?? 0 }
  return 'error' in outcome ? { status: outcome.status ?? ('failed' as const), errorCode: outcome.error, errorDetail: outcome.detail ?? null, ...counts } : { status: 'succeeded' as const, ...counts }
}

const RUNNER_ERRORS: Readonly<Record<string, AgentJobErrorCode>> = { cost_limit: 'cost_limit', timeout: 'timeout', canceled: 'canceled', turn_failed: 'turn_failed' }

/** The runner's answer: a failed turn ends with its code; a reply becomes suggestions through the kind. */
async function processResult(env: AgentJobsEnv, job: AgentJobRow, result: SpecAgentJobResult, plan: AgentJobRequestPlan): Promise<void> {
  const usage = turnUsage(result.usage)
  if (!result.ok || typeof result.reply !== 'string') {
    const code = result.detail === SPEC_AGENT_BUDGET_ENDED || result.detail === SPEC_AGENT_MISTAKES ? result.detail : (result.error && RUNNER_ERRORS[result.error]) || 'turn_failed'
    const ended = await endJob(env, job.orgId, job.id, {
      status: code === 'canceled' ? 'canceled' : 'failed',
      errorCode: code,
      errorDetail: result.ok ? 'no_reply' : (result.detail ?? null),
      usage,
    })
    // somebody stopped it meanwhile: what it cost is the same
    if (!ended) await keepJobUsage(env, job, usage)
    return
  }
  const current = await asked(env, job, () => readStatus(env, job))
  if (!current || current.finishedAt) {
    if (current) await keepJobUsage(env, job, usage)
    return
  }
  const works = () => asked(env, job, () => env.db.withOrg(job.orgId, (tx) => worksOn(tx, job), { name: 'specs.agent_jobs.works' }))
  if (!(await works())) {
    const ended = await endJob(env, job.orgId, job.id, { status: 'canceled', errorCode: 'project_read_only', usage })
    if (!ended) await keepJobUsage(env, job, usage)
    return
  }
  const kind = agentJobKind(job.kind)
  let outcome: AgentJobOutcome
  try {
    if (!kind) throw new Error('unknown kind')
    const answered = { ...result, reply: result.reply }
    // the steps of a kind are many: each of their transactions is asked again by itself, so that nothing is made twice
    outcome = await patiently(async () => {
      // TRC-9: a text that rests on a restricted file is nobody's but its person's until they let it through
      if (await holdReply(env, current, kind, answered, plan.context)) return { suggestionCount: 0, skippedCount: 0 }
      return kind.onResult(env, current, answered, plan.context)
    }, saysItIsAway(env, job))
  } catch (err) {
    env.logger.error('Agent job: the answer could not become suggestions', { event: 'specs.agent_job.result_failed', job_id: job.id, org_id: job.orgId, error: err instanceof Error ? err.name : 'error' })
    outcome = { error: 'turn_failed', detail: 'suggestions_failed' }
  }
  // the system was switched off while the answer was stored: what was not stored by then was refused, and the job says why
  if (!outcome.suggestionCount && !(await works())) outcome = { error: 'project_read_only', status: 'canceled' }
  const ended = await endJob(env, job.orgId, job.id, { ...endOf(outcome), usage })
  if (!ended) await keepJobUsage(env, job, usage)
  if (!ended && outcome.suggestionCount) {
    // cancelled while its suggestions were written: they stay pending until a person accepts or rejects them (logged, ids only)
    env.logger.warn('Agent job ended before its suggestions were counted', { event: 'specs.agent_job.late_suggestions', job_id: job.id, org_id: job.orgId, suggestion_count: outcome.suggestionCount })
  }
}

// ── watchdog and retention ──────────────────────────────────────────────────

async function watchdog(payload: Record<string, unknown>, ctx: JobContext): Promise<void> {
  const env = agentJobsEnv()
  const jobId = String(payload.jobId ?? '')
  const orgId = ctx.orgId
  if (!orgId || !UUID.test(jobId)) return
  const planned = typeof payload.deadline === 'number' ? payload.deadline : 0
  const nowMs = ctx.now().getTime()
  const outcome = await env.db.withOrg(
    orgId,
    async (tx) => {
      const job = await readJob(tx, jobId, { lock: true })
      if (!job || job.finishedAt || job.status === 'queued') return null
      if (typeof payload.turns === 'string' || typeof payload.since === 'string') {
        // the instance that this one watches gave the job to another one, which has a watchdog of its own
        if (typeof payload.turns === 'string' ? job.runnerSessionId !== payload.turns : startOf(job) !== payload.since) return null
        const lost = 1 + (Number.isInteger(payload.lost) ? Number(payload.lost) : 0)
        if (lost > LOST_AT_MOST) return finishJob(env, tx, job, { status: 'failed', errorCode: 'lost', errorDetail: 'every_time' })
        await putBack(env, tx, job.id, lost)
        ctx.log.warn('Agent job: its instance is gone; the next one goes on', { event: 'specs.agent_job.instance_lost', job_id: jobId, org_id: orgId, lost })
        return null
      }
      // A later attempt started after this watchdog was set: its own deadline counts.
      // Questions that waited for the runner's memory may have made the job longer (turns.ts)
      const mostMs = env.config.jobTimeoutMs + (isOfTurns(job) ? ROOM_AT_MOST_MS : 0) + WATCHDOG_GRACE_MS
      const due = Math.max(planned, (await placeSince(tx, job, ctx.now())) + mostMs, job.startedAt ? job.startedAt.getTime() + mostMs : 0)
      if (due > nowMs) {
        await ctx.queue.enqueue({ kind: WATCHDOG_JOB, payload: { jobId, deadline: due }, dedupeKey: `agent-job-watchdog:${jobId}:at:${due}`, maxAttempts: 3, runAt: new Date(due) }, tx)
        return null
      }
      return finishJob(env, tx, job, { status: 'failed', errorCode: 'lost', errorDetail: job.status })
    },
    { name: 'specs.agent_jobs.watchdog' },
  )
  if (!outcome) return
  observeFinished(env, outcome)
  ctx.log.warn('Agent job lost: no answer within its timeout', { event: 'specs.agent_job.lost', job_id: jobId, org_id: orgId })
  await stopRunnerJob(env, outcome, outcome.workspaceId ? await runnerWorkspaceId(env.runnerCalls, { orgId, workspaceId: outcome.workspaceId }, { service: 'specs-agent', actingFor: actingForOf(outcome), wake: false }).then((w) => w.id, () => null) : null)
}

/** Deletes rows created more than `RETENTION_DAYS` before `nowMs`; returns how many. */
export async function sweepAgentJobs(env: Pick<AgentJobsEnv, 'db'>, nowMs: number): Promise<number> {
  const cutoff = new Date(nowMs - RETENTION_DAYS * 86_400_000)
  let deleted = 0
  for (;;) {
    const due = await env.db.system(
      'retention.sweep',
      (tx) => tx.named('specs.agent_jobs.retention_due')<{ org_id: string; id: string }>`select org_id, id from agent_jobs where created_at < ${cutoff} order by created_at limit ${RETENTION_BATCH}`,
      { name: 'specs.agent_jobs.retention_due' },
    )
    if (due.length === 0) return deleted
    const byOrg = new Map<string, string[]>()
    for (const r of due) byOrg.set(r.org_id, [...(byOrg.get(r.org_id) ?? []), r.id])
    let round = 0
    for (const [orgId, ids] of byOrg) {
      const rows = await env.db.withOrg(
        orgId,
        (tx) => tx.named('specs.agent_jobs.retention')`delete from agent_jobs where org_id = ${orgId} and id = any(${`{${ids.join(',')}}`}::uuid[]) and created_at < ${cutoff} returning id`,
        { name: 'specs.agent_jobs.retention' },
      )
      round += rows.length
    }
    deleted += round
    if (round === 0) return deleted
  }
}

/**
 * SAG-08: clears the report of jobs that ended more than `RESULT_RETENTION_DAYS` before `nowMs`, keeping its kind and
 * counts; returns how many.
 */
export async function clearAgentJobResults(env: Pick<AgentJobsEnv, 'db'>, nowMs: number): Promise<number> {
  const cutoff = new Date(nowMs - RESULT_RETENTION_DAYS * 86_400_000)
  let cleared = 0
  for (;;) {
    const due = await env.db.system(
      'retention.sweep',
      (tx) => tx.named('specs.agent_jobs.result_due')<{ org_id: string; id: string }>`
        select org_id, id from agent_jobs where result is not null and finished_at < ${cutoff} and not (result ? 'cleared') order by finished_at limit ${RETENTION_BATCH}`,
      { name: 'specs.agent_jobs.result_due' },
    )
    if (due.length === 0) return cleared
    const byOrg = new Map<string, string[]>()
    for (const r of due) byOrg.set(r.org_id, [...(byOrg.get(r.org_id) ?? []), r.id])
    let round = 0
    for (const [orgId, ids] of byOrg) {
      const rows = await env.db.withOrg(
        orgId,
        (tx) => tx.named('specs.agent_jobs.result_clear')`
          update agent_jobs set result = jsonb_build_object('kind', coalesce(result->'kind', to_jsonb(kind)), 'counts', coalesce(result->'counts', '{}'::jsonb), 'cleared', true)
          where org_id = ${orgId} and id = any(${`{${ids.join(',')}}`}::uuid[]) and finished_at < ${cutoff} and not (result ? 'cleared') returning id`,
        { name: 'specs.agent_jobs.result_clear' },
      )
      round += rows.length
    }
    cleared += round
    if (round === 0) return cleared
  }
}

/** The worker's agent job kinds: dispatch, watchdog and the daily retention. */
export function registerAgentJobJobs(registry: JobRegistry): void {
  registerDocumentJobKinds()
  registerAgentCheckKinds()
  registerFeatureUpdateKind()
  registerRequirementFormKind()
  if (!registry.has(DISPATCH_JOB)) {
    registry.register(DISPATCH_JOB, { samplePayload: { jobId: '01a2273d-97a2-7000-9e62-918f72541c99' }, maxAttempts: DISPATCH_MAX_ATTEMPTS, handler: dispatch })
  }
  if (!registry.has(WATCHDOG_JOB)) {
    registry.register(WATCHDOG_JOB, { samplePayload: { jobId: '01a2273d-97a2-7000-9e62-918f72541c99', deadline: 1_764_000_000_000 }, maxAttempts: 3, handler: watchdog })
  }
  if (!registry.has(RETENTION_JOB)) {
    registry.register(RETENTION_JOB, {
      samplePayload: {},
      schedule: { everySeconds: 86_400 },
      maxAttempts: 3,
      async handler(_payload, ctx) {
        const deleted = await sweepAgentJobs({ db: ctx.db }, ctx.now().getTime())
        const cleared = await clearAgentJobResults({ db: ctx.db }, ctx.now().getTime())
        ctx.log.info('Agent job retention done', { event: 'specs.agent_job.retention', deleted, cleared })
      },
    })
  }
}
