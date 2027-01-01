/**
 * The `drift.pull_request` job (SAG-06 step 3): one pull request head commit, from a `pull_request` delivery
 * (`opened`, `synchronize`, `reopened`, `ready_for_review`) or a re-run of our check on GitHub
 * (`check_run.rerequested`), or SYNC-6's `/nexgile drift` comment by a writer (`command.ts`). Payload `{ repositoryId, prNumber, headSha, deliveryId, trigger, repositoryPrivate }`:
 * ids only, the pull request's text is read from GitHub here (`GET /repos/{owner}/{repo}/pulls/{n}` with the
 * `drift_check` token) and never stored.
 *
 * Nothing is created (no row, no check run) when:
 * - OPS-16's `specs.drift_checks` is off for the organisation (the kill switch);
 * - the App is not configured, the repository is removed, or no live project is connected to it;
 * - the pull request is closed, a draft, or its head moved on (a newer delivery checks the newer commit);
 * - no work item of a connected project is linked to it (SPC-10's links, or SPC-12's mentions in its title, body
 *   and head branch: SPC-12 may not have linked them yet; one that a person unlinked does not count);
 * - the project's `drift_checks` setting is `off`;
 * - it comes from a fork, or from a stranger on a public repository, and the project's `drift_fork_prs` is off.
 *
 * SYNC-6: a GitLab merge request (PLT-06's connection, `prNumber` is its `iid`) is read with the connection's token
 * (`GET /projects/:id/merge_requests/:iid`) and decided the same way, and also skipped when that token cannot write
 * (`read_only`: no `api` scope, so neither the commit status nor the note could be written) and when it comes from a
 * fork, whatever `drift_fork_prs` says (its head is another project's commit, whose statuses this connection cannot
 * set). Its repository is public when the delivery or the stored repository says so.
 *
 * A pull request that names items of several projects is checked against one: the project with the most named
 * items (the first in key order on a tie). Otherwise one `drift_checks` row per head commit: `queued`, attributed to
 * the project's responsible person, with its check run created by a `drift.github_write` job. When that person may
 * no longer suggest, the row is `completed` `neutral` with `responsible_missing` at once (the check run says so);
 * when the repository started `DRIFT_CHECKS_PER_REPOSITORY_PER_HOUR` checks in the last hour, it is `skipped` with
 * `hourly_limit` (step 6) and no agent job starts.
 * IMP-5: a pull request recorded as an urgent fix is not compared at all (`urgent.ts`): its row is `completed` at once
 * with `urgent_fix`, also when it names no work item and when a check already ran, and `urgent` starts a head over after
 * a fix was recorded, closed or given another date.
 *
 * A newer head commit cancels the older heads' checks still queued or running (their check runs complete
 * `cancelled`). A re-run on GitHub starts the row of that head commit over with a new check run.
 */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import type { JobContext, JobRegistry } from '../jobs/registry.ts'
import { RetryJobAt } from '../jobs/registry.ts'
import { GitHubAuthError, GitHubNotFoundError, GitHubRateLimitError } from '../modules/git/github/client.ts'
import { GitHubInstallationUnavailableError, GitHubTokenRefusedError } from '../modules/git/github/tokens.ts'
import { lockOrgAgentJobs } from '../specs/agent-jobs/limits.ts'
import { HOST_NAMES, HostAccessError, HostRateLimitError, HostRequestError, HostScopeError, type ConnectedHost } from '../specs/repo-sync/host-error-types.ts'
import type { HostProvider } from '../specs/repo-sync/host-errors.ts'
import { connectedProjects, mentionedItems } from '../specs/github/apply.ts'
import { mentionedKeys } from '../specs/github/mentions.ts'
import { uuidArray } from '../specs/work-items/rules.ts'
import { connectedDriftHost } from './connected-host.ts'
import type { DriftEnv } from './env.ts'
import { enqueueGitHubWrite } from './github-writes.ts'
import { mayBeOfStranger, mayWrite } from './strangers.ts'
import { maySuggest, readDriftSettings, responsibleOf, type DriftSettingsRow } from './settings.ts'
import { isUrgentReason, urgentCheckOf, type UrgentReason } from './urgent.ts'

