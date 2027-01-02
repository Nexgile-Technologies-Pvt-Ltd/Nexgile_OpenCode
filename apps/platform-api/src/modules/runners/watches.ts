/**
 * Watches and GitHub wakes (PLT-15 step 5).
 *
 * A runner's heartbeat names the pull requests it watches (`watchedPullRequests`: SAG-06's agent jobs, RUN-08) and
 * the GitHub events that start a trigger of its own (`githubTriggers`: `push`, or `event.action` such as
 * `pull_request.opened`). The heartbeat transaction replaces the workspace's `runner_watches` rows with them when
 * they changed (`replaceWatches`), keeping only watches of repositories the workspace has: `owner/name` in lower
 * case, a pull request number from 1, an event name of letters and `_` with an optional `.action`. Anything else is
 * dropped and logged (`runner_watch_dropped`); the rows stay while the workspace is stopped, which is what they are
 * for, and go with the workspace (control-cleanup.ts).
 *
 * `registerRunnerGitHubWakes` subscribes to the Git event bus (worker role, main.ts). For a GitHub event of a
 * repository, it looks up the watches of that repository in the event's organisation (only workspaces that still
 * have the repository and are stopped) and wakes each workspace with a matching watch: a pull request watch matches
 * an event that names its number (`pull_request*`, an `issue_comment` on a pull request, `check_run`,
 * `check_suite`, `workflow_run`), a trigger matches `event` or `event.action`. The wake is PLT-07's `wake` with
 * reason `github_event` (audited `workspace.started`, actor `webhook` `github:<delivery id>`), at most once per
 * workspace per 5 minutes (`runner.github_wake:<workspace>` in the rate limit store, counted only when it woke): a
 * busy repository does not keep a workspace from its idle stop. A start that is not allowed (quota, failed, owner
 * left) is logged and counted `refused` and never fails the job; a database error fails it, and the queue's retry is
 * safe (a workspace woken already is `limited` or `already`).
 *
 * Counted in `runner_github_wakes_total{outcome}` (`woken`, `limited`, `refused`).
 *
 * LST-6: a workspace that runs is told. The event notes the time at the watch (`noteChanged`), and the answer to the next heartbeat names the pull
 * request (`takeChanged`, `changedPullRequests`), so that a thread hears of a review or a red check within half a minute and not at its
 * runner's next look, which is up to two minutes away. It is named once nothing more has happened to it for `CHANGE_SETTLES_MS`, because a
 * review writes its comments one by one. An answer that is lost costs nothing but the time: the runner looks by itself as before.
 *
 * RUN-19: GitLab too. A watch's repository may be a GitLab project path with subgroups (`group/sub/project`, up to 20
 * segments), and PLT-06's `Merge Request Hook` names its merge request by `object_attributes.iid`, so a stopped
 * workspace whose thread watches that merge request is woken the same way (reason `gitlab_event`, actor
 * `gitlab:<delivery id>`, the same 5-minute limit and counter) and its watcher reads it at once. Without a webhook,
 * the watcher reads it on its schedule when the workspace runs.
 *
 * RPO-3.3: and Azure DevOps. The repository's name is `Organisation/Project/Repository` as people wrote it, with spaces and
 * letters of any script, and its two events of pull requests wake with the reason `azure_devops_event` (`azure_devops:<delivery id>`).
 * RPO-4: and Bitbucket (`bitbucket_event`), also when somebody approves, asks for changes or comments.
 *
 * #2305: beside them, `own_branch`: a branch of a thread whose project gives its branches other names than ours. It wakes nobody; `ownBranchesIn` reads it.
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { RunnerHeartbeat, WorkspaceInfo } from '@nexgile/platform-client/internal'
import { isAzureFullName } from '@nexgile/shared/threads/azure-devops'
import { isBranchName } from '@nexgile/shared/threads/branch-names'
import { THREAD_BRANCH_PREFIX } from '@nexgile/shared/threads/worktrees'
import type { RateLimitStore } from '../../http/middleware/rate-limit.ts'
import type { Logger } from '../../observability/logger.ts'
import type { Counter } from '../../observability/metrics.ts'
import type { GitEvent, GitEventBus } from '../git/event-bus.ts'
import { hostPullRequestOf } from '../git/host-pull-requests.ts'
import { WorkspaceUnavailableError } from './errors.ts'
import type { RunnerServices } from './index.ts'

export const GITHUB_WAKE_SUBSCRIBER = 'runners.github_wakes'
/** A workspace is woken by GitHub events at most once in this many seconds. */
export const GITHUB_WAKE_WINDOW_SECONDS = 300
/** So long nothing more happens to a pull request before the workspace that waits for it is told. */
export const CHANGE_SETTLES_MS = 5_000
/** Pull request numbers read from one event (a check suite can name many). */
export const MAX_EVENT_PULL_REQUESTS = 50

