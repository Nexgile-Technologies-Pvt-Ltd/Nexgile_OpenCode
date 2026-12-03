/**
 * The rows of SPC-13 (migration 0055): exports, the connected repository an export or import uses, the documents it
 * takes, and the sync state of each document and repository.
 *
 * Every function takes the caller's organisation transaction (`OrgTx`), so the rows of another organisation are never
 * read (row-level security and the `org_id` of each query), except `staleExportTargets`, the hourly sweep's
 * `system('retention.sweep')` read of where an export was left running.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { REPO_SYNC_LIMITS, type SpecExport, type SpecExportFile, type SpecExportFinding, type SpecExportStatus, type SpecExportStep } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { defaultResourceGrants, type ResourceGrantRegistry, type ResourceRef } from '../../authz/authorize.ts'
import { specsResolver } from '../authz.ts'
import type { LayoutDocument, LayoutSpec } from './layout.ts'

// ── the connected repository ────────────────────────────────────────────────

export interface ConnectedRepository {
  /** `spec_project_repositories.id`. */
  id: string
  projectId: string
  gitRepositoryId: string
  installationId: string
  provider: 'github' | 'gitlab' | 'generic'
  fullName: string
  owner: string
  name: string
  defaultBranch: string | null
  specsRoot: string
  steeringRoot: string
  removed: boolean
}

/** The project's connected repository `repositoryId`, or 404 (another project's, another organisation's, unknown). */
export async function connectedRepository(tx: OrgTx, projectId: string, repositoryId: string): Promise<ConnectedRepository> {
  const rows = await tx.named('specs.repo_sync.repository')<Omit<ConnectedRepository, 'owner' | 'name'>>`
    select c.id, c.project_id as "projectId", c.git_repository_id as "gitRepositoryId", r.installation_id as "installationId", r.provider,
           r.full_name as "fullName", r.default_branch as "defaultBranch", c.specs_root as "specsRoot", c.steering_root as "steeringRoot",
           (r.removed_at is not null) as removed
    from spec_project_repositories c join repositories r on r.id = c.git_repository_id and r.org_id = c.org_id
    where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and c.id = ${repositoryId}`
  const row = rows[0]
  if (!row) throw new ApiError('not_found', 'The repository is not connected to this project.')
  const [owner, name] = row.fullName.split('/')
  return { ...row, owner: owner ?? '', name: name ?? '' }
}

// ── what an export or archive takes ─────────────────────────────────────────

export interface Selection {
  project: { id: string; key: string; name: string; orgSlug: string }
  specs: LayoutSpec[]
  projectDocs: LayoutDocument[]
}

const uuidArray = (ids: readonly string[]) => `{${ids.join(',')}}`

/**
 * The project's live specs (all of them, or `specIds`, each of which must be one of them: 404 otherwise) with their
 * live documents, and, with `projectDocuments`, its live product, steering and system design documents.
 */
