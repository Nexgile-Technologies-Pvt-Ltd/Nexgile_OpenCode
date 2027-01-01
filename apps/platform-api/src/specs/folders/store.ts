/** DOC-7: the rows of a specification's folders (migration 0407_spec_folders.sql). `service.ts` holds the rules. */
import type { OrgTx } from '@nexgile/db'
import { CONTENTS_DOCUMENTS, type ContentsDocument } from '@nexgile/platform-client'
import type { FinishWorkflow } from '@nexgile/spec-model/spec-finish'
import { contentsKey, type ContentsChanges, type ContentsFolder, type ContentsItem } from '@nexgile/spec-model/spec-contents'
import { ofToday } from '../past-work/today.ts'

export interface FolderRow extends ContentsFolder {
  description: string | null
  updatedAt: Date
}

/** A spec or a document of the project, with where it is. */
export interface ItemRow extends ContentsItem {
  /** False in the bin: it keeps its place, and nobody sees it. */
  live: boolean
}

const KINDS = `{${CONTENTS_DOCUMENTS.join(',')}}`

export async function readFolders(tx: OrgTx, projectId: string): Promise<FolderRow[]> {
  return tx.named('specs.folders.list')<FolderRow>`
    select id, parent_id as "parentId", position, name, description, updated_at as "updatedAt" from spec_folders where org_id = ${tx.orgId} and project_id = ${projectId}`
}

/** The specs and documents that can be in a folder: the live ones, and those in the bin that have a place. */
export async function readItems(tx: OrgTx, projectId: string): Promise<ItemRow[]> {
  return tx.named('specs.folders.items')<ItemRow>`
    select 'spec' as kind, s.id, i.folder_id as "folderId", i.position, s.title, s.deleted_at is null as live
    from specs s left join spec_folder_items i on i.org_id = s.org_id and i.spec_id = s.id
    where s.org_id = ${tx.orgId} and s.project_id = ${projectId} and (s.deleted_at is null or i.id is not null)
    union all
    select 'document', d.id, i.folder_id, i.position, d.title, d.deleted_at is null
    from spec_documents d left join spec_folder_items i on i.org_id = d.org_id and i.document_id = d.id
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.spec_id is null and d.kind = any(${KINDS}::text[]) and (d.deleted_at is null or i.id is not null)`
}

/** The documents of `from` that a copy of it, `to`, has under the same name: by the old id, the new one. */
export async function copiedDocuments(tx: OrgTx, from: string, to: string): Promise<Map<string, string>> {
  const rows = await tx.named('specs.folders.copied_documents')<{ id: string; copy: string }>`
    select d.id, c.id as copy from spec_documents d join spec_documents c on c.org_id = d.org_id and c.kind = d.kind and c.name = d.name
    where d.org_id = ${tx.orgId} and d.project_id = ${from} and c.project_id = ${to} and d.spec_id is null and c.spec_id is null and d.deleted_at is null and c.deleted_at is null
      and d.kind = any(${KINDS}::text[])`
  return new Map(rows.map((r) => [r.id, r.copy]))
}

export async function insertFolder(tx: OrgTx, projectId: string, folder: ContentsFolder & { description: string | null }, by: string, at: Date): Promise<void> {
  await tx.named('specs.folders.insert')`
    insert into spec_folders (id, org_id, project_id, parent_id, position, name, description, created_by, created_at, updated_at)
    values (${folder.id}, ${tx.orgId}, ${projectId}, ${folder.parentId}::uuid, ${folder.position}, ${folder.name}, ${folder.description}, ${by}, ${at}, ${at})`
}

export async function updateFolder(tx: OrgTx, id: string, to: { name: string; description: string | null }, at: Date): Promise<void> {
  await tx.named('specs.folders.update')`update spec_folders set name = ${to.name}, description = ${to.description}, updated_at = ${at} where org_id = ${tx.orgId} and id = ${id}`
}

export async function deleteFolderRow(tx: OrgTx, id: string): Promise<void> {
  await tx.named('specs.folders.delete')`delete from spec_folders where org_id = ${tx.orgId} and id = ${id}`
}