/** `owner/name`, or (RUN-19) a GitLab project path with subgroups: 2 to 20 segments, at most 200 characters. */
const REPO = /^[a-z0-9_.-]{1,100}(?:\/[a-z0-9_.-]{1,100}){1,19}$/
const TRIGGER_EVENT = /^[a-z_]{1,40}(\.[a-z_]{1,40})?$/
const MAX_PR_NUMBER = 2_147_483_647

export type RunnerWatch = { kind: 'pull_request'; repo: string; number: number } | { kind: 'github_trigger' | 'own_branch'; repo: string; event: string }

const keyOf = (w: RunnerWatch) => (w.kind === 'pull_request' ? `pr\u0000${w.repo}\u0000${w.number}` : `${w.kind}\u0000${w.repo}\u0000${w.event}`)

/** A repository name as watches store it, or null when it is not `owner/name` (or a GitLab `group/…/project`, or an Azure DevOps `organisation/project/repository`, RPO-3.3, whose names have spaces and any letters). */
export function watchRepo(repo: unknown): string | null {
  if (typeof repo !== 'string') return null
  const r = repo.trim().toLowerCase()
  if (r.length > 200 || r.split('/').some((part) => part === '.' || part === '..') || !(REPO.test(r) || isAzureFullName(r))) return null
  return r
}

/**
 * The watches of a heartbeat: valid, without duplicates, and only of `repositories` (the workspace's, by full name;
 * all repositories when null). `dropped` counts the entries left out.
 */
export function watchesOf(hb: Pick<RunnerHeartbeat, 'watchedPullRequests' | 'githubTriggers' | 'ownBranches'>, repositories: readonly string[] | null): { watches: RunnerWatch[]; dropped: number } {
  const allowed = repositories ? new Set(repositories.map((r) => r.toLowerCase())) : null
  const seen = new Map<string, RunnerWatch>()
  let dropped = 0
  const add = (w: RunnerWatch | null) => {
    if (!w || (allowed && !allowed.has(w.repo))) return void dropped++
    seen.set(keyOf(w), w)
  }
  for (const pr of hb.watchedPullRequests) {
    const repo = watchRepo(pr.repo)
    add(repo && Number.isInteger(pr.number) && pr.number >= 1 && pr.number <= MAX_PR_NUMBER ? { kind: 'pull_request', repo, number: pr.number } : null)
  }
  for (const t of hb.githubTriggers) {
    const repo = watchRepo(t.repo)
    const event = typeof t.event === 'string' ? t.event.trim() : ''
    add(repo && TRIGGER_EVENT.test(event) ? { kind: 'github_trigger', repo, event } : null)
  }
  for (const own of hb.ownBranches ?? []) {
    const repo = watchRepo(own.repo)
    add(repo && isBranchName(own.branch) ? { kind: 'own_branch', repo, event: own.branch } : null)
  }
  return { watches: [...seen.values()], dropped }
}

