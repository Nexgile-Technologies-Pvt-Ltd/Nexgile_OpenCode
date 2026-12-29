/**
 * The jobs of SPC-13 (PLT-02):
 *
 * - `specs.repo_sync.export` (dedupe key `export:<exportId>`, 3 attempts) runs or resumes an export from the step it
 *   reached (export.ts). While the `specs.repo_sync` kill switch is off for the organisation, a queued export fails
 *   with `feature_disabled` before it calls GitHub.
 * - `specs.repo_sync.sweep` (hourly) marks exports left `running` for 15 minutes `failed` (`abandoned`), which frees
 *   the project and repository for the next export.
 * - `specs.repo_sync.follow` (daily, RUN-19) reads the pull request of each open export to a repository of a connection
 *   (GitLab; Azure DevOps with RPO-3.2), so a connection without a webhook (or a delivery that never came) still sees its
 *   merges: merged, the export's files become sync states as the `Merge Request Hook` would make them; closed, the
 *   exports are `closed`. An organisation with the kill switch off, or a pull request its host cannot be asked about now,
 *   is left for the next day.
 * - `specs.repo_sync.merged` (once for each merge) reads the export's files at the merge commit. A reviewer may have changed
 *   some of them on its branch: their paths are kept with the export, and the spec's page says that the repository changed
 *   them, where it would only have said "In sync".
 * - `specs.repo_sync.pushed` (for a push to the default branch) keeps which documents are another text there (pushes.ts).
 */
import { ApiError } from '../../http/errors.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import { REPO_SYNC_LIMITS } from '@nexgile/platform-client'
import { EXPORT_JOB, EXPORT_MAX_ATTEMPTS, failExport, repoRefOf, rootsOfRepo, runExport, type ExportEnv } from './export.ts'
import { abandonStaleExports, connectedRepository, getExport, openHostExports, staleExportTargets, syncStates, updateExport } from './store.ts'
import { closeExports, MERGED_JOB } from './webhook.ts'
import { registerRepoSyncPushJob } from './pushes.ts'

export const SWEEP_JOB = 'specs.repo_sync.sweep'
export const SWEEP_EVERY_SECONDS = 3600
export const FOLLOW_JOB = 'specs.repo_sync.follow'
export const FOLLOW_EVERY_SECONDS = 86_400

export interface RepoSyncJobDeps {
  env: () => ExportEnv
  /** The `specs.repo_sync` kill switch for an organisation. */
  enabled: (orgId: string) => boolean
}

export function registerRepoSyncJobs(registry: JobRegistry, deps: RepoSyncJobDeps): void {
  if (registry.has(EXPORT_JOB)) return
  registry.register(EXPORT_JOB, {
    samplePayload: { orgId: '00000000-0000-4000-8000-000000000001', exportId: '00000000-0000-4000-8000-000000000002' },
    maxAttempts: EXPORT_MAX_ATTEMPTS,
    async handler(payload, ctx) {
      const orgId = String(payload.orgId)
      const exportId = String(payload.exportId)
      const env = deps.env()
      if (!deps.enabled(orgId)) {
        const row = await env.db.withOrg(orgId, (tx) => getExport(tx, exportId), { name: 'specs.repo_sync.export.read' })
        if (row?.status === 'running') await failExport(env, orgId, exportId, row.step, new ApiError('feature_disabled'), null)
        return
      }
      await runExport(env, orgId, exportId, ctx)
    },
  })
  registry.register(SWEEP_JOB, {
    samplePayload: {},
    schedule: { everySeconds: SWEEP_EVERY_SECONDS },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const env = deps.env()
      const cutoff = new Date(ctx.now().getTime() - REPO_SYNC_LIMITS.abandonedAfterMinutes * 60_000)
      for (const t of await staleExportTargets(ctx.db, cutoff)) {
        const ids = await ctx.db.withOrg(t.orgId, (tx) => abandonStaleExports(tx, t.projectId, t.repositoryId, cutoff), { name: 'specs.repo_sync.sweep.abandon' })
        for (const id of ids) ctx.log.warn('An export was left running and is abandoned', { event: 'specs.repo.export_failed', export_id: id, error: 'abandoned' })
        if (ids.length > 0) env.metrics?.exports?.inc({ result: 'abandoned', provider: t.provider ?? '' }, ids.length)
      }
    },
  })
  registry.register(MERGED_JOB, {
    samplePayload: { orgId: '00000000-0000-4000-8000-000000000001', exportIds: ['00000000-0000-4000-8000-000000000002'], commitSha: '0'.repeat(40) },
    maxAttempts: 5,
    async handler(payload) {
      const orgId = String(payload.orgId)
      if (deps.enabled(orgId)) await lookAtMerge(deps.env(), orgId, (payload.exportIds as string[]).map(String), String(payload.commitSha))
    },
  })
  registerRepoSyncPushJob(registry, deps)
  registry.register(FOLLOW_JOB, {
    samplePayload: {},
    schedule: { everySeconds: FOLLOW_EVERY_SECONDS },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const env = deps.env()
      const followed = await followOpenHostExports(env, ctx.db, deps.enabled, ctx.log)
      ctx.log.info('The open export pull requests of connected hosts were read', { event: 'specs.repo.export_followed', ...followed })
    },
  })
}

