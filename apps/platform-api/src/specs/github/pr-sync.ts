/**
 * Pull requests that follow work items (SPC-12): the Git event subscriber, the jobs and the activity subscribers.
 *
 * - **Deliveries** (`specs.pr-sync`, a subscriber of PLT-05's Git event bus, worker role): `pull_request`,
 *   `pull_request_review`, `check_suite`, `check_run` and `status`. A delivery id already in `spec_github_deliveries`
 *   is skipped; otherwise it is recorded there and, in the same transaction, one `specs.pr_sync.read` job per pull
 *   request it concerns is enqueued for the end of the 5-second window it arrived in (dedupe key
 *   `specs-pr:<repositoryId>:<number>:<window>`), so a burst of check events gives one read. `status` deliveries
 *   name branches, so their pull requests are the open links on those head branches. With OPS-16's `specs.pr_sync`
 *   off, the delivery is recorded and nothing else happens; the next reconciliation applies what GitHub shows then.
 *   `installation` (`deleted`, `suspend`) and `installation_repositories` (`removed`) mark the links of the
 *   repositories concerned "Not reachable"; nothing reads them until PLT-05 reports the installation back.
 * - **Reads** (`specs.pr_sync.read`): the pull request through GraphQL with an installation token of the
 *   `spec_pr_sync` set, then `applyPullRequest`. A timeout or 5xx retries (4 attempts, PLT-02's backoff), then the
 *   job is dead and the reconciliation picks the pull request up; a rate limit waits for its reset; an installation
 *   PLT-05 marked suspended or removed marks the links stale without calling GitHub.
 * - **Reconciliation** (`specs.pr_sync.reconcile`, every 6 hours): a read of every linked pull request that is open, a
 *   draft or never read, updated in the last 30 days, on a repository still connected.
 * - **Backfill** (`specs.pr_sync.backfill`): after a repository is connected (`specs.repository.connected`) and on a
 *   re-scan, the 500 most recently updated open pull requests and those merged in the last 30 days; the status rules
 *   run for open ones, and for a merged one only on links that knew it as open or a draft (its webhook never came).
 * - **The PR comment** (`specs.pr_sync.comment`): after a read, and after a person unlinks a pull request, when a
 *   project linked to it has `commentOnPr` on.
 * - **Links made on the item** (`specs.work_item.linked` of origin `manual`, `mcp` or `thread`): a read of that pull
 *   request, which fills the link.
 */
import { createJobQueue, type Db, type JobQueue, type OrgTx } from '@nexgile/db'
import type { AppDeps } from '../../http/deps.ts'
import { createSpecsNotifier } from '../../notifications/producers.ts'
import type { Counter, Histogram } from '../../observability/metrics.ts'
import type { Logger } from '../../observability/logger.ts'
import { RetryJobAt, type JobContext, type JobRegistry } from '../../jobs/registry.ts'
import type { GitEvent, GitEventBus } from '../../modules/git/event-bus.ts'
import { GitHubNotFoundError, GitHubRateLimitError, isGitHubUnavailable, type GitHubClient } from '../../modules/git/github/client.ts'
import { GitHubInstallationUnavailableError, GitHubTokenRefusedError, type InstallationTokenService } from '../../modules/git/github/tokens.ts'
import { onSpecsActivity, type SpecsActivityEntry } from '../activity.ts'
import type { WorkItemsContext } from '../work-items/service.ts'
import { uuidArray } from '../work-items/rules.ts'
import { applyPullRequest, connectedProjects, quotedTextArray, type ApplyResult, type SyncRepository } from './apply.ts'
import { commentBody, COMMENT_SILENCE_MS, writeMarkerComment, type CommentItem } from './comment.ts'
import { listPullRequests, readPullRequest, type PullRequestNode } from './queries.ts'

export const PR_SYNC_SUBSCRIBER = 'specs.pr-sync'
export const READ_JOB = 'specs.pr_sync.read'
export const RECONCILE_JOB = 'specs.pr_sync.reconcile'
export const BACKFILL_JOB = 'specs.pr_sync.backfill'
export const COMMENT_JOB = 'specs.pr_sync.comment'
export const CLEANUP_JOB = 'specs.pr_sync.deliveries_cleanup'

/** The events the subscriber reads. */
export const PR_SYNC_EVENTS = ['pull_request', 'pull_request_review', 'check_suite', 'check_run', 'status', 'installation', 'installation_repositories'] as const
/** The `pull_request` actions that can change what a link shows. */
export const PULL_REQUEST_ACTIONS: ReadonlySet<string> = new Set(['opened', 'edited', 'reopened', 'closed', 'synchronize', 'ready_for_review', 'converted_to_draft'])

/** One read per pull request per window. */
export const READ_DEBOUNCE_MS = 5_000
/** The first try and three retries (PLT-02's backoff: 20 s, 40 s, 80 s). */
export const READ_MAX_ATTEMPTS = 4
export const RECONCILE_EVERY_SECONDS = 21_600
export const RECONCILE_UPDATED_DAYS = 30
export const BACKFILL_OPEN_PULL_REQUESTS = 500
export const BACKFILL_MERGED_DAYS = 30
export const DELIVERIES_KEPT_DAYS = 7
/** Pull requests one `status` delivery can name through its branches. */
export const STATUS_PULL_REQUESTS = 20