/**
 * Replaces the workspace's watches when they differ from the stored ones; true when it wrote. One that stays is not touched: what happened to its pull
 * request (`changed_at`) is still to be told, and nobody would tell it when another thread's pull request came in the same half minute.
 */
export async function replaceWatches(tx: OrgTx, workspaceId: string, watches: readonly RunnerWatch[]): Promise<boolean> {
  const rows = await tx.named('runners.watches_current')<{ kind: RunnerWatch['kind']; repo: string; number: number | null; event: string | null }>`
    select kind, repo, number, event from runner_watches where org_id = ${tx.orgId} and workspace_id = ${workspaceId}`
  const storedKeys = rows.map((r) => keyOf(r.kind === 'pull_request' ? { kind: 'pull_request', repo: r.repo, number: Number(r.number) } : { kind: r.kind, repo: r.repo, event: r.event ?? '' }))
  const stored = new Set(storedKeys)
  const next = new Set(watches.map(keyOf))
  if (stored.size === next.size && [...next].every((k) => stored.has(k))) return false
  const gone = rows.filter((_, n) => !next.has(storedKeys[n]!))
  if (gone.length > 0) {
    await tx.named('runners.watches_delete')`
      delete from runner_watches w using jsonb_to_recordset((${{ gone }}::jsonb) -> 'gone') as g(kind text, repo text, number int, event text)
      where w.org_id = ${tx.orgId} and w.workspace_id = ${workspaceId} and w.kind = g.kind and w.repo = g.repo
        and w.number is not distinct from g.number and w.event is not distinct from g.event`
  }
  const come = watches.filter((w) => !stored.has(keyOf(w)))
  if (come.length > 0) {
    const list = come.map((w) => (w.kind === 'pull_request' ? { kind: w.kind, repo: w.repo, number: w.number, event: null } : { kind: w.kind, repo: w.repo, number: null, event: w.event }))
    await tx.named('runners.watches_insert')`
      insert into runner_watches (org_id, workspace_id, kind, repo, number, event)
      select ${tx.orgId}, ${workspaceId}, w->>'kind', w->>'repo', (w->>'number')::int, w->>'event'
      from jsonb_array_elements((${{ w: list }}::jsonb)->'w') as w
      on conflict do nothing`
  }
  return true
}

/**
 * Repositories have another name now: what workspaces wait for in them has it too, so that a stopped one is still woken. The next heartbeat of
 * a running workspace replaces its watches as always. Returns how many changed.
 */
export async function renameWatches(tx: OrgTx, renamed: readonly { repositoryId: string; was: string; name: string }[]): Promise<number> {
  const names = renamed.flatMap((r) => {
    const [was, name] = [watchRepo(r.was), watchRepo(r.name)]
    return was && name && was !== name ? [{ id: r.repositoryId, was, name }] : []
  })
  if (names.length === 0) return 0
  const rows = await tx.named('runners.watches_renamed_from')<{ workspaceId: string; kind: string; repo: string; number: number | null; event: string | null; changedAt: Date | null }>`
    delete from runner_watches w using jsonb_to_recordset((${{ names }}::jsonb) -> 'names') as x(id uuid, was text, name text), workspace_repositories wr
    where w.org_id = ${tx.orgId} and w.repo = x.was and wr.org_id = w.org_id and wr.workspace_id = w.workspace_id and wr.repository_id = x.id
    returning w.workspace_id as "workspaceId", w.kind, x.name as repo, w.number, w.event, w.changed_at as "changedAt"`
  if (rows.length === 0) return 0
  await tx.named('runners.watches_renamed_to')`
    insert into runner_watches (org_id, workspace_id, kind, repo, number, event, changed_at)
    select ${tx.orgId}, w."workspaceId", w.kind, w.repo, w.number, w.event, w."changedAt"
    from jsonb_to_recordset((${{ rows }}::jsonb) -> 'rows') as w("workspaceId" uuid, kind text, repo text, number int, event text, "changedAt" timestamptz)
    on conflict do nothing`
  return rows.length
}

