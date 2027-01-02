/**
 * Pull requests that follow work items (SPC-12): the Git event subscriber, the jobs and the activity subscribers. GitHub's are read
 * with the App; the merge requests of GitLab and the pull requests of Azure DevOps and Bitbucket with their connection
 * (`repo-sync/hosts.ts` `pullRequestsHost`). Everything after the read is the same for all of them (`apply.ts`).
 *
 * - **Deliveries** (`specs.pr-sync`, a subscriber of PLT-05's Git event bus, worker role): `pull_request`,
 *   `pull_request_review`, `check_suite`, `check_run` and `status`. A delivery id already in `spec_github_deliveries`
 *   is skipped; otherwise it is recorded there and, in the same transaction, one `specs.pr_sync.read` job per pull
 *   request it concerns is enqueued for the end of the 5-second window it arrived in (dedupe key
 *   `specs-pr:<repositoryId>:<number>:<window>`), so a burst of check events gives one read. `status` deliveries
 *   name branches, so their pull requests are the open links on those head branches. With OPS-16's `specs.pr_sync`
 *   off, the delivery is recorded and nothing else happens; the next reconciliation applies what GitHub shows then.
 *   `installation` (`deleted`, `suspend`) and `installation_repositories` (`removed`) mark the links of the
 *   repositories concerned "Not reachable"; nothing reads them until PLT-05 reports the installation back. Of the other hosts, every
 *   event of a pull request (new, changed, merged, closed, approved) is a read of it.
 * - **Reads** (`specs.pr_sync.read`): the pull request through GraphQL with an installation token of the
 *   `spec_pr_sync` set, then `applyPullRequest`. A timeout or 5xx retries (4 attempts, PLT-02's backoff), then the
 *   job is dead and the reconciliation picks the pull request up; a rate limit waits for its reset; an installation
 *   PLT-05 marked suspended or removed marks the links stale without calling GitHub. So does a connection of another host
 *   whose token is refused, expired or may not read pull requests. There, the checks and the review are asked for only when the
 *   pull request is linked or names a key of a connected project.
 * - **Checks of the other hosts**: they send no event when a build ends. An open pull request whose builds run is read again
 *   after 1 minute, then after longer and longer waits (`CHECKS_AGAIN_MINUTES`), until they are over.
 * - **Reconciliation** (`specs.pr_sync.reconcile`, every 6 hours): a read of every linked pull request that is open, a
 *   draft or never read, updated in the last 30 days, on a repository still connected.
 * - **Looks** (`specs.pr_sync.look`, queued every hour by `specs.pr_sync.look_sweep`): a repository of another host that no webhook
 *   told of in the last day, in a project that somebody used in the last 14 days. One look lists the open pull requests and those
 *   merged in the last 26 hours, and queues a read of those that name an item they are not linked to and of the linked ones that are
 *   open. A repository whose backfill never ran gets that instead.
 * - **Backfill** (`specs.pr_sync.backfill`): after a repository is connected (`specs.repository.connected`) and on a
 *   re-scan, the 500 most recently updated open pull requests and those merged in the last 30 days; the status rules
 *   run for open ones, and for a merged one only on links that knew it as open or a draft (its webhook never came) or never read it. Of the other
 *   hosts it lists them, and queues a read of each that names an item or is linked.
 * - **The PR comment** (`specs.pr_sync.comment`): after a read, and after a person unlinks a pull request, when a
 *   project linked to it has `commentOnPr` on.
 * - **Links made on the item** (`specs.work_item.linked` of origin `manual`, `mcp` or `thread`): a read of that pull
 *   request, which fills the link.
 * - **A repository with another name** (`git.repositories.renamed`, renamed.ts): the links get the name, and the open pull requests are read.
 * - **A repository that can be read again** (the App is no longer suspended, `git.repositories.read_again`): the pull requests that were Not
 *   reachable are read, also the merged and closed ones, which nobody will change any more.
 */
import { createJobQueue, type Db, type JobQueue, type OrgTx } from '@nexgile/db'
import type { PullRequestHost } from '@nexgile/platform-client'
import type { AppDeps } from '../../http/deps.ts'
import { createSpecsNotifier } from '../../notifications/producers.ts'
import type { Counter, Histogram } from '../../observability/metrics.ts'
import type { Logger } from '../../observability/logger.ts'
import { RetryJobAt, type JobContext, type JobRegistry } from '../../jobs/registry.ts'
import type { GitEvent, GitEventBus } from '../../modules/git/event-bus.ts'
import { GitHubNotFoundError, GitHubRateLimitError, isGitHubUnavailable, type GitHubClient } from '../../modules/git/github/client.ts'
import { GitHubInstallationUnavailableError, GitHubTokenRefusedError, type InstallationTokenService } from '../../modules/git/github/tokens.ts'
import { HOST_PULL_REQUEST_EVENTS, hostPullRequestOf } from '../../modules/git/host-pull-requests.ts'
import { onSpecsActivity, type SpecsActivityEntry } from '../activity.ts'
import { readOnlyRow } from '../authz.ts'
import type { FollowedRequest, ListedRequest } from '../repo-sync/followed-request.ts'
import { writeHostComment } from '../repo-sync/host-comments.ts'
import { HOST_NAMES, HostAccessError, isConnectedHost, type ConnectedHost } from '../repo-sync/host-error-types.ts'
import { hostFailureOf } from '../repo-sync/host-errors.ts'
import { hostOn, pullRequestsHost, type PullRequestsHost } from '../repo-sync/hosts.ts'
import type { WorkItemsContext } from '../work-items/service.ts'
import { uuidArray } from '../work-items/rules.ts'
import { ofToday } from '../past-work/today.ts'
import { applyPullRequest, connectedProjects, isOpen, mentionedItems, quotedTextArray, type ApplyResult, type ConnectedProject, type SyncRepository } from './apply.ts'
import { commentBody, COMMENT_SILENCE_MS, MARKER, writeMarkerComment, type CommentItem } from './comment.ts'
import { mentionedKeys, requestsTakenBack } from './mentions.ts'
import { followedOfNode, listPullRequests, readPullRequest, type PullRequestNode } from './queries.ts'
import { registerRenamed } from './renamed.ts'

