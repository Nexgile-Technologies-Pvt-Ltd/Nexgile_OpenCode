/**
 * The rows of SPC-13 (migration 0055): exports, the connected repository an export or import uses, the documents it
 * takes, and the sync state of each document and repository.
 *
 * Every function takes the caller's organisation transaction (`OrgTx`), so the rows of another organisation are never
 * read (row-level security and the `org_id` of each query), except `staleExportTargets`, the hourly sweep's
 * `system('retention.sweep')` read of where an export was left running.
 *
 * Imports (`spec_imports`) keep their plan (SpecImportFile[]) as JSON; the text of conflicting regions is in it only
 * while the import is `previewed` or `failed`, and `stripPlanText` takes it out when it is applied or discarded.
 */
import type { Db, OrgTx } from '@nexgile/db'
import {
  REPO_SYNC_LIMITS,
  type CodePage,
  type SpecExport,
  type SpecExportFile,
  type SpecExportFinding,
  type SpecExportStatus,
  type SpecExportStep,
  type SpecImport,
  type SpecImportFile,
  type SpecImportStatus,
  type SpecsRepositoryProvider,
} from '@nexgile/platform-client'
import { glossaryMarkdown } from '@nexgile/spec-model/terms'
import { ApiError } from '../../http/errors.ts'
import { defaultResourceGrants, type ResourceGrantRegistry, type ResourceRef } from '../../authz/authorize.ts'
import { specsResolver } from '../authz.ts'
import { attachmentIdsIn, documentImages, toAssetLinks } from './assets.ts'
import { deciderName } from '../decider-names.ts'
import { COMPANY_MAP_FLAG } from '../../company-map/flag.ts'
import { mapGlossary } from '../map-words/export.ts'
import { NO_PAGES, pagesForExport, type ExportedPages } from '../../knowledge/tree/export-pages.ts'
import { readFolders, readItems } from '../folders/store.ts'
import { registerExportedDocumentCheck } from '../project-docs.ts'
import { loadSignatureFiles } from '../signatures/print.ts'
import { usableTerms, type TermsEnv } from '../terms.ts'
import { loadFeatureSources, loadSourcesFiles, type SourcesFileEnv } from './sources-file.ts'
import { gitBlobSha } from './git-host.ts'
import { HOST_NAMES, isConnectedHost, type ConnectedHost } from './host-error-types.ts'
import { CONTRACTS_FOLDER, projectDocumentText, type LayoutContents, type LayoutDocument, type LayoutSpec } from './layout.ts'
import { isArchivedSql } from './unread.ts'
import { ofToday } from '../past-work/today.ts'

// ── the connected repository ────────────────────────────────────────────────

export interface ConnectedRepository {
  /** `spec_project_repositories.id`. */
  id: string
  projectId: string
  gitRepositoryId: string
  installationId: string
  /** `import`: an imported database (DBR-1.2) or uploaded code (RPO-17), read from what the platform keeps. */
  provider: SpecsRepositoryProvider
  fullName: string
  owner: string
  name: string
  defaultBranch: string | null
  specsRoot: string
  steeringRoot: string
  removed: boolean
  /** Archived at its host: nothing can be written to it (unread.ts); absent where nothing is. */
  archived?: boolean
  /** The EBCDIC code page of its mainframe files (CIX-9); null without one, absent where nothing reads its files. */
  codePage?: CodePage | null
}

/** Whether Nexgile reads the files of a repository of this host: not of a generic server, which has no API for it. */
export const readsFilesOf = (provider: string): boolean => provider !== 'generic'

/** Whether a repository of this host takes exports and gives imports: on a Git host whose API is known, not an import. */
export const syncsWith = (provider: string): provider is Exclude<SpecsRepositoryProvider, 'generic' | 'import'> => readsFilesOf(provider) && provider !== 'import'

/** What a repository that is gone was taken from. */
export const removedFrom = (provider: string): string => (isConnectedHost(provider) ? `${HOST_NAMES[provider]} connection` : 'GitHub installation')

/** The owner and the name in a repository's full name: a GitLab project can be in a group of a group (`acme/web/shop`). */
export function ownerAndName(fullName: string): { owner: string; name: string } {
  const at = fullName.lastIndexOf('/')
  return { owner: at < 0 ? '' : fullName.slice(0, at), name: fullName.slice(at + 1) }
}