export async function loadSelection(tx: OrgTx, projectId: string, opts: { specIds?: readonly string[] | null; projectDocuments: boolean }): Promise<Selection> {
  const projects = await tx.named('specs.repo_sync.project')<{ id: string; key: string; name: string; orgSlug: string }>`
    select p.id, p.key, p.name, o.slug as "orgSlug" from spec_projects p join organizations o on o.id = p.org_id
    where p.org_id = ${tx.orgId} and p.id = ${projectId} and p.archived_at is null`
  const project = projects[0]
  if (!project) throw new ApiError('not_found')
  const ids = opts.specIds ? [...new Set(opts.specIds)] : null
  const specs = await tx.named('specs.repo_sync.specs')<{ id: string; slug: string; title: string; type: 'feature' | 'bugfix'; workflow: unknown }>`
    select id, slug, title, type, workflow from specs
    where org_id = ${tx.orgId} and project_id = ${projectId} and deleted_at is null
      and (${ids === null} or id = any(${uuidArray(ids ?? [])}::uuid[]))
    order by slug, id
    limit ${REPO_SYNC_LIMITS.specsPerTransfer + 1}`
  if (ids && specs.length !== ids.length) throw new ApiError('not_found', 'A spec is not one of this project.', { details: { missing: ids.filter((id) => !specs.some((s) => s.id === id)) } })
  if (specs.length > REPO_SYNC_LIMITS.specsPerTransfer) throw new ApiError('limit_reached', `An export holds at most ${REPO_SYNC_LIMITS.specsPerTransfer} specs: choose some.`, { details: { limit: 'specs_per_export', max: REPO_SYNC_LIMITS.specsPerTransfer } })
  const docs = await tx.named('specs.repo_sync.documents')<LayoutDocument & { specId: string | null }>`
    select id, spec_id as "specId", kind, name, markdown, revision::int as revision from spec_documents
    where org_id = ${tx.orgId} and project_id = ${projectId} and deleted_at is null
      and (spec_id = any(${uuidArray(specs.map((s) => s.id))}::uuid[])
           or (${opts.projectDocuments} and spec_id is null and kind in ('product', 'steering', 'system_design')))
    order by kind, name, id`
  return {
    project,
    specs: specs.map((s) => ({ ...s, documents: docs.filter((d) => d.specId === s.id).map(({ specId: _s, ...d }) => d) })),
    projectDocs: docs.filter((d) => d.specId === null).map(({ specId: _s, ...d }) => d),
  }
}

// ── sync states ─────────────────────────────────────────────────────────────

export interface SyncState {
  documentId: string
  path: string
  baseMarkdown: string
  baseBlobSha: string
  baseCommitSha: string
}

/** The sync states of the repository's documents, by document id. */
export async function syncStates(tx: OrgTx, repositoryId: string): Promise<Map<string, SyncState>> {
  const rows = await tx.named('specs.repo_sync.states')<SyncState>`
    select document_id as "documentId", path, base_markdown as "baseMarkdown", base_blob_sha as "baseBlobSha", base_commit_sha as "baseCommitSha"
    from spec_sync_states where org_id = ${tx.orgId} and repository_id = ${repositoryId}`
  return new Map(rows.map((r) => [r.documentId, r]))
}

/** Sets the sync state of a document and repository (the text both sides hold now). */
export async function putSyncState(tx: OrgTx, repositoryId: string, s: SyncState): Promise<void> {
  await tx.named('specs.repo_sync.state.put')`
    insert into spec_sync_states (org_id, document_id, repository_id, path, base_markdown, base_blob_sha, base_commit_sha, updated_at)
    values (${tx.orgId}, ${s.documentId}, ${repositoryId}, ${s.path}, ${s.baseMarkdown}, ${s.baseBlobSha}, ${s.baseCommitSha}, now())
    on conflict (org_id, document_id, repository_id) do update
      set path = excluded.path, base_markdown = excluded.base_markdown, base_blob_sha = excluded.base_blob_sha, base_commit_sha = excluded.base_commit_sha, updated_at = now()`
}

// ── exports ─────────────────────────────────────────────────────────────────

export interface ExportRow {
  id: string
  projectId: string
  repositoryId: string
  specIds: string[]
  includeProjectDocuments: boolean
  overwriteRepositoryChanges: boolean
  title: string | null
  baseBranch: string
  branch: string | null
  prNumber: number | null
  prUrl: string | null
  commitSha: string | null
  parentSha: string | null
  reusedBranch: boolean
  status: SpecExportStatus
  step: SpecExportStep
  files: SpecExportFile[]
  findings: SpecExportFinding[]
  error: string | null
  errorDetails: Record<string, unknown> | null
  createdBy: string | null
  createdAt: Date
  updatedAt: Date
  finishedAt: Date | null
}

const EXPORT_COLUMNS = (tx: OrgTx) => tx.fragment`
  id, project_id as "projectId", repository_id as "repositoryId", spec_ids::text[] as "specIds", include_project_documents as "includeProjectDocuments",
  overwrite_repository_changes as "overwriteRepositoryChanges", title, base_branch as "baseBranch", branch, pr_number as "prNumber", pr_url as "prUrl",
  commit_sha as "commitSha", parent_sha as "parentSha", reused_branch as "reusedBranch", status, step, files, findings, error, error_details as "errorDetails",
  created_by as "createdBy", created_at as "createdAt", updated_at as "updatedAt", finished_at as "finishedAt"`

