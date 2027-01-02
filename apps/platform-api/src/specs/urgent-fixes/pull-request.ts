/**
 * The pull request of an urgent fix (IMP-5), read from its host after a webhook, a person's change, or the daily look.
 *
 * - **Deliveries** (`urgent-fixes`, a subscriber of the Git event bus, worker role): GitHub's `pull_request`, GitLab's
 *   `Merge Request Hook` and the events of Azure DevOps (RPO-3.3) and Bitbucket (RPO-4). One that carries the label of
 *   a connected project, or whose pull request is recorded already, enqueues one read; every other is left alone after one
 *   query. Azure DevOps names no labels in them, so one of a repository that is connected to a project is always read.
 *   Bitbucket has no labels at all: an urgent fix there is one that a person records in Nexgile.
 * - **The read** (`specs.urgent_fix.pull_request`): state, merge, labels and author. An urgent fix that is recorded gets
 *   its new state. A pull request with the label, open or merged, that no connected project recorded becomes an urgent
 *   fix of one project (`projectOfLabel`): its title is the text, and its author owes the spec when their GitHub account
 *   is linked and they may edit the project's work items, else the project's responsible person of drift checks, else an
 *   Owner or Admin. Past the project's own limit of open debts it is not recorded, and its drift check says so.
 * - **After the merge** the draft is queued, once.
 * - **The drift check** of an open pull request starts over when it became an urgent fix, or when somebody waits for the
 *   answer (`recheck`).
 * - **The daily look** (`specs.urgent_fixes.refresh`) reads again what no webhook told: open fixes whose pull request is
 *   not merged, and drafts that a daily limit stopped.
 */
import type { OrgTx } from '@nexgile/db'
import type { GitEvent, GitEventBus } from '../../modules/git/event-bus.ts'
import { HOST_PULL_REQUEST_EVENTS, hostPullRequestOf, saysPullRequests } from '../../modules/git/host-pull-requests.ts'
import type { JobContext, JobRegistry } from '../../jobs/registry.ts'
import { projectAdmins } from '../../automations/store.ts'
import { enqueuePullRequestJob } from '../../drift/pull-request-job.ts'
import { readDriftSettings, responsibleOf } from '../../drift/settings.ts'
import { projectPeople } from '../approvals.ts'
import { ofClosedProject, readOnlyRow, runsProject } from '../authz.ts'
import { pullRequestName } from '../repo-sync/host-pages.ts'
import { mayOwn } from './access.ts'
import { queueDraft, type UrgentFixesEnv } from './draft.ts'
import { readPullRequest, type HostPullRequest, type HostRefusal } from './host.ts'
import { projectOfLabel, projectsOfRepository } from './label.ts'
import { enqueueRead, PULL_REQUEST_JOB, PULL_REQUEST_MAX_ATTEMPTS, type ReadPullRequest } from './queue.ts'
import { insertUrgentFix, type FixRepository } from './service.ts'
import { countFixes, dayOf, fixesOfPullRequest, hasLabel, isBlocked, lockProjectFixes, URGENT_FIXES_FLAG } from './store.ts'

export const URGENT_FIX_SUBSCRIBER = 'urgent-fixes'
export const REFRESH_JOB = 'specs.urgent_fixes.refresh'
export const REFRESH_EVERY_SECONDS = 24 * 3600
/** Fixes one look reads again; the ones read longest ago first. */
const REFRESH_BATCH = 500

const EVENTS = ['pull_request', 'Merge Request Hook', ...HOST_PULL_REQUEST_EVENTS] as const
const GITHUB_ACTIONS: ReadonlySet<string> = new Set(['opened', 'labeled', 'reopened', 'closed'])
const GITLAB_ACTIONS: ReadonlySet<string> = new Set(['open', 'update', 'reopen', 'close', 'merge'])

// ── deliveries ──────────────────────────────────────────────────────────────

const names = (v: unknown, key: 'name' | 'title'): string[] => (Array.isArray(v) ? v : []).map((l) => (l as Record<string, unknown> | null)?.[key]).filter((l): l is string => typeof l === 'string')

/** The pull request a delivery is about and its labels (null: the host does not name them), or null when it changes nothing for urgent fixes. */
export function urgentPullRequestOf(e: Pick<GitEvent, 'provider' | 'event' | 'action' | 'payload'>): { prNumber: number; labels: string[] | null } | null {
  if (saysPullRequests(e.provider)) {
    const pr = hostPullRequestOf(e)
    // a pull request of Bitbucket has no labels
    return pr && { prNumber: pr.number, labels: e.provider === 'bitbucket' ? [] : null }
  }
  const p = (e.payload ?? {}) as Record<string, any>
  const github = e.event === 'pull_request'
  if (!e.action || !(github ? GITHUB_ACTIONS : GITLAB_ACTIONS).has(e.action)) return null
  const number = github ? (p.pull_request?.number ?? p.number) : p.object_attributes?.iid
  if (typeof number !== 'number' || !Number.isInteger(number) || number < 1) return null
  return { prNumber: number, labels: github ? names(p.pull_request?.labels, 'name') : names(p.labels ?? p.object_attributes?.labels, 'title') }
}

