/**
 * Where a spec stands with each repository connected to its project (SPC-13 step 6, `specs.repoStatus.get`), for the
 * spec page's status line: "In sync with main at abc1234", "Export PR #12 open", "Repository changed since last
 * sync: Import". Read from the database only, never from GitHub:
 *
 * - `sync`: the newest sync state of the spec's documents (an applied import or a merged export pull request), with
 *   the branch when known: the import's ref when it read that commit, else the base branch of the newest merged export;
 * - `changedHere`: documents whose text is not the last sync's (a document never synced counts);
 * - `lastExport`: the newest export that took the spec;
 * - `changedThere`: the spec's paths that the newest import preview (still waiting) found changed in the repository,
 *   or that the newest export refused with `repository_changed`, whichever is newer and newer than the last sync; after
 *   an applied import, the documents it left out, whose text in the repository is another one than here. `sync` is then
 *   where those stand, not the commit of that import. After a merge, the files that a reviewer changed on the export's
 *   branch (`specs.repo_sync.merged`, jobs.ts), until an import or another merge brings the two sides together. And always
 *   the files that a push to the default branch changed since the last sync (`specs.repo_sync.pushed`, pushes.ts).
 */
import type { OrgTx } from '@nexgile/db'
import { REPO_SYNC_LIMITS, type GitProvider, type SpecExportStatus, type SpecRepoStatus, type SpecRepoStatusList } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { isArchivedSql } from './unread.ts'

/** Import results that change the spec's document or add one (`unchanged` and `refused` do not). */
const CHANGING = ['new', 'fast_forward', 'tasks_status_only', 'merged', 'conflict']
/** Why an import leaves out a document that is another one in the repository: the two sides then do not agree at its commit. */
const LEFT_OUT = ['document_locked', 'too_large', 'not_a_file', 'invalid_text', 'type_changed']