export async function getExport(tx: OrgTx, exportId: string, opts: { lock?: boolean } = {}): Promise<ExportRow | null> {
  const rows = opts.lock
    ? await tx.named('specs.repo_sync.export.lock')<ExportRow>`select ${EXPORT_COLUMNS(tx)} from spec_exports where org_id = ${tx.orgId} and id = ${exportId} for update`
    : await tx.named('specs.repo_sync.export.get')<ExportRow>`select ${EXPORT_COLUMNS(tx)} from spec_exports where org_id = ${tx.orgId} and id = ${exportId}`
  return rows[0] ?? null
}

export interface NewExport {
  id: string
  projectId: string
  repositoryId: string
  specIds: readonly string[]
  includeProjectDocuments: boolean
  overwriteRepositoryChanges: boolean
  title: string | null
  baseBranch: string
  createdBy: string | null
  at: Date
}

/** Inserts a running export, or answers 409 `export_running` naming the export running for the project and repository. */
export async function insertExport(tx: OrgTx, e: NewExport): Promise<void> {
  const rows = await tx.named('specs.repo_sync.export.insert')<{ id: string }>`
    insert into spec_exports (id, org_id, project_id, repository_id, spec_ids, include_project_documents, overwrite_repository_changes, title, base_branch, created_by, created_at, updated_at)
    values (${e.id}, ${tx.orgId}, ${e.projectId}, ${e.repositoryId}, ${uuidArray(e.specIds)}::uuid[], ${e.includeProjectDocuments}, ${e.overwriteRepositoryChanges}, ${e.title},
            ${e.baseBranch}, ${e.createdBy}::uuid, ${e.at}, ${e.at})
    on conflict (org_id, project_id, repository_id) where status = 'running' do nothing
    returning id`
  if (rows.length > 0) return
  const running = await tx.named('specs.repo_sync.export.running')<{ id: string; userId: string | null; name: string | null; startedAt: Date }>`
    select e.id, e.created_by as "userId", u.display_name as name, e.created_at as "startedAt"
    from spec_exports e left join users u on u.id = e.created_by
    where e.org_id = ${tx.orgId} and e.project_id = ${e.projectId} and e.repository_id = ${e.repositoryId} and e.status = 'running'`
  const r = running[0]
  throw new ApiError('export_running', r?.name ? `${r.name} is exporting this project to this repository. Wait for it to finish.` : 'An export of this project to this repository is running. Wait for it to finish.', {
    details: { exportId: r?.id ?? null, startedBy: r ? { userId: r.userId, name: r.name } : null, startedAt: r?.startedAt.toISOString() ?? null },
  })
}

export type ExportPatch = Partial<Pick<ExportRow, 'branch' | 'prNumber' | 'prUrl' | 'commitSha' | 'parentSha' | 'reusedBranch' | 'status' | 'step' | 'files' | 'findings' | 'error' | 'errorDetails' | 'baseBranch'>>

/** Applies `patch`; a status other than `running` sets `finished_at`. */
export async function updateExport(tx: OrgTx, exportId: string, patch: ExportPatch): Promise<void> {
  const has = (k: keyof ExportPatch) => Object.prototype.hasOwnProperty.call(patch, k)
  await tx.named('specs.repo_sync.export.update')`
    update spec_exports set
      branch = case when ${has('branch')} then ${patch.branch ?? null} else branch end,
      pr_number = case when ${has('prNumber')} then ${patch.prNumber ?? null}::int else pr_number end,
      pr_url = case when ${has('prUrl')} then ${patch.prUrl ?? null} else pr_url end,
      commit_sha = case when ${has('commitSha')} then ${patch.commitSha ?? null} else commit_sha end,
      parent_sha = case when ${has('parentSha')} then ${patch.parentSha ?? null} else parent_sha end,
      reused_branch = case when ${has('reusedBranch')} then ${patch.reusedBranch ?? false} else reused_branch end,
      base_branch = case when ${has('baseBranch')} then ${patch.baseBranch ?? null} else base_branch end,
      status = coalesce(${patch.status ?? null}, status),
      step = coalesce(${patch.step ?? null}, step),
      files = case when ${has('files')} then (${{ v: patch.files ?? [] }}::jsonb) -> 'v' else files end,
      findings = case when ${has('findings')} then (${{ v: patch.findings ?? [] }}::jsonb) -> 'v' else findings end,
      error = case when ${has('error')} then ${patch.error ?? null} else error end,
      error_details = case when ${has('errorDetails')} then ${patch.errorDetails ?? null}::jsonb else error_details end,
      finished_at = case when coalesce(${patch.status ?? null}, status) = 'running' then null else coalesce(finished_at, now()) end,
      updated_at = now()
    where org_id = ${tx.orgId} and id = ${exportId}`
}

