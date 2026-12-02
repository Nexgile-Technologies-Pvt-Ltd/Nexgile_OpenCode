/**
 * Pushes to a default branch refresh the code index (SAG-07 step 4). `registerCodeIndexPushes` subscribes to PLT-05's
 * Git event bus (worker role, main.ts) for GitHub `push` events. For a push to the default branch of a repository
 * (`refs/heads/<default>`, the payload's `repository.default_branch`, else `repositories.default_branch`; not a deletion: `after` all zeros or `deleted: true`), it enqueues one
 * PLT-02 job `code_index.refresh` per workspace that checks the repository out, with the organisation, payload
 * `{ workspaceId, repositoryId, commit }` and dedupe key `code-index:<workspaceId>:<repositoryId>:<commit>`, so a
 * redelivered webhook or a retried job adds nothing. Pushes to any other branch, tags, deletions and installation
 * events enqueue nothing.
 *
 * With OPS-16's `specs.code_index` off for the organisation nothing is enqueued (runners keep their index). The
 * subscriber logs `code_index.refresh_requested` per job it enqueued (ids and a short commit, never a branch or path).
 */
import { createJobQueue, type Db, type JobQueue } from '@nexgile/db'
import type { Logger } from '../observability/logger.ts'
import type { GitEvent, GitEventBus } from '../modules/git/event-bus.ts'
import { repositoryOf, workspacesOfRepository } from './store.ts'

export const CODE_INDEX_PUSH_SUBSCRIBER = 'code_index.pushes'
export const REFRESH_JOB = 'code_index.refresh'
/** A refresh job is tried this many times (a runner that cannot be reached; a stopped one is not a failure). */
export const REFRESH_MAX_ATTEMPTS = 4

const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/
const ZEROS = /^0+$/

/** The default branch the push payload names (`repository.default_branch`, GitHub's own at the time of the push). */
export function payloadDefaultBranch(payload: unknown): string | null {
  const b = (payload as { repository?: { default_branch?: unknown } } | null)?.repository?.default_branch
  return typeof b === 'string' && b.length > 0 && b.length <= 255 ? b : null
}

/** The pushed commit of a `push` payload to `defaultBranch`, or null (another branch, a tag, a deletion, a bad payload). */
export function pushedDefaultCommit(payload: unknown, defaultBranch: string | null): string | null {
  if (!defaultBranch || !payload || typeof payload !== 'object') return null
  const p = payload as { ref?: unknown; after?: unknown; deleted?: unknown }
  if (p.ref !== `refs/heads/${defaultBranch}`) return null
  if (p.deleted === true || typeof p.after !== 'string') return null
  const after = p.after.toLowerCase()
  if (ZEROS.test(after) || !COMMIT.test(after)) return null
  return after
}

export const refreshDedupeKey = (workspaceId: string, repositoryId: string, commit: string) => `code-index:${workspaceId}:${repositoryId}:${commit}`

export interface CodeIndexPushOptions {
  bus: GitEventBus
  db: Db
  logger: Logger
  /** OPS-16's `specs.code_index` for the organisation. */
  enabled: (orgId: string) => boolean
  /** The queue the refresh jobs go to; `createJobQueue(db)` by default. */
  queue?: JobQueue
}

/** Enqueues the refresh jobs of one event; returns the workspaces it enqueued a job for. */
export async function refreshesForPush(o: CodeIndexPushOptions, e: GitEvent): Promise<string[]> {
  if (e.provider !== 'github' || e.event !== 'push' || !e.repositoryId) return []
  // The payload is checked before the switch is read, so a push to another branch is never logged as skipped
  const ref = (e.payload as { ref?: unknown } | null)?.ref
  if (typeof ref !== 'string' || !ref.startsWith('refs/heads/')) return []
  if (!o.enabled(e.orgId)) {
    o.logger.info('A push was not sent to the code index: specs.code_index is off', { event: 'code_index.refresh_skipped', org_id: e.orgId, repository_id: e.repositoryId, reason: 'disabled' })
    return []
  }
  const queue = o.queue ?? createJobQueue(o.db)
  const repositoryId = e.repositoryId
  return o.db.withOrg(
    e.orgId,
    async (tx) => {
      const repo = await repositoryOf(tx, repositoryId)
      // GitHub's payload names the default branch as it was at the push; the synced column is the fallback
      const commit = repo ? pushedDefaultCommit(e.payload, payloadDefaultBranch(e.payload) ?? repo.defaultBranch) : null
      if (!commit) return []
      const out: string[] = []
      for (const ws of await workspacesOfRepository(tx, repositoryId)) {
        await queue.enqueue(
          { kind: REFRESH_JOB, orgId: e.orgId, payload: { workspaceId: ws.workspaceId, repositoryId, commit }, dedupeKey: refreshDedupeKey(ws.workspaceId, repositoryId, commit), maxAttempts: REFRESH_MAX_ATTEMPTS },
          tx,
        )
        out.push(ws.workspaceId)
        o.logger.info('A push to the default branch asks for a code index refresh', {
          event: 'code_index.refresh_requested',
          org_id: e.orgId,
          workspace_id: ws.workspaceId,
          repository_id: repositoryId,
          commit: commit.slice(0, 12),
          delivery_id: e.deliveryId,
        })
      }
      return out
    },
    { name: 'code_index.pushes' },
  )
}

const registered = new WeakMap<GitEventBus, () => void>()

/**
 * Subscribes the refreshes to the bus (worker role). Registering again on the same bus replaces the earlier
 * subscription (a test that starts platform-api twice in one process). Returns the function that removes it.
 */
export function registerCodeIndexPushes(o: CodeIndexPushOptions): () => void {
  registered.get(o.bus)?.()
  const off = o.bus.subscribe(CODE_INDEX_PUSH_SUBSCRIBER, { provider: 'github', events: ['push'] }, async (e) => {
    await refreshesForPush(o, e)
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
