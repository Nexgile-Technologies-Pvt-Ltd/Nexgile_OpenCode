/**
 * KNW-2 (#1941): the pages of Knowledge in an export of the project (its zip, and the pull request to a connected repository), under
 * `.nexgile/knowledge/`, as folders with an `index.md` (export-paths.ts).
 *
 * Whoever reads the repository or gets the zip reads them, so only those go that everybody of the project may open: not a page for some
 * people only, nor what is below one, and not one that its label keeps from a model, that does not count any more, or whose personal data
 * nobody decided about. Those are counted. Uploaded files and what a source brought stay in Knowledge.
 */
import type { OrgTx } from '@nexgile/db'
import { REPO_SYNC_LIMITS } from '@nexgile/platform-client'
import { KNOWLEDGE_EXPORT_ROOT } from '@nexgile/spec-model/knowledge-tree'
import { ApiError } from '../../http/errors.ts'
import type { AssetAttachment } from '../../specs/repo-sync/assets.ts'
import { RULE_OF } from '../labels/read.ts'
import { parseDecision } from '../personal-data/policy.ts'
import { checkText } from '../personal-data/texts.ts'
import { byEitherId, exportPaths, linksInExport, type WriteName } from './export-paths.ts'
import { placeTree } from './store.ts'

export interface ExportedPage {
  documentId: string
  path: string
  markdown: string
}

export interface ExportedPages {
  pages: ExportedPage[]
  /** The pictures in them, by id: only those that belong to one of these pages. */
  pictures: Map<string, AssetAttachment>
  leftOut: number
}

export const NO_PAGES: ExportedPages = { pages: [], pictures: new Map(), leftOut: 0 }

/** Somebody who is on no list of named people. */
const NOBODY_BY_NAME = '00000000-0000-0000-0000-000000000000'

/** What the folder of a page is called that is not in the export, while others below it are. */
const STAYS_HERE = 'Page'

const uuids = (ids: readonly string[]) => `{${ids.join(',')}}`

interface PageRow {
  id: string
  name: string
  folderId: string | null
  documentId: string | null
  bytes: number
  decision: unknown
  isOpen: boolean
}

const pagesOf = (tx: OrgTx, projectId: string) =>
  tx.named('knowledge.tree.export_pages')<PageRow>`
    with closed as materialized (select hidden_knowledge_files_of(${NOBODY_BY_NAME}::uuid) as ids)
    select f.id, f.name, f.folder_id as "folderId", d.id as "documentId", coalesce(octet_length(d.markdown), 0) as bytes, v.personal_data_decision as decision,
      (d.id is not null and f.withdrawn_at is null and f.status <> 'refused' and coalesce(v.personal_data, '') not in ('held', 'listed') and f.id <> all(c.ids)
        and not exists (select 1 from knowledge_labels l where l.org_id = f.org_id and l.id = any(f.label_id || f.source_label_ids || f.inner_label_ids) and ${RULE_OF(tx)} <> 'allow')) as "isOpen"
    from closed c cross join knowledge_files f
      join knowledge_versions v on v.org_id = f.org_id and v.file_id = f.id and v.version = f.current_version
      left join spec_documents d on d.org_id = f.org_id and d.id = f.document_id and d.deleted_at is null
    where f.org_id = ${tx.orgId} and f.project_id = ${projectId} and f.kind = 'note' and f.status <> 'deleted' order by f.id`

/** The documents of the pages that would go, before anybody decides about personal data in them. */
export const documentsForExport = async (tx: OrgTx, projectId: string): Promise<string[]> => (await tx.readFilesAs('nobody', () => pagesOf(tx, projectId))).flatMap((r) => (r.isOpen && r.documentId !== null ? [r.documentId] : []))

/** The text as it may leave, or null while somebody has to decide about personal data in it. */
async function cleared(tx: OrgTx, markdown: string, decision: unknown): Promise<string | null> {
  try {
    return (await checkText(tx, markdown, { person: true, keep: parseDecision(decision)?.reason ?? null })).text
  } catch (err) {
    if (err instanceof ApiError && (err.code === 'personal_data_found' || err.code === 'personal_data_refused')) return null
    throw err
  }
}