const DAY_MS = 86_400_000

export interface PrSyncMetrics {
  /** `specs_pr_sync_deliveries_total{result}`: `applied`, `duplicate`, `not_connected`, `disabled`. */
  deliveries: Pick<Counter, 'inc'>
  /** `specs_pr_sync_latency_seconds`: the delivery received to its items updated. */
  latency: Pick<Histogram, 'observe'>
  /** `specs_pr_sync_graphql_calls_total{status}`: `ok`, `not_found`, `rate_limited`, `error`. */
  graphqlCalls: Pick<Counter, 'inc'>
  /** `specs_pr_sync_reconcile_corrections_total`: links and statuses a reconciliation read fixed. */
  corrections: Pick<Counter, 'inc'>
}

export interface PrSyncEnv {
  db: Db
  work: WorkItemsContext
  logger: Pick<Logger, 'info' | 'warn'>
  /** OPS-16's `specs.pr_sync` for the organisation. */
  enabled(orgId: string): boolean
  github: {
    client: GitHubClient
    /** Null when the App is not configured: nothing is read. */
    tokens: Pick<InstallationTokenService, 'installationToken'> | null
    /** The App's bot login (the author of the PR comment), or null when it cannot be told. */
    botLogin(): Promise<string | null>
  }
  /** The web app's address, for item links in the PR comment. */
  publicUrl: string
  metrics?: PrSyncMetrics
  /** The queue jobs go to (createJobQueue(db) by default). */
  queue?: JobQueue
  /** The debounce window (`READ_DEBOUNCE_MS`; tests shorten it). Windows follow the wall clock, as the jobs' `run_at` does. */
  debounceMs?: number
}

/** The env of this process (worker role): OPS-16's `specs.pr_sync`, PLT-05's client, tokens and bot, SPC-12's metrics. */
export function prSyncEnv(deps: AppDeps): PrSyncEnv {
  const m = deps.metrics
  let bot: Promise<string | null> | null = null
  return {
    db: deps.db,
    work: {
      audit: deps.auditSink,
      now: deps.now,
      onLimit: (limit) => m.specsLimitReached.inc({ limit }),
      onActivityJob: (subscriber) => m.specsActivityJobsEnqueued.inc({ subscriber }),
      logger: deps.logger,
      notifier: createSpecsNotifier(deps.notifier),
    },
    logger: deps.logger,
    enabled: (orgId) => deps.flags.isEnabled('specs.pr_sync', { orgId }),
    github: {
      client: deps.git.client,
      tokens: deps.git.tokens,
      // read once; a failure (no App, GitHub down) is not kept, so the next comment asks again
      botLogin: () =>
        (bot ??= deps.git
          .botIdentity()
          .then((b) => b.login)
          .catch(() => {
            bot = null
            return null
          })),
    },
    publicUrl: deps.config.publicUrl,
    metrics: { deliveries: m.specsPrSyncDeliveries, latency: m.specsPrSyncLatency, graphqlCalls: m.specsPrSyncGraphqlCalls, corrections: m.specsPrSyncCorrections },
  }
}

const queueOf = (env: PrSyncEnv) => env.queue ?? createJobQueue(env.db)
const debounceOf = (env: Pick<PrSyncEnv, 'debounceMs'>) => Math.max(1, env.debounceMs ?? READ_DEBOUNCE_MS)

/**
 * The read job of pull request `number` for the window `receivedAt` (wall clock) falls in: it runs once the window is
 * over, so it reads what every delivery of the window changed, and the window's later deliveries add nothing.
 */
export async function enqueueRead(env: PrSyncEnv, tx: OrgTx, input: { repositoryId: string; number: number; receivedAt: number; trigger: ReadTrigger; deliveryId?: string }): Promise<void> {
  const size = debounceOf(env)
  const w = Math.floor(input.receivedAt / size)
  await queueOf(env).enqueue(
    {
      kind: READ_JOB,
      payload: { repositoryId: input.repositoryId, number: input.number, receivedAt: input.receivedAt, trigger: input.trigger, ...(input.deliveryId ? { deliveryId: input.deliveryId } : {}) },
      runAt: new Date((w + 1) * size),
      dedupeKey: `specs-pr:${input.repositoryId}:${input.number}:${w}${input.trigger === 'webhook' ? '' : `:${input.trigger}`}`,
      maxAttempts: READ_MAX_ATTEMPTS,
    },
    tx,
  )
}

export type ReadTrigger = 'webhook' | 'reconcile' | 'linked'

// ---- deliveries ----

interface PullRequestRefPayload {
  number?: unknown
  base?: { repo?: { id?: unknown } }
}