/** Exports of the project started in the hour before `now` (10 an hour). */
export async function exportsInLastHour(tx: OrgTx, projectId: string, now: Date): Promise<{ count: number; oldest: Date | null }> {
  const rows = await tx.named('specs.repo_sync.export.hour')<{ count: number; oldest: Date | null }>`
    select count(*)::int as count, min(created_at) as oldest from spec_exports
    where org_id = ${tx.orgId} and project_id = ${projectId} and created_at > ${new Date(now.getTime() - 3_600_000)}`
  return rows[0] ?? { count: 0, oldest: null }
}

/** Marks the project's exports to `repositoryId` left `running` since before `cutoff` as `failed` (`abandoned`); returns their ids. */
export async function abandonStaleExports(tx: OrgTx, projectId: string, repositoryId: string, cutoff: Date): Promise<string[]> {
  const rows = await tx.named('specs.repo_sync.export.abandon')<{ id: string }>`
    update spec_exports set status = 'failed', error = 'abandoned', error_details = jsonb_build_object('step', step), finished_at = now(), updated_at = now()
    where org_id = ${tx.orgId} and project_id = ${projectId} and repository_id = ${repositoryId} and status = 'running' and updated_at < ${cutoff}
    returning id`
  return rows.map((r) => r.id)
}

/**
 * `<path>\n<blob sha>` of each file an export to `repositoryId` committed at one of `paths`: a file the repository
 * holds with such a blob is this service's own earlier export (merged or not), not someone's change.
 */
export async function exportedBlobs(tx: OrgTx, repositoryId: string, paths: readonly string[]): Promise<Set<string>> {
  if (paths.length === 0) return new Set()
  const rows = await tx.named('specs.repo_sync.exported_blobs')<{ key: string }>`
    select distinct (f ->> 'path') || E'\n' || (f ->> 'blobSha') as key
    from spec_exports e cross join lateral jsonb_array_elements(e.files) f
    where e.org_id = ${tx.orgId} and e.repository_id = ${repositoryId} and e.commit_sha is not null
      and (f ->> 'path') in (select jsonb_array_elements_text((${{ paths }}::jsonb) -> 'paths'))`
  return new Set(rows.map((r) => r.key))
}

/** The projects and repositories with an export left `running` since before `cutoff`, in every organisation (the hourly sweep). */
export async function staleExportTargets(db: Db, cutoff: Date, limit = 500): Promise<Array<{ orgId: string; projectId: string; repositoryId: string }>> {
  return db.system(
    'retention.sweep',
    (tx) => tx.named('specs.repo_sync.sweep.stale')<{ orgId: string; projectId: string; repositoryId: string }>`
      select distinct org_id as "orgId", project_id as "projectId", repository_id as "repositoryId" from spec_exports
      where status = 'running' and updated_at < ${cutoff} limit ${limit}`,
    { name: 'specs.repo_sync.sweep' },
  )
}

/**
 * The project's last export to this base branch whose pull request is still open (status `opened` or `updated`), to
 * add a commit to its branch instead of opening another pull request.
 */