export async function specRepoStatus(tx: OrgTx, specId: string): Promise<SpecRepoStatusList & { projectId: string }> {
  const specs = await tx.named('specs.repo_sync.status.spec')<{ projectId: string; slug: string }>`
    select project_id as "projectId", slug from specs where org_id = ${tx.orgId} and id = ${specId} and deleted_at is null`
  const spec = specs[0]
  if (!spec) throw new ApiError('not_found')

  const repos = await tx.named('specs.repo_sync.status.repositories')<{ id: string; fullName: string; provider: GitProvider; defaultBranch: string | null; removed: boolean; archived: boolean; specsRoot: string }>`
    select c.id, r.full_name as "fullName", r.provider, r.default_branch as "defaultBranch", (r.removed_at is not null) as removed, ${isArchivedSql(tx)} as archived, c.specs_root as "specsRoot"
    from spec_project_repositories c join repositories r on r.id = c.git_repository_id and r.org_id = c.org_id
    where c.org_id = ${tx.orgId} and c.project_id = ${spec.projectId} and r.provider <> 'import'
    order by c.created_at, c.id`
  if (repos.length === 0) return { projectId: spec.projectId, repositories: [] }

  const docs = await tx.named('specs.repo_sync.status.documents')<{ id: string }>`
    select id from spec_documents where org_id = ${tx.orgId} and spec_id = ${specId} and deleted_at is null`
  // the text is compared here, so neither side's text leaves the database
  const states = await tx.named('specs.repo_sync.status.states')<{ repositoryId: string; documentId: string; path: string; blobSha: string; same: boolean; commitSha: string; changedAtCommit: string | null; at: Date }>`
    select s.repository_id as "repositoryId", s.document_id as "documentId", s.path, s.base_blob_sha as "blobSha", (s.base_markdown = d.markdown) as same, s.base_commit_sha as "commitSha",
           s.changed_there_commit_sha as "changedAtCommit", s.updated_at as at
    from spec_sync_states s join spec_documents d on d.org_id = s.org_id and d.id = s.document_id
    where s.org_id = ${tx.orgId} and d.spec_id = ${specId} and d.deleted_at is null`

  const exports = await tx.named('specs.repo_sync.status.exports')<{
    id: string
    repositoryId: string
    status: SpecExportStatus
    baseBranch: string
    prNumber: number | null
    prUrl: string | null
    error: string | null
    errorDetails: Record<string, unknown> | null
    paths: unknown
    at: Date
  }>`
    select distinct on (repository_id) id, repository_id as "repositoryId", status, base_branch as "baseBranch", pr_number as "prNumber", pr_url as "prUrl",
           error, error_details - 'paths' as "errorDetails", error_details -> 'paths' as paths, created_at as at
    from spec_exports
    where org_id = ${tx.orgId} and project_id = ${spec.projectId} and ${specId}::uuid = any(spec_ids)
    order by repository_id, created_at desc, id desc`
  const merged = await tx.named('specs.repo_sync.status.merged')<{ repositoryId: string; baseBranch: string; changed: unknown; commitSha: string | null }>`
    select distinct on (repository_id) repository_id as "repositoryId", base_branch as "baseBranch", error_details -> 'changed' as changed, error_details ->> 'commitSha' as "commitSha"
    from spec_exports
    where org_id = ${tx.orgId} and project_id = ${spec.projectId} and status = 'merged' and ${specId}::uuid = any(spec_ids)
    order by repository_id, updated_at desc, id desc`
  // the newest import of each repository, with only the spec's files' paths and results (never the plan's text)
  const imports = await tx.named('specs.repo_sync.status.imports')<{ id: string; repositoryId: string; ref: string; commitSha: string | null; status: string; files: Array<{ path: string; status: string; reason: string | null }>; at: Date }>`
    select distinct on (i.repository_id) i.id, i.repository_id as "repositoryId", i.ref, i.commit_sha as "commitSha", i.status, i.created_at as at,
           (select coalesce(jsonb_agg(jsonb_build_object('path', f ->> 'path', 'status', f ->> 'status', 'reason', f ->> 'reason')), '[]'::jsonb)
              from jsonb_array_elements(i.plan) f where f ->> 'spec' = ${spec.slug}) as files
    from spec_imports i
    where i.org_id = ${tx.orgId} and i.project_id = ${spec.projectId} and i.status <> 'discarded'
    order by i.repository_id, i.created_at desc, i.id desc`
  const appliedRefs = await tx.named('specs.repo_sync.status.applied')<{ repositoryId: string; ref: string; commitSha: string }>`
    select distinct on (repository_id, commit_sha) repository_id as "repositoryId", ref, commit_sha as "commitSha"
    from spec_imports
    where org_id = ${tx.orgId} and project_id = ${spec.projectId} and status = 'applied' and commit_sha is not null
    order by repository_id, commit_sha, created_at desc`

  const repositories = repos.map((repo): SpecRepoStatus => {
    const mine = states.filter((s) => s.repositoryId === repo.id)
    const newestOf = (of: typeof mine) => of.reduce<(typeof mine)[number] | null>((a, s) => (!a || s.at > a.at ? s : a), null)
    const synced = newestOf(mine)
    const exp = exports.find((e) => e.repositoryId === repo.id) ?? null
    const imp = imports.find((i) => i.repositoryId === repo.id) ?? null
    const prefix = `${repo.specsRoot}/${spec.slug}/`
    const syncedAt = synced?.at.getTime() ?? 0
    // an applied import stands until something else is agreed on: a newer import, or an export of ours that was merged
    const stands = imp !== null && imp.status === 'applied' && (synced === null || synced.commitSha === imp.commitSha || imp.at.getTime() > syncedAt)
    const leftOut = stands ? imp.files.filter((f) => f.status === 'refused' && f.reason !== null && LEFT_OUT.includes(f.reason)).map((f) => f.path) : []
    const newest = leftOut.length > 0 ? (newestOf(mine.filter((s) => s.commitSha !== imp?.commitSha)) ?? synced) : synced
    const ref = newest ? (appliedRefs.find((a) => a.repositoryId === repo.id && a.commitSha === newest.commitSha)?.ref ?? merged.find((m) => m.repositoryId === repo.id)?.baseBranch ?? null) : null
    // what the repository changed: the newer of the waiting preview and the refused export, if newer than the sync
    let changedThere = leftOut
    let changedAt = 0
    if (imp && (imp.status === 'previewed' || imp.status === 'failed') && imp.at.getTime() > syncedAt) {
      changedThere = imp.files.filter((f) => CHANGING.includes(f.status)).map((f) => f.path)
      changedAt = imp.at.getTime()
    }
    if (exp && exp.error === 'repository_changed' && exp.at.getTime() > Math.max(syncedAt, changedAt) && Array.isArray(exp.paths)) {
      changedThere = exp.paths.filter((p): p is string => typeof p === 'string' && p.startsWith(prefix))
    }
    // what a reviewer changed on the export's branch before it was merged, until an import or another merge brings it here
    const merge = merged.find((m) => m.repositoryId === repo.id)
    if (changedThere.length === 0 && merge && Array.isArray(merge.changed)) {
      const files = merge.changed as Array<{ path: string; blobSha: string }>
      changedThere = files.filter((f) => mine.some((s) => s.path === f.path && s.blobSha === f.blobSha && s.commitSha === merge.commitSha)).map((f) => f.path)
    }
    // a preview that waits, unless a push came after the commit it read
    const pushed = mine.filter((s) => s.changedAtCommit !== null)
    const waiting = imp && imp.status === 'previewed' && changedThere.length > 0 && changedAt > 0 && !pushed.some((s) => s.changedAtCommit !== imp.commitSha)
    changedThere = [...new Set([...changedThere, ...pushed.map((s) => s.path)])]
    return {
      repositoryId: repo.id,
      repository: repo.fullName,
      provider: repo.provider,
      defaultBranch: repo.defaultBranch,
      removed: repo.removed,
      ...(repo.archived ? { archived: true as const } : {}),
      specsRoot: repo.specsRoot,
      sync: newest ? { ref, commitSha: newest.commitSha, at: newest.at.toISOString() } : null,
      documents: docs.length,
      synced: mine.length,
      changedHere: docs.length - mine.filter((s) => s.same).length,
      lastExport: exp
        ? {
            id: exp.id,
            status: exp.status,
            baseBranch: exp.baseBranch,
            pullRequest: exp.prNumber !== null && exp.prUrl !== null ? { number: exp.prNumber, url: exp.prUrl } : null,
            error: exp.error,
            errorDetails: exp.error === null ? null : exp.errorDetails,
            at: exp.at.toISOString(),
          }
        : null,
      changedThere: changedThere.slice(0, REPO_SYNC_LIMITS.filesPerTransfer),
      pendingImport: waiting ? { id: imp.id, ref: imp.ref } : null,
    }
  })
  return { projectId: spec.projectId, repositories }
}