/** The pull request numbers a delivery names (none for `status`, which names branches). */
export function pullRequestNumbersOf(e: Pick<GitEvent, 'event' | 'action' | 'payload'>): number[] {
  const p = (e.payload ?? {}) as Record<string, any>
  const num = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : null)
  if (e.event === 'pull_request') return e.action && PULL_REQUEST_ACTIONS.has(e.action) ? [num(p.pull_request?.number) ?? num(p.number)].filter((n): n is number => n !== null) : []
  if (e.event === 'pull_request_review') return [num(p.pull_request?.number)].filter((n): n is number => n !== null)
  if (e.event === 'check_suite' || e.event === 'check_run') {
    const prs: PullRequestRefPayload[] = (e.event === 'check_suite' ? p.check_suite?.pull_requests : p.check_run?.pull_requests) ?? []
    const repoId = p.repository?.id
    // only the pull requests of this repository (a fork's check suite names the base repository's pull request too)
    const own = prs.filter((pr) => repoId === undefined || pr.base?.repo?.id === undefined || pr.base.repo.id === repoId)
    return [...new Set(own.map((pr) => num(pr.number)).filter((n): n is number => n !== null))]
  }
  return []
}

/** The branch names of a `status` delivery. */
export function statusBranchesOf(payload: unknown): string[] {
  const branches = (payload as { branches?: { name?: unknown }[] } | null)?.branches
  return Array.isArray(branches) ? branches.map((b) => b?.name).filter((n): n is string => typeof n === 'string' && n.length > 0 && n.length <= 255).slice(0, 100) : []
}

export type DeliveryResult = 'applied' | 'duplicate' | 'not_connected' | 'disabled' | 'ignored'

/** The subscriber's work for one delivery (exported for tests). */
export async function handleDelivery(env: PrSyncEnv, e: GitEvent): Promise<DeliveryResult> {
  if (e.provider !== 'github') return 'ignored'
  if (e.event === 'installation' || e.event === 'installation_repositories') {
    await installationGone(env, e)
    return 'ignored'
  }
  if (!e.repositoryId) return 'ignored'
  const repositoryId = e.repositoryId
  const numbers = pullRequestNumbersOf(e)
  if (e.event !== 'status' && numbers.length === 0) return 'ignored'
  const receivedAt = Date.now()
  const result = await env.db.withOrg(
    e.orgId,
    async (tx): Promise<DeliveryResult> => {
      const seen = await tx.named('specs.pr_sync.delivery_insert')<{ deliveryId: string }>`
        insert into spec_github_deliveries (delivery_id, org_id, repository_id, event, action, received_at)
        values (${e.deliveryId.slice(0, 100)}, ${tx.orgId}, ${repositoryId}, ${e.event.slice(0, 40)}, ${e.action && /^[a-z_]{1,40}$/.test(e.action) ? e.action : null}, ${new Date(receivedAt)})
        on conflict (delivery_id) do nothing
        returning delivery_id as "deliveryId"`
      if (seen.length === 0) return 'duplicate'
      if (!env.enabled(e.orgId)) return 'disabled'
      if ((await connectedProjects(tx, repositoryId)).length === 0) return 'not_connected'
      const prs = e.event === 'status' ? await openLinksOnBranches(tx, repositoryId, statusBranchesOf(e.payload)) : numbers
      for (const number of prs) await enqueueRead(env, tx, { repositoryId, number, receivedAt, trigger: 'webhook', deliveryId: e.deliveryId })
      return 'applied'
    },
    { name: 'specs.pr_sync.delivery' },
  )
  env.metrics?.deliveries.inc({ result })
  if (result === 'disabled') env.logger.info('A GitHub delivery was recorded and not applied: specs.pr_sync is off', { event: 'specs.pr_sync.disabled', org_id: e.orgId, repository_id: repositoryId, delivery_id: e.deliveryId })
  return result
}

/** The pull request numbers of the open (or unread) links whose head branch is one of `branches`. */
async function openLinksOnBranches(tx: OrgTx, repositoryId: string, branches: readonly string[]): Promise<number[]> {
  if (branches.length === 0) return []
  const rows = await tx.named('specs.pr_sync.links_on_branches')<{ number: number }>`
    select distinct (l.ref->>'number')::int as number
    from work_item_links l join repositories r on r.org_id = l.org_id and r.id = ${repositoryId} and lower(r.full_name) = lower(l.ref->>'repo')
    where l.org_id = ${tx.orgId} and l.kind = 'pull_request' and l.unlinked_at is null
      and (l.ref->>'state' is null or l.ref->>'state' in ('open', 'draft')) and l.ref->>'headRef' = any(${quotedTextArray(branches)}::text[])
    order by 1 limit ${STATUS_PULL_REQUESTS}`
  return rows.map((r) => r.number)
}