/** The project's connected repository `repositoryId`, or 404 (another project's, another organisation's, unknown). */
export async function connectedRepository(tx: OrgTx, projectId: string, repositoryId: string): Promise<ConnectedRepository> {
  const rows = await tx.named('specs.repo_sync.repository')<Omit<ConnectedRepository, 'owner' | 'name'>>`
    select c.id, c.project_id as "projectId", c.git_repository_id as "gitRepositoryId", r.installation_id as "installationId", r.provider,
           r.full_name as "fullName", r.default_branch as "defaultBranch", c.specs_root as "specsRoot", c.steering_root as "steeringRoot",
           (r.removed_at is not null) as removed, ${isArchivedSql(tx)} as archived, c.code_page as "codePage"
    from spec_project_repositories c join repositories r on r.id = c.git_repository_id and r.org_id = c.org_id
    where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and c.id = ${repositoryId}`
  const row = rows[0]
  if (!row) throw new ApiError('not_found', 'The repository is not connected to this project.')
  return { ...row, ...ownerAndName(row.fullName) }
}

// ── what an export or archive takes ─────────────────────────────────────────

export interface Selection {
  project: { id: string; key: string; name: string; orgSlug: string }
  specs: LayoutSpec[]
  projectDocs: LayoutDocument[]
  /** DSI-4: the text of `glossary.md`: the project's agreed terms; null without any, or when not asked for. */
  glossary: string | null
  /** RUL-1: the text of the features' `sources.json`; null without any, or when not asked for. */
  featureSources: string | null
  /** DOC-7: the folders of the specification; null without any, or when not asked for. */
  contents: LayoutContents | null
  /** KNW-2: the pages of Knowledge that everybody of the project may open; none when not asked for. */
  knowledge: ExportedPages
}

const uuidArray = (ids: readonly string[]) => `{${ids.join(',')}}`

/**
 * The project's live specs (all of them, or `specIds`, each of which must be one of them: 404 otherwise) with their
 * live documents, and, with `projectDocuments`, its live product, steering and system design documents, skills and
 * features (DOC-1.3): with `repositoryId`, only the system design documents of that repository and of none (SPC-09).
 * With `projectDocuments` and `terms` (the kill switch `specs.terms`), its agreed terms as `glossary.md` too (DSI-4).
 * With `sources` (the kill switch `specs.requirement_sources`), each spec with its `sources.json` (TRC-1), and with
 * `projectDocuments` the features' (RUL-1) and the folders of the specification (DOC-7). A spec with signed approvals has its `signatures.md` (SGN-11).
 * With `knowledge`, the pages of Knowledge (KNW-2).
 */
export async function loadSelection(tx: OrgTx, projectId: string, opts: { specIds?: readonly string[] | null; projectDocuments: boolean; knowledge?: boolean; repositoryId?: string | null; terms?: TermsEnv; sources?: SourcesFileEnv}): Promise<Selection> {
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
  // contracts are up to 2 MB each: their sizes are added up before any text is read
  const [contracts] = await tx.named('specs.repo_sync.contract_bytes')<{ bytes: number }>`
    select coalesce(sum(size_bytes), 0)::float8 as bytes from spec_documents
    where org_id = ${tx.orgId} and project_id = ${projectId} and deleted_at is null and kind = 'contract' and spec_id = any(${uuidArray(specs.map((s) => s.id))}::uuid[])`
  if (contracts!.bytes > REPO_SYNC_LIMITS.contractBytes) {
    throw new ApiError('limit_reached', 'The API contracts of an export add up to at most 50 MB: export fewer specs at once.', { details: { limit: 'export_contract_bytes', max: REPO_SYNC_LIMITS.contractBytes } })
  }
  const repositoryId = opts.repositoryId ?? null
  const docs = await tx.named('specs.repo_sync.documents')<LayoutDocument & { specId: string | null }>`
    select id, spec_id as "specId", kind, name, markdown, revision::int as revision, export_path as "exportPath" from spec_documents
    where org_id = ${tx.orgId} and project_id = ${projectId} and deleted_at is null and retired_at is null
      and (spec_id = any(${uuidArray(specs.map((s) => s.id))}::uuid[])
           or (${opts.projectDocuments} and spec_id is null and kind in ('product', 'steering', 'system_design', 'skill', 'feature')
               and (kind <> 'system_design' or repository_id is null or ${repositoryId}::uuid is null or repository_id = ${repositoryId}::uuid)))
    order by kind, name, id`
  const withSources = opts.sources?.flagEnabled({ orgId: tx.orgId }) === true
  const sources = withSources ? await loadSourcesFiles(tx, projectId, specs.map((s) => s.id)) : null
  const inFolder = new Map(docs.flatMap((d) => (d.specId === null ? [] : [[d.id, d.kind === 'contract' ? `${CONTRACTS_FOLDER}/${d.name}` : `${d.kind}.md`]])))
  const signatures = await loadSignatureFiles(tx, specs.map((s) => s.id), docs, inFolder)
  return {
    project,
    specs: specs.map((s) => ({ ...s, sources: sources?.get(s.id) ?? null, signatures: signatures.get(s.id) ?? null, documents: docs.filter((d) => d.specId === s.id).map(({ specId: _s, ...d }) => d) })),
    projectDocs: docs.filter((d) => d.specId === null).map(({ specId: _s, ...d }) => d),
    contents: opts.projectDocuments ? await loadContents(tx, projectId, repositoryId) : null,
    featureSources: withSources && opts.projectDocuments ? await loadFeatureSources(tx, projectId, opts.sources?.confirmations?.keys[0] ?? null) : null,
    knowledge: opts.knowledge ? await pagesForExport(tx, projectId) : NO_PAGES,
    glossary: opts.projectDocuments && opts.terms ? await glossaryOf(tx, opts.terms, projectId) : null,
  }
}