export const PULL_REQUEST_JOB = 'drift.pull_request'
export const PULL_REQUEST_MAX_ATTEMPTS = 6
/** The changed files a check covers (SAG-08's `maxFiles`). */
export const DRIFT_MAX_FILES = 300

/**
 * `command`: SYNC-6's `/nexgile drift` comment, which starts a finished check of the head over as a re-run does.
 * `urgent`: IMP-5 read the pull request for an urgent fix, which changes only a check that waits for one or shows one.
 */
export type DriftTrigger = 'webhook' | 'rerequested' | 'command' | 'urgent'

export interface PullRequestJobPayload {
  repositoryId: string
  prNumber: number
  headSha: string
  deliveryId: string
  trigger: DriftTrigger
  /**
   * `repository.private` of the delivery (false when it did not say: GitHub then shows the least). GitLab: false only
   * when the delivery said the project is public; the stored repository's visibility decides too.
   */
  repositoryPrivate: boolean
}

/** What GitHub says of the pull request (`GET /repos/{owner}/{repo}/pulls/{n}`), the fields read here. */
export interface PullRequestData {
  number: number
  state: string
  draft: boolean
  title: string
  body: string
  headRef: string
  headSha: string
  baseRef: string
  /** The head is in another repository than the base. */
  fork: boolean
  /** `base.repo.private`, when GitHub said it. */
  private: boolean | null
  labels: string[]
  /** PRQ-2: the account that opened it, when the host said it. */
  author?: string | null
  /** Whether that account is a program, such as an App. Only GitHub's answer is read for it. */
  authorIsProgram?: boolean
}

/** One linked item of the chosen project. */
export interface DriftLinkedItem {
  id: string
  key: string
}

/** What starts the agent job of a new `queued` row (the drift job module sets it; nothing in tests of this file). */
export type CheckStarter = (env: DriftEnv, tx: OrgTx, input: { driftCheckId: string; projectId: string; repositoryId: string; responsible: string; pr: PullRequestData; items: DriftLinkedItem[] }) => Promise<void>
let checkStarter: CheckStarter = async () => {}
export function setCheckStarter(f: CheckStarter): void {
  checkStarter = f
}

/** What stops the agent job of a cancelled row. */
export type JobCanceller = (env: DriftEnv, tx: OrgTx, jobId: string) => Promise<void>
let jobCanceller: JobCanceller = async () => {}
export function setJobCanceller(f: JobCanceller): void {
  jobCanceller = f
}

const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('drift pull request jobs are enqueued in a transaction only')
    },
  }),
)

const SHA = /^[0-9a-f]{40}([0-9a-f]{24})?$/

/** Enqueue the job of one delivery (the Git event subscriber). */
export async function enqueuePullRequestJob(env: Pick<DriftEnv, 'db' | 'queue'>, orgId: string, payload: PullRequestJobPayload): Promise<void> {
  const job = { kind: PULL_REQUEST_JOB, orgId, payload: { ...payload }, dedupeKey: `drift:${payload.repositoryId}:${payload.prNumber}:${payload.headSha}:${payload.deliveryId}`.slice(0, 400), maxAttempts: PULL_REQUEST_MAX_ATTEMPTS }
  if (env.queue) await env.queue.enqueue(job)
  else await env.db.withOrg(orgId, (tx) => IN_TX.enqueue(job, tx), { name: 'drift.enqueue_pull_request' })
}