export async function openExportFor(tx: OrgTx, projectId: string, repositoryId: string, baseBranch: string, notId: string): Promise<ExportRow | null> {
  const rows = await tx.named('specs.repo_sync.export.open')<ExportRow>`
    select ${EXPORT_COLUMNS(tx)} from spec_exports
    where org_id = ${tx.orgId} and project_id = ${projectId} and repository_id = ${repositoryId} and base_branch = ${baseBranch}
      and status in ('opened', 'updated') and branch is not null and commit_sha is not null and pr_number is not null and id <> ${notId}
    order by created_at desc, id desc limit 1`
  return rows[0] ?? null
}

/** The export's JSON (the API's `SpecExport`). */
export function exportJson(e: ExportRow, repository: string): SpecExport {
  return {
    id: e.id,
    projectId: e.projectId,
    repositoryId: e.repositoryId,
    repository,
    specIds: e.specIds,
    includeProjectDocuments: e.includeProjectDocuments,
    baseBranch: e.baseBranch,
    branch: e.branch,
    pullRequest: e.prNumber !== null ? { number: e.prNumber, url: e.prUrl ?? '' } : null,
    commitSha: e.commitSha,
    status: e.status,
    step: e.step,
    files: e.files,
    findings: e.findings,
    error: e.error,
    errorDetails: e.errorDetails,
    createdBy: e.createdBy,
    createdAt: e.createdAt.toISOString(),
    updatedAt: e.updatedAt.toISOString(),
    finishedAt: e.finishedAt?.toISOString() ?? null,
  }
}

// ── authorization: an export resolves to its project ────────────────────────

export function registerExportResolver(registry: ResourceGrantRegistry = defaultResourceGrants): void {
  if (registry.get('spec_export')) return
  registry.register(
    specsResolver('spec_export', async (tx, id) => {
      const rows = await tx.named('specs.authz.export')<{ projectId: string }>`select project_id as "projectId" from spec_exports where id = ${id} and org_id = ${tx.orgId}`
      return rows[0] ? { projectId: rows[0].projectId } : null
    }),
  )
}

export const exportResource = (i: { params: { orgId: string; exportId: string } }): ResourceRef => ({ type: 'spec_export', id: i.params.exportId, orgId: i.params.orgId })

// ── what the pull request body names ────────────────────────────────────────

export interface SpecSummary {
  specId: string
  /** Phases approved now, with the approvers' display names. */
  approvals: Array<{ phase: string; by: string[] }>
  /** The spec's work items: their count and keys (at most 50 keys). */
  workItems: { count: number; keys: string[] }
}

/** The approvals and work items of each spec, for the pull request body (names, never emails). */
export async function specSummaries(tx: OrgTx, specIds: readonly string[]): Promise<Map<string, SpecSummary>> {
  const out = new Map<string, SpecSummary>(specIds.map((id) => [id, { specId: id, approvals: [], workItems: { count: 0, keys: [] } }]))
  if (specIds.length === 0) return out
  const approvals = await tx.named('specs.repo_sync.approvals')<{ specId: string; phase: string; name: string | null }>`
    select a.spec_id as "specId", a.phase, coalesce(u.display_name, 'Someone') as name
    from spec_phase_approvals a left join users u on u.id = a.user_id
    where a.org_id = ${tx.orgId} and a.spec_id = any(${uuidArray(specIds)}::uuid[]) and a.withdrawn_at is null
    order by a.spec_id, a.phase, a.created_at`
  for (const a of approvals) {
    const s = out.get(a.specId)!
    const phase = s.approvals.find((p) => p.phase === a.phase) ?? (s.approvals.push({ phase: a.phase, by: [] }), s.approvals[s.approvals.length - 1]!)
    if (!phase.by.includes(a.name ?? 'Someone')) phase.by.push(a.name ?? 'Someone')
  }
  const items = await tx.named('specs.repo_sync.work_items')<{ specId: string; count: number; keys: string[] }>`
    select w.spec_id as "specId", count(*)::int as count,
           (array_agg(p.key || '-' || w.number order by w.number))[1:50] as keys
    from work_items w join spec_projects p on p.id = w.project_id and p.org_id = w.org_id
    where w.org_id = ${tx.orgId} and w.spec_id = any(${uuidArray(specIds)}::uuid[])
    group by w.spec_id`
  for (const i of items) out.get(i.specId)!.workItems = { count: i.count, keys: i.keys }
  return out
}
