/**
 * KNW-2 (#1941): brings back together what was deleted together, in the caller's transaction, which holds the organisation's knowledge lock.
 *
 * Every page, file and folder has the id it had, and everything goes back to where it was. When that folder is gone, takes nothing any more
 * or would hold more than five levels, it goes to the top; a name that something else got meanwhile gets a number. What was below a page
 * that only some people may open is put at the top only when the person said that everybody may open it there.
 */
import type { OrgTx } from '@nexgile/db'
import type { KnowledgeTreeRef, KnowledgeTreeRestored } from '@nexgile/platform-client'
import { KNOWLEDGE_TREE_LEVELS, KnowledgeTree } from '@nexgile/spec-model/knowledge-tree'
import { noteDocumentTitle } from '../documents.ts'
import { checkLimits, everyFile, usageOf, type KnowledgeActor, type KnowledgeContext } from '../files.ts'
import { enqueueDocumentIndex, enqueueIngest } from '../queue.ts'
import { readersMayDiffer } from '../readers/moved.ts'
import { freeName } from '../sources.ts'
import { sourcesDue } from '../version-texts.ts'
import { deletionJson, recordTogether, requireDeletion, said, type DeletionRow } from './deletions.ts'
import { freeFolderName, renameFolderOf } from './page-folder.ts'
import { checkFolders, keyIn, ORDERED_MAX, refuse } from './place.ts'
import { placeTree, readItem, setPositions, standing } from './store.ts'

const uuids = (ids: readonly string[]) => `{${ids.join(',')}}`

/** Its document may have changed for so long before it was deleted without having been read again since. */
const UNREAD_MS = 3_600_000

interface GoneFile {
  id: string
  documentId: string | null
  name: string
  folderId: string | null
}

/** Where it goes: the folder it was in, while that takes it, or the top (null). */
async function roomFor(tx: OrgTx, tree: Awaited<ReturnType<typeof placeTree>>, gone: DeletionRow, files: readonly GoneFile[], openToAll: boolean): Promise<string | null> {
  const { parentId, folders } = gone
  if (parentId === null) return null
  const root = folders[0]
  // a tree of its own says how many levels it takes
  const own = new KnowledgeTree(folders.map((f) => ({ id: f.id, parentId: f === root ? null : f.parentId, hasPage: f.pageId !== null, leaves: files.filter((o) => o.folderId === f.id && o.id !== f.pageId).length })))
  const there = tree.get(parentId)
  const fits = root ? tree.level(parentId) + own.height(root.id) <= KNOWLEDGE_TREE_LEVELS : tree.refusesLeaf(parentId) === null
  if (there && !there.connected && fits) return parentId
  const [above] = await tx.named('knowledge.tree.limited_above')<{ limited: boolean }>`
    select exists (select 1 from demand_lists where org_id = ${tx.orgId} and is_limited and file_ids && ${uuids(gone.above)}::uuid[]) as limited`
  if (above?.limited && !openToAll) throw refuse('would_open', 'It was below a page that only some people may open, and cannot go back there. At the top, everybody here could open it.')
  return null
}

/** The folders, the first one under `into`. Its page is still deleted: `filesBack` comes next. */
async function foldersBack(tx: OrgTx, projectId: string | null, { folders }: DeletionRow, into: string | null): Promise<void> {
  const root = folders[0]
  if (!root) return
  const name = await freeFolderName(tx, projectId, into, root.name, null)
  const rows = folders.map((f) => (f === root ? { ...f, parentId: into, name, position: null } : f))
  await tx.named('knowledge.tree.folders_back')`
    insert into knowledge_folders (id, org_id, project_id, parent_id, name, created_by, created_at, page_id, position)
    select g.id, ${tx.orgId}, ${projectId}::uuid, g."parentId", g.name, (select u.id from users u where u.id = g."createdBy"), g."createdAt",
      (select f.id from knowledge_files f where f.org_id = ${tx.orgId} and f.id = g."pageId"), g.position
    from jsonb_to_recordset((${{ rows }}::jsonb) -> 'rows') as g (id uuid, "parentId" uuid, name text, "pageId" uuid, position text, "createdBy" uuid, "createdAt" timestamptz)`
  const mail = folders.find((f) => f.takesMail)
  if (mail) await tx.named('knowledge.tree.mail_back')`update knowledge_mail_addresses set folder_id = ${mail.id} where org_id = ${tx.orgId} and project_id = ${projectId}::uuid and folder_id is null`
}