export const PR_SYNC_SUBSCRIBER = 'specs.pr-sync'
export const READ_JOB = 'specs.pr_sync.read'
export const RECONCILE_JOB = 'specs.pr_sync.reconcile'
export const BACKFILL_JOB = 'specs.pr_sync.backfill'
export const COMMENT_JOB = 'specs.pr_sync.comment'
export const LOOK_JOB = 'specs.pr_sync.look'
export const LOOK_SWEEP_JOB = 'specs.pr_sync.look_sweep'
export const CLEANUP_JOB = 'specs.pr_sync.deliveries_cleanup'

/** The events of GitHub the subscriber reads. */
export const PR_SYNC_EVENTS = ['pull_request', 'pull_request_review', 'check_suite', 'check_run', 'status', 'installation', 'installation_repositories'] as const
const GITLAB_EVENT = 'Merge Request Hook'
/** The `pull_request` actions that can change what a link shows. */
export const PULL_REQUEST_ACTIONS: ReadonlySet<string> = new Set(['opened', 'edited', 'reopened', 'closed', 'synchronize', 'ready_for_review', 'converted_to_draft'])

/** One read per pull request per window. */
export const READ_DEBOUNCE_MS = 5_000
/** The first try and three retries (PLT-02's backoff: 20 s, 40 s, 80 s). */
export const READ_MAX_ATTEMPTS = 4
export const RECONCILE_EVERY_SECONDS = 21_600
export const RECONCILE_UPDATED_DAYS = 30
/** The reconciliation tries a link that is Not reachable for so long, whatever the state of its pull request is. */
export const UNREACHABLE_DAYS = 90
/** The pull requests that are read at once when a repository can be read again; the reconciliation has the others. */
const UNREACHABLE_READS = 500
export const BACKFILL_OPEN_PULL_REQUESTS = 500
export const BACKFILL_MERGED_DAYS = 30
export const DELIVERIES_KEPT_DAYS = 7
/** Pull requests one `status` delivery can name through its branches. */
export const STATUS_PULL_REQUESTS = 20
/** Minutes until an open pull request of GitLab, Azure DevOps or Bitbucket is read again while its builds run. */
export const CHECKS_AGAIN_MINUTES = [1, 3, 5, 10, 20, 40, 60, 60] as const
/** How many of those also follow a read that found no build: one starts a moment after the push. */
const NO_CHECKS_AGAIN = 2
export const LOOK_EVERY_SECONDS = 3_600
/** A look finds what was merged since; more than a day, so that one that failed is made up for. */
export const LOOK_MERGED_HOURS = 26
/** A repository whose pull requests a webhook told of in this time is not looked at. */
export const LOOK_HEARD_HOURS = 24
/** A project nobody used for this long is not looked at. */
export const LOOK_USED_DAYS = 14
/** Open and merged pull requests one look lists, each, and the reads that it queues. */
export const LOOK_LISTED = 200
export const LOOK_READS = 50

const DAY_MS = 86_400_000

export interface PrSyncMetrics {
  /** `specs_pr_sync_deliveries_total{result}`: `applied`, `duplicate`, `not_connected`, `disabled`. */
  deliveries: Pick<Counter, 'inc'>
  /** `specs_pr_sync_latency_seconds`: the delivery received to its items updated. */
  latency: Pick<Histogram, 'observe'>
  /** `specs_pr_sync_graphql_calls_total{status}`: `ok`, `not_found`, `rate_limited`, `error`. */
  graphqlCalls: Pick<Counter, 'inc'>
  /** `specs_pr_sync_host_reads_total{provider,status}`, the reads of GitLab, Azure DevOps and Bitbucket: `ok`, `not_found`, `rate_limited`, `refused`, `error`. */
  hostReads?: Pick<Counter, 'inc'>
  /** `specs_pr_sync_reconcile_corrections_total`: links and statuses a reconciliation read fixed. */
  corrections: Pick<Counter, 'inc'>
}

export interface PrSyncEnv {
  db: Db
  work: WorkItemsContext
  logger: Pick<Logger, 'info' | 'warn'>
  /** OPS-16's `specs.pr_sync` for the organisation, and the switch of the repository's host. */
  enabled(orgId: string, provider: PullRequestHost): boolean
  github: {
    client: GitHubClient
    /** Null when the App is not configured: nothing is read. */
    tokens: Pick<InstallationTokenService, 'installationToken'> | null
    /** The App's bot login (the author of the PR comment), or null when it cannot be told. */
    botLogin(): Promise<string | null>
  }
  /** The pull requests of a repository of GitLab, Azure DevOps or Bitbucket, through its connection. Without it, those are not read. */
  host?: (orgId: string, repo: SyncRepository & { provider: ConnectedHost }) => PullRequestsHost
  /** The web app's address, for item links in the PR comment. */
  publicUrl: string
  metrics?: PrSyncMetrics
  /** The queue jobs go to (createJobQueue(db) by default). */
  queue?: JobQueue
  /** The debounce window (`READ_DEBOUNCE_MS`; tests shorten it). Windows follow the wall clock, as the jobs' `run_at` does. */
  debounceMs?: number
}