/**
 * #2305: which of the branches of a repository are those of threads in some workspace of the organisation: what is pushed there, and a pull request of it, is
 * the work of an agent and starts no task. By how they begin (`nexgile/thread-…`) where no project names them otherwise, else as their runner says.
 * Never the main branch, whatever a runner says: what starts at a push to it must not stand still because of one workspace.
 */
export async function ownBranchesIn(tx: OrgTx, repository: { fullName: string; defaultBranch?: string | null }): Promise<(branch: string | null | undefined) => boolean> {
  const rows = await tx.named('runners.own_branches')<{ branch: string }>`
    select distinct event as branch from runner_watches where org_id = ${tx.orgId} and repo = ${repository.fullName.toLowerCase()} and kind = 'own_branch'`
  const named = new Set(rows.map((r) => r.branch).filter((branch) => branch !== repository.defaultBranch))
  return (branch) => !!branch && (branch.startsWith(THREAD_BRANCH_PREFIX) || named.has(branch))
}

/** The heartbeat's part: replaces the watches (of the workspace's repositories) and logs what it dropped. */
export async function storeWatches(
  tx: OrgTx,
  i: { workspaceId: string; runnerInstanceId: string; heartbeat: Pick<RunnerHeartbeat, 'watchedPullRequests' | 'githubTriggers' | 'ownBranches'>; repositories: WorkspaceInfo['repositories'] },
  log: Logger,
): Promise<boolean> {
  const { watches, dropped } = watchesOf(i.heartbeat, i.repositories.map((r) => r.fullName))
  const changed = await replaceWatches(tx, i.workspaceId, watches)
  if (changed && dropped > 0) {
    log.warn('A runner heartbeat named watches that were left out', { event: 'runner_watch_dropped', org_id: tx.orgId, workspace_id: i.workspaceId, runner_instance_id: i.runnerInstanceId, dropped })
  }
  return changed
}

/** Something happened to these pull requests: the running workspaces that wait for one of them are told at their next heartbeat. Returns how many watches that are. */
export async function noteChanged(tx: OrgTx, of: { repositoryId: string; numbers: readonly number[]; at: Date }): Promise<number> {
  if (of.numbers.length === 0) return 0
  const rows = await tx.named('runners.watches_changed')<{ one: number }>`
    update runner_watches w set changed_at = ${of.at}
    from repositories r, workspaces ws
    where r.org_id = ${tx.orgId} and r.id = ${of.repositoryId} and r.removed_at is null
      and w.org_id = r.org_id and w.repo = lower(r.full_name) and w.kind = 'pull_request' and w.number = any(${`{${of.numbers.join(',')}}`}::int[])
      and ws.org_id = w.org_id and ws.id = w.workspace_id and ws.desired_state = 'running' and ws.state <> 'deleted'
      and exists (select 1 from workspace_repositories wr where wr.org_id = w.org_id and wr.workspace_id = case when ws.thread_of is null then ws.id else ws.thread_of end and wr.repository_id = r.id)
    returning 1 as one`
  return rows.length
}

/** The pull requests to which something happened since the workspace was told last, each once. */
export async function takeChanged(tx: OrgTx, workspaceId: string, at: Date): Promise<Array<{ repo: string; number: number }>> {
  return tx.named('runners.watches_take_changed')<{ repo: string; number: number }>`
    update runner_watches set changed_at = null
    where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and kind = 'pull_request' and changed_at <= ${new Date(at.getTime() - CHANGE_SETTLES_MS)}
    returning repo, number`
}

const objectOf = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null)
const numberOf = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= MAX_PR_NUMBER ? v : null)