export function parsePullRequestJobPayload(p: Record<string, unknown>): PullRequestJobPayload | null {
  const { repositoryId, prNumber, headSha, deliveryId, trigger, repositoryPrivate } = p
  if (typeof repositoryId !== 'string' || typeof headSha !== 'string' || !SHA.test(headSha) || typeof deliveryId !== 'string' || deliveryId.length === 0) return null
  if (typeof prNumber !== 'number' || !Number.isInteger(prNumber) || prNumber < 1) return null
  return { repositoryId, prNumber, headSha, deliveryId: deliveryId.slice(0, 200), trigger: trigger === 'rerequested' || trigger === 'command' || trigger === 'urgent' ? trigger : 'webhook', repositoryPrivate: repositoryPrivate === true }
}

/** GitHub's pull request answer, the fields this job reads (null when it is not one). */
export function pullRequestDataOf(raw: unknown): PullRequestData | null {
  const p = raw as Record<string, any> | null
  if (!p || typeof p !== 'object' || typeof p.number !== 'number') return null
  const head = p.head ?? {}
  const base = p.base ?? {}
  const headRepoId = head.repo?.id
  const baseRepoId = base.repo?.id
  if (typeof head.sha !== 'string' || typeof base.ref !== 'string') return null
  return {
    number: p.number,
    state: typeof p.state === 'string' ? p.state : 'open',
    draft: p.draft === true,
    title: typeof p.title === 'string' ? p.title : '',
    body: typeof p.body === 'string' ? p.body : '',
    headRef: typeof head.ref === 'string' ? head.ref : '',
    headSha: head.sha.toLowerCase(),
    baseRef: base.ref,
    // a deleted fork has no head repository: still a fork
    fork: head.repo === null || head.repo?.fork === true || (headRepoId !== undefined && baseRepoId !== undefined && headRepoId !== baseRepoId),
    private: typeof base.repo?.private === 'boolean' ? base.repo.private : null,
    author: typeof p.user?.login === 'string' ? p.user.login : null,
    authorIsProgram: p.user?.type === 'Bot',
    labels: (Array.isArray(p.labels) ? p.labels : []).map((l: any) => l?.name).filter((l: unknown): l is string => typeof l === 'string'),
  }
}

export type PullRequestOutcome =
  | 'disabled'
  | 'no_app'
  | 'read_only'
  | 'not_connected'
  | 'not_found'
  | 'access_lost'
  | 'closed'
  | 'draft'
  | 'outdated'
  | 'no_linked_items'
  | 'turned_off'
  | 'fork'
  | 'stranger'
  | 'exists'
  | 'responsible_missing'
  | 'hourly_limit'
  | 'queued'
  | 'restarted'
  | 'urgent_pending'
  | 'urgent_fix'
  | 'urgent_blocked'

interface RepositoryRow {
  fullName: string
  installationId: string
  removed: boolean
  provider: HostProvider
  private: boolean
}

/**
 * SYNC-6 and RPO-3.2: a pull request through the repository's connection, or what stops its check: `no_app` (the host's
 * connections cannot be used here), `read_only` (the credential may not write), `access_lost` (it is refused, or a 403),
 * `not_found`. A rate limit waits for its reset; a host that is down is tried again (PLT-02's backoff).
 */
export async function readConnectedPullRequest(
  env: Pick<DriftEnv, 'gitlab' | 'azure' | 'bitbucket' | 'metrics'>,
  orgId: string,
  c: { provider: ConnectedHost; installationId: string; repositoryId: string; prNumber: number },
): Promise<PullRequestData | 'no_app' | 'read_only' | 'access_lost' | 'not_found'> {
  const host = connectedDriftHost(env, c.provider, orgId, { installationId: c.installationId, gitRepositoryId: c.repositoryId })
  if (!host) return 'no_app'
  try {
    await host.assertCanWrite()
    const pr = await host.readPullRequest(c.prNumber)
    env.metrics?.githubRequests.inc({ op: host.ops.read, status: pr ? '200' : '404' })
    return pr ?? 'not_found'
  } catch (err) {
    if (err instanceof HostScopeError) return 'read_only'
    if (err instanceof HostAccessError) return 'access_lost'
    if (err instanceof HostRateLimitError) throw new RetryJobAt(new Date(err.resetAt), `${HOST_NAMES[err.provider]} rate limit`)
    if (err instanceof HostRequestError && err.status === 403) return 'access_lost'
    if (err instanceof HostRequestError && err.status === 404) return 'not_found'
    throw err
  }
}