/** The env of this process (worker role): OPS-16's `specs.pr_sync`, PLT-05's client, tokens and bot, the connections, SPC-12's metrics. */
export function prSyncEnv(deps: AppDeps): PrSyncEnv {
  const m = deps.metrics
  const isHostOn = hostOn(deps)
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
    enabled: (orgId, provider) => deps.flags.isEnabled('specs.pr_sync', { orgId }) && isHostOn(orgId, provider),
    host: pullRequestsHost(deps),
    github: {
      client: deps.git.client,
      tokens: deps.git.tokens,
      botLogin: async () => deps.git.botLogin,
    },
    publicUrl: deps.config.publicUrl,
    metrics: { deliveries: m.specsPrSyncDeliveries, latency: m.specsPrSyncLatency, graphqlCalls: m.specsPrSyncGraphqlCalls, hostReads: m.specsPrSyncHostReads, corrections: m.specsPrSyncCorrections },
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

/**
 * `checks`: its builds ran at the last read. `backfill` and `look`: a list of the repository named it. `again`: its repository has another name, or
 * can be read again. What such a read finds changed is no lost delivery, as what the reconciliation finds is.
 */
export const READ_TRIGGERS = ['webhook', 'reconcile', 'linked', 'checks', 'backfill', 'look', 'again'] as const
export type ReadTrigger = (typeof READ_TRIGGERS)[number]

/** The next read of a pull request whose builds run, `step` waits after the read that found it so; at most one of each step in the time that the step waits. */
async function enqueueChecksRead(env: PrSyncEnv, tx: OrgTx, input: { repositoryId: string; number: number; step: number }): Promise<void> {
  const wait = CHECKS_AGAIN_MINUTES[input.step]! * 60_000
  const now = Date.now()
  await queueOf(env).enqueue(
    {
      kind: READ_JOB,
      payload: { repositoryId: input.repositoryId, number: input.number, receivedAt: now, trigger: 'checks', step: input.step + 1 },
      runAt: new Date(now + wait),
      dedupeKey: `specs-pr-checks:${input.repositoryId}:${input.number}:${input.step + 1}:${Math.floor((now + wait) / wait)}`,
      maxAttempts: READ_MAX_ATTEMPTS,
    },
    tx,
  )
}

// ---- deliveries ----

interface PullRequestRefPayload {
  number?: unknown
  base?: { repo?: { id?: unknown } }
}

/** The pull request numbers a delivery names (none for `status`, which names branches). */
export function pullRequestNumbersOf(e: Pick<GitEvent, 'event' | 'action' | 'payload'> & { provider?: GitEvent['provider'] }): number[] {
  const p = (e.payload ?? {}) as Record<string, any>
  const num = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : null)
  if (e.provider && e.provider !== 'github') {
    // none of them says in words that all share what changed: the read compares
    const number = e.provider === 'gitlab' ? (e.event === GITLAB_EVENT ? num(p.object_attributes?.iid) : null) : (hostPullRequestOf({ provider: e.provider, event: e.event, payload: e.payload })?.number ?? null)
    return number === null ? [] : [number]
  }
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
  if (e.provider === 'github' && (e.event === 'installation' || e.event === 'installation_repositories')) {
    await installationGone(env, e)
    const externalId = (e.payload as { installation?: { id?: unknown } } | null)?.installation?.id
    if (e.event === 'installation' && e.action === 'unsuspend' && externalId !== undefined) await readUnreachable(env, e.orgId, { installationExternalId: String(externalId) })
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
        values (${e.deliveryId.slice(0, 100)}, ${tx.orgId}, ${repositoryId}, ${e.provider === 'github' ? e.event.slice(0, 40) : 'pull_request'}, ${e.action && /^[a-z_]{1,40}$/.test(e.action) ? e.action : null}, ${new Date(receivedAt)})
        on conflict (delivery_id) do nothing
        returning delivery_id as "deliveryId"`
      if (seen.length === 0) return 'duplicate'
      if (!env.enabled(e.orgId, e.provider)) return 'disabled'
      if ((await connectedProjects(tx, repositoryId)).length === 0) return 'not_connected'
      const prs = e.event === 'status' ? await openLinksOnBranches(tx, repositoryId, statusBranchesOf(e.payload)) : numbers
      for (const number of prs) await enqueueRead(env, tx, { repositoryId, number, receivedAt, trigger: 'webhook', deliveryId: e.deliveryId })
      return 'applied'
    },
    { name: 'specs.pr_sync.delivery' },
  )
  env.metrics?.deliveries.inc({ result })
  if (result === 'disabled') env.logger.info('A delivery was recorded and not applied: specs.pr_sync or its host is off', { event: 'specs.pr_sync.disabled', org_id: e.orgId, repository_id: repositoryId, delivery_id: e.deliveryId })
  return result
}

/** The pull request numbers of the open (or unread) links whose head branch is one of `branches`. */
async function openLinksOnBranches(tx: OrgTx, repositoryId: string, branches: readonly string[]): Promise<number[]> {
  if (branches.length === 0) return []
  const rows = await tx.named('specs.pr_sync.links_on_branches')<{ number: number }>`
    select distinct (l.ref->>'number')::int as number
    from work_item_links l join repositories r on r.org_id = l.org_id and r.id = ${repositoryId} and lower(r.full_name) = lower(l.ref->>'repo') and coalesce(l.ref->>'provider', 'github') = r.provider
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
          and l.kind = 'pull_request' and l.unlinked_at is null and lower(l.ref->>'repo') = lower(r.full_name) and coalesce(l.ref->>'provider', 'github') = 'github' and l.ref->>'staleSince' is null
        returning l.id`
      return rows.length
    },
    { name: 'specs.pr_sync.installation_gone' },
  )
  if (marked > 0) env.logger.info('Linked pull requests are not reachable: their installation went', { event: 'specs.pr_sync.stale', org_id: e.orgId, installation_id: String(externalId), links: marked, action: e.action })
}

/**
 * Queues a read of the linked pull requests that were Not reachable, of a repository or of a GitHub installation that can be read again. Without
 * it a merged one said "Not reachable" for good, and an open one until somebody changed it: GitHub does not tell of what it did not send. Returns how many.
 */
export async function readUnreachable(env: PrSyncEnv, orgId: string, of: { repositoryId?: string; installationExternalId?: string }): Promise<number> {
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const rows = await tx.named('specs.pr_sync.unreachable')<{ repositoryId: string; provider: PullRequestHost; number: number }>`
        select distinct r.id as "repositoryId", r.provider, (l.ref->>'number')::int as number
        from repositories r
        join git_installations i on i.org_id = r.org_id and i.id = r.installation_id and i.removed_at is null and i.suspended_at is null
        join work_item_links l on l.org_id = r.org_id and lower(l.ref->>'repo') = lower(r.full_name) and coalesce(l.ref->>'provider', 'github') = r.provider
        join spec_project_repositories c on c.org_id = l.org_id and c.project_id = l.project_id and c.git_repository_id = r.id
        join spec_projects p on p.org_id = l.org_id and p.id = l.project_id and p.archived_at is null and not ${readOnlyRow(tx)}
        where r.org_id = ${tx.orgId} and r.removed_at is null and l.kind = 'pull_request' and l.unlinked_at is null and l.ref->>'staleSince' is not null
          and (${of.repositoryId ?? null}::uuid is null or r.id = ${of.repositoryId ?? null}::uuid)
          and (${of.installationExternalId ?? null}::text is null or (i.provider = 'github' and i.external_id = ${of.installationExternalId ?? null}::text))
        order by number desc limit ${UNREACHABLE_READS}`
      const list = rows.filter((r) => env.enabled(orgId, r.provider))
      for (const r of list) await enqueueRead(env, tx, { repositoryId: r.repositoryId, number: r.number, receivedAt: Date.now(), trigger: 'again' })
      return list.length
    },
    { name: 'specs.pr_sync.unreachable' },
  )
}

// ---- reads ----

interface RepositoryRow extends SyncRepository {
  removedAt: Date | null
}

async function repositoryOf(tx: OrgTx, repositoryId: string): Promise<RepositoryRow | null> {
  const rows = await tx.named('specs.pr_sync.repository')<RepositoryRow>`
    select id, provider, full_name as "fullName", installation_id as "installationId", removed_at as "removedAt"
    from repositories where id = ${repositoryId} and org_id = ${tx.orgId} and provider <> 'import'`
  return rows[0] ?? null
}

/** The links to one pull request of `repo`, by the function that finds them by an index, or to all of them. */
const ofRequests = (tx: OrgTx, repo: SyncRepository, number: number | null) =>
  number === null
    ? tx.fragment`lower(ref->>'repo') = lower(${repo.fullName}) and coalesce(ref->>'provider', 'github') = ${repo.provider}`
    : tx.fragment`id in (select links_of_pull_request(${repo.fullName}, ${String(number)})) and coalesce(ref->>'provider', 'github') = ${repo.provider}`

/** Marks the active links of `repo` (pull request `number`, or all of them) Not reachable since `at`. */
async function markStale(tx: OrgTx, repo: SyncRepository, number: number | null, at: string): Promise<number> {
  const rows = await tx.named('specs.pr_sync.mark_stale')<{ id: string }>`
    update work_item_links set ref = ref || jsonb_build_object('staleSince', ${at}::text)
    where org_id = ${tx.orgId} and kind = 'pull_request' and unlinked_at is null and ${ofRequests(tx, repo, number)} and ref->>'staleSince' is null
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

/** A repository of a host that is reached with a connection. */
type HostRepository = RepositoryRow & { provider: ConnectedHost }
const isOnConnectedHost = (repo: RepositoryRow): repo is HostRepository => isConnectedHost(repo.provider)

/**
 * Asks a connected host. A failure that another attempt may cure is thrown for the job to try again (when the host takes calls
 * again, if it says so). One that says that nobody can read the repository's pull requests now marks its links Not reachable
 * and answers null.
 */
async function askHost<T>(env: PrSyncEnv, orgId: string, repo: HostRepository, ask: (host: PullRequestsHost) => Promise<T>, about: { number?: number; attempt?: number } = {}): Promise<{ answer: T } | null> {
  if (!env.host) return null
  const count = (status: string) => env.metrics?.hostReads?.inc({ provider: repo.provider, status })
  try {
    const answer = await ask(env.host(orgId, repo))
    count(answer === null ? 'not_found' : 'ok')
    return { answer }
  } catch (err) {
    const f = hostFailureOf(err)
    if (f?.kind === 'rate_limited' || (f?.kind === 'unavailable' && f.retryAt !== null)) {
      count(f.kind === 'rate_limited' ? 'rate_limited' : 'error')
      throw new RetryJobAt(new Date(f.retryAt!), `${HOST_NAMES[repo.provider]} takes no calls until then`)
    }
    if (!f || f.kind === 'unavailable') {
      count('error')
      env.logger.warn('Pull requests could not be read from their host', { event: 'specs.pr_sync.read_failed', org_id: orgId, repository_id: repo.id, provider: repo.provider, pr_number: about.number ?? null, host_status: f?.status ?? null, attempt: about.attempt ?? 1, retryable: f?.retry ?? false })
      throw err
    }
    count('refused')
    if (err instanceof HostAccessError && err.reason === 'turned_off') return null
    const links = await env.db.withOrg(orgId, (tx) => markStale(tx, repo, null, new Date(env.work.now()).toISOString()), { name: 'specs.pr_sync.stale' })
    env.logger.info('Linked pull requests are not reachable: their host refuses the connection', { event: 'specs.pr_sync.stale', org_id: orgId, installation_id: repo.installationId, provider: repo.provider, reason: f.kind, links })
    return null
  }
}

/** The pull request as its host shows it now. Null: nothing can be read, or nothing here follows it. `pr` null: the host does not return it. */
async function readFromHost(env: PrSyncEnv, orgId: string, repo: HostRepository, input: { number: number; attempt?: number }): Promise<{ pr: FollowedRequest | null } | null> {
  const known = await env.db.withOrg(
    orgId,
    async (tx) => {
      const projects = await connectedProjects(tx, repo.id)
      const links = projects.length === 0 ? [] : (await repositoryLinks(tx, repo, projects, null)).filter((l) => l.isActive)
      return { keys: new Set(projects.map((p) => p.key)), linked: new Set(links.map((l) => l.number)) }
    },
    { name: 'specs.pr_sync.read_for' },
  )
  if (known.keys.size === 0) return null
  const isOurs = (pr: ListedRequest) =>
    known.linked.has(input.number) || mentionedKeys(pr).some((m) => known.keys.has(m.projectKey)) || requestsTakenBack(pr, repo.fullName).some((number) => known.linked.has(number))
  const read = await askHost(env, orgId, repo, (host) => host.followedRequest(input.number, isOurs), input)
  return read && { pr: read.answer }
}

async function readFromGitHub(env: PrSyncEnv, orgId: string, repo: RepositoryRow, input: { number: number; attempt?: number }): Promise<{ pr: FollowedRequest | null } | null> {
  let token: string | null
  try {
    token = await installationTokenFor(env, orgId, repo, 'spec_pr_sync')
  } catch (err) {
    if (err instanceof GitHubInstallationUnavailableError) {
      const n = await env.db.withOrg(orgId, (tx) => markStale(tx, repo, null, new Date(env.work.now()).toISOString()), { name: 'specs.pr_sync.stale' })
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
  return { pr: node && followedOfNode(node) }
}

interface ReadInput {
  repositoryId: string
  number: number
  trigger: ReadTrigger
  receivedAt?: number
  attempt?: number
  /** Which wait of `CHECKS_AGAIN_MINUTES` comes next. */
  step?: number
}

/** Reads one pull request and applies it (the read job's work; exported for tests). */
export async function readAndApply(env: PrSyncEnv, orgId: string, input: ReadInput): Promise<ApplyResult | null> {
  const repo = await env.db.withOrg(orgId, (tx) => repositoryOf(tx, input.repositoryId), { name: 'specs.pr_sync.repository' })
  if (!repo || !env.enabled(orgId, repo.provider)) return null
  const at = new Date(env.work.now())
  if (repo.removedAt) {
    await env.db.withOrg(orgId, (tx) => markStale(tx, repo, input.number, at.toISOString()), { name: 'specs.pr_sync.stale' })
    return null
  }
  const read = await (isOnConnectedHost(repo) ? readFromHost(env, orgId, repo, input) : readFromGitHub(env, orgId, repo, input))
  if (!read) return null
  const { pr } = read
  // a merge that a list of the last month brought closes no item: it may be older than the work
  const rules = input.trigger !== 'backfill' || isOpen(pr?.state)
  const result = await env.db.withOrg(orgId, (tx) => applyPullRequest(tx, env.work, repo, input.number, pr, { rules, at }), { name: 'specs.pr_sync.apply' })
  await afterApply(env, orgId, repo, input.number, result, input)
  const step = input.step ?? 0
  const isWaiting = pr !== null && isOpen(pr.state) && result.projects.length > 0 && step < (pr.checks === 'pending' ? CHECKS_AGAIN_MINUTES.length : pr.checks === 'none' ? NO_CHECKS_AGAIN : 0)
  if (isWaiting && isOnConnectedHost(repo)) await env.db.withOrg(orgId, (tx) => enqueueChecksRead(env, tx, { repositoryId: repo.id, number: input.number, step }), { name: 'specs.pr_sync.checks_enqueue' })
  return result
}

async function afterApply(env: PrSyncEnv, orgId: string, repo: SyncRepository, number: number, result: ApplyResult, input: { trigger: ReadTrigger; receivedAt?: number }): Promise<void> {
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
  const read = await env.db.withOrg(
    orgId,
    async (tx) => {
      const repo = await repositoryOf(tx, input.repositoryId)
      if (!repo || repo.removedAt || !env.enabled(orgId, repo.provider)) return null
      const projects = (await connectedProjects(tx, repo.id)).filter((p) => p.settings.commentOnPr)
      if (projects.length === 0) return null
      const items = await tx.named('specs.pr_sync.comment_items')<{ key: string; projectKey: string; title: string; orgSlug: string; takesBack: boolean }>`
        select p.key || '-' || w.number as key, p.key as "projectKey", w.title, o.slug as "orgSlug", l.ref->>'takesBack' is not distinct from 'true' as "takesBack"
        from work_item_links l
        join work_items w on w.id = l.item_id and w.org_id = l.org_id
        join spec_projects p on p.id = w.project_id and p.org_id = w.org_id
        join organizations o on o.id = l.org_id
        where l.org_id = ${tx.orgId} and l.kind = 'pull_request' and l.unlinked_at is null
          and l.id in (select links_of_pull_request(${repo.fullName}, ${String(input.number)})) and coalesce(l.ref->>'provider', 'github') = ${repo.provider}
          and l.project_id = any(${uuidArray(projects.map((p) => p.projectId))}::uuid[])
          -- PAS-2: what was merged before the project was planned here gets no comment now
          and ${ofToday(tx)}
        order by p.key, w.number`
      return { repo, items }
    },
    { name: 'specs.pr_sync.comment_read' },
  )
  if (!read) return 'skipped'
  const base = env.publicUrl.replace(/\/+$/, '')
  const items: CommentItem[] = read.items.map((i) => ({ key: i.key, title: i.title, url: `${base}/o/${encodeURIComponent(i.orgSlug)}/specs/${encodeURIComponent(i.projectKey)}/items/${encodeURIComponent(i.key)}`, takesBack: i.takesBack }))
  const { repo } = read
  const body = commentBody(items, input.overLimit ?? [], repo.provider === 'gitlab' ? 'merge request' : 'pull request')
  const write = await (isOnConnectedHost(repo) ? hostCommentWriter(env, orgId, repo, input.number) : githubCommentWriter(env, orgId, repo, input.number))
  if (!write) return 'skipped'
  // one writer per pull request at a time, so two jobs never both find no comment and add one each
  return env.db.withOrg(
    orgId,
    async (tx) => {
      await tx.named('specs.pr_sync.comment_lock')`select pg_advisory_xact_lock(hashtextextended(${`specs.pr-comment:${repo.id}:${input.number}`}, 0))`
      return write(body, items.length > 0)
    },
    { name: 'specs.pr_sync.comment_write', silentMs: COMMENT_SILENCE_MS },
  )
}

/** Puts `body` in the place of our comment, or adds it when `create` is set. */
type CommentWriter = (body: string, create: boolean) => Promise<'created' | 'edited' | 'unchanged' | 'skipped'>

const commentSkipped = (env: PrSyncEnv, orgId: string, repo: RepositoryRow, number: number, reason: string) => {
  env.logger.info('The pull request comment was not written: the platform may not write there, or the pull request is not shown', { event: 'specs.pr_sync.comment_skipped', org_id: orgId, repository_id: repo.id, provider: repo.provider, pr_number: number, reason })
  return 'skipped' as const
}

async function githubCommentWriter(env: PrSyncEnv, orgId: string, repo: RepositoryRow, number: number): Promise<CommentWriter | null> {
  let token: string | null
  try {
    token = await installationTokenFor(env, orgId, repo, 'spec_pr_sync_comment')
  } catch (err) {
    if (!(err instanceof GitHubTokenRefusedError || err instanceof GitHubInstallationUnavailableError)) throw err
    commentSkipped(env, orgId, repo, number, err.reason)
    return null
  }
  if (!token) return null
  const botLogin = await env.github.botLogin()
  return async (body, create) => {
    try {
      return await writeMarkerComment(env.github.client, token, repo.fullName, number, body, botLogin, create)
    } catch (err) {
      // a number that somebody linked by hand and mistyped, or a repository that is gone: nothing to try again; the next read says when it is there
      if (!(err instanceof GitHubNotFoundError)) throw err
      return commentSkipped(env, orgId, repo, number, 'not_found')
    }
  }
}

async function hostCommentWriter(env: PrSyncEnv, orgId: string, repo: HostRepository, number: number): Promise<CommentWriter | null> {
  if (!env.host) return null
  const host = env.host(orgId, repo)
  return async (body, create) => {
    try {
      const done = await writeHostComment(await host.comments(MARKER), number, body, { create, skipSame: true })
      return done === 'updated' ? 'edited' : done
    } catch (err) {
      const f = hostFailureOf(err)
      if (!f) throw err
      if (f.kind === 'rate_limited' || (f.kind === 'unavailable' && f.retryAt !== null)) throw new RetryJobAt(new Date(f.retryAt!), `${HOST_NAMES[repo.provider]} takes no calls until then`)
      if (f.kind === 'unavailable') throw err
      return commentSkipped(env, orgId, repo, number, f.kind)
    }
  }
}

// ---- reconciliation, backfill, retention ----

/** Enqueues a read of every pull request the reconciliation covers (the scheduled job's work; exported for tests). */
export async function reconcile(env: PrSyncEnv): Promise<number> {
  const now = env.work.now()
  const since = new Date(now - RECONCILE_UPDATED_DAYS * DAY_MS).toISOString()
  const unreachableSince = new Date(now - UNREACHABLE_DAYS * DAY_MS).toISOString()
  const rows = await env.db.system(
    'specs.pr_sync.reconcile',
    (tx) => tx.named('specs.pr_sync.reconcile_list')<{ orgId: string; repositoryId: string; provider: PullRequestHost; number: number }>`
      select distinct l.org_id as "orgId", r.id as "repositoryId", r.provider, (l.ref->>'number')::int as number
      from work_item_links l
      join spec_project_repositories c on c.org_id = l.org_id and c.project_id = l.project_id
      join repositories r on r.org_id = c.org_id and r.id = c.git_repository_id and lower(r.full_name) = lower(l.ref->>'repo') and coalesce(l.ref->>'provider', 'github') = r.provider
      join spec_projects p on p.id = l.project_id and p.org_id = l.org_id
      -- a repository that went is read once more, which marks its links
      where l.kind = 'pull_request' and l.unlinked_at is null and (r.removed_at is null or l.ref->>'staleSince' is null) and p.archived_at is null and not ${readOnlyRow(tx)}
        and (((l.ref->>'state' is null or l.ref->>'state' in ('open', 'draft')) and (l.ref->>'updatedAt' is null or l.ref->>'updatedAt' >= ${since}))
          or l.ref->>'staleSince' >= ${unreachableSince})
      order by 1, 2, 4`,
    { name: 'specs.pr_sync.reconcile' },
  )
  let queued = 0
  const byOrg = new Map<string, typeof rows>()
  for (const r of rows) byOrg.set(r.orgId, [...(byOrg.get(r.orgId) ?? []), r])
  for (const [orgId, all] of byOrg) {
    const list = all.filter((r) => env.enabled(orgId, r.provider))
    if (list.length === 0) continue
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
  /** Reads queued (the hosts with a connection). */
  queued?: number
}

/** Reads the repository's open and recently merged pull requests and applies them (the backfill job's work). */
export async function backfill(env: PrSyncEnv, orgId: string, input: { repositoryId: string }): Promise<BackfillResult | null> {
  const repo = await env.db.withOrg(orgId, (tx) => repositoryOf(tx, input.repositoryId), { name: 'specs.pr_sync.repository' })
  if (!repo || repo.removedAt || !env.enabled(orgId, repo.provider)) return null
  const now = env.work.now()
  if (isOnConnectedHost(repo)) {
    const listed = await listFromHost(env, orgId, repo, { mergedSince: new Date(now - BACKFILL_MERGED_DAYS * DAY_MS), max: BACKFILL_OPEN_PULL_REQUESTS })
    if (!listed) return null
    const queued = await queueListed(env, orgId, repo, listed, 'backfill')
    return backfilled(env, orgId, repo, { open: listed.open.length, merged: listed.merged.length, linked: 0, moved: 0, queued })
  }
  let token: string | null
  try {
    token = await installationTokenFor(env, orgId, repo, 'spec_pr_sync')
  } catch (err) {
    if (err instanceof GitHubInstallationUnavailableError) return null
    if (err instanceof GitHubRateLimitError) throw new RetryJobAt(new Date(err.resetAt), 'GitHub rate limit')
    throw err
  }
  if (!token) return null
  const cutoff = new Date(now - BACKFILL_MERGED_DAYS * DAY_MS).toISOString()
  const open = (await counted(env, () => listPullRequests(env.github.client, token, repo.fullName, { states: ['OPEN'], max: BACKFILL_OPEN_PULL_REQUESTS }), (v) => v !== null)) ?? []
  // most recently updated first: the first one updated before the cutoff ends the list
  const merged = ((await counted(env, () => listPullRequests(env.github.client, token, repo.fullName, { states: ['MERGED'], max: BACKFILL_OPEN_PULL_REQUESTS, keep: (n) => n.updatedAt >= cutoff }), (v) => v !== null)) ?? []).filter((n) => (n.mergedAt ?? '') >= cutoff)
  const out: BackfillResult = { open: open.length, merged: merged.length, linked: 0, moved: 0 }
  for (const [nodes, rules] of [[open, true], [merged, false]] as const) {
    for (const node of nodes) {
      const at = new Date(env.work.now())
      const result = await env.db.withOrg(orgId, (tx) => applyPullRequest(tx, env.work, repo, node.number, followedOfNode(node), { rules, at }), { name: 'specs.pr_sync.apply' })
      out.linked += result.linked.length
      out.moved += result.moved.length
      await afterApply(env, orgId, repo, node.number, result, { trigger: 'backfill' })
    }
  }
  return backfilled(env, orgId, repo, out)
}

async function backfilled(env: PrSyncEnv, orgId: string, repo: SyncRepository, out: BackfillResult): Promise<BackfillResult> {
  await env.db.withOrg(orgId, (tx) => tx.named('specs.pr_sync.backfilled')`update spec_project_repositories set pr_backfilled_at = ${new Date(env.work.now())} where org_id = ${tx.orgId} and git_repository_id = ${repo.id}`, { name: 'specs.pr_sync.backfilled' })
  env.logger.info('A repository\'s pull requests were read', { event: 'specs.pr_sync.backfilled', org_id: orgId, repository_id: repo.id, ...out })
  return out
}

// ---- the hosts with a connection: lists ----

interface RepositoryLink {
  number: number
  itemId: string
  state: string | null
  isActive: boolean
}

/** Every link of the repository's pull requests (or of one of them) on items of `projects`, also those that a person removed. */
async function repositoryLinks(tx: OrgTx, repo: SyncRepository, projects: readonly ConnectedProject[], number: number | null): Promise<RepositoryLink[]> {
  return tx.named('specs.pr_sync.repository_links')<RepositoryLink>`
    select (ref->>'number')::int as number, item_id as "itemId", ref->>'state' as state, unlinked_at is null as "isActive"
    from work_item_links
    where org_id = ${tx.orgId} and kind = 'pull_request' and ${ofRequests(tx, repo, number)} and project_id = any(${uuidArray(projects.map((p) => p.projectId))}::uuid[])`
}

interface ListedRequests {
  open: ListedRequest[]
  merged: ListedRequest[]
}

async function listFromHost(env: PrSyncEnv, orgId: string, repo: HostRepository, wanted: { mergedSince: Date; max: number }): Promise<ListedRequests | null> {
  const list = await askHost(env, orgId, repo, async (host) => ({
    open: await host.followedRequests({ state: 'open' }, wanted.max),
    merged: await host.followedRequests({ state: 'merged', since: wanted.mergedSince }, wanted.max),
  }))
  return list?.answer ?? null
}

/** Queues a read of the listed pull requests that name an item they are not linked to or whose link shows another state, then of the links that are open; answers how many. */
async function queueListed(env: PrSyncEnv, orgId: string, repo: SyncRepository, listed: ListedRequests, trigger: 'backfill' | 'look', max = Number.POSITIVE_INFINITY): Promise<number> {
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const projects = await connectedProjects(tx, repo.id)
      if (projects.length === 0) return 0
      const links = await repositoryLinks(tx, repo, projects, null)
      const known = new Set(links.map((l) => `${l.number}:${l.itemId}`))
      const numbers = new Set<number>()
      for (const [state, list] of [['open', listed.open], ['merged', listed.merged]] as const) {
        for (const pr of list) {
          const isOther = links.some((l) => l.isActive && l.number === pr.number && (state === 'open' ? !isOpen(l.state) : l.state !== state))
          const isNew = async () => (await mentionedItems(tx, mentionedKeys(pr), projects)).items.some((i) => !known.has(`${pr.number}:${i.id}`))
          // it takes back, by its number, one that is linked: it is about the items of that one
          const takesBack = () => {
            const numbers = requestsTakenBack(pr, repo.fullName)
            return numbers.length > 0 && links.some((l) => l.isActive && numbers.includes(l.number) && !known.has(`${pr.number}:${l.itemId}`))
          }
          if (isOther || takesBack() || (await isNew())) numbers.add(pr.number)
        }
      }
      for (const l of links) if (l.isActive && (l.state === null || isOpen(l.state))) numbers.add(l.number)
      const reads = [...numbers].slice(0, max)
      for (const number of reads) await enqueueRead(env, tx, { repositoryId: repo.id, number, receivedAt: Date.now(), trigger })
      return reads.length
    },
    { name: 'specs.pr_sync.listed' },
  )
}

/** Looks at the pull requests of one repository that no webhook tells of (the look job's work; exported for tests). */
export async function look(env: PrSyncEnv, orgId: string, input: { repositoryId: string }): Promise<number | null> {
  const repo = await env.db.withOrg(orgId, (tx) => repositoryOf(tx, input.repositoryId), { name: 'specs.pr_sync.repository' })
  if (!repo || repo.removedAt || !isOnConnectedHost(repo) || !env.enabled(orgId, repo.provider)) return null
  const listed = await listFromHost(env, orgId, repo, { mergedSince: new Date(env.work.now() - LOOK_MERGED_HOURS * 3_600_000), max: LOOK_LISTED })
  if (!listed) return null
  const queued = await queueListed(env, orgId, repo, listed, 'look', LOOK_READS)
  env.logger.info('The pull requests of a repository without a webhook were looked at', { event: 'specs.pr_sync.looked', org_id: orgId, repository_id: repo.id, provider: repo.provider, open: listed.open.length, merged: listed.merged.length, queued })
  return queued
}

/** Queues a look at every repository that needs one, or its backfill when that never ran (the scheduled job's work; exported for tests). */
export async function lookSweep(env: PrSyncEnv): Promise<{ looks: number; backfills: number }> {
  const now = env.work.now()
  const usedSince = new Date(now - LOOK_USED_DAYS * DAY_MS)
  const heardSince = new Date(now - LOOK_HEARD_HOURS * 3_600_000)
  const rows = await env.db.system(
    'specs.pr_sync.reconcile',
    (tx) => tx.named('specs.pr_sync.look_list')<{ orgId: string; repositoryId: string; provider: ConnectedHost; isNew: boolean; isHeard: boolean }>`
      select c.org_id as "orgId", r.id as "repositoryId", r.provider, bool_or(c.pr_backfilled_at is null) as "isNew",
        exists (select 1 from spec_github_deliveries d where d.org_id = c.org_id and d.repository_id = r.id and d.received_at >= ${heardSince}) as "isHeard"
      from spec_project_repositories c
      join repositories r on r.org_id = c.org_id and r.id = c.git_repository_id
      join git_installations i on i.org_id = r.org_id and i.id = r.installation_id
      join git_token_credentials t on t.org_id = r.org_id and t.installation_id = r.installation_id
      join spec_projects p on p.id = c.project_id and p.org_id = c.org_id
      where r.provider in ('gitlab', 'azure_devops', 'bitbucket') and r.removed_at is null and i.removed_at is null and t.state = 'valid' and p.archived_at is null and not ${readOnlyRow(tx)}
        and greatest(c.created_at, p.updated_at, (select a.at from spec_activity a where a.org_id = p.org_id and a.project_id = p.id order by a.id desc limit 1)) >= ${usedSince}
      group by c.org_id, r.id, r.provider
      order by 1, 2`,
    { name: 'specs.pr_sync.look_sweep' },
  )
  const out = { looks: 0, backfills: 0 }
  const queue = queueOf(env)
  const hour = Math.floor(Date.now() / 3_600_000)
  for (const r of rows) {
    if ((r.isHeard && !r.isNew) || !env.enabled(r.orgId, r.provider)) continue
    // a backfill that the host refuses is asked for again the next day
    const job = r.isNew ? { kind: BACKFILL_JOB, dedupeKey: `specs-pr-backfill:${r.repositoryId}:day:${Math.floor(hour / 24)}` } : { kind: LOOK_JOB, dedupeKey: `specs-pr-look:${r.repositoryId}:${hour}` }
    await env.db.withOrg(r.orgId, (tx) => queue.enqueue({ ...job, payload: { repositoryId: r.repositoryId }, maxAttempts: READ_MAX_ATTEMPTS }, tx), { name: 'specs.pr_sync.look_enqueue' })
    if (r.isNew) out.backfills += 1
    else out.looks += 1
  }
  if (rows.length > 0) env.logger.info('Looks at the pull requests of repositories without a webhook were queued', { event: 'specs.pr_sync.look_sweep', ...out })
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

/** A repository that can be read again (`git.repositories.read_again`, main.ts): its links that were Not reachable are read. */
export async function repositoryIsBack(orgId: string, repositoryId: string): Promise<void> {
  if (active) await readUnreachable(active, orgId, { repositoryId })
}

/** The job kinds (worker role). Their handlers use the env `startPrSync` set. */
export function registerPrSyncJobs(registry: JobRegistry): void {
  if (registry.has(READ_JOB)) return
  registry.register(READ_JOB, {
    samplePayload: { repositoryId: '01a2273d-97a2-7000-9e62-0000000000d1', number: 12, receivedAt: 1_780_000_000_000, trigger: 'webhook', deliveryId: '72d3162e-cc78-11e3-81ab-4c9367dc0958' },
    maxAttempts: READ_MAX_ATTEMPTS,
    async handler(payload, ctx) {
      const { orgId, repositoryId, number } = payloadOf(payload, ctx)
      const trigger = READ_TRIGGERS.find((t) => t === payload.trigger) ?? 'webhook'
      const step = positive(payload.step)
      await readAndApply(need(active, READ_JOB), orgId, { repositoryId, number, trigger, ...(typeof payload.receivedAt === 'number' ? { receivedAt: payload.receivedAt } : {}), ...(step ? { step } : {}), attempt: ctx.attempt })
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
  registry.register(LOOK_JOB, {
    samplePayload: { repositoryId: '01a2273d-97a2-7000-9e62-0000000000d1' },
    maxAttempts: READ_MAX_ATTEMPTS,
    async handler(payload, ctx) {
      const repositoryId = text(payload.repositoryId)
      if (!ctx.orgId || !repositoryId) throw new Error(`${LOOK_JOB} needs the job's organisation and payload.repositoryId`)
      await look(need(active, LOOK_JOB), ctx.orgId, { repositoryId })
    },
  })
  registry.register(LOOK_SWEEP_JOB, {
    samplePayload: {},
    schedule: { everySeconds: LOOK_EVERY_SECONDS },
    maxAttempts: 3,
    async handler() {
      await lookSweep(need(active, LOOK_SWEEP_JOB))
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
  // what happened between the rename and its job reached no link: the open ones are read again
  registerRenamed(registry, async (tx, { repositoryId, provider, number }) => {
    if (active?.enabled(tx.orgId, provider)) await enqueueRead(active, tx, { repositoryId, number, receivedAt: Date.now(), trigger: 'again' })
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
  if (entry.data.linkKind !== 'pull_request' || entry.data.origin === 'mention') return
  const linkId = text(entry.data.linkId)
  if (!linkId) return
  await env.db.withOrg(
    entry.orgId,
    async (tx) => {
      const rows = await tx.named('specs.pr_sync.linked_pr')<{ repositoryId: string; provider: PullRequestHost; number: number }>`
        select r.id as "repositoryId", r.provider, (l.ref->>'number')::int as number
        from work_item_links l
        join spec_project_repositories c on c.org_id = l.org_id and c.project_id = l.project_id
        join repositories r on r.org_id = c.org_id and r.id = c.git_repository_id and lower(r.full_name) = lower(l.ref->>'repo') and coalesce(l.ref->>'provider', 'github') = r.provider
        where l.org_id = ${tx.orgId} and l.id = ${linkId} and l.kind = 'pull_request' and l.unlinked_at is null and r.removed_at is null`
      const row = rows[0]
      if (row && env.enabled(entry.orgId, row.provider)) await enqueueRead(env, tx, { repositoryId: row.repositoryId, number: row.number, receivedAt: Date.now(), trigger: 'linked' })
    },
    { name: 'specs.pr_sync.on_linked' },
  )
}

/** `specs.work_item.unlinked` of a pull request: the PR comment is written again. */
async function onUnlinked(env: PrSyncEnv, entry: SpecsActivityEntry): Promise<void> {
  if (entry.data.linkKind !== 'pull_request') return
  const linkId = text(entry.data.linkId)
  if (!linkId) return
  await env.db.withOrg(
    entry.orgId,
    async (tx) => {
      const rows = await tx.named('specs.pr_sync.unlinked_pr')<{ repositoryId: string; provider: PullRequestHost; number: number; settings: unknown }>`
        select r.id as "repositoryId", r.provider, (l.ref->>'number')::int as number, p.settings
        from work_item_links l
        join spec_projects p on p.id = l.project_id and p.org_id = l.org_id
        join spec_project_repositories c on c.org_id = l.org_id and c.project_id = l.project_id
        join repositories r on r.org_id = c.org_id and r.id = c.git_repository_id and lower(r.full_name) = lower(l.ref->>'repo') and coalesce(l.ref->>'provider', 'github') = r.provider
        where l.org_id = ${tx.orgId} and l.id = ${linkId} and l.kind = 'pull_request' and r.removed_at is null`
      const row = rows[0]
      if (row && env.enabled(entry.orgId, row.provider) && (row.settings as { prSync?: { commentOnPr?: unknown } } | null)?.prSync?.commentOnPr === true) await enqueueComment(env, tx, row.repositoryId, row.number, [])
    },
    { name: 'specs.pr_sync.on_unlinked' },
  )
}

/** `specs.repository.connected`: the backfill of that repository. */
async function onConnected(env: PrSyncEnv, entry: SpecsActivityEntry): Promise<void> {
  const repositoryId = text(entry.data.git_repository_id)
  if (!repositoryId) return
  await env.db.withOrg(
    entry.orgId,
    async (tx) => {
      const repo = await repositoryOf(tx, repositoryId)
      if (repo && env.enabled(entry.orgId, repo.provider)) await enqueueBackfill(env, tx, repositoryId)
    },
    { name: 'specs.pr_sync.on_connected' },
  )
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
    ? bus.subscribe(PR_SYNC_SUBSCRIBER, { events: [...PR_SYNC_EVENTS, GITLAB_EVENT, ...HOST_PULL_REQUEST_EVENTS] }, async (e) => {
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