/** `installation` deleted or suspended, or repositories removed from it: their links are marked Not reachable. */
async function installationGone(env: PrSyncEnv, e: GitEvent): Promise<void> {
  const p = (e.payload ?? {}) as Record<string, any>
  const gone = (e.event === 'installation' && (e.action === 'deleted' || e.action === 'suspend')) || (e.event === 'installation_repositories' && e.action === 'removed')
  if (!gone) return
  const externalId = p.installation?.id
  if (typeof externalId !== 'number' && typeof externalId !== 'string') return
  const removedRepos: string[] = e.event === 'installation_repositories' ? (Array.isArray(p.repositories_removed) ? p.repositories_removed : []).map((r: { id?: unknown }) => String(r?.id ?? '')).filter(Boolean) : []
  const at = new Date(env.work.now()).toISOString()
  const marked = await env.db.withOrg(
    e.orgId,
    async (tx) => {
      const rows = await tx.named('specs.pr_sync.mark_installation_stale')<{ id: string }>`
        update work_item_links l set ref = l.ref || jsonb_build_object('staleSince', ${at}::text)
        from repositories r join git_installations i on i.id = r.installation_id and i.org_id = r.org_id
        where l.org_id = ${tx.orgId} and r.org_id = ${tx.orgId} and i.provider = 'github' and i.external_id = ${String(externalId)}
          and (${removedRepos.length === 0} or r.external_id = any(${quotedTextArray(removedRepos)}::text[]))
          and l.kind = 'pull_request' and l.unlinked_at is null and lower(l.ref->>'repo') = lower(r.full_name) and l.ref->>'staleSince' is null
        returning l.id`
      return rows.length
    },
    { name: 'specs.pr_sync.installation_gone' },
  )
  if (marked > 0) env.logger.info('Linked pull requests are not reachable: their installation went', { event: 'specs.pr_sync.stale', org_id: e.orgId, installation_id: String(externalId), links: marked, action: e.action })
}

// ---- reads ----

interface RepositoryRow extends SyncRepository {
  removedAt: Date | null
}

async function repositoryOf(tx: OrgTx, repositoryId: string): Promise<RepositoryRow | null> {
  const rows = await tx.named('specs.pr_sync.repository')<RepositoryRow>`
    select id, full_name as "fullName", installation_id as "installationId", removed_at as "removedAt"
    from repositories where id = ${repositoryId} and org_id = ${tx.orgId} and provider = 'github'`
  return rows[0] ?? null
}

/** Marks the active links of `repo` (pull request `number`, or all of them) Not reachable since `at`. */
async function markStale(tx: OrgTx, repo: string, number: number | null, at: string): Promise<number> {
  const rows = await tx.named('specs.pr_sync.mark_stale')<{ id: string }>`
    update work_item_links set ref = ref || jsonb_build_object('staleSince', ${at}::text)
    where org_id = ${tx.orgId} and kind = 'pull_request' and unlinked_at is null and lower(ref->>'repo') = lower(${repo})
      and (${number === null} or ref->>'number' = ${String(number ?? 0)}) and ref->>'staleSince' is null
    returning id`
  return rows.length
}

async function installationTokenFor(env: PrSyncEnv, orgId: string, repo: RepositoryRow, permissionSet: 'spec_pr_sync' | 'spec_pr_sync_comment'): Promise<string | null> {
  if (!env.github.tokens) return null
  const t = await env.github.tokens.installationToken({ orgId, installationId: repo.installationId, repositoryIds: [repo.id], permissionSet, purpose: 'platform' })
  return t.token
}

/** GraphQL reads, counted by outcome; a rate limit becomes a retry at its reset time. */
async function counted<T>(env: PrSyncEnv, read: () => Promise<T>, found: (value: T) => boolean): Promise<T> {
  try {
    const value = await read()
    env.metrics?.graphqlCalls.inc({ status: found(value) ? 'ok' : 'not_found' })
    return value
  } catch (err) {
    if (err instanceof GitHubRateLimitError) {
      env.metrics?.graphqlCalls.inc({ status: 'rate_limited' })
      throw new RetryJobAt(new Date(err.resetAt), 'GitHub rate limit')
    }
    env.metrics?.graphqlCalls.inc({ status: 'error' })
    throw err
  }
}

/** Reads one pull request and applies it (the read job's work; exported for tests). */
export async function readAndApply(env: PrSyncEnv, orgId: string, input: { repositoryId: string; number: number; trigger: ReadTrigger; receivedAt?: number; attempt?: number }): Promise<ApplyResult | null> {
  if (!env.enabled(orgId)) return null
  const repo = await env.db.withOrg(orgId, (tx) => repositoryOf(tx, input.repositoryId), { name: 'specs.pr_sync.repository' })
  if (!repo) return null
  const at = new Date(env.work.now())
  if (repo.removedAt) {
    await env.db.withOrg(orgId, (tx) => markStale(tx, repo.fullName, input.number, at.toISOString()), { name: 'specs.pr_sync.stale' })
    return null
  }
  let token: string | null
  try {
    token = await installationTokenFor(env, orgId, repo, 'spec_pr_sync')
  } catch (err) {
    if (err instanceof GitHubInstallationUnavailableError) {
      const n = await env.db.withOrg(orgId, (tx) => markStale(tx, repo.fullName, null, at.toISOString()), { name: 'specs.pr_sync.stale' })
      env.logger.info('Linked pull requests are not reachable: the installation is suspended or removed', { event: 'specs.pr_sync.stale', org_id: orgId, installation_id: repo.installationId, reason: err.reason, links: n })
      return null
    }
    if (err instanceof GitHubRateLimitError) throw new RetryJobAt(new Date(err.resetAt), 'GitHub rate limit')
    throw err
  }
  if (!token) return null
  let node: PullRequestNode | null
  try {
    node = await counted(env, () => readPullRequest(env.github.client, token, repo.fullName, input.number), (v) => v !== null)
  } catch (err) {
    if (!(err instanceof RetryJobAt)) {
      env.logger.warn('A pull request could not be read from GitHub', {
        event: 'specs.pr_sync.read_failed',
        org_id: orgId,
        repository_id: repo.id,
        pr_number: input.number,
        github_status: (err as { status?: unknown }).status ?? null,
        attempt: input.attempt ?? 1,
        retryable: isGitHubUnavailable(err),
      })
    }
    throw err
  }
  const result = await env.db.withOrg(orgId, (tx) => applyPullRequest(tx, env.work, repo, input.number, node, { rules: true, at }), { name: 'specs.pr_sync.apply' })
  await afterApply(env, orgId, repo, input.number, result, input)
  return result
}