/** The project of the check: the one with the most linked items (the first in key order on a tie). */
export function chooseProject<T extends { projectId: string }>(projectOrder: readonly string[], items: readonly T[]): string | null {
  let best: string | null = null
  let bestCount = 0
  for (const projectId of projectOrder) {
    const n = items.filter((i) => i.projectId === projectId).length
    if (n > bestCount) {
      best = projectId
      bestCount = n
    }
  }
  return best
}

/** The `drift.pull_request` handler's work (exported for tests). */
export async function handlePullRequest(env: DriftEnv, ctx: Pick<JobContext, 'attempt' | 'maxAttempts'>, orgId: string, input: PullRequestJobPayload): Promise<PullRequestOutcome> {
  const outcome = await decide(env, orgId, input)
  if (outcome !== 'queued' && outcome !== 'restarted') {
    env.logger.info('A pull request was not drift checked', { event: 'drift.pull_request_skipped', org_id: orgId, repository_id: input.repositoryId, pr_number: input.prNumber, outcome, attempt: ctx.attempt })
  }
  return outcome
}

async function decide(env: DriftEnv, orgId: string, input: PullRequestJobPayload): Promise<PullRequestOutcome> {
  if (!env.enabled(orgId)) return 'disabled'
  const tokens = env.github.tokens
  const found = await env.db.withOrg(
    orgId,
    async (tx) => {
      const repos = await tx.named('drift.pr_repository')<RepositoryRow>`
        select full_name as "fullName", installation_id as "installationId", removed_at is not null as removed, provider, private
        from repositories where org_id = ${tx.orgId} and id = ${input.repositoryId} and provider in ('github', 'gitlab', 'azure_devops', 'bitbucket')`
      const repo = repos[0]
      if (!repo || repo.removed) return null
      return { repo, projects: await connectedProjects(tx, input.repositoryId) }
    },
    { name: 'drift.pr_repository' },
  )
  if (!found || found.projects.length === 0) return 'not_connected'
  const { repo } = found
  if (repo.provider === 'github' && !tokens) return 'no_app'

  let pr: PullRequestData | null
  let isOfStranger = false
  if (repo.provider !== 'github') {
    const read = await readConnectedPullRequest(env, orgId, { provider: repo.provider, installationId: repo.installationId, repositoryId: input.repositoryId, prNumber: input.prNumber })
    if (typeof read === 'string') return read
    pr = read
  } else try {
    const token = (await tokens!.installationToken({ orgId, installationId: repo.installationId, repositoryIds: [input.repositoryId], permissionSet: 'drift_check', purpose: 'platform' })).token
    const [owner, name] = repo.fullName.split('/') as [string, string]
    const base = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`
    const res = await env.github.client.request<unknown>({ endpoint: 'drift.pull_request', path: `${base}/pulls/${input.prNumber}`, auth: { kind: 'token', token } })
    env.metrics?.githubRequests.inc({ op: 'read_pull', status: String(res.status) })
    pr = pullRequestDataOf(res.data)
    // whoever wrote the command, or pressed Re-run there, may write
    if (pr && input.trigger !== 'command' && input.trigger !== 'rerequested' && pr.state === 'open' && !pr.draft && mayBeOfStranger(pr, repo.private)) {
      isOfStranger = !(await mayWriteThere(env, token, base, pr.author))
    }
  } catch (err) {
    if (err instanceof GitHubNotFoundError) return 'not_found'
    if (err instanceof GitHubAuthError || err instanceof GitHubInstallationUnavailableError || err instanceof GitHubTokenRefusedError) return 'access_lost'
    if (err instanceof GitHubRateLimitError) throw new RetryJobAt(new Date(err.resetAt), 'GitHub rate limit')
    throw err
  }
  if (!pr) return 'not_found'
  if (pr.state !== 'open') return 'closed'
  if (pr.draft) return 'draft'
  if (pr.headSha !== input.headSha) return 'outdated'
  // a connected host: public when the delivery or the stored repository says so
  const repositoryPrivate = repo.provider === 'github' ? input.repositoryPrivate || pr.private === true : input.repositoryPrivate && repo.private
  const prData = pr

  return env.db.withOrg(
    orgId,
    async (tx): Promise<PullRequestOutcome> => {
      // one decision at a time per pull request: a newer head's job waits for the older one's
      await tx.named('drift.pr_lock')`select pg_advisory_xact_lock(hashtextextended(${`drift.pr:${input.repositoryId}:${input.prNumber}`}, 0))`
      const projects = await connectedProjects(tx, input.repositoryId)
      if (projects.length === 0) return 'not_connected'
      const projectIds = projects.map((p) => p.projectId)
      const urgent = env.urgentFixes(tx.orgId)
        ? await urgentCheckOf(tx, { repositoryId: input.repositoryId, pr: prData, read: input.trigger === 'urgent', deliveryId: input.deliveryId, now: env.now() })
        : null
      if (urgent === 'wait') return 'urgent_pending'
      if (urgent) {
        const settings = await readDriftSettings(tx, urgent.projectId)
        if (!settings) return 'not_connected'
        if (settings.checks === 'off') return 'turned_off'
        if (prData.fork && (repo.provider !== 'github' || !settings.forkPullRequests)) return 'fork'
        if (isOfStranger && !settings.forkPullRequests) return 'stranger'
        return completeUrgent(env, tx, { input, projectId: urgent.projectId, settings, pr: prData, reason: urgent.reason, repositoryPrivate })
      }
      const links = await tx.named('drift.pr_linked_items')<{ id: string; projectId: string; key: string; unlinked: boolean; takesBack: boolean }>`
        select w.id, w.project_id as "projectId", p.key || '-' || w.number as key, l.unlinked_at is not null as unlinked, l.ref->>'takesBack' is not null as "takesBack"
        from work_item_links l
          join work_items w on w.id = l.item_id and w.org_id = l.org_id
          join spec_projects p on p.id = w.project_id and p.org_id = w.org_id
          left join specs s on s.id = w.spec_id and s.org_id = w.org_id
        where l.org_id = ${tx.orgId} and l.kind = 'pull_request'
          and lower(l.ref->>'repo') = lower(${repo.fullName}) and coalesce(l.ref->>'provider', 'github') = ${repo.provider} and l.ref->>'number' = ${String(input.prNumber)}
          and l.project_id = any(${uuidArray(projectIds)}::uuid[]) and s.deleted_at is null
        order by p.key, w.number`
      const mentioned = (await mentionedItems(tx, mentionedKeys({ title: prData.title, body: prData.body, headRef: prData.headRef }), projects)).items
      const items = new Map<string, { id: string; projectId: string; key: string }>()
      for (const { id, projectId, key, unlinked, takesBack } of links) if (!unlinked && !takesBack) items.set(id, { id, projectId, key })
      // a person took the link away: the item's key in the text does not bring it back, here as on the item's page. And a pull request
      // that takes an item's change out of the code again is not asked whether it does what the item says
      const taken = new Set(links.filter((l) => l.unlinked || l.takesBack).map((l) => l.id))
      for (const i of mentioned) if (!i.takesBack && !items.has(i.id) && !taken.has(i.id)) items.set(i.id, i)
      const projectId = chooseProject(projectIds, [...items.values()])
      if (!projectId) return 'no_linked_items'
      const settings = await readDriftSettings(tx, projectId)
      if (!settings) return 'not_connected'
      if (settings.checks === 'off') return 'turned_off'
      if (prData.fork && (repo.provider !== 'github' || !settings.forkPullRequests)) return 'fork'
      if (isOfStranger && !settings.forkPullRequests) return 'stranger'
      const chosen = [...items.values()].filter((i) => i.projectId === projectId).map((i) => ({ id: i.id, key: i.key }))
      return queueCheck(env, tx, { input, projectId, settings, pr: prData, items: chosen, repositoryPrivate })
    },
    { name: 'drift.pr_decide' },
  )
}

/** Nobody whom GitHub knows may write. */
async function mayWriteThere(env: DriftEnv, token: string, base: string, login: string): Promise<boolean> {
  try {
    const res = await env.github.client.request<unknown>({ endpoint: 'drift.collaborator_permission', path: `${base}/collaborators/${encodeURIComponent(login)}/permission`, auth: { kind: 'token', token } })
    env.metrics?.githubRequests.inc({ op: 'read_permission', status: String(res.status) })
    return mayWrite(res.data)
  } catch (err) {
    if (err instanceof GitHubNotFoundError) return false
    throw err
  }
}

async function queueCheck(
  env: DriftEnv,
  tx: OrgTx,
  c: { input: PullRequestJobPayload; projectId: string; settings: DriftSettingsRow; pr: PullRequestData; items: DriftLinkedItem[]; repositoryPrivate: boolean },
): Promise<PullRequestOutcome> {
  const { input } = c
  await lockJobsOf(tx, input)
  await cancelOlderHeads(env, tx, input.repositoryId, input.prNumber, input.headSha)
  const row = await lockCheckOf(tx, input)
  const shown = row ? (row.status === 'stale' ? row.staleFrom : row.status) : null
  // a delivery for a head already checked (a reopen, a ready_for_review, a redelivery) adds nothing; a re-run on
  // GitHub or a `/nexgile drift` comment (SYNC-6) starts a finished check over, and so does a push back to a head whose
  // check a newer one cancelled
  if (row && (shown === 'queued' || shown === 'running' || (input.trigger === 'webhook' && shown !== 'canceled'))) return 'exists'
  // IMP-5: no urgent fix (any more), so only a check that said there was one starts over
  if (row && input.trigger === 'urgent' && shown !== 'canceled' && !isUrgentReason(row.reason)) return 'exists'

  const responsible = responsibleOf(c.settings)
  const canRun = responsible !== null && (await maySuggest(tx, c.projectId, responsible, env.check))
  // step 6: over the repository's hourly checks, the check run completes `skipped` and no agent job starts
  const overLimit = canRun && (await startedInLastHour(tx, input.repositoryId)) >= env.perRepositoryPerHour
  const runs = canRun && !overLimit
  const status = runs ? 'queued' : overLimit ? 'skipped' : 'completed'
  const conclusion = runs ? null : overLimit ? 'skipped' : 'neutral'
  const reason = runs ? null : overLimit ? 'hourly_limit' : 'responsible_missing'
  const completedAt = runs ? null : new Date(env.now())
  let id: string
  if (row) {
    id = row.id
    await tx.named('drift.pr_restart')`
      update drift_checks set project_id = ${c.projectId}, base_ref = ${c.pr.baseRef.slice(0, 255)}, check_run_id = null, job_id = null,
        status = ${status}, stale_from = null, github_error = null, conclusion = ${conclusion}, reason = ${reason},
        repository_private = ${c.repositoryPrivate}, counts = null, requested_by = ${responsible}, delivery_id = ${input.deliveryId},
        updated_at = now(), completed_at = ${completedAt}, reported_at = null
      where org_id = ${tx.orgId} and id = ${id}`
  } else {
    id = Bun.randomUUIDv7()
    await tx.named('drift.pr_insert')`
      insert into drift_checks (id, org_id, project_id, repository_id, pr_number, head_sha, base_ref, status, conclusion, reason, repository_private, requested_by, delivery_id, completed_at)
      values (${id}, ${tx.orgId}, ${c.projectId}, ${input.repositoryId}, ${input.prNumber}, ${input.headSha}, ${c.pr.baseRef.slice(0, 255)}, ${status}, ${conclusion}, ${reason},
        ${c.repositoryPrivate}, ${responsible}, ${input.deliveryId}, ${completedAt})`
  }
  await enqueueGitHubWrite(tx, id, 'sync', `${input.trigger}:${input.deliveryId}`)
  env.logger.info('A drift check was queued', { event: 'drift.check_queued', org_id: tx.orgId, drift_check_id: id, repository_id: input.repositoryId, pr_number: input.prNumber, trigger: input.trigger, items: c.items.length, status })
  if (!canRun) return 'responsible_missing'
  if (overLimit) return 'hourly_limit'
  await checkStarter(env, tx, { driftCheckId: id, projectId: c.projectId, repositoryId: input.repositoryId, responsible: responsible!, pr: c.pr, items: c.items })
  return row ? 'restarted' : 'queued'
}

interface ExistingCheck {
  id: string
  status: string
  staleFrom: string | null
  reason: string | null
  conclusion: string | null
  jobId: string | null
}

/** The check of this head commit, locked, or undefined. */
async function lockCheckOf(tx: OrgTx, input: Pick<PullRequestJobPayload, 'repositoryId' | 'prNumber' | 'headSha'>): Promise<ExistingCheck | undefined> {
  const rows = await tx.named('drift.pr_existing')<ExistingCheck>`
    select id, status, stale_from as "staleFrom", reason, conclusion, job_id as "jobId" from drift_checks
    where org_id = ${tx.orgId} and repository_id = ${input.repositoryId} and pr_number = ${input.prNumber} and head_sha = ${input.headSha}
    for no key update`
  return rows[0]
}

/**
 * IMP-5: the check of an urgent fix, `completed` without a comparison, whatever this head's check said or was doing. A
 * check that says so already is written again only when the fix was read (its date may be another one).
 */
async function completeUrgent(
  env: DriftEnv,
  tx: OrgTx,
  c: { input: PullRequestJobPayload; projectId: string; settings: DriftSettingsRow; pr: PullRequestData; reason: UrgentReason; repositoryPrivate: boolean },
): Promise<PullRequestOutcome> {
  const { input } = c
  await lockJobsOf(tx, input)
  await cancelOlderHeads(env, tx, input.repositoryId, input.prNumber, input.headSha)
  const conclusion = c.reason === 'urgent_blocked' && c.settings.conclusionOnDifference === 'failure' ? 'failure' : 'neutral'
  const row = await lockCheckOf(tx, input)
  const same = row?.status === 'completed' && row.reason === c.reason && row.conclusion === conclusion
  if (same && input.trigger === 'webhook') return 'exists'
  const completedAt = new Date(env.now())
  const responsible = responsibleOf(c.settings)
  const id = row?.id ?? Bun.randomUUIDv7()
  if (row) {
    if (row.jobId) await jobCanceller(env, tx, row.jobId)
    // the check run on the host stays the same one, unless a person asked for a re-run, which GitHub starts anew
    await tx.named('drift.urgent_replace')`
      update drift_checks set project_id = ${c.projectId}, check_run_id = case when ${input.trigger === 'rerequested'} then null else check_run_id end, job_id = null,
        status = 'completed', stale_from = null, github_error = null, conclusion = ${conclusion}, reason = ${c.reason}, repository_private = ${c.repositoryPrivate}, counts = null,
        requested_by = ${responsible}, delivery_id = ${input.deliveryId}, updated_at = now(), completed_at = ${completedAt}, reported_at = null
      where org_id = ${tx.orgId} and id = ${id}`
  } else {
    await tx.named('drift.urgent_insert')`
      insert into drift_checks (id, org_id, project_id, repository_id, pr_number, head_sha, base_ref, status, conclusion, reason, repository_private, requested_by, delivery_id, completed_at)
      values (${id}, ${tx.orgId}, ${c.projectId}, ${input.repositoryId}, ${input.prNumber}, ${input.headSha}, ${c.pr.baseRef.slice(0, 255)}, 'completed', ${conclusion}, ${c.reason},
        ${c.repositoryPrivate}, ${responsible}, ${input.deliveryId}, ${completedAt})`
  }
  await enqueueGitHubWrite(tx, id, 'sync', `${input.trigger}:${input.deliveryId}`)
  env.logger.info('The drift check of an urgent fix was completed', { event: 'drift.check_urgent', org_id: tx.orgId, drift_check_id: id, repository_id: input.repositoryId, pr_number: input.prNumber, trigger: input.trigger, reason: c.reason })
  return c.reason
}

/**
 * The checks this repository started in the last hour (step 6): rows made in it that were to run an agent job
 * (those the limit skipped, or with nobody to attribute them to, and those of an urgent fix never started one). A re-run on GitHub starts its
 * row over and does not count again.
 */
export async function startedInLastHour(tx: OrgTx, repositoryId: string): Promise<number> {
  const rows = await tx.named('drift.pr_started_last_hour')<{ n: number }>`
    select count(*)::int as n from drift_checks
    where org_id = ${tx.orgId} and repository_id = ${repositoryId} and created_at > now() - interval '1 hour'
      and (reason is null or reason not in ('hourly_limit', 'responsible_missing', 'urgent_fix', 'urgent_blocked'))`
  return rows[0]?.n ?? 0
}

/** The agent's jobs of this pull request before its checks, and the line of all jobs: a job that ends holds both, and writes its check next. */
async function lockJobsOf(tx: OrgTx, { repositoryId, prNumber }: Pick<PullRequestJobPayload, 'repositoryId' | 'prNumber'>): Promise<void> {
  await tx.named('drift.pr_jobs_lock')`
    select j.id from agent_jobs j where j.org_id = ${tx.orgId} and j.finished_at is null
      and j.id in (select d.job_id from drift_checks d where d.org_id = ${tx.orgId} and d.repository_id = ${repositoryId} and d.pr_number = ${prNumber}) order by j.id for no key update`
  await lockOrgAgentJobs(tx)
}

/** Older heads' checks still queued or running: `canceled`, their check runs completed `cancelled`, their jobs stopped. */
async function cancelOlderHeads(env: DriftEnv, tx: OrgTx, repositoryId: string, prNumber: number, headSha: string): Promise<void> {
  const rows = await tx.named('drift.pr_cancel_older')<{ id: string; jobId: string | null; wasStale: boolean }>`
    update drift_checks set
      status = case when status = 'stale' then status else 'canceled' end,
      stale_from = case when status = 'stale' then 'canceled' else null end,
      updated_at = now(), completed_at = now()
    where org_id = ${tx.orgId} and repository_id = ${repositoryId} and pr_number = ${prNumber} and head_sha <> ${headSha}
      and coalesce(stale_from, status) in ('queued', 'running')
    returning id, job_id as "jobId", status = 'stale' as "wasStale"`
  for (const r of rows) {
    if (!r.wasStale) await enqueueGitHubWrite(tx, r.id, 'sync', `canceled:${headSha}`)
    if (r.jobId) await jobCanceller(env, tx, r.jobId)
    env.logger.info('A drift check was cancelled by a newer commit', { event: 'drift.check_canceled', org_id: tx.orgId, drift_check_id: r.id })
  }
}

/** Registers `drift.pull_request` on the worker's job registry. */
export function registerPullRequestJob(registry: JobRegistry, envOf: () => DriftEnv | null): void {
  registry.register(PULL_REQUEST_JOB, {
    maxAttempts: PULL_REQUEST_MAX_ATTEMPTS,
    samplePayload: { repositoryId: '01a2273d-97a2-7000-9e62-0000000000d1', prNumber: 12, headSha: 'a'.repeat(40), deliveryId: '72d3162e-cc78-11e3-81ab-4c9367dc0958', trigger: 'webhook', repositoryPrivate: true },
    async handler(payload, ctx) {
      const env = envOf()
      const input = parsePullRequestJobPayload(payload)
      if (!env || !input || !ctx.orgId) return
      await handlePullRequest(env, ctx, ctx.orgId, input)
    },
  })
}