/** What the paths of one export may take of `error_details` (64 KB as jsonb). */
const MERGED_PATHS_BYTES = 48 * 1024

/** Keeps with each export of a merged pull request the paths of its files that are another text, or gone, at the merge commit. */
export async function lookAtMerge(env: Pick<ExportEnv, 'db' | 'host'>, orgId: string, exportIds: readonly string[], commitSha: string): Promise<string[]> {
  const read = await env.db.withOrg(
    orgId,
    async (tx) => {
      const exports = (await Promise.all(exportIds.map((id) => getExport(tx, id)))).filter((ex) => ex?.status === 'merged').map((ex) => ex!)
      if (exports.length === 0) return null
      const repo = await connectedRepository(tx, exports[0]!.projectId, exports[0]!.repositoryId)
      return { exports, repo, states: [...(await syncStates(tx, repo.id)).values()].filter((s) => s.baseCommitSha === commitSha) }
    },
    { name: 'specs.repo_sync.merged.read' },
  )
  // nothing rests on the merge any more, such as after an import, or the repository is no longer connected
  if (!read || read.repo.removed || read.states.length === 0) return []
  const host = env.host(orgId, read.repo)
  const ref = repoRefOf(orgId, read.repo)
  const commit = await host.getCommit(ref, commitSha)
  if (!commit) return []
  const there = new Map((await host.readTree(ref, commit.treeSha, rootsOfRepo(read.repo), read.states.map((s) => s.path))).map((f) => [f.path, f.sha]))
  const changed = new Set(read.states.filter((s) => there.get(s.path) !== s.baseBlobSha).map((s) => s.path))
  if (changed.size === 0) return []
  await env.db.withOrg(
    orgId,
    async (tx) => {
      for (const ex of read.exports) {
        let bytes = 0
        const files = ex.files.filter((f) => changed.has(f.path) && (bytes += Buffer.byteLength(f.path) + 100) <= MERGED_PATHS_BYTES)
        // the exported blob too: an import of this very commit brings the sides together without a newer commit
        if (files.length > 0) await updateExport(tx, ex.id, { errorDetails: { commitSha, changed: files.map((f) => ({ path: f.path, blobSha: f.blobSha })) } })
      }
    },
    { name: 'specs.repo_sync.merged.write' },
  )
  return [...changed].sort()
}

/** The daily follow-up (see the file comment): how many merge requests were read, merged, closed and left unread. */
export async function followOpenHostExports(
  env: Pick<ExportEnv, 'db' | 'host' | 'logger'>,
  db: ExportEnv['db'],
  enabled: (orgId: string) => boolean,
  log: Pick<ExportEnv['logger'], 'warn'>,
): Promise<{ read: number; merged: number; closed: number; unread: number }> {
  const out = { read: 0, merged: 0, closed: 0, unread: 0 }
  for (const t of await openHostExports(db)) {
    if (!enabled(t.orgId)) continue
    try {
      const repo = await env.db.withOrg(t.orgId, (tx) => connectedRepository(tx, t.projectId, t.repositoryId), { name: 'specs.repo_sync.follow.repository' })
      const host = env.host(t.orgId, repo)
      const pr = await host.readPullRequest?.(repoRefOf(t.orgId, repo), t.prNumber)
      out.read += 1
      if (!pr || pr.state === 'open' || pr.branch !== t.branch) continue
      const changed = await closeExports(env, { orgId: t.orgId, gitRepositoryId: t.gitRepositoryId, deliveryId: null, provider: t.provider }, { number: t.prNumber, branch: t.branch, merged: pr.state === 'merged', mergeCommitSha: pr.mergeCommitSha })
      if (changed > 0) out[pr.state === 'merged' ? 'merged' : 'closed'] += 1
    } catch (err) {
      out.unread += 1
      log.warn('An export pull request could not be read', { event: 'specs.repo.export_follow_failed', org_id: t.orgId, pr_number: t.prNumber, error: err instanceof Error ? err.name : 'unknown' })
    }
  }
  return out
}