/** The pull request numbers a GitHub event names, or the merge request a GitLab `Merge Request Hook` names (at most MAX_EVENT_PULL_REQUESTS). */
export function pullRequestNumbersOf(event: string, payload: unknown): number[] {
  const body = objectOf(payload)
  if (!body) return []
  const found = new Set<number>()
  const add = (v: unknown) => {
    const n = numberOf(v)
    if (n !== null && found.size < MAX_EVENT_PULL_REQUESTS) found.add(n)
  }
  if (event.startsWith('pull_request')) {
    add(objectOf(body.pull_request)?.number)
    add(body.number)
  }
  if (event === 'Merge Request Hook') add(objectOf(body.object_attributes)?.iid)
  const issue = objectOf(body.issue)
  if (issue && objectOf(issue.pull_request)) add(issue.number)
  for (const name of ['check_run', 'check_suite', 'workflow_run']) {
    const prs = objectOf(body[name])?.pull_requests
    if (Array.isArray(prs)) for (const pr of prs.slice(0, MAX_EVENT_PULL_REQUESTS)) add(objectOf(pr)?.number)
  }
  return [...found]
}

interface WatchMatchRow {
  workspace_id: string
  kind: RunnerWatch['kind']
  number: number | null
  event: string | null
}

/** The stopped workspaces of the event's organisation with a watch the event matches. */
export async function workspacesToWake(db: Db, e: GitEvent): Promise<string[]> {
  // A GitHub repository, or (RUN-19) a GitLab project of a PLT-06 connection: both are rows of `repositories`
  if (!e.repositoryId) return []
  const rows = await db.withOrg(
    e.orgId,
    (tx) => tx.named('runners.watches_match')<WatchMatchRow>`
      select w.workspace_id, w.kind, w.number, w.event
      from repositories r
      join runner_watches w on w.org_id = r.org_id and w.repo = lower(r.full_name)
      join workspaces ws on ws.org_id = w.org_id and ws.id = w.workspace_id
      where r.org_id = ${tx.orgId} and r.id = ${e.repositoryId} and r.removed_at is null
        and w.kind <> 'own_branch' and ws.desired_state = 'stopped' and ws.state <> 'deleted'
        and exists (select 1 from workspace_repositories wr where wr.org_id = w.org_id and wr.workspace_id = case when ws.thread_of is null then ws.id else ws.thread_of end and wr.repository_id = r.id)`,
    { name: 'runners.watches_match' },
  )
  if (rows.length === 0) return []
  const pr = hostPullRequestOf(e)
  const numbers = new Set(pr ? [pr.number] : pullRequestNumbersOf(e.event, e.payload))
  const names = new Set([e.event, ...(e.action ? [`${e.event}.${e.action}`] : [])])
  const matched = new Set<string>()
  for (const r of rows) {
    if (r.kind === 'pull_request' ? r.number !== null && numbers.has(Number(r.number)) : r.event !== null && names.has(r.event)) matched.add(r.workspace_id)
  }
  return [...matched].sort()
}

/** Steps on the way to a result, of which a thread has nothing to read yet: a pipeline sends dozens of them. */
const ON_THE_WAY: Readonly<Record<string, readonly string[]>> = { check_run: ['created', 'requested_action', 'rerequested'], check_suite: ['requested', 'rerequested'], workflow_run: ['requested', 'in_progress'] }

/** LST-6: notes the event for the running workspaces that watch one of its pull requests. Returns how many watches that are. */
export async function tellRunning(o: { db: Db; now?: () => number }, e: GitEvent): Promise<number> {
  const { repositoryId } = e
  if (!repositoryId || (e.action && ON_THE_WAY[e.event]?.includes(e.action))) return 0
  const pr = hostPullRequestOf(e)
  const numbers = pr ? [pr.number] : pullRequestNumbersOf(e.event, e.payload)
  if (numbers.length === 0) return 0
  return o.db.withOrg(e.orgId, (tx) => noteChanged(tx, { repositoryId, numbers, at: new Date(o.now?.() ?? Date.now()) }), { name: 'runners.watches_changed' })
}

