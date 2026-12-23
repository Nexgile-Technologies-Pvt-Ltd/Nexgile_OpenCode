/**
 * SRC-8 (#911): which files of the organisation count in a project. The organisation's own files are every project's, but
 * those of a **shared** source are only for the projects it is shared with (`knowledge_source_projects`).
 *
 * There are two questions, and this file answers the second:
 *
 * - *May this person read the file?* The database answers it for every query (the policy `shared_with`, migration
 *   knowledge_shared_sources): a role on one of the source's projects, and a place among the source's own readers (SRC-6).
 * - *Does the file count in this project?* Somebody with a role on two projects may read a file that is shared with only one of
 *   them. In the other project it is not found, cannot be linked, and a link to it is shown without its name. So a query that
 *   asks for "the project's files and the organisation's" takes one of the conditions here, and never `project_id is null` alone.
 *
 * The functions of the search ask the database's `shared_sources_beside` themselves, with the project they look in.
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'
import { textArray } from '../../modules/oauth/clients.ts'

/** Whose files a query may touch: the organisation's own, and one project's (`knowledgeReadScopes`). */
export interface KnowledgeReadScopes {
  org: boolean
  projectId: string | null
}

/**
 * `knowledge_files` rows (`f`) of the organisation that count in the project (an id, or the outer row's column); with null, all
 * that the reader may read. A file of a project passes, also of another one: what rests on a file here keeps it when the file
 * moves to another project, for who reads it there.
 */
export const countsIn = (tx: OrgTx, projectId: string | SqlFragment | null) =>
  projectId === null
    ? tx.fragment`true`
    : tx.fragment`(f.source_id is null or f.source_id <> all ((select shared_sources_beside(${projectId}::uuid))::uuid[]))
        and (f.attached_to is null or f.id <> all ((select attached_in_sources(shared_sources_beside(${projectId}::uuid)))::uuid[]))`

/** `knowledge_files` rows (`f`) of these places, as far as they count in `projectId` (the scopes' own, unless another is named). */
export const inScopes = (tx: OrgTx, scopes: KnowledgeReadScopes, projectId: string | null = scopes.projectId) =>
  tx.fragment`((${scopes.org} and f.project_id is null and ${countsIn(tx, projectId)}) or f.project_id = ${scopes.projectId}::uuid)`

/** `knowledge_files` rows (`f`) of the project, or of the organisation that count in it. The project is an id, or the outer row's column. */
export const ofProject = (tx: OrgTx, projectId: string | SqlFragment) =>
  tx.fragment`((f.project_id is null and ${countsIn(tx, projectId)}) or f.project_id = ${projectId}::uuid)`

/** `knowledge_files` rows (`f`) of a source that is shared with projects, not with everyone in the organisation. An attachment is where its email is. */
export const isShared = (tx: OrgTx) =>
  tx.fragment`exists (select 1 from knowledge_sources s where s.org_id = f.org_id and s.shared and s.id = coalesce(f.source_id, (select m.source_id from knowledge_files m where m.org_id = f.org_id and m.id = f.attached_to)))`

/** REG-2: the organisation's file `w` counts in the project of `f`, so it can count instead of `f`. */
export const countsInstead = (tx: OrgTx) =>
  tx.fragment`(w.project_id = f.project_id or (w.project_id is null and (w.source_id is null or f.project_id is null
    or not exists (select 1 from knowledge_sources s where s.org_id = w.org_id and s.id = w.source_id and s.shared)
    or exists (select 1 from knowledge_source_projects g where g.org_id = w.org_id and g.source_id = w.source_id and g.project_id = f.project_id))))`

/** Whether the transaction's reader is told of the source: of one that is shared with projects, somebody with a role on none of them is not. */
export async function isSourceShown(tx: OrgTx, sourceId: string): Promise<boolean> {
  return !(await closedSources(tx)).has(sourceId.toLowerCase())
}

/** The shared sources that the transaction's reader has no part in. */
export async function closedSources(tx: OrgTx): Promise<Set<string>> {
  const rows = await tx.named('knowledge.shared.closed')<{ id: string }>`select unnest(shared_sources_beside(null)) as id`
  return new Set(rows.map((r) => r.id))
}

/** Which of these files are the project's, or the organisation's and count in it, as far as the transaction's reader may read them. */
export async function filesInProject(tx: OrgTx, projectId: string, fileIds: readonly string[]): Promise<Set<string>> {
  if (fileIds.length === 0) return new Set()
  const rows = await tx.named('knowledge.shared.in_project')<{ id: string }>`
    select f.id from knowledge_files f
    where f.org_id = ${tx.orgId} and f.id = any(${textArray([...new Set(fileIds)])}::uuid[]) and f.status <> 'deleted' and ${ofProject(tx, projectId)}`
  return new Set(rows.map((r) => r.id))
}

/** The link and its target, when the file is of a source that is not shared with the target's project; null for every other link. */
export async function linkNotShared(tx: OrgTx, linkId: string): Promise<{ fileId: string; projectId: string } | null> {
  const [row] = await tx.readFilesAs('platform', () => tx.named('knowledge.shared.link')<{ fileId: string; projectId: string | null }>`
    select l.file_id as "fileId", coalesce(i.project_id, d.project_id) as "projectId" from knowledge_links l
      join knowledge_files f on f.org_id = l.org_id and f.id = l.file_id and f.status <> 'deleted' and f.project_id is null
      left join work_items i on l.target_type = 'work_item' and i.org_id = l.org_id and i.id = l.target_id
      left join spec_documents d on l.target_type = 'document' and d.org_id = l.org_id and d.id = l.target_id and d.deleted_at is null
    where l.org_id = ${tx.orgId} and l.id = ${linkId}`)
  if (!row?.projectId || !(await filesNotSharedWith(tx, row.projectId, [row.fileId])).has(row.fileId)) return null
  return { fileId: row.fileId, projectId: row.projectId }
}

/**
 * Which of these files are of a source that is shared with other projects and not with this one, whoever asks: a link to one
 * says so, and nothing else of it.
 */
export async function filesNotSharedWith(tx: OrgTx, projectId: string, fileIds: readonly string[]): Promise<Set<string>> {
  if (fileIds.length === 0) return new Set()
  const rows = await tx.readFilesAs('platform', () => tx.named('knowledge.shared.not_with')<{ id: string }>`
    select f.id from knowledge_files f
    where f.org_id = ${tx.orgId} and f.id = any(${textArray([...new Set(fileIds)])}::uuid[]) and f.status <> 'deleted' and f.project_id is null and not (${countsIn(tx, projectId)})`)
  return new Set(rows.map((r) => r.id))
}