/** The files, as their rows were; what was in none of the folders goes to `into`. Answers how many have another name now. */
async function filesBack(tx: OrgTx, projectId: string | null, gone: DeletionRow, files: readonly GoneFile[], into: string | null, now: Date): Promise<number> {
  if (files.length === 0) return 0
  const held = await everyFile(tx, () => tx.named('knowledge.tree.names_held')<{ name: string }>`
    select name from knowledge_files where org_id = ${tx.orgId} and project_id is not distinct from ${projectId}::uuid and status <> 'deleted'
      and name in (select jsonb_array_elements_text((${{ names: files.map((f) => f.name) }}::jsonb) -> 'names'))`)
  const names = new Set(held.map((r) => r.name))
  const renamed = files.filter((f) => names.has(f.name))
  const isStored = tx.fragment`exists (
    select 1 from knowledge_versions v join objects o on o.org_id = v.org_id and o.id = v.object_id and o.state = 'ready' where v.org_id = f.org_id and v.file_id = f.id and v.version = f.current_version)`
  await tx.named('knowledge.tree.files_back')`
    with back as (
      select f.id, case when f.id = any(${uuids(renamed.map((f) => f.id))}::uuid[]) then f.name else said.name end as name,
        case when said.status = 'uploading' and ${isStored} then 'processing' else said.status end as status,
        said.folder_id = any(${uuids(gone.folders.map((k) => k.id))}::uuid[]) as "isInside", said.folder_id, said.position, s.id as source_id, said.external_id, said.source_url, said.source_state,
        said.withdrawn_at, said.withdrawn_reason, (select u.id from users u where u.id = said.withdrawn_by) as withdrawn_by, said.withdrawn_note, said.withdrawn_told_at
      from knowledge_files f cross join lateral ${said(tx)}
        -- its source may be gone, or have sent the file again
        left join knowledge_sources s on s.org_id = f.org_id and s.id = said.source_id
          and not exists (select 1 from knowledge_files n where n.org_id = f.org_id and n.source_id = said.source_id and n.external_id = said.external_id)
      where f.org_id = ${tx.orgId} and f.deletion_id = ${gone.id}
    )
    update knowledge_files f set deletion_id = null, deleted_from = null, updated_at = ${now}, name = b.name, status = b.status,
      folder_id = case when b."isInside" then b.folder_id else ${into}::uuid end, position = case when b."isInside" then b.position end,
      source_id = b.source_id, external_id = case when b.source_id is not null then b.external_id end, source_url = case when b.source_id is not null then b.source_url end,
      source_state = case when b.source_id is not null or b.source_state = 'withdrawn' then b.source_state end,
      withdrawn_at = b.withdrawn_at, withdrawn_reason = b.withdrawn_reason, withdrawn_by = b.withdrawn_by, withdrawn_note = b.withdrawn_note, withdrawn_told_at = b.withdrawn_told_at
    from back b where f.org_id = ${tx.orgId} and f.id = b.id`
  await tx.named('knowledge.tree.documents_back')`
    update spec_documents set deleted_at = null where org_id = ${tx.orgId} and id = any(${uuids(files.flatMap((f) => f.documentId ?? []))}::uuid[])`
  for (const f of renamed) {
    const name = await freeName(tx, projectId, f.name, null)
    await tx.named('knowledge.tree.name_back')`update knowledge_files set name = ${name} where org_id = ${tx.orgId} and id = ${f.id}`
    if (f.documentId) await tx.named('knowledge.documents.rename')`update spec_documents set title = ${noteDocumentTitle(name)}, updated_at = now() where id = ${f.documentId} and org_id = ${tx.orgId} and deleted_at is null`
    await renameFolderOf(tx, f.id, name)
  }
  return renamed.length
}