const WAKE_REASONS = { github: 'github_event', gitlab: 'gitlab_event', azure_devops: 'azure_devops_event', bitbucket: 'bitbucket_event' } as const satisfies Record<GitEvent['provider'], string>

export interface RunnerGitHubWakesOptions {
  bus: GitEventBus
  db: Db
  runners: Pick<RunnerServices, 'wake'>
  rateLimitStore: RateLimitStore
  logger: Logger
  metrics: { runnerGitHubWakes: Counter }
  now?: () => number
}

/** `waiting`: all workspaces are busy, and it starts by itself when its turn has come (TIM-4). */
export type GitHubWakeOutcome = 'woken' | 'already' | 'waiting' | 'limited' | 'refused'

/** Wakes the workspaces an event matches; the outcome of each (the bus handler, and tests). */
export async function wakeForGitEvent(o: Omit<RunnerGitHubWakesOptions, 'bus'>, e: GitEvent): Promise<Map<string, GitHubWakeOutcome>> {
  const out = new Map<string, GitHubWakeOutcome>()
  for (const workspaceId of await workspacesToWake(o.db, e)) {
    const key = `runner.github_wake:${workspaceId}`
    const fields = { org_id: e.orgId, workspace_id: workspaceId, provider: e.provider, github_event: e.event, github_action: e.action, delivery_id: e.deliveryId }
    if (!(await o.rateLimitStore.peek(key, 1, GITHUB_WAKE_WINDOW_SECONDS)).allowed) {
      out.set(workspaceId, 'limited')
      o.metrics.runnerGitHubWakes.inc({ outcome: 'limited' })
      o.logger.info('A GitHub event matched a stopped workspace woken less than 5 minutes ago', { event: 'runner_github_wake_limited', ...fields })
      continue
    }
    try {
      const result = await o.runners.wake(e.orgId, workspaceId, WAKE_REASONS[e.provider], { actor: { type: 'webhook', id: `${e.provider}:${e.deliveryId}`.slice(0, 200) } })
      out.set(workspaceId, result)
      if (result === 'woken') {
        await o.rateLimitStore.hit(key, 1, GITHUB_WAKE_WINDOW_SECONDS)
        o.metrics.runnerGitHubWakes.inc({ outcome: 'woken' })
        o.logger.info('A GitHub event woke a stopped workspace that watches it', { event: 'runner_github_wake', ...fields })
      } else if (result === 'waiting') o.metrics.runnerGitHubWakes.inc({ outcome: 'waiting' })
    } catch (err) {
      if (!(err instanceof WorkspaceUnavailableError)) throw err
      out.set(workspaceId, 'refused')
      o.metrics.runnerGitHubWakes.inc({ outcome: 'refused' })
      o.logger.warn('A GitHub event could not wake a workspace that watches it', { event: 'runner_github_wake_refused', ...fields, reason: err.reason })
    }
  }
  return out
}

const registered = new WeakMap<GitEventBus, () => void>()

/**
 * Subscribes the GitHub wakes to the bus (worker role). Registering again on the same bus replaces the earlier
 * subscription (a test that starts platform-api twice in one process). Returns the function that removes it.
 */
export function registerRunnerGitHubWakes(o: RunnerGitHubWakesOptions): () => void {
  registered.get(o.bus)?.()
  // GitHub's events, GitLab's merge requests (RUN-19), and the pull requests of Azure DevOps (RPO-3.3) and Bitbucket (RPO-4)
  const off = o.bus.subscribe(GITHUB_WAKE_SUBSCRIBER, {}, async (e) => {
    await tellRunning(o, e)
    await wakeForGitEvent(o, e)
  })
  let removed = false
  const remove = () => {
    if (removed) return
    removed = true
    off()
    if (registered.get(o.bus) === remove) registered.delete(o.bus)
  }
  registered.set(o.bus, remove)
  return remove
}