/** The subscriber's work for one delivery: whether it enqueued a read. */
export async function handleUrgentDelivery(env: Pick<UrgentFixesEnv, 'db' | 'flagEnabled'>, e: GitEvent): Promise<boolean> {
  const pr = urgentPullRequestOf(e)
  if (!pr || !e.repositoryId || !env.flagEnabled(URGENT_FIXES_FLAG, { orgId: e.orgId })) return false
  const repositoryId = e.repositoryId
  return env.db.withOrg(
    e.orgId,
    async (tx) => {
      const { labels } = pr
      const mayBeLabelled = labels?.length !== 0 && (await projectsOfRepository(tx, repositoryId)).some((p) => labels === null || hasLabel(labels, p.settings.label))
      if (!mayBeLabelled && (await fixesOfPullRequest(tx, repositoryId, pr.prNumber, { changeable: true })).length === 0) return false
      await enqueueRead(tx, { repositoryId, prNumber: pr.prNumber }, e.deliveryId)
      return true
    },
    { name: 'specs.urgent_fixes.delivery' },
  )
}

/** #2546: of the fixes `f`, those whose project can be changed: neither archived nor of a system that was switched off. */
const ofOpenProject = (tx: OrgTx) => tx.fragment`not ${ofClosedProject(tx, tx.fragment`f.org_id`, tx.fragment`f.project_id`)}`

// ── the read ────────────────────────────────────────────────────────────────

/** The person whose linked GitHub account opened the pull request, or null. */
async function personOfAccount(env: UrgentFixesEnv, account: HostPullRequest['author'], provider: FixRepository['provider']): Promise<string | null> {
  if (provider !== 'github' || !account || !/^[1-9]\d{0,17}$/.test(account.id)) return null
  const [row] = await env.db.system(
    'specs.urgent_fixes',
    (tx) => tx.named('specs.urgent_fixes.author')<{ userId: string }>`select user_id as "userId" from user_git_identities where provider = 'github' and host_user_id = ${account.id}::bigint`,
    { name: 'specs.urgent_fixes.author' },
  )
  return row?.userId ?? null
}

/** The project's Owners and Admins; the organisation's, when the project names none of its own. */
export async function adminsOf(tx: OrgTx, projectId: string): Promise<string[]> {
  const people = await projectPeople(tx, projectId)
  const admins = people.filter((p) => runsProject(p.role)).map((p) => p.userId)
  const own = (await projectAdmins(tx, projectId)).filter((id) => admins.includes(id))
  return own.length > 0 ? own : admins
}

/** Who owes the spec of a pull request that recorded itself: its author, else the responsible person, else an Admin. */
async function ownerOfLabel(tx: OrgTx, projectId: string, author: string | null): Promise<string | null> {
  const drift = await readDriftSettings(tx, projectId)
  for (const userId of [author, drift ? responsibleOf(drift) : null, ...(await adminsOf(tx, projectId))]) if (await mayOwn(tx, projectId, userId)) return userId
  return null
}

export type ReadOutcome = HostRefusal | 'disabled' | 'not_connected' | 'recorded' | 'blocked' | 'nobody' | 'updated' | 'unchanged'

interface RepositoryRow extends FixRepository {
  installationId: string | null
  private: boolean
  removed: boolean
}