async function afterApply(env: PrSyncEnv, orgId: string, repo: SyncRepository, number: number, result: ApplyResult, input: { trigger: ReadTrigger | 'backfill'; receivedAt?: number }): Promise<void> {
  if (result.result !== 'applied') return
  if (input.receivedAt !== undefined && input.trigger === 'webhook') env.metrics?.latency.observe(undefined, Math.max(0, Date.now() - input.receivedAt) / 1000)
  const corrections = result.linked.length + result.moved.length
  if (input.trigger === 'reconcile' && corrections > 0) env.metrics?.corrections.inc({}, corrections)
  if (result.linked.length > 0 || result.moved.length > 0) {
    env.logger.info('A pull request was applied to its work items', {
      event: 'specs.pr_sync.applied',
      org_id: orgId,
      repository_id: repo.id,
      pr_number: number,
      item_keys: [...new Set([...result.linked, ...result.moved.map((m) => m.key)])].slice(0, 20),
      status_changes: result.moved.map((m) => `${m.key}:${m.from}>${m.to}`).slice(0, 20),
      trigger: input.trigger,
    })
  }
  if (result.projects.some((p) => p.settings.commentOnPr)) {
    await env.db.withOrg(orgId, (tx) => enqueueComment(env, tx, repo.id, number, result.overLimit), { name: 'specs.pr_sync.comment_enqueue' })
  }
}

// ---- the PR comment ----

async function enqueueComment(env: PrSyncEnv, tx: OrgTx, repositoryId: string, number: number, overLimit: readonly string[]): Promise<void> {
  const size = debounceOf(env)
  const w = Math.floor(Date.now() / size)
  await queueOf(env).enqueue(
    // one per pull request per window, run once the window is over (several link changes give one edit)
    { kind: COMMENT_JOB, payload: { repositoryId, number, overLimit: overLimit.slice(0, 50) }, runAt: new Date((w + 1) * size), dedupeKey: `specs-pr-comment:${repositoryId}:${number}:${w}`, maxAttempts: READ_MAX_ATTEMPTS },
    tx,
  )
}

/** Writes the PR comment of pull request `number` (the comment job's work; exported for tests). */
export async function refreshComment(env: PrSyncEnv, orgId: string, input: { repositoryId: string; number: number; overLimit?: readonly string[] }): Promise<'created' | 'edited' | 'unchanged' | 'skipped'> {
  if (!env.enabled(orgId)) return 'skipped'
  const read = await env.db.withOrg(
    orgId,
    async (tx) => {
      const repo = await repositoryOf(tx, input.repositoryId)
      if (!repo || repo.removedAt) return null
      const projects = (await connectedProjects(tx, repo.id)).filter((p) => p.settings.commentOnPr)
      if (projects.length === 0) return null
      const items = await tx.named('specs.pr_sync.comment_items')<{ key: string; projectKey: string; title: string; orgSlug: string }>`
        select p.key || '-' || w.number as key, p.key as "projectKey", w.title, o.slug as "orgSlug"
        from work_item_links l
        join work_items w on w.id = l.item_id and w.org_id = l.org_id
        join spec_projects p on p.id = w.project_id and p.org_id = w.org_id
        join organizations o on o.id = l.org_id
        where l.org_id = ${tx.orgId} and l.kind = 'pull_request' and l.unlinked_at is null
          and lower(l.ref->>'repo') = lower(${repo.fullName}) and l.ref->>'number' = ${String(input.number)}
          and l.project_id = any(${uuidArray(projects.map((p) => p.projectId))}::uuid[])
        order by p.key, w.number`
      return { repo, items }
    },
    { name: 'specs.pr_sync.comment_read' },
  )
  if (!read) return 'skipped'
  const base = env.publicUrl.replace(/\/+$/, '')
  const items: CommentItem[] = read.items.map((i) => ({ key: i.key, title: i.title, url: `${base}/o/${encodeURIComponent(i.orgSlug)}/specs/${encodeURIComponent(i.projectKey)}/items/${encodeURIComponent(i.key)}` }))
  let token: string | null
  try {
    token = await installationTokenFor(env, orgId, read.repo, 'spec_pr_sync_comment')
  } catch (err) {
    if (err instanceof GitHubTokenRefusedError || err instanceof GitHubInstallationUnavailableError) {
      env.logger.info('The pull request comment was not written: the App has no pull requests write here', { event: 'specs.pr_sync.comment_skipped', org_id: orgId, repository_id: read.repo.id, pr_number: input.number, reason: err.reason })
      return 'skipped'
    }
    throw err
  }
  if (!token) return 'skipped'
  const botLogin = await env.github.botLogin()
  const body = commentBody(items, input.overLimit ?? [])
  // one writer per pull request at a time, so two jobs never both find no comment and add one each
  return env.db.withOrg(
    orgId,
    async (tx) => {
      await tx.named('specs.pr_sync.comment_lock')`select pg_advisory_xact_lock(hashtextextended(${`specs.pr-comment:${read.repo.id}:${input.number}`}, 0))`
      try {
        return await writeMarkerComment(env.github.client, token, read.repo.fullName, input.number, body, botLogin, items.length > 0)
      } catch (err) {
        // a number that somebody linked by hand and mistyped, or a repository that is gone: nothing to try again; the next read says when it is there
        if (!(err instanceof GitHubNotFoundError)) throw err
        env.logger.info('The pull request comment was not written: GitHub does not show the pull request', { event: 'specs.pr_sync.comment_skipped', org_id: orgId, repository_id: read.repo.id, pr_number: input.number, reason: 'not_found' })
        return 'skipped'
      }
    },
    { name: 'specs.pr_sync.comment_write', silentMs: COMMENT_SILENCE_MS },
  )
}