/** `glossary.md`: the project's agreed terms, and what its documents use of the company map (USE-5). Null without any. */
async function glossaryOf(tx: OrgTx, terms: TermsEnv, projectId: string): Promise<string | null> {
  const own = await usableTerms(tx, terms, projectId)
  return glossaryMarkdown(own, terms.flagEnabled(COMPANY_MAP_FLAG, { orgId: tx.orgId }) ? await mapGlossary(tx, projectId, (terms.now ?? Date.now)(), own) : null)
}

/** DOC-7: the folders of the project, every live spec's folder name, and the documents that `repositoryId` has already. */
async function loadContents(tx: OrgTx, projectId: string, repositoryId: string | null): Promise<LayoutContents | null> {
  const folders = await readFolders(tx, projectId)
  if (folders.length === 0) return null
  const slugs = await tx.named('specs.repo_sync.contents.slugs')<{ id: string; slug: string }>`
    select id, slug from specs where org_id = ${tx.orgId} and project_id = ${projectId} and deleted_at is null`
  const inRepository =
    repositoryId === null
      ? []
      : await tx.named('specs.repo_sync.contents.in_repository')<LayoutContents['inRepository'][number]>`
          select d.id, d.spec_id as "specId", d.kind, s.path from spec_sync_states s join spec_documents d on d.org_id = s.org_id and d.id = s.document_id
          where s.org_id = ${tx.orgId} and s.repository_id = ${repositoryId} and d.project_id = ${projectId} and d.deleted_at is null
            and d.kind in ('product', 'steering', 'system_design', 'requirements', 'bugfix', 'design', 'tasks')
          order by array_position(array['requirements', 'bugfix', 'design', 'tasks']::text[], d.kind), d.id`
  return { folders, items: await readItems(tx, projectId), slugs: new Map(slugs.map((s) => [s.id, s.slug])), inRepository }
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

/**
 * Sets the sync state of a document and repository (the text both sides hold now). Another document's state at the
 * same path (a document deleted and made again under its name) goes: a path is one document's.
 */
export async function putSyncState(tx: OrgTx, repositoryId: string, s: SyncState): Promise<void> {
  await tx.named('specs.repo_sync.state.free_path')`
    delete from spec_sync_states where org_id = ${tx.orgId} and repository_id = ${repositoryId} and path = ${s.path} and document_id <> ${s.documentId}`
  await tx.named('specs.repo_sync.state.put')`
    insert into spec_sync_states (org_id, document_id, repository_id, path, base_markdown, base_blob_sha, base_commit_sha, updated_at)
    values (${tx.orgId}, ${s.documentId}, ${repositoryId}, ${s.path}, ${s.baseMarkdown}, ${s.baseBlobSha}, ${s.baseCommitSha}, now())
    on conflict (org_id, document_id, repository_id) do update
      set path = excluded.path, base_markdown = excluded.base_markdown, base_blob_sha = excluded.base_blob_sha, base_commit_sha = excluded.base_commit_sha,
          changed_there_commit_sha = null, updated_at = now()`
}

/**
 * Keeps which documents of a repository are another text at `commitSha`, the head of its default branch (pushes.ts); the
 * others are not, any more. A document that was synced since its state was read (another blob) is left alone.
 */
export async function markChangedThere(tx: OrgTx, repositoryId: string, commitSha: string, changed: ReadonlyArray<Pick<SyncState, 'documentId' | 'baseBlobSha'>>): Promise<void> {
  const marks = changed.map((s) => ({ document: s.documentId, blob: s.baseBlobSha }))
  await tx.named('specs.repo_sync.state.changed_there')`
    update spec_sync_states s
    set changed_there_commit_sha = case when m.document is null then null else ${commitSha}::text end
    from spec_sync_states k
      left join jsonb_to_recordset(${marks}::jsonb) as m (document uuid, blob text) on m.document = k.document_id and m.blob = k.base_blob_sha
    where s.org_id = ${tx.orgId} and s.repository_id = ${repositoryId}
      and k.org_id = s.org_id and k.repository_id = s.repository_id and k.document_id = s.document_id
      and (m.document is not null or s.changed_there_commit_sha is not null)`
}

// ── exports ─────────────────────────────────────────────────────────────────

export interface ExportRow {
  id: string
  projectId: string
  repositoryId: string
  specIds: string[]
  includeProjectDocuments: boolean
  includeKnowledge: boolean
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
  id, project_id as "projectId", repository_id as "repositoryId", spec_ids::text[] as "specIds", include_project_documents as "includeProjectDocuments", include_knowledge as "includeKnowledge",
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
  includeKnowledge: boolean
  overwriteRepositoryChanges: boolean
  title: string | null
  baseBranch: string
  createdBy: string | null
  at: Date
}

/** Inserts a running export, or answers 409 `export_running` naming the export running for the project and repository. */
export async function insertExport(tx: OrgTx, e: NewExport): Promise<void> {
  const rows = await tx.named('specs.repo_sync.export.insert')<{ id: string }>`
    insert into spec_exports (id, org_id, project_id, repository_id, spec_ids, include_project_documents, include_knowledge, overwrite_repository_changes, title, base_branch, created_by, created_at, updated_at)
    values (${e.id}, ${tx.orgId}, ${e.projectId}, ${e.repositoryId}, ${uuidArray(e.specIds)}::uuid[], ${e.includeProjectDocuments}, ${e.includeKnowledge}, ${e.overwriteRepositoryChanges}, ${e.title},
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
/** The exports of the last hour, without those that were refused before their job began: nothing of them reached the repository. */
export async function exportsInLastHour(tx: OrgTx, projectId: string, now: Date): Promise<{ count: number; oldest: Date | null }> {
  const rows = await tx.named('specs.repo_sync.export.hour')<{ count: number; oldest: Date | null }>`
    select count(*)::int as count, min(created_at) as oldest from spec_exports
    where org_id = ${tx.orgId} and project_id = ${projectId} and created_at > ${new Date(now.getTime() - 3_600_000)} and not (status = 'failed' and step = 'queued')`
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
export async function staleExportTargets(db: Db, cutoff: Date, limit = 500): Promise<Array<{ orgId: string; projectId: string; repositoryId: string; provider: string | null }>> {
  return db.system(
    'retention.sweep',
    (tx) => tx.named('specs.repo_sync.sweep.stale')<{ orgId: string; projectId: string; repositoryId: string; provider: string | null }>`
      select distinct e.org_id as "orgId", e.project_id as "projectId", e.repository_id as "repositoryId", r.provider
      from spec_exports e
      left join spec_project_repositories c on c.id = e.repository_id and c.org_id = e.org_id
      left join repositories r on r.id = c.git_repository_id and r.org_id = c.org_id
      where e.status = 'running' and e.updated_at < ${cutoff} limit ${limit}`,
    { name: 'specs.repo_sync.sweep' },
  )
}

export interface OpenHostExport {
  orgId: string
  projectId: string
  repositoryId: string
  gitRepositoryId: string
  provider: ConnectedHost
  prNumber: number
  branch: string
}

/**
 * RUN-19's daily follow-up: the open export pull requests of connected hosts (GitLab, Azure DevOps) in every organisation
 * (one row a pull request, its newest export), at most `limit`.
 */
export async function openHostExports(db: Db, limit = 500): Promise<OpenHostExport[]> {
  return db.system(
    'git.sync',
    (tx) => tx.named('specs.repo_sync.follow.open')<OpenHostExport>`
      select distinct on (e.repository_id, e.pr_number) e.org_id as "orgId", e.project_id as "projectId", e.repository_id as "repositoryId",
             c.git_repository_id as "gitRepositoryId", r.provider, e.pr_number as "prNumber", e.branch
      from spec_exports e
      join spec_project_repositories c on c.id = e.repository_id and c.org_id = e.org_id
      join repositories r on r.id = c.git_repository_id and r.org_id = c.org_id
      where e.status in ('opened', 'updated') and e.pr_number is not null and e.branch is not null and r.provider in ('gitlab', 'azure_devops', 'bitbucket') and r.removed_at is null
      order by e.repository_id, e.pr_number, e.created_at desc
      limit ${limit}`,
    { name: 'specs.repo_sync.follow' },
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

/** Whether an export of any project made `branch` of the Git repository. True before the export knows its pull request: a webhook can be faster. */
export async function isExportBranch(tx: OrgTx, gitRepositoryId: string, branch: string): Promise<boolean> {
  const rows = await tx.named('specs.repo_sync.export.of_branch')<{ id: string }>`
    select e.id from spec_exports e join spec_project_repositories c on c.id = e.repository_id and c.org_id = e.org_id
    where e.org_id = ${tx.orgId} and c.git_repository_id = ${gitRepositoryId} and e.branch = ${branch} limit 1`
  return rows.length > 0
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
    includeKnowledge: e.includeKnowledge,
    baseBranch: e.baseBranch,
    branch: e.branch,
    pullRequest: e.prNumber !== null ? { number: e.prNumber, url: e.prUrl ?? '' } : null,
    commitSha: e.commitSha,
    status: e.status,
    step: e.step,
    files: e.files,
    findings: e.findings,
    error: e.error,
    // a merged export keeps what a reviewer changed there, for the spec's status only
    errorDetails: e.error === null ? null : e.errorDetails,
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

/**
 * The advisory lock of a project's sync with one repository, held to the end of the transaction: an import's apply
 * takes it exclusively for its whole run, an export's start shares it while it inserts its row (exports keep each
 * other out with `spec_exports_running_key`). False when the other side holds it.
 */
export async function trySyncLock(tx: OrgTx, projectId: string, repositoryId: string, mode: 'exclusive' | 'shared'): Promise<boolean> {
  const key = `specs.repo-sync:${projectId}:${repositoryId}`
  const rows =
    mode === 'exclusive'
      ? await tx.named('specs.repo_sync.lock_exclusive')<{ ok: boolean }>`select pg_try_advisory_xact_lock(hashtextextended(${key}, 0)) as ok`
      : await tx.named('specs.repo_sync.lock_shared')<{ ok: boolean }>`select pg_try_advisory_xact_lock_shared(hashtextextended(${key}, 0)) as ok`
  return rows[0]?.ok === true
}

/** 409 `export_running` (`reason: import_running`): an import is being applied to the project from the repository. */
export const importRunning = () =>
  new ApiError('export_running', 'Someone is importing into this project from this repository. Wait for it to finish.', { details: { reason: 'import_running', exportId: null, startedBy: null, startedAt: null } })

/** The export running for the project and repository, if any, and who started it (an import is refused meanwhile). */
export async function runningExport(tx: OrgTx, projectId: string, repositoryId: string): Promise<{ id: string; userId: string | null; name: string | null; startedAt: Date } | null> {
  const rows = await tx.named('specs.repo_sync.export.running')<{ id: string; userId: string | null; name: string | null; startedAt: Date }>`
    select e.id, e.created_by as "userId", u.display_name as name, e.created_at as "startedAt"
    from spec_exports e left join users u on u.id = e.created_by
    where e.org_id = ${tx.orgId} and e.project_id = ${projectId} and e.repository_id = ${repositoryId} and e.status = 'running'`
  return rows[0] ?? null
}

/**
 * The exports whose pull request `number` on head branch `branch` of the Git repository `gitRepositoryId` this service
 * opened, oldest first (a pull request an export added commits to has several), that are not `merged` or `closed` yet.
 */
export async function exportsOfPullRequest(tx: OrgTx, gitRepositoryId: string, branch: string, number: number): Promise<ExportRow[]> {
  return tx.named('specs.repo_sync.export.of_pull')<ExportRow>`
    select ${EXPORT_COLUMNS(tx)} from spec_exports
    where org_id = ${tx.orgId} and branch = ${branch} and pr_number = ${number} and status in ('opened', 'updated')
      and repository_id in (select id from spec_project_repositories where org_id = ${tx.orgId} and git_repository_id = ${gitRepositoryId})
    order by created_at, id
    for update`
}

/**
 * The text of an `export` version of a document at `revision` whose blob is `blobSha` (what an export committed). A
 * spec document's images were committed as `assets/` links (SPC-17), so a version is also compared as the export wrote
 * it; the text returned is the stored one (the sync base keeps the attachment addresses).
 */
export async function exportedText(tx: OrgTx, documentId: string, revision: number | null, blobSha: string): Promise<string | null> {
  const rows = await tx.named('specs.repo_sync.exported_text')<{ markdown: string; projectId: string; specId: string | null; kind: string; name: string | null }>`
    select v.markdown, d.project_id as "projectId", d.spec_id as "specId", d.kind, d.name from spec_document_versions v
    join spec_documents d on d.id = v.document_id and d.org_id = v.org_id
    where v.org_id = ${tx.orgId} and v.document_id = ${documentId} and v.kind = 'export' and (${revision}::bigint is null or v.revision = ${revision}::bigint)
    order by v.created_at desc, v.id desc limit 5`
  const same = rows.find((r) => gitBlobSha(r.markdown) === blobSha)
  if (same) return same.markdown
  // a skill is exported with its name in its front matter (SSK-1): the repository holds that text
  for (const r of rows) {
    if (r.kind !== 'skill') continue
    const exported = projectDocumentText({ kind: 'skill', name: r.name, markdown: r.markdown })
    if (gitBlobSha(exported) === blobSha) return exported
  }
  for (const r of rows) {
    const ids = r.specId ? attachmentIdsIn(r.markdown, tx.orgId) : []
    if (ids.length === 0) continue
    const known = await documentImages(tx, r.projectId, ids)
    if (gitBlobSha(toAssetLinks(r.markdown, tx.orgId, known).markdown) === blobSha) return r.markdown
  }
  return null
}

// ── imports ─────────────────────────────────────────────────────────────────

export interface ImportRow {
  id: string
  projectId: string
  repositoryId: string
  ref: string
  commitSha: string | null
  status: SpecImportStatus
  plan: SpecImportFile[]
  applied: string[]
  error: string | null
  errorDetails: Record<string, unknown> | null
  createdBy: string | null
  createdAt: Date
  updatedAt: Date
}

const IMPORT_COLUMNS = (tx: OrgTx) => tx.fragment`
  id, project_id as "projectId", repository_id as "repositoryId", ref, commit_sha as "commitSha", status, plan, applied, error,
  error_details as "errorDetails", created_by as "createdBy", created_at as "createdAt", updated_at as "updatedAt"`

export async function getImport(tx: OrgTx, importId: string, opts: { lock?: boolean } = {}): Promise<ImportRow | null> {
  const rows = opts.lock
    ? await tx.named('specs.repo_sync.import.lock')<ImportRow>`select ${IMPORT_COLUMNS(tx)} from spec_imports where org_id = ${tx.orgId} and id = ${importId} for update`
    : await tx.named('specs.repo_sync.import.get')<ImportRow>`select ${IMPORT_COLUMNS(tx)} from spec_imports where org_id = ${tx.orgId} and id = ${importId}`
  return rows[0] ?? null
}

export interface NewImport {
  id: string
  projectId: string
  repositoryId: string
  ref: string
  commitSha: string
  plan: SpecImportFile[]
  createdBy: string | null
  at: Date
}

export async function insertImport(tx: OrgTx, i: NewImport): Promise<void> {
  await tx.named('specs.repo_sync.import.insert')`
    insert into spec_imports (id, org_id, project_id, repository_id, ref, commit_sha, status, plan, created_by, created_at, updated_at)
    values (${i.id}, ${tx.orgId}, ${i.projectId}, ${i.repositoryId}, ${i.ref}, ${i.commitSha}, 'previewed', (${{ v: i.plan }}::jsonb) -> 'v', ${i.createdBy}::uuid, ${i.at}, ${i.at})`
}

export type ImportPatch = Partial<Pick<ImportRow, 'status' | 'plan' | 'applied' | 'error' | 'errorDetails'>>

export async function updateImport(tx: OrgTx, importId: string, patch: ImportPatch): Promise<void> {
  const has = (k: keyof ImportPatch) => Object.prototype.hasOwnProperty.call(patch, k)
  await tx.named('specs.repo_sync.import.update')`
    update spec_imports set
      status = coalesce(${patch.status ?? null}, status),
      plan = case when ${has('plan')} then (${{ v: patch.plan ?? [] }}::jsonb) -> 'v' else plan end,
      applied = case when ${has('applied')} then (select coalesce(array_agg(x), '{}') from jsonb_array_elements_text((${{ v: patch.applied ?? [] }}::jsonb) -> 'v') x) else applied end,
      error = case when ${has('error')} then ${patch.error ?? null} else error end,
      error_details = case when ${has('errorDetails')} then ${patch.errorDetails ?? null}::jsonb else error_details end,
      updated_at = now()
    where org_id = ${tx.orgId} and id = ${importId}`
}

/** Import previews of the project in the hour before `now` (10 an hour). */
export async function importsInLastHour(tx: OrgTx, projectId: string, now: Date): Promise<{ count: number; oldest: Date | null }> {
  const rows = await tx.named('specs.repo_sync.import.hour')<{ count: number; oldest: Date | null }>`
    select count(*)::int as count, min(created_at) as oldest from spec_imports
    where org_id = ${tx.orgId} and project_id = ${projectId} and created_at > ${new Date(now.getTime() - 3_600_000)}`
  return rows[0] ?? { count: 0, oldest: null }
}

/** The plan without the text of conflicting regions (kept once an import is applied or discarded). */
export function stripPlanText(plan: readonly SpecImportFile[]): SpecImportFile[] {
  return plan.map((f) => (f.chunks.length > 0 ? { ...f, chunks: [] } : f))
}

export function importJson(i: ImportRow, repository: string): SpecImport {
  return {
    id: i.id,
    projectId: i.projectId,
    repositoryId: i.repositoryId,
    repository,
    ref: i.ref,
    commitSha: i.commitSha,
    status: i.status,
    files: i.plan,
    applied: i.applied,
    error: i.error,
    errorDetails: i.errorDetails,
    createdBy: i.createdBy,
    createdAt: i.createdAt.toISOString(),
    updatedAt: i.updatedAt.toISOString(),
  }
}

export interface ImportTargetDocument {
  id: string
  specId: string | null
  kind: string
  name: string | null
  markdown: string
  revision: number
  lock: string
  /** A system design document's export path and repository (SPC-09); null for other kinds. */
  exportPath: string | null
  repositoryId: string | null
}

/**
 * What deleted documents of a project hold until they are purged: the names of the product and steering documents, the
 * files of the system design documents (`exportPathTaken` counts them too).
 */
export interface ReservedDocuments {
  names: ReadonlySet<string>
  designs: ReadonlyArray<{ path: string; repositoryId: string | null }>
}

export interface ImportTargetSpec {
  id: string
  slug: string
  type: 'feature' | 'bugfix'
  workflow: unknown
  documents: ImportTargetDocument[]
  /** When each phase was last reopened or sent back here; without it, none was. */
  reopened?: Readonly<Record<string, Date>>
}

/** When each phase of these specs was last reopened or sent back here, by the spec's id. */
export async function lastReopens(tx: OrgTx, specIds: readonly string[]): Promise<Map<string, Record<string, Date>>> {
  const rows = await tx.named('specs.repo_sync.import.reopens')<{ specId: string; phase: string; at: Date }>`
    select r.spec_id as "specId", p.phase, max(r.created_at) as at
    from spec_phase_reopens r cross join lateral unnest(array_append(r.phases, r.phase)) as p(phase)
    where r.org_id = ${tx.orgId} and r.spec_id = any(${uuidArray(specIds)}::uuid[])
    group by r.spec_id, p.phase`
  const bySpec = new Map<string, Record<string, Date>>()
  for (const { specId, phase, at } of rows) bySpec.set(specId, { ...bySpec.get(specId), [phase]: at })
  return bySpec
}

/**
 * The project's live specs with these slugs and their live documents, its live product, steering and system design
 * documents, skills and features, and the names its deleted ones still hold (SSK-1, DOC-1.3: until
 * `specs.purge`, so an import cannot make a document of that name, or a system design document of that file). A retired feature (IMP-11) holds its name
 * too: its file in the repository changes nothing and makes no second feature.
 */
export async function importTargets(
  tx: OrgTx,
  projectId: string,
  slugs: readonly string[],
): Promise<{ specs: Map<string, ImportTargetSpec>; projectDocs: ImportTargetDocument[]; reservedSkillNames: Set<string>; reservedFeatureNames: Set<string>; reservedDocuments: ReservedDocuments }> {
  const specs = await tx.named('specs.repo_sync.import.specs')<Omit<ImportTargetSpec, 'documents' | 'reopened'>>`
    select id, slug, type, workflow from specs
    where org_id = ${tx.orgId} and project_id = ${projectId} and deleted_at is null
      and slug in (select jsonb_array_elements_text((${{ v: [...slugs] }}::jsonb) -> 'v'))`
  const docs = await tx.named('specs.repo_sync.import.documents')<ImportTargetDocument>`
    select id, spec_id as "specId", kind, name, markdown, revision::int as revision, lock, export_path as "exportPath", repository_id as "repositoryId" from spec_documents
    where org_id = ${tx.orgId} and project_id = ${projectId} and deleted_at is null and retired_at is null
      and (spec_id = any(${uuidArray(specs.map((s) => s.id))}::uuid[]) or (spec_id is null and kind in ('product', 'steering', 'system_design', 'skill', 'feature')))
    order by created_at, id`
  const reserved = await tx.named('specs.repo_sync.import.reserved_names')<{ kind: 'skill' | 'feature' | 'product' | 'steering' | 'system_design'; name: string; exportPath: string | null; repositoryId: string | null }>`
    select kind, name, export_path as "exportPath", repository_id as "repositoryId" from spec_documents
    where org_id = ${tx.orgId} and project_id = ${projectId} and spec_id is null and kind in ('skill', 'feature', 'product', 'steering', 'system_design')
      and (deleted_at is not null or retired_at is not null) and name is not null`
  const reopens = await lastReopens(tx, specs.map((s) => s.id))
  return {
    specs: new Map(specs.map((s) => [s.slug, { ...s, documents: docs.filter((d) => d.specId === s.id), reopened: reopens.get(s.id) ?? {} }])),
    projectDocs: docs.filter((d) => d.specId === null),
    reservedSkillNames: new Set(reserved.filter((r) => r.kind === 'skill').map((r) => r.name)),
    reservedFeatureNames: new Set(reserved.filter((r) => r.kind === 'feature').map((r) => r.name)),
    reservedDocuments: {
      names: new Set(reserved.filter((r) => r.kind === 'product' || r.kind === 'steering').map((r) => r.name)),
      designs: reserved.flatMap((r) => (r.kind === 'system_design' && r.exportPath !== null ? [{ path: r.exportPath, repositoryId: r.repositoryId }] : [])),
    },
  }
}

/** The files of the project's live system design documents in this repository: where each was last synced, and where it is exported to. */
export async function designPathsOf(tx: OrgTx, projectId: string, repositoryId: string): Promise<Set<string>> {
  const rows = await tx.named('specs.repo_sync.import.design_paths')<{ path: string }>`
    select p.path from spec_documents d
    left join spec_sync_states s on s.org_id = d.org_id and s.document_id = d.id and s.repository_id = ${repositoryId}
    cross join lateral unnest(array[s.path, case when d.repository_id is null or d.repository_id = ${repositoryId} then d.export_path end]) as p(path)
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.kind = 'system_design' and d.spec_id is null and d.deleted_at is null and p.path is not null`
  return new Set(rows.map((r) => r.path))
}

// ── SPC-08's name lock: an exported document keeps its file name ────────────

/** True when the document has been exported to (or imported from) a repository: it has a sync state. */
export async function documentExported(tx: OrgTx, documentId: string): Promise<boolean> {
  const rows = await tx.named('specs.repo_sync.exported')`select 1 from spec_sync_states where org_id = ${tx.orgId} and document_id = ${documentId} limit 1`
  return rows.length > 0
}

let exportedCheckOff: (() => void) | null = null

/**
 * Registers `documentExported` as SPC-08's exported-document check (main.ts), so an exported product, steering or
 * system design document keeps its name (409 `name_locked`) and its export path (409 `export_path_locked`, SPC-09).
 * A second call while it is registered does nothing. Returns a function that removes it.
 */
export function registerDocumentExportedCheck(): () => void {
  if (!exportedCheckOff) exportedCheckOff = registerExportedDocumentCheck(documentExported)
  return () => {
    exportedCheckOff?.()
    exportedCheckOff = null
  }
}

// ── authorization: an export or import resolves to its project ──────────────

export function registerImportResolver(registry: ResourceGrantRegistry = defaultResourceGrants): void {
  if (registry.get('spec_import')) return
  registry.register(
    specsResolver('spec_import', async (tx, id) => {
      const rows = await tx.named('specs.authz.import')<{ projectId: string }>`select project_id as "projectId" from spec_imports where id = ${id} and org_id = ${tx.orgId}`
      return rows[0] ? { projectId: rows[0].projectId } : null
    }),
  )
}

export const importResource = (i: { params: { orgId: string; importId: string } }): ResourceRef => ({ type: 'spec_import', id: i.params.importId, orgId: i.params.orgId })

// ── what the pull request body names ────────────────────────────────────────

export interface SpecSummary {
  specId: string
  /** Phases approved now, with the approvers' display names. */
  approvals: Array<{ phase: string; by: string[] }>
  /** The spec's work items: their count and keys (at most 50 keys). */
  workItems: { count: number; keys: string[] }
}

/** The approvals and work items of each spec, for the pull request body (names, never emails; a guest with their mail domain, a deputy with whom they stood in for). */
export async function specSummaries(tx: OrgTx, specIds: readonly string[]): Promise<Map<string, SpecSummary>> {
  const out = new Map<string, SpecSummary>(specIds.map((id) => [id, { specId: id, approvals: [], workItems: { count: 0, keys: [] } }]))
  if (specIds.length === 0) return out
  const approvals = await tx.named('specs.repo_sync.approvals')<{ specId: string; phase: string; name: string | null }>`
    select a.spec_id as "specId", a.phase, case when a.guest_domain is null then coalesce(${deciderName(tx, tx.fragment`u.display_name`, tx.fragment`a.user_id`)}, 'Someone') else a.signed_name || ' (guest, ' || a.guest_domain || ')' end
        || case when a.as_deputy then ' for ' || coalesce(${deciderName(tx, tx.fragment`f.display_name`, tx.fragment`a.for_user_id`)}, 'someone') else '' end as name
    from spec_phase_approvals a left join users u on u.id = a.user_id left join users f on f.id = a.for_user_id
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
    where w.org_id = ${tx.orgId} and w.spec_id = any(${uuidArray(specIds)}::uuid[]) and ${ofToday(tx)}
    group by w.spec_id`
  for (const i of items) out.get(i.specId)!.workItems = { count: i.count, keys: i.keys }
  return out
}
