/**
 * The repository sync of an installation (PLT-05 step 8): `GET /installation/repositories?per_page=100` with an
 * installation token (the `repository_sync` set, metadata read), every page; the answer is upserted and the
 * installation's repositories missing from it are marked removed. It runs after an install, after an
 * `installation_repositories.added` webhook, when an admin asks (`POST …/repositories/sync`, at most once per 5 minutes
 * per installation), and every 6 hours for every installation as a safety net for missed webhooks.
 *
 * A rate limit reschedules the job at GitHub's reset time (`RetryJobAt`); any other failure is retried with the
 * queue's backoff. The list endpoint keeps serving the last synced rows meanwhile.
 */
import type { OrgTx, Tx } from '@nexgile/db'
import type { RepositoriesRemoved } from '../hooks.ts'
import type { GitServices } from '../index.ts'
import { GitHubRateLimitError } from './client.ts'
import { GitHubInstallationUnavailableError } from './tokens.ts'
import { getInstallation, removeMissingRepositories, updateInstallationDetails, upsertRepositories, type GitHubRepoInput } from './store.ts'
import { RetryJobAt } from '../../../jobs/registry.ts'

export const SYNC_JOB = 'github.repositories.sync'
export const SYNC_ALL_JOB = 'github.repositories.sync_all'
export const REPOSITORIES_REMOVED_JOB = 'git.repositories.removed'
/** The safety-net sync of every installation. */
export const SYNC_ALL_EVERY_SECONDS = 6 * 3600

export type SyncTrigger = 'install' | 'api' | 'schedule' | 'webhook' | 'seed'

export interface SyncResult {
  total: number
  added: number
  updated: number
  removed: number
}

interface GitHubRepoJson {
  id?: unknown
  full_name?: unknown
  default_branch?: unknown
  private?: unknown
  archived?: unknown
  html_url?: unknown
  clone_url?: unknown
  pushed_at?: unknown
}

const str = (v: unknown, max: number): string | null => (typeof v === 'string' && v.length > 0 && v.length <= max ? v : null)

/** GitHub's `pushed_at`: ISO text (REST), or epoch seconds (push webhooks). */
export function pushedAtOf(v: unknown): string | null {
  if (typeof v === 'number' && Number.isFinite(v) && v > 0) return new Date(v * 1000).toISOString()
  if (typeof v === 'string' && !Number.isNaN(Date.parse(v))) return new Date(Date.parse(v)).toISOString()
  return null
}

/** A repository of GitHub's REST answer as this module keeps it, or null when a field is missing or too long. */
export function repoInputOf(r: unknown): GitHubRepoInput | null {
  if (!r || typeof r !== 'object') return null
  const o = r as GitHubRepoJson
  const id = typeof o.id === 'number' && Number.isSafeInteger(o.id) && o.id > 0 ? String(o.id) : typeof o.id === 'string' && /^\d{1,20}$/.test(o.id) ? o.id : null
  const fullName = str(o.full_name, 512)
  const htmlUrl = str(o.html_url, 2048)
  const cloneUrl = str(o.clone_url, 2048)
  if (!id || !fullName || fullName.length < 3 || !fullName.includes('/') || !htmlUrl || !cloneUrl || typeof o.private !== 'boolean') return null
  return {
    externalId: id,
    fullName,
    defaultBranch: str(o.default_branch, 255),
    private: o.private,
    archived: o.archived === true,
    htmlUrl,
    cloneUrl,
    pushedAt: pushedAtOf(o.pushed_at),
  }
}

/**
 * Enqueues the hooks of a removal (`git.repositories.removed`) in the transaction that marked the rows removed:
 * the job reads the ids marked at `removedAt`, so a payload stays small for any number of repositories.
 */
export async function enqueueRepositoriesRemoved(git: GitServices, tx: OrgTx, installationId: string, removedAt: Date, reason: RepositoriesRemoved['reason'], byUserId: string | null = null): Promise<void> {
  await git.queue.enqueue(
    {
      kind: REPOSITORIES_REMOVED_JOB,
      payload: { installation_id: installationId, removed_at: removedAt.toISOString(), reason, by_user_id: byUserId },
      dedupeKey: `${REPOSITORIES_REMOVED_JOB}:${installationId}:${removedAt.getTime()}`,
    },
    tx,
  )
}