// ---- reconciliation, backfill, retention ----

/** Enqueues a read of every pull request the reconciliation covers (the scheduled job's work; exported for tests). */
export async function reconcile(env: PrSyncEnv): Promise<number> {
  const now = env.work.now()
  const since = new Date(now - RECONCILE_UPDATED_DAYS * DAY_MS).toISOString()
  const rows = await env.db.system(
    'specs.pr_sync.reconcile',
    (tx) => tx.named('specs.pr_sync.reconcile_list')<{ orgId: string; repositoryId: string; number: number }>`
      select distinct l.org_id as "orgId", r.id as "repositoryId", (l.ref->>'number')::int as number
      from work_item_links l
      join spec_project_repositories c on c.org_id = l.org_id and c.project_id = l.project_id
      join repositories r on r.org_id = c.org_id and r.id = c.git_repository_id and lower(r.full_name) = lower(l.ref->>'repo')
      join spec_projects p on p.id = l.project_id and p.org_id = l.org_id
      where l.kind = 'pull_request' and l.unlinked_at is null and r.removed_at is null and r.provider = 'github' and p.archived_at is null
        and (l.ref->>'state' is null or l.ref->>'state' in ('open', 'draft'))
        and (l.ref->>'updatedAt' is null or l.ref->>'updatedAt' >= ${since})
      order by 1, 2, 3`,
    { name: 'specs.pr_sync.reconcile' },
  )
  let queued = 0
  const byOrg = new Map<string, typeof rows>()
  for (const r of rows) byOrg.set(r.orgId, [...(byOrg.get(r.orgId) ?? []), r])
  for (const [orgId, list] of byOrg) {
    if (!env.enabled(orgId)) continue
    await env.db.withOrg(
      orgId,
      async (tx) => {
        for (const r of list) {
          await enqueueRead(env, tx, { repositoryId: r.repositoryId, number: r.number, receivedAt: Date.now(), trigger: 'reconcile' })
          queued += 1
        }
      },
      { name: 'specs.pr_sync.reconcile_enqueue' },
    )
  }
  env.logger.info('The pull request reconciliation queued its reads', { event: 'specs.pr_sync.reconcile', pull_requests: queued })
  return queued
}

export interface BackfillResult {
  open: number
  merged: number
  linked: number
  moved: number
}

/** Reads the repository's open and recently merged pull requests and applies them (the backfill job's work). */
export async function backfill(env: PrSyncEnv, orgId: string, input: { repositoryId: string }): Promise<BackfillResult | null> {
  if (!env.enabled(orgId)) return null
  const repo = await env.db.withOrg(orgId, (tx) => repositoryOf(tx, input.repositoryId), { name: 'specs.pr_sync.repository' })
  if (!repo || repo.removedAt) return null
  let token: string | null
  try {
    token = await installationTokenFor(env, orgId, repo, 'spec_pr_sync')
  } catch (err) {
    if (err instanceof GitHubInstallationUnavailableError) return null
    if (err instanceof GitHubRateLimitError) throw new RetryJobAt(new Date(err.resetAt), 'GitHub rate limit')
    throw err
  }
  if (!token) return null
  const now = env.work.now()
  const cutoff = new Date(now - BACKFILL_MERGED_DAYS * DAY_MS).toISOString()
  const open = (await counted(env, () => listPullRequests(env.github.client, token, repo.fullName, { states: ['OPEN'], max: BACKFILL_OPEN_PULL_REQUESTS }), (v) => v !== null)) ?? []
  // most recently updated first: the first one updated before the cutoff ends the list
  const merged = ((await counted(env, () => listPullRequests(env.github.client, token, repo.fullName, { states: ['MERGED'], max: BACKFILL_OPEN_PULL_REQUESTS, keep: (n) => n.updatedAt >= cutoff }), (v) => v !== null)) ?? []).filter((n) => (n.mergedAt ?? '') >= cutoff)
  const out: BackfillResult = { open: open.length, merged: merged.length, linked: 0, moved: 0 }
  for (const [nodes, rules] of [[open, true], [merged, false]] as const) {
    for (const node of nodes) {
      const at = new Date(env.work.now())
      const result = await env.db.withOrg(orgId, (tx) => applyPullRequest(tx, env.work, repo, node.number, node, { rules, at }), { name: 'specs.pr_sync.apply' })
      out.linked += result.linked.length
      out.moved += result.moved.length
      await afterApply(env, orgId, repo, node.number, result, { trigger: 'backfill' })
    }
  }
  await env.db.withOrg(orgId, (tx) => tx.named('specs.pr_sync.backfilled')`update spec_project_repositories set pr_backfilled_at = ${new Date(now)} where org_id = ${tx.orgId} and git_repository_id = ${repo.id}`, { name: 'specs.pr_sync.backfilled' })
  env.logger.info('A repository\'s pull requests were read', { event: 'specs.pr_sync.backfilled', org_id: orgId, repository_id: repo.id, ...out })
  return out
}