/** What was waiting to be read when it was deleted is read now. */
async function readAgain(tx: OrgTx, files: readonly GoneFile[], deletedAt: Date, now: Date): Promise<void> {
  const waiting = await everyFile(tx, () => tx.named('knowledge.tree.to_read')<{ id: string; version: number; isDocument: boolean }>`
    select f.id, f.current_version as version, d.id is not null as "isDocument" from knowledge_files f left join spec_documents d on d.org_id = f.org_id and d.id = f.document_id
    where f.org_id = ${tx.orgId} and f.id = any(${uuids(files.map((f) => f.id))}::uuid[]) and (f.status = 'processing' or d.updated_at > ${new Date(deletedAt.getTime() - UNREAD_MS)})`)
  for (const { id, version, isDocument } of waiting) {
    if (isDocument) await enqueueDocumentIndex(tx, { orgId: tx.orgId, fileId: id, now: now.getTime(), suffix: 'back' })
    else await enqueueIngest(tx, { orgId: tx.orgId, fileId: id, version, suffix: `back-${now.getTime()}` })
  }
}

/** The key it had among what is in the folder, or one right behind what got the same key meanwhile. */
async function keyAgain(tx: OrgTx, projectId: string | null, into: string | null, itself: string, position: string | null): Promise<string | null> {
  if (position === null) return null
  const same = (await standing(tx, projectId, into, ORDERED_MAX)).filter((s) => s.id !== itself && s.position === position)
  return same.length === 0 ? position : keyIn(tx, projectId, into, itself, { id: same[same.length - 1]!.id })
}

export async function bringBack(tx: OrgTx, ctx: KnowledgeContext, actor: KnowledgeActor, projectId: string | null, id: string, openToAll: boolean, now: Date): Promise<KnowledgeTreeRestored> {
  const gone = await requireDeletion(tx, projectId, id, now)
  const files = await everyFile(tx, () => tx.named('knowledge.tree.gone_files')<GoneFile>`
    select f.id, f.document_id as "documentId", said.name, said.folder_id as "folderId" from knowledge_files f cross join lateral ${said(tx)}
    where f.org_id = ${tx.orgId} and f.deletion_id = ${id} order by f.id for update of f`)
  const tree = await placeTree(tx, projectId)
  if (gone.folders.length > 0) checkFolders(ctx, tree, gone.folders.length)
  if (files.length > 0) checkLimits(ctx, await usageOf(tx, projectId), { newFiles: files.length, addBytes: 0 })
  const into = await roomFor(tx, tree, gone, files, openToAll)
  await foldersBack(tx, projectId, gone, into)
  const renamed = await filesBack(tx, projectId, gone, files, into, now)
  const root = gone.folders[0]
  const ref: KnowledgeTreeRef = root ? { folderId: root.id } : { fileId: files[0]!.id }
  const movedToTop = into !== gone.parentId
  if (!movedToTop) {
    const itself = root?.id ?? files[0]!.id
    await setPositions(tx, [{ kind: root ? 'folder' : 'file', id: itself, position: await keyAgain(tx, projectId, into, itself, gone.position) }])
  }
  const fileIds = files.map((f) => f.id)
  await readAgain(tx, files, gone.deletedAt, now)
  // the job looks at the files that these count instead of, too
  await sourcesDue(tx, fileIds)
  await tx.named('knowledge.tree.forget_deletion')`delete from knowledge_deletions where org_id = ${tx.orgId} and id = ${id}`
  await readersMayDiffer(tx, projectId)
  await recordTogether(tx, ctx, actor, 'specs.knowledge.tree_restored', { deletionId: id }, projectId, { project_id: projectId, ...deletionJson(gone).counts, to_top: movedToTop })
  return { item: await readItem(tx, projectId, into, ref), folderId: into, movedToTop, renamed }
}