/** The `specs.urgent_fix.pull_request` job. Safe to run any number of times. */
export async function readUrgentPullRequest(env: UrgentFixesEnv, orgId: string, read: ReadPullRequest, jobId: string): Promise<ReadOutcome> {
  if (!env.flagEnabled(URGENT_FIXES_FLAG, { orgId })) return 'disabled'
  const repo = await env.db.withOrg(
    orgId,
    async (tx) =>
      (
        await tx.named('specs.urgent_fixes.host_repository')<RepositoryRow>`
          select id, full_name as "fullName", provider, html_url as "htmlUrl", installation_id as "installationId", private, removed_at is not null as removed
          from repositories where org_id = ${tx.orgId} and id = ${read.repositoryId} and provider in ('github', 'gitlab', 'azure_devops', 'bitbucket')`
      )[0],
    { name: 'specs.urgent_fixes.host_repository' },
  )
  if (!repo || repo.removed || !repo.installationId) return 'not_connected'
  const pr = await readPullRequest(env.host, orgId, { id: repo.id, installationId: repo.installationId, fullName: repo.fullName, provider: repo.provider }, read.prNumber)
  if (typeof pr === 'string') {
    await env.db.withOrg(orgId, (tx) => pullRequestUnread(tx, repo.id, read.prNumber, pr, new Date(env.now())), { name: 'specs.urgent_fixes.pull_request_unread' })
    env.logger.info('The pull request of an urgent fix cannot be read', { event: 'specs.urgent_fix.pull_request_unread', org_id: orgId, repository_id: repo.id, pr_number: read.prNumber, reason: pr })
    return pr
  }
  const author = await personOfAccount(env, pr.author, repo.provider)

  const outcome = await env.db.withOrg(orgId, (tx) => applyPullRequest(env, tx, repo, pr, author), { name: 'specs.urgent_fixes.pull_request' })
  if (pr.state === 'open' && (read.recheck || outcome === 'recorded' || outcome === 'blocked')) {
    await enqueuePullRequestJob({ db: env.db }, orgId, { repositoryId: repo.id, prNumber: pr.number, headSha: pr.headSha, deliveryId: `urgent-fix:${jobId}`, trigger: 'urgent', repositoryPrivate: repo.private })
  }
  env.logger.info('The pull request of an urgent fix was read', { event: 'specs.urgent_fix.pull_request_read', org_id: orgId, repository_id: repo.id, pr_number: pr.number, state: pr.state, outcome })
  return outcome
}

/**
 * A pull request that was never read, such as one with a number that does not exist: its urgent fixes say why where the
 * draft stands, so that somebody corrects the address or tries again. One that was read before keeps what is known.
 */
async function pullRequestUnread(tx: OrgTx, repositoryId: string, number: number, reason: HostRefusal, at: Date): Promise<void> {
  await tx.named('specs.urgent_fixes.pull_request_unread')`
    update urgent_fixes f set draft_state = 'failed', draft_reason = ${reason}, draft_at = ${at}, updated_at = ${at}
    where f.org_id = ${tx.orgId} and f.repository_id = ${repositoryId} and f.pr_number = ${number} and f.state = 'open' and f.pr_state is null and (f.draft_state is null or f.draft_state = 'failed') and ${ofOpenProject(tx)}`
}

async function applyPullRequest(env: UrgentFixesEnv, tx: OrgTx, repo: RepositoryRow, pr: HostPullRequest, author: string | null): Promise<ReadOutcome> {
  const projects = await projectsOfRepository(tx, repo.id)
  // always in key order, so two reads of one repository never wait for each other
  for (const p of projects) await lockProjectFixes(tx, p.projectId)
  const at = new Date(env.now())
  const known = await tx.named('specs.urgent_fixes.pull_request_state')<{ id: string; state: string; draftState: string | null; changed: boolean }>`
    update urgent_fixes f set pr_state = ${pr.state}, merged_at = ${pr.mergedAt}::timestamptz, pr_author = ${pr.author?.login.slice(0, 200) ?? null},
      draft_state = case when before.pr_state is null and f.draft_state = 'failed' then null else f.draft_state end,
      draft_reason = case when before.pr_state is null and f.draft_state = 'failed' then null else f.draft_reason end,
      updated_at = case when f.pr_state is distinct from ${pr.state} then ${at}::timestamptz else f.updated_at end
    from urgent_fixes before
    where f.org_id = ${tx.orgId} and f.repository_id = ${repo.id} and f.pr_number = ${pr.number} and before.id = f.id and ${ofOpenProject(tx)}
    returning f.id, f.state, f.draft_state as "draftState", before.pr_state is distinct from f.pr_state as changed`
  if (known.length > 0) {
    for (const f of known) if (pr.state === 'merged' && f.state === 'open' && f.draftState === null) await queueDraft(tx, f.id, at)
    return known.some((f) => f.changed) ? 'updated' : 'unchanged'
  }
  // recorded in a project that cannot be changed now: the daily look goes on once it is open again, and no other project owes it as well
  if ((await fixesOfPullRequest(tx, repo.id, pr.number)).length > 0) return 'unchanged'
  // a pull request closed without a merge fixed nothing
  const project = pr.state === 'closed' ? null : await projectOfLabel(tx, projects, pr)
  if (!project) return 'unchanged'
  const { open } = await countFixes(tx, project.projectId, dayOf(env.now()))
  if (isBlocked(project.settings, open)) return 'blocked'
  const ownerId = await ownerOfLabel(tx, project.projectId, author)
  if (!ownerId) return 'nobody'
  const id = await insertUrgentFix(tx, env, {
    projectId: project.projectId,
    text: textOfTitle(pr, repo),
    ownerId,
    by: null,
    settings: project.settings,
    pullRequest: { repo, number: pr.number, state: pr.state, mergedAt: pr.mergedAt, author: pr.author?.login ?? null },
  })
  if (pr.state === 'merged') await queueDraft(tx, id, at)
  return 'recorded'
}

