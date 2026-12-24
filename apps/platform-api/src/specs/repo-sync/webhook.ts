/**
 * The webhook follow-up of SPC-13 (step 8): a `GitEventBus` subscriber (`specs.repo-sync`, GitHub `pull_request`
 * events) for the export pull requests this service opened. A `closed` event for a pull request whose head branch and
 * number are an export's: merged, each exported file's sync state becomes what the export committed (the `export`
 * version's text, its blob and the merge commit), so the next export and import start from it, and the exports are
 * `merged`; closed without merging, they are `closed`. A pull request of any other branch changes nothing.
 *
 * Idempotent by delivery: only exports still `opened` or `updated` are changed, and a sync state is set to the same
 * values again on a redelivery.
 *
 * RUN-19: the same for PLT-06's GitLab `Merge Request Hook` (`object_attributes.action` `merge` or `close`, the merge
 * request's `iid` as the number and `source_branch` as the branch). The commit the target branch holds it as is
 * `merge_commit_sha`, else `squash_commit_sha`, else (a fast-forward merge) `last_commit.id`. Without a webhook, the
 * daily `specs.repo_sync.follow` job reads the merge requests of open GitLab exports (`followMergeRequests`).
 *
 * RPO-3.3, RPO-4: the same for a pull request that Azure DevOps or Bitbucket says is merged or closed without that.
 */
import { createJobQueue, type Db } from '@nexgile/db'
import type { GitEvent, GitEventBus } from '../../modules/git/event-bus.ts'
import { HOST_PULL_REQUEST_EVENTS, hostPullRequestOf, saysPullRequests } from '../../modules/git/host-pull-requests.ts'
import type { Logger } from '../../observability/logger.ts'
import { mergedAs } from './gitlab-host-client.ts'
import { exportedText, exportsOfPullRequest, putSyncState, updateExport } from './store.ts'

export const REPO_SYNC_SUBSCRIBER = 'specs.repo-sync'
/** Looks at what a merge brought in: reviewers change files on the export's branch too (jobs.ts). */
export const MERGED_JOB = 'specs.repo_sync.merged'

export interface RepoSyncWebhookOptions {
  bus: GitEventBus
  db: Db
  logger: Pick<Logger, 'info' | 'warn'>
}

export interface PullRequestClosed {
  number: number
  branch: string
  merged: boolean
  mergeCommitSha: string | null
}

/** The merged or closed merge request of a GitLab `Merge Request Hook`, or null for any other action or shape. */
export function closedMergeRequest(e: Pick<GitEvent, 'event' | 'action' | 'payload'>): PullRequestClosed | null {
  if (e.event !== 'Merge Request Hook' || (e.action !== 'merge' && e.action !== 'close')) return null
  const attributes = (e.payload as { object_attributes?: Record<string, unknown> } | null)?.object_attributes
  const iid = attributes?.iid
  const branch = attributes?.source_branch
  if (typeof iid !== 'number' || !Number.isSafeInteger(iid) || iid <= 0 || typeof branch !== 'string') return null
  const merged = e.action === 'merge'
  return { number: iid, branch, merged, mergeCommitSha: merged ? mergedAs({ merge_commit_sha: attributes?.merge_commit_sha, squash_commit_sha: attributes?.squash_commit_sha, last_commit: attributes?.last_commit }) : null }
}

/** The merged or closed pull request of an event of Azure DevOps or Bitbucket, or null for any other. */
function closedHostPullRequest(e: Pick<GitEvent, 'provider' | 'event' | 'payload'>): PullRequestClosed | null {
  const pr = hostPullRequestOf(e)
  if (!pr || pr.state === 'open') return null
  return { number: pr.number, branch: pr.branch, merged: pr.state === 'merged', mergeCommitSha: pr.mergeCommitSha }
}

/** The closed pull request of a `pull_request` delivery (or a GitLab merge request's, or one of Azure DevOps or Bitbucket), or null for any other action or shape. */
export function closedPullRequest(e: Pick<GitEvent, 'event' | 'action' | 'payload'> & { provider?: GitEvent['provider'] }): PullRequestClosed | null {
  if (e.provider && saysPullRequests(e.provider)) return closedHostPullRequest({ ...e, provider: e.provider })
  if (e.provider === 'gitlab' || e.event === 'Merge Request Hook') return closedMergeRequest(e)
  if (e.event !== 'pull_request' || e.action !== 'closed') return null
  const p = e.payload as { number?: unknown; pull_request?: { number?: unknown; merged?: unknown; merge_commit_sha?: unknown; head?: { ref?: unknown } } } | null
  const pr = p?.pull_request
  const number = typeof p?.number === 'number' ? p.number : typeof pr?.number === 'number' ? pr.number : null
  const branch = typeof pr?.head?.ref === 'string' ? pr.head.ref : null
  if (number === null || branch === null) return null
  const sha = typeof pr?.merge_commit_sha === 'string' && /^[0-9a-f]{40,64}$/.test(pr.merge_commit_sha) ? pr.merge_commit_sha : null
  return { number, branch, merged: pr?.merged === true, mergeCommitSha: sha }
}