/** The pages of the project that everybody in it may open, whoever asks. 422 `limit_reached` for more than an export takes. */
export async function pagesForExport(tx: OrgTx, projectId: string): Promise<ExportedPages> {
  const { tree, rows } = await tx.readFilesAs('nobody', async () => ({ tree: await placeTree(tx, projectId, { leaves: false }), rows: await pagesOf(tx, projectId) }))
  const open = rows.flatMap((r) => (r.isOpen && r.documentId !== null ? [{ ...r, documentId: r.documentId, isPage: true }] : []))
  if (open.length > REPO_SYNC_LIMITS.filesPerTransfer) {
    throw new ApiError('limit_reached', `An export holds at most ${REPO_SYNC_LIMITS.filesPerTransfer} files: leave out Knowledge.`, { details: { limit: 'files_per_export', max: REPO_SYNC_LIMITS.filesPerTransfer } })
  }
  if (open.reduce((sum, r) => sum + r.bytes, 0) > REPO_SYNC_LIMITS.archiveBytes) {
    throw new ApiError('limit_reached', 'The pages of Knowledge in an export add up to at most 50 MB: leave out Knowledge.', { details: { limit: 'export_knowledge_bytes', max: REPO_SYNC_LIMITS.archiveBytes } })
  }
  const documentIds = open.map((r) => r.documentId)
  const texts = new Map((await tx.named('knowledge.tree.export_texts')<{ id: string; markdown: string }>`
    select id, markdown from spec_documents where org_id = ${tx.orgId} and id = any(${uuids(documentIds)}::uuid[])`).map((d) => [d.id, d.markdown]))

  const cleaned: Array<(typeof open)[number] & { markdown: string }> = []
  for (const row of open) {
    const markdown = await cleared(tx, texts.get(row.documentId) ?? '', row.decision)
    if (markdown !== null) cleaned.push({ ...row, markdown })
  }
  // the folder of a page that stays here has its name, which may be what nobody else should read
  const goes = new Set(cleaned.map((r) => r.id))
  const paths = exportPaths(tree.all().map((f) => (f.pageId === null || goes.has(f.pageId) ? f : { ...f, title: STAYS_HERE })), cleaned)
  const pathOf = byEitherId(cleaned, paths)
  const pages = cleaned.map((r) => ({ documentId: r.documentId, path: `${KNOWLEDGE_EXPORT_ROOT}/${paths.get(r.id)!}`, markdown: linksInExport(r.markdown, paths.get(r.id)!, pathOf) }))
  return { pages, pictures: await picturesOf(tx, projectId, pages.map((p) => p.documentId)), leftOut: rows.length - pages.length }
}

/** Where each page of a place goes in the archive of its organisation, by its id and by its document's: those that `userId` may open. `null`: the organisation's own. */
export async function pagesForArchive(tx: OrgTx, projectId: string | null, userId: string, write: WriteName): Promise<{ documentIds: string[]; pathOf: Map<string, string> }> {
  const pages = await tx.named('knowledge.tree.archive_pages')<{ id: string; name: string; folderId: string | null; documentId: string }>`
    with closed as materialized (select hidden_knowledge_files_of(${userId}::uuid) as ids)
    select f.id, f.name, f.folder_id as "folderId", f.document_id as "documentId"
    from closed c cross join knowledge_files f join spec_documents d on d.org_id = f.org_id and d.id = f.document_id and d.deleted_at is null
    where f.org_id = ${tx.orgId} and f.project_id is not distinct from ${projectId}::uuid and f.kind = 'note' and f.status <> 'deleted' and f.id <> all(c.ids) order by f.id`
  const paths = exportPaths((await placeTree(tx, projectId, { leaves: false })).all(), pages.map((p) => ({ ...p, isPage: true })), write)
  return { documentIds: pages.map((p) => p.documentId), pathOf: byEitherId(pages, paths) }
}

async function picturesOf(tx: OrgTx, projectId: string, documentIds: readonly string[]): Promise<Map<string, AssetAttachment>> {
  if (documentIds.length === 0) return new Map()
  const rows = await tx.named('knowledge.tree.export_pictures')<AssetAttachment>`
    select a.id, a.name, a.object_id as "objectId", a.size_bytes::int as "sizeBytes"
    from spec_attachments a join objects o on o.org_id = a.org_id and o.id = a.object_id and o.state = 'ready'
    where a.org_id = ${tx.orgId} and a.project_id = ${projectId} and a.target_type = 'document' and a.status = 'ready' and a.target_id = any(${uuids(documentIds)}::uuid[])`
  return new Map(rows.map((r) => [r.id, r]))
}