/** Deletes delivery rows older than 7 days, across organisations. */
export async function deleteOldDeliveries(env: Pick<PrSyncEnv, 'db' | 'work'>): Promise<number> {
  const before = new Date(env.work.now() - DELIVERIES_KEPT_DAYS * DAY_MS)
  const rows = await env.db.system('retention.sweep', (tx) => tx.named('specs.pr_sync.deliveries_cleanup')`delete from spec_github_deliveries where received_at < ${before} returning delivery_id`, { name: 'specs.pr_sync.deliveries_cleanup' })
  return rows.length
}

// ---- wiring ----

let active: PrSyncEnv | null = null

const need = (env: PrSyncEnv | null, kind: string): PrSyncEnv => {
  if (!env) throw new Error(`${kind}: the pull request sync is not started in this process (startPrSync)`)
  return env
}

const text = (v: unknown) => (typeof v === 'string' && v.length > 0 ? v : null)
const positive = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : null)

function payloadOf(payload: Record<string, unknown>, ctx: JobContext): { orgId: string; repositoryId: string; number: number } {
  const repositoryId = text(payload.repositoryId)
  const number = positive(payload.number)
  if (!ctx.orgId || !repositoryId || !number) throw new Error(`${ctx.kind} needs the job's organisation, payload.repositoryId and payload.number`)
  return { orgId: ctx.orgId, repositoryId, number }
}

/** The job kinds (worker role). Their handlers use the env `startPrSync` set. */
export function registerPrSyncJobs(registry: JobRegistry): void {
  if (registry.has(READ_JOB)) return
  registry.register(READ_JOB, {
    samplePayload: { repositoryId: '01a2273d-97a2-7000-9e62-0000000000d1', number: 12, receivedAt: 1_780_000_000_000, trigger: 'webhook', deliveryId: '72d3162e-cc78-11e3-81ab-4c9367dc0958' },
    maxAttempts: READ_MAX_ATTEMPTS,
    async handler(payload, ctx) {
      const { orgId, repositoryId, number } = payloadOf(payload, ctx)
      const trigger = payload.trigger === 'reconcile' || payload.trigger === 'linked' ? payload.trigger : 'webhook'
      await readAndApply(need(active, READ_JOB), orgId, { repositoryId, number, trigger, ...(typeof payload.receivedAt === 'number' ? { receivedAt: payload.receivedAt } : {}), attempt: ctx.attempt })
    },
  })
  registry.register(COMMENT_JOB, {
    samplePayload: { repositoryId: '01a2273d-97a2-7000-9e62-0000000000d1', number: 12, overLimit: [] },
    maxAttempts: READ_MAX_ATTEMPTS,
    async handler(payload, ctx) {
      const { orgId, repositoryId, number } = payloadOf(payload, ctx)
      const overLimit = Array.isArray(payload.overLimit) ? payload.overLimit.filter((k): k is string => typeof k === 'string') : []
      await refreshComment(need(active, COMMENT_JOB), orgId, { repositoryId, number, overLimit })
    },
  })
  registry.register(BACKFILL_JOB, {
    samplePayload: { repositoryId: '01a2273d-97a2-7000-9e62-0000000000d1' },
    maxAttempts: READ_MAX_ATTEMPTS,
    async handler(payload, ctx) {
      const repositoryId = text(payload.repositoryId)
      if (!ctx.orgId || !repositoryId) throw new Error(`${BACKFILL_JOB} needs the job's organisation and payload.repositoryId`)
      await backfill(need(active, BACKFILL_JOB), ctx.orgId, { repositoryId })
    },
  })
  registry.register(RECONCILE_JOB, {
    samplePayload: {},
    schedule: { everySeconds: RECONCILE_EVERY_SECONDS },
    maxAttempts: 3,
    async handler() {
      await reconcile(need(active, RECONCILE_JOB))
    },
  })
  registry.register(CLEANUP_JOB, {
    samplePayload: {},
    schedule: { everySeconds: 86_400 },
    maxAttempts: 3,
    async handler() {
      await deleteOldDeliveries(need(active, CLEANUP_JOB))
    },
  })
}