/** Handles one delivery (see the file comment); returns the exports it changed. */
export async function followPullRequest(o: Pick<RepoSyncWebhookOptions, 'db' | 'logger'>, e: GitEvent): Promise<number> {
  const pr = closedPullRequest(e)
  if (!pr || !e.repositoryId) return 0
  return closeExports(o, { orgId: e.orgId, gitRepositoryId: e.repositoryId, deliveryId: e.deliveryId, provider: e.provider }, pr)
}

/** The exports of a merged or closed pull request (or merge request): merged files become sync states. */
export async function closeExports(
  o: Pick<RepoSyncWebhookOptions, 'db' | 'logger'>,
  e: { orgId: string; gitRepositoryId: string; deliveryId: string | null; provider: GitEvent['provider'] },
  pr: PullRequestClosed,
): Promise<number> {
  if (!pr.branch.startsWith('nexgile/specs/')) return 0
  const gitRepositoryId = e.gitRepositoryId
  return o.db.withOrg(
    e.orgId,
    async (tx) => {
      const exports = await exportsOfPullRequest(tx, gitRepositoryId, pr.branch, pr.number)
      if (exports.length === 0) return 0
      let states = 0
      if (pr.merged && pr.mergeCommitSha) {
        // the pull request holds the last export's file at each path
        const files = new Map<string, { documentId: string; revision: number | null; blobSha: string; repositoryId: string }>()
        for (const ex of exports) for (const f of ex.files) if (f.documentId) files.set(f.path, { documentId: f.documentId, revision: f.revision, blobSha: f.blobSha, repositoryId: ex.repositoryId })
        for (const [path, f] of files) {
          const text = await exportedText(tx, f.documentId, f.revision, f.blobSha)
          if (text === null) continue // its version was pruned: the next sync finds the base again
          const live = await tx.named('specs.repo_sync.webhook.document')<{ id: string }>`
            select id from spec_documents where org_id = ${tx.orgId} and id = ${f.documentId} and deleted_at is null`
          if (live.length === 0) continue
          await putSyncState(tx, f.repositoryId, { documentId: f.documentId, path, baseMarkdown: text, baseBlobSha: f.blobSha, baseCommitSha: pr.mergeCommitSha })
          states += 1
        }
      }
      for (const ex of exports) await updateExport(tx, ex.id, { status: pr.merged ? 'merged' : 'closed' })
      if (states > 0) {
        const payload = { orgId: e.orgId, exportIds: exports.map((ex) => ex.id), commitSha: pr.mergeCommitSha }
        await createJobQueue(o.db).enqueue({ kind: MERGED_JOB, orgId: e.orgId, payload, dedupeKey: `${MERGED_JOB}:${exports[0]!.id}` }, tx)
      }
      o.logger.info(pr.merged ? 'An export pull request was merged' : 'An export pull request was closed', {
        event: pr.merged ? 'specs.repo.export_merged' : 'specs.repo.export_closed',
        org_id: e.orgId,
        pr_number: pr.number,
        exports: exports.length,
        sync_states: states,
        delivery_id: e.deliveryId,
        provider: e.provider,
      })
      return exports.length
    },
    { name: 'specs.repo_sync.webhook' },
  )
}

const registered = new WeakMap<GitEventBus, () => void>()

/**
 * Subscribes the follow-up to the bus (worker role, where the `github.webhook` job runs). Registering again on the
 * same bus replaces the earlier subscription (a test that starts platform-api twice). Returns the function that
 * removes it.
 */
export function registerRepoSyncPullRequests(o: RepoSyncWebhookOptions): () => void {
  registered.get(o.bus)?.()
  // GitHub's pull_request, GitLab's Merge Request Hook (RUN-19), Azure DevOps' (RPO-3.3) and Bitbucket's (RPO-4)
  const off = o.bus.subscribe(REPO_SYNC_SUBSCRIBER, { events: ['pull_request', 'Merge Request Hook', ...HOST_PULL_REQUEST_EVENTS] }, async (e) => {
    await followPullRequest(o, e)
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