/** What a move changes (`planContentsMove`). An item keeps the id of its row while it is in a folder. */
export async function writeChanges(tx: OrgTx, projectId: string, changes: ContentsChanges): Promise<void> {
  const folders = [...changes.folders].map(([id, to]) => ({ id, ...to }))
  if (folders.length > 0) {
    await tx.named('specs.folders.place')`
      update spec_folders f set parent_id = w."parentId", position = w.position
      from jsonb_to_recordset((${{ v: folders }}::jsonb) -> 'v') as w(id uuid, "parentId" uuid, position text) where f.org_id = ${tx.orgId} and f.id = w.id`
  }
  const placed = [...changes.items].flatMap(([key, to]) => (to ? [{ row: Bun.randomUUIDv7(), ...refOf(key), ...to }] : []))
  const specs = placed.filter((p) => p.kind === 'spec')
  const documents = placed.filter((p) => p.kind === 'document')
  if (specs.length > 0) {
    await tx.named('specs.folders.place_specs')`
      insert into spec_folder_items (id, org_id, project_id, folder_id, spec_id, position)
      select w."row", ${tx.orgId}, ${projectId}, w."folderId", w.id, w.position from jsonb_to_recordset((${{ v: specs }}::jsonb) -> 'v') as w("row" uuid, id uuid, "folderId" uuid, position text)
      on conflict (org_id, spec_id) do update set folder_id = excluded.folder_id, position = excluded.position`
  }
  if (documents.length > 0) {
    await tx.named('specs.folders.place_documents')`
      insert into spec_folder_items (id, org_id, project_id, folder_id, document_id, position)
      select w."row", ${tx.orgId}, ${projectId}, w."folderId", w.id, w.position from jsonb_to_recordset((${{ v: documents }}::jsonb) -> 'v') as w("row" uuid, id uuid, "folderId" uuid, position text)
      on conflict (org_id, document_id) do update set folder_id = excluded.folder_id, position = excluded.position`
  }
  const out = [...changes.items].filter(([, to]) => to === null).map(([key]) => ({ id: refOf(key).id }))
  if (out.length > 0) {
    await tx.named('specs.folders.take_out')`
      delete from spec_folder_items i using jsonb_to_recordset((${{ v: out }}::jsonb) -> 'v') as w(id uuid) where i.org_id = ${tx.orgId} and i.project_id = ${projectId} and (i.spec_id = w.id or i.document_id = w.id)`
  }
}

function refOf(key: string): { kind: string; id: string } {
  const at = key.indexOf(':')
  return { kind: key.slice(0, at), id: key.slice(at + 1) }
}
export { contentsKey }

/** How far each live spec of the project is. */
export interface SpecProgressRow {
  id: string
  workflow: FinishWorkflow
  statuses: string[]
  total: number
  done: number
}
export async function readProgress(tx: OrgTx, projectId: string): Promise<SpecProgressRow[]> {
  return tx.named('specs.folders.progress')<SpecProgressRow>`
    select s.id, s.workflow, coalesce(w.statuses, '{}') as statuses, coalesce(w.total, 0)::int as total, coalesce(w.done, 0)::int as done
    from specs s
    left join (
      select i.spec_id, count(*) filter (where i.status <> 'canceled') as total, count(*) filter (where i.status = 'done') as done, array_agg(distinct i.status) as statuses
      from work_items i where i.org_id = ${tx.orgId} and i.project_id = ${projectId} and i.spec_id is not null and ${ofToday(tx, 'i')} group by i.spec_id
    ) w on w.spec_id = s.id
    where s.org_id = ${tx.orgId} and s.project_id = ${projectId} and s.deleted_at is null`
}

export async function readProjectDocuments(tx: OrgTx, projectId: string): Promise<Array<Omit<ContentsDocument, 'updatedAt'> & { updatedAt: Date }>> {
  return tx.named('specs.folders.documents')`
    select id, kind, name, title, updated_at as "updatedAt" from spec_documents
    where org_id = ${tx.orgId} and project_id = ${projectId} and spec_id is null and kind = any(${KINDS}::text[]) and deleted_at is null`
}

export interface HeadingSourceRow {
  id: string
  specId: string | null
  kind: 'requirements' | 'bugfix' | 'design' | 'tasks' | 'product' | 'steering' | 'system_design'
  revision: number
  sha: string
}
/** Those of `ids` that are live documents of the project, of its specs or its own. */
export async function readHeadingSources(tx: OrgTx, projectId: string, ids: string): Promise<HeadingSourceRow[]> {
  return tx.named('specs.folders.heading_sources')<HeadingSourceRow>`
    select d.id, d.spec_id as "specId", d.kind, d.revision::float8 as revision, d.markdown_sha256 as sha
    from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.id = any(${ids}::uuid[]) and d.deleted_at is null and (d.spec_id is null or s.deleted_at is null)
      and d.kind in ('requirements', 'bugfix', 'design', 'tasks', 'product', 'steering', 'system_design')`
}
export async function readMarkdown(tx: OrgTx, ids: string): Promise<Array<{ id: string; markdown: string; sha: string }>> {
  return tx.named('specs.folders.heading_texts')`select id, markdown, markdown_sha256 as sha from spec_documents where org_id = ${tx.orgId} and id = any(${ids}::uuid[])`
}