/** The pull request's title as the one line of text; its number when it has none. */
function textOfTitle(pr: HostPullRequest, repo: Pick<FixRepository, 'fullName' | 'provider'>): string {
  const title = [...pr.title.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()]
  if (title.length === 0) return pullRequestName({ ...repo, fullName: repo.fullName.slice(0, 250) }, pr.number)
  return title.length > 300 ? `${title.slice(0, 299).join('')}…` : title.join('')
}

// ── the daily look ──────────────────────────────────────────────────────────

interface DueRead {
  orgId: string
  fixId: string
  repositoryId: string
  prNumber: number
  draftState: string | null
}

export async function refreshUrgentFixes(env: UrgentFixesEnv): Promise<{ reads: number; drafts: number }> {
  const out = { reads: 0, drafts: 0 }
  const dayAgo = new Date(env.now() - 12 * 3600_000)
  const due = await env.db.system(
    'specs.urgent_fixes',
    (tx) => tx.named('specs.urgent_fixes.refresh_due')<DueRead>`
      select f.org_id as "orgId", f.id as "fixId", f.repository_id as "repositoryId", f.pr_number as "prNumber", case when f.pr_state is null then null else f.draft_state end as "draftState"
      from urgent_fixes f join spec_projects p on p.org_id = f.org_id and p.id = f.project_id
      where f.state = 'open' and p.archived_at is null and not ${readOnlyRow(tx)} and f.repository_id is not null and f.pr_number is not null
        and ((f.draft_state is null and f.pr_state is distinct from 'closed')
          or (f.draft_state = 'failed' and f.pr_state is null)
          or (f.draft_state = 'failed' and f.draft_reason in ('cost_limit', 'jobs_limit', 'turned_off') and f.draft_at < ${dayAgo}))
      order by f.updated_at, f.id limit ${REFRESH_BATCH}`,
    { name: 'specs.urgent_fixes.refresh_due' },
  )
  const day = dayOf(env.now())
  for (const f of due) {
    if (!env.flagEnabled(URGENT_FIXES_FLAG, { orgId: f.orgId })) continue
    await env.db.withOrg(
      f.orgId,
      async (tx) => {
        if (f.draftState === null) return enqueueRead(tx, { repositoryId: f.repositoryId, prNumber: f.prNumber }, `daily:${day}`)
        const [still] = await tx.named('specs.urgent_fixes.refresh_lock')<{ id: string }>`select id from urgent_fixes where org_id = ${tx.orgId} and id = ${f.fixId} and state = 'open' and draft_state = 'failed' for update`
        if (still) await queueDraft(tx, f.fixId, new Date(env.now()))
      },
      { name: 'specs.urgent_fixes.refresh' },
    )
    if (f.draftState === null) out.reads++
    else out.drafts++
  }
  return out
}

// ── wiring ──────────────────────────────────────────────────────────────────

export function subscribeUrgentDeliveries(bus: GitEventBus, envOf: () => UrgentFixesEnv): () => void {
  return bus.subscribe(URGENT_FIX_SUBSCRIBER, { events: EVENTS }, async (e) => {
    await handleUrgentDelivery(envOf(), e)
  })
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function registerPullRequestReads(registry: JobRegistry, envOf: () => UrgentFixesEnv): void {
  if (registry.has(PULL_REQUEST_JOB)) return
  registry.register(PULL_REQUEST_JOB, {
    samplePayload: { repositoryId: '01a2273d-97a2-7000-9e62-0000000000d1', prNumber: 12, recheck: true },
    maxAttempts: PULL_REQUEST_MAX_ATTEMPTS,
    async handler(payload, ctx: JobContext) {
      const { repositoryId, prNumber, recheck } = payload
      if (!ctx.orgId || typeof repositoryId !== 'string' || !UUID.test(repositoryId) || typeof prNumber !== 'number' || !Number.isInteger(prNumber) || prNumber < 1) {
        throw new Error(`${PULL_REQUEST_JOB} needs the job's organisation, payload.repositoryId and .prNumber`)
      }
      await readUrgentPullRequest(envOf(), ctx.orgId, { repositoryId, prNumber, recheck: recheck === true }, ctx.jobId)
    },
  })
  registry.register(REFRESH_JOB, {
    samplePayload: {},
    schedule: { everySeconds: REFRESH_EVERY_SECONDS },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const done = await refreshUrgentFixes(envOf())
      ctx.log.info('Open urgent fixes were looked at again', { event: 'specs.urgent_fixes.refreshed', ...done })
    },
  })
}