/** Enqueues a sync of one installation (in `tx` when given; at `runAt`, else at once). `key` makes the dedupe key unique per cause. */
export async function enqueueSync(git: GitServices, orgId: string, installationId: string, trigger: SyncTrigger, key: string, tx?: Tx & { orgId?: string }, runAt?: Date): Promise<string> {
  return git.queue.enqueue(
    { kind: SYNC_JOB, orgId, payload: { installation_id: installationId, trigger }, dedupeKey: `${SYNC_JOB}:${installationId}:${trigger}:${key}`, ...(runAt ? { runAt } : {}) },
    tx,
  )
}

/**
 * Syncs one installation. Returns null (and changes nothing) when the installation is unknown, removed or
 * suspended. Throws `RetryJobAt` on a rate limit and the client's errors otherwise.
 */
export async function syncInstallation(git: GitServices, orgId: string, installationId: string, trigger: SyncTrigger, opts: { requestId?: string | null } = {}): Promise<SyncResult | null> {
  const { tokens } = git.requireApp()
  const inst = await git.db.withOrg(orgId, (tx) => getInstallation(tx, installationId), { name: 'git.sync.installation' })
  if (!inst || inst.removedAt || inst.suspendedAt) return null
  // the list is as old as the question: an event that comes while GitHub answers knows better
  const at = new Date(git.now())
  let repos: GitHubRepoInput[]
  const seenSelection: { value: 'all' | 'selected' | null } = { value: null }
  try {
    const token = await tokens.installationToken({ orgId, installationId, permissionSet: 'repository_sync', purpose: 'platform', requestId: opts.requestId ?? null })
    let skipped = 0
    const raw = await git.client.paginate<{ repositories?: unknown[]; repository_selection?: unknown }, unknown>(
      { endpoint: 'installation.repositories', path: '/installation/repositories', query: { per_page: 100 }, auth: { kind: 'token', token: token.token }, rateLimitKey: inst.externalId },
      (page) => {
        if (page?.repository_selection === 'all' || page?.repository_selection === 'selected') seenSelection.value = page.repository_selection
        return page?.repositories
      },
    )
    repos = []
    const seen = new Set<string>()
    for (const r of raw) {
      const input = repoInputOf(r)
      if (!input) skipped += 1
      else if (!seen.has(input.externalId)) {
        seen.add(input.externalId)
        repos.push(input)
      }
    }
    if (skipped > 0) git.logger.warn('GitHub listed repositories this module cannot keep', { event: 'github_sync_skipped', installation_id: installationId, skipped })
  } catch (err) {
    if (err instanceof GitHubInstallationUnavailableError) return null
    if (err instanceof GitHubRateLimitError) {
      git.logger.warn('GitHub rate limit: the sync waits for the reset time', { event: 'github_api_error', endpoint: err.endpoint, status: err.status, reset_at: new Date(err.resetAt).toISOString() })
      throw new RetryJobAt(new Date(err.resetAt), `GitHub rate limit until ${new Date(err.resetAt).toISOString()}`)
    }
    throw err
  }
  return git.db.withOrg(
    orgId,
    async (tx) => {
      const cur = await getInstallation(tx, installationId)
      // Detached or suspended while GitHub answered: keep what is stored.
      if (!cur || cur.removedAt || cur.suspendedAt) return null
      const up = await upsertRepositories(tx, installationId, 'github', repos, at)
      const removedIds = await removeMissingRepositories(tx, installationId, repos.map((r) => r.externalId), at)
      const selection = seenSelection.value
      if (selection && selection !== cur.repositorySelection) await updateInstallationDetails(tx, installationId, { repositorySelection: selection }, at)
      if (removedIds.length > 0) await enqueueRepositoriesRemoved(git, tx, installationId, at, 'sync')
      const result: SyncResult = { total: repos.length, added: up.added, updated: up.updated, removed: removedIds.length }
      await git.auditSink.record(
        {
          action: 'git.repositories.synced',
          orgId,
          actor: { type: 'system', id: null },
          target: { type: 'git_installation', id: installationId },
          outcome: 'success',
          details: { provider: 'github', external_id: cur.externalId, trigger, ...result },
          requestId: opts.requestId ?? null,
        },
        tx,
      )
      return result
    },
    { name: 'git.sync.store' },
  )
}