/** `specs.work_item.linked` of a link made on the item: read that pull request, which fills the link. */
async function onLinked(env: PrSyncEnv, entry: SpecsActivityEntry): Promise<void> {
  if (entry.data.linkKind !== 'pull_request' || entry.data.origin === 'mention' || !env.enabled(entry.orgId)) return
  const linkId = text(entry.data.linkId)
  if (!linkId) return
  await env.db.withOrg(
    entry.orgId,
    async (tx) => {
      const rows = await tx.named('specs.pr_sync.linked_pr')<{ repositoryId: string; number: number }>`
        select r.id as "repositoryId", (l.ref->>'number')::int as number
        from work_item_links l
        join spec_project_repositories c on c.org_id = l.org_id and c.project_id = l.project_id
        join repositories r on r.org_id = c.org_id and r.id = c.git_repository_id and lower(r.full_name) = lower(l.ref->>'repo')
        where l.org_id = ${tx.orgId} and l.id = ${linkId} and l.kind = 'pull_request' and l.unlinked_at is null and r.removed_at is null`
      const row = rows[0]
      if (row) await enqueueRead(env, tx, { repositoryId: row.repositoryId, number: row.number, receivedAt: Date.now(), trigger: 'linked' })
    },
    { name: 'specs.pr_sync.on_linked' },
  )
}

/** `specs.work_item.unlinked` of a pull request: the PR comment is written again. */
async function onUnlinked(env: PrSyncEnv, entry: SpecsActivityEntry): Promise<void> {
  if (entry.data.linkKind !== 'pull_request' || !env.enabled(entry.orgId)) return
  const linkId = text(entry.data.linkId)
  if (!linkId) return
  await env.db.withOrg(
    entry.orgId,
    async (tx) => {
      const rows = await tx.named('specs.pr_sync.unlinked_pr')<{ repositoryId: string; number: number; settings: unknown }>`
        select r.id as "repositoryId", (l.ref->>'number')::int as number, p.settings
        from work_item_links l
        join spec_projects p on p.id = l.project_id and p.org_id = l.org_id
        join spec_project_repositories c on c.org_id = l.org_id and c.project_id = l.project_id
        join repositories r on r.org_id = c.org_id and r.id = c.git_repository_id and lower(r.full_name) = lower(l.ref->>'repo')
        where l.org_id = ${tx.orgId} and l.id = ${linkId} and l.kind = 'pull_request' and r.removed_at is null`
      const row = rows[0]
      if (row && (row.settings as { prSync?: { commentOnPr?: unknown } } | null)?.prSync?.commentOnPr === true) await enqueueComment(env, tx, row.repositoryId, row.number, [])
    },
    { name: 'specs.pr_sync.on_unlinked' },
  )
}

/** `specs.repository.connected`: the backfill of that repository. */
async function onConnected(env: PrSyncEnv, entry: SpecsActivityEntry): Promise<void> {
  const repositoryId = text(entry.data.git_repository_id)
  if (!repositoryId || !env.enabled(entry.orgId)) return
  await env.db.withOrg(entry.orgId, (tx) => enqueueBackfill(env, tx, repositoryId), { name: 'specs.pr_sync.on_connected' })
}

/** The backfill job of a repository (the connection's subscriber and the re-scan route). */
export async function enqueueBackfill(env: Pick<PrSyncEnv, 'db' | 'queue'>, tx: OrgTx, repositoryId: string): Promise<void> {
  await (env.queue ?? createJobQueue(env.db)).enqueue({ kind: BACKFILL_JOB, payload: { repositoryId }, dedupeKey: `specs-pr-backfill:${repositoryId}:${Bun.randomUUIDv7()}`, maxAttempts: READ_MAX_ATTEMPTS }, tx)
}

/**
 * Starts the sync in this process: the activity subscribers (API and worker roles, since a change in either enqueues
 * their jobs) and, with `bus` (worker role, where PLT-05's `github.webhook` job runs), the Git event subscriber. Returns
 * the function that stops it (tests; shutdown).
 */
export function startPrSync(env: PrSyncEnv, bus: GitEventBus | null): () => void {
  active = env
  const offBus = bus
    ? bus.subscribe(PR_SYNC_SUBSCRIBER, { provider: 'github', events: PR_SYNC_EVENTS }, async (e) => {
        await handleDelivery(env, e)
      })
    : () => {}
  const offLinked = onSpecsActivity('pr-sync.link', ['specs.work_item.linked'], (entry) => onLinked(env, entry))
  const offUnlinked = onSpecsActivity('pr-sync.unlink', ['specs.work_item.unlinked'], (entry) => onUnlinked(env, entry))
  const offConnected = onSpecsActivity('pr-sync.backfill', ['specs.repository.connected'], (entry) => onConnected(env, entry))
  return () => {
    offBus()
    offLinked()
    offUnlinked()
    offConnected()
    if (active === env) active = null
  }
}
