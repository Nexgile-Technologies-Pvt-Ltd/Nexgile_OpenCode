/**
 * KB-2 (#733): folders of a project's knowledge, and of the organisation's own knowledge files (`projectId` null).
 *
 * - A folder sits under another folder of the same place, or at the top, at most five levels deep
 *   (`KNOWLEDGE_FOLDER_MAX_DEPTH`); a place has at most 500 (`KNOWLEDGE_FOLDERS_PER_PLACE`, 422 `limit_reached` with
 *   `details.limit` `knowledge_folders`). One name per parent, in any case (409 `name_taken`). Folders are listed by
 *   name: there is no position to keep.
 * - Moving a folder under itself or one of its own folders answers 409 `tree_invalid` (`reason: 'cycle'`); a move or
 *   a new folder past five levels, `tree_invalid` (`reason: 'too_deep'`, `max`). A parent that is not a folder of the
 *   place answers 404, as a feature tree's does.
 * - A folder that holds a live file or note, or a folder, is not deleted: 409 `folder_not_empty` (`details.files`,
 *   `details.folders`). Its folders and files are moved or deleted first.
 * - Every change takes the organisation's knowledge lock (`lockKnowledge`), as uploads, notes and filing a file do, so
 *   a folder is never deleted while a file goes into it, and the limits and names hold under concurrent changes.
 * - SRC-6: a folder that a sync made has the name it has at the source. It is shown to who may read a file in it or below it,
 *   and to nobody else (readers/folders.ts); one that a person made is shown to everyone. Making a folder where a hidden one has
 *   that name shows that one. What is counted is what the person may read, and a folder is empty only when it is for everyone.
 * - A change of a project's folder is SPC-01's activity event (`recordSpecsEvent`, audit row included), so the
 *   project's open Knowledge pages refresh at once; an organisation folder's goes to PLT-10's audit only. Neither
 *   records a name.
 */
import { sqlState, type OrgTx } from '@nexgile/db'
import { KNOWLEDGE_FOLDER_MAX_DEPTH, KNOWLEDGE_FOLDERS_PER_PLACE, type KnowledgeFolder } from '@nexgile/platform-client'
import type { AuditDetailsOf } from '../audit/catalogue.ts'
import { ApiError } from '../http/errors.ts'
import { recordSpecsEvent } from '../specs/activity.ts'
import { changeActor, changeAuditActor, lockKnowledge, type KnowledgeActor, type KnowledgeContext, type SourceActor } from './files.ts'
import { hiddenFolders } from './readers/folders.ts'

interface FolderRow {
  id: string
  projectId: string | null
  parentId: string | null
  name: string
  createdBy: string | null
  createdAt: Date
  updatedAt: Date
  fileCount: number
  folderCount: number
}

/** A folder's place in its tree: what the checks of a new folder and of a move read. */
interface TreeNode {
  id: string
  parentId: string | null
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const folderJson = (r: FolderRow): KnowledgeFolder => ({
  id: r.id,
  projectId: r.projectId,
  parentId: r.parentId,
  name: r.name,
  fileCount: Number(r.fileCount),
  folderCount: Number(r.folderCount),
  createdBy: r.createdBy,
  createdAt: r.createdAt.toISOString(),
  updatedAt: r.updatedAt.toISOString(),
})

const treeInvalid = (reason: 'cycle' | 'too_deep', message: string, details: Record<string, unknown> = {}) => new ApiError('tree_invalid', message, { details: { reason, ...details } })

/** Every folder of the place with what it holds (live files and notes, and the folders right under it). */
async function placeFolders(tx: OrgTx, projectId: string | null, only?: string): Promise<FolderRow[]> {
  return tx.named('knowledge.folders.list')<FolderRow>`
    select k.id, k.project_id as "projectId", k.parent_id as "parentId", k.name, k.created_by as "createdBy",
      k.created_at as "createdAt", k.updated_at as "updatedAt",
      (select count(*)::int from knowledge_files f where f.org_id = k.org_id and f.folder_id = k.id and f.status <> 'deleted') as "fileCount",
      (select count(*)::int from knowledge_folders c where c.org_id = k.org_id and c.parent_id = k.id) as "folderCount"
    from knowledge_folders k
    where k.org_id = ${tx.orgId} and k.project_id is not distinct from ${projectId}::uuid and (${only ?? null}::uuid is null or k.id = ${only ?? null}::uuid)`
}

async function placeTree(tx: OrgTx, projectId: string | null): Promise<Map<string, TreeNode>> {
  const rows = await tx.named('knowledge.folders.tree')<TreeNode>`
    select id, parent_id as "parentId" from knowledge_folders where org_id = ${tx.orgId} and project_id is not distinct from ${projectId}::uuid`
  return new Map(rows.map((r) => [r.id, r]))
}

/** The level a folder sits at (1 at the top). */
function depthOf(tree: Map<string, TreeNode>, id: string): number {
  let depth = 0
  const seen = new Set<string>()
  for (let at: string | null = id; at !== null && !seen.has(at); at = tree.get(at)?.parentId ?? null) {
    seen.add(at)
    depth++
  }
  return depth
}

/** How many levels a folder and its folders take (1 for a folder with none). */
function heightOf(tree: Map<string, TreeNode>, id: string, seen = new Set<string>()): number {
  if (seen.has(id)) return 0
  seen.add(id)
  let height = 1
  for (const n of tree.values()) if (n.parentId === id) height = Math.max(height, 1 + heightOf(tree, n.id, seen))
  return height
}

/** True when `candidate` is `id` or one of the folders inside it. */
function isWithin(tree: Map<string, TreeNode>, candidate: string, id: string): boolean {
  const seen = new Set<string>()
  for (let at: string | null = candidate; at !== null && !seen.has(at); at = tree.get(at)?.parentId ?? null) {
    if (at === id) return true
    seen.add(at)
  }
  return false
}

const byName = (a: { name: string; id: string }, b: { name: string; id: string }) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base', numeric: true }) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

/** Parents before their folders, each level by name (what a tree draws from the top). */
function treeOrder(rows: FolderRow[]): FolderRow[] {
  const children = new Map<string | null, FolderRow[]>()
  const ids = new Set(rows.map((r) => r.id))
  for (const r of rows) {
    const parent = r.parentId !== null && ids.has(r.parentId) ? r.parentId : null
    children.set(parent, [...(children.get(parent) ?? []), r])
  }
  const out: FolderRow[] = []
  const seen = new Set<string>()
  const walk = (parent: string | null) => {
    for (const r of (children.get(parent) ?? []).sort(byName)) {
      if (seen.has(r.id)) continue
      seen.add(r.id)
      out.push(r)
      walk(r.id)
    }
  }
  walk(null)
  return out
}

/**
 * Every folder of a project's knowledge (or of the organisation's own, with null), parents first, each level by name. With
 * `inProject`, those of the organisation as an agent that works in this project is told of them (SRC-8).
 */
export async function listFolders(tx: OrgTx, projectId: string | null, inProject: string | null = null): Promise<KnowledgeFolder[]> {
  return treeOrder(await shownFolders(tx, await placeFolders(tx, projectId), projectId, inProject)).map(folderJson)
}

/** SRC-6: these folders of one place without the ones that are hidden from the transaction's reader. */
async function shownFolders(tx: OrgTx, rows: FolderRow[], projectId: string | null, inProject: string | null = null): Promise<FolderRow[]> {
  const hidden = await hiddenFolders(tx, projectId, inProject)
  if (hidden.size === 0) return rows
  const inside = new Map<string, number>()
  for (const [id, parentId] of hidden) if (parentId !== null) inside.set(parentId, (inside.get(parentId) ?? 0) + 1)
  return rows.filter((r) => !hidden.has(r.id)).map((r) => ({ ...r, folderCount: Number(r.folderCount) - (inside.get(r.id) ?? 0) }))
}

/** One folder of the organisation (with what it holds), or null. */
export async function findFolder(tx: OrgTx, folderId: string): Promise<KnowledgeFolder | null> {
  const rows = await tx.named('knowledge.folders.get')<{ projectId: string | null }>`
    select project_id as "projectId" from knowledge_folders where id = ${folderId} and org_id = ${tx.orgId}`
  if (!rows[0]) return null
  const [row] = await shownFolders(tx, await placeFolders(tx, rows[0].projectId, folderId), rows[0].projectId)
  return row ? folderJson(row) : null
}

async function requireFolder(tx: OrgTx, folderId: string, opts: { lock?: boolean } = {}): Promise<FolderRow> {
  const rows = opts.lock
    ? await tx.named('knowledge.folders.lock')<{ projectId: string | null }>`
        select project_id as "projectId" from knowledge_folders where id = ${folderId} and org_id = ${tx.orgId} for update`
    : await tx.named('knowledge.folders.get')<{ projectId: string | null }>`
        select project_id as "projectId" from knowledge_folders where id = ${folderId} and org_id = ${tx.orgId}`
  if (!rows[0]) throw new ApiError('not_found')
  const [row] = await shownFolders(tx, await placeFolders(tx, rows[0].projectId, folderId), rows[0].projectId)
  if (!row) throw new ApiError('not_found')
  return row
}

async function nameTaken(tx: OrgTx, projectId: string | null, parentId: string | null, name: string, except: string | null): Promise<boolean> {
  const rows = await tx.named('knowledge.folders.by_name')`
    select 1 from knowledge_folders
    where org_id = ${tx.orgId} and project_id is not distinct from ${projectId}::uuid and parent_id is not distinct from ${parentId}::uuid
      and lower(name) = lower(${name}) and (${except}::uuid is null or id <> ${except}::uuid)`
  return rows.length > 0
}

type FolderVerb = 'specs.knowledge.folder_created' | 'specs.knowledge.folder_renamed' | 'specs.knowledge.folder_moved' | 'specs.knowledge.folder_deleted'

/** A project folder's change as SPC-01's activity event (the open pages refresh), an organisation folder's as an audit row. */
async function recordFolder<V extends FolderVerb>(tx: OrgTx, ctx: KnowledgeContext, actor: SourceActor, verb: V, folderId: string, projectId: string | null, data: AuditDetailsOf<V>): Promise<void> {
  if (projectId) {
    await recordSpecsEvent(tx, { audit: ctx.audit, onActivityJob: ctx.onActivityJob }, {
      projectId,
      verb,
      objectType: 'knowledge_folder',
      objectId: folderId,
      ...changeActor(actor),
      data,
      meta: actor.meta,
    })
    return
  }
  await ctx.audit.record(
    {
      action: verb,
      orgId: tx.orgId,
      actor: changeAuditActor(actor),
      target: { type: 'knowledge_folder', id: folderId },
      outcome: 'success',
      details: data as never,
      requestId: actor.meta?.requestId ?? null,
      ip: actor.meta?.ip ?? null,
      userAgent: actor.meta?.userAgent ?? null,
    },
    tx,
  )
}

const nameTakenError = () => new ApiError('name_taken', 'Another folder there has this name.', { details: { field: 'name' } })

/** A unique-index race the lock should prevent; answered as the check would have. */
function mapUnique(err: unknown): never {
  if (sqlState(err) === '23505' || sqlState((err as { cause?: unknown }).cause) === '23505') throw nameTakenError()
  throw err
}

/** A new folder in the place, at the top or under `parentId` (a folder of the same place). */
export async function createFolder(tx: OrgTx, ctx: KnowledgeContext, actor: SourceActor, projectId: string | null, body: { name: string; parentId?: string | null | undefined }): Promise<KnowledgeFolder> {
  await lockKnowledge(tx)
  const shown = actor.userId === null ? null : await showFolder(tx, actor.userId, projectId, body)
  if (shown) return shown
  const tree = await placeTree(tx, projectId)
  if (tree.size >= KNOWLEDGE_FOLDERS_PER_PLACE) {
    ctx.onLimit?.('knowledge_folders')
    throw new ApiError('limit_reached', `The limit knowledge_folders (${KNOWLEDGE_FOLDERS_PER_PLACE}) is reached.`, { details: { limit: 'knowledge_folders', max: KNOWLEDGE_FOLDERS_PER_PLACE } })
  }
  const parentId = body.parentId ?? null
  if (parentId !== null && !tree.has(parentId)) throw new ApiError('not_found', 'The folder it goes in is not one of the knowledge folders here.', { details: { field: 'parentId' } })
  if (parentId !== null && depthOf(tree, parentId) + 1 > KNOWLEDGE_FOLDER_MAX_DEPTH) {
    throw treeInvalid('too_deep', `Folders go at most ${KNOWLEDGE_FOLDER_MAX_DEPTH} levels deep.`, { max: KNOWLEDGE_FOLDER_MAX_DEPTH })
  }
  if (await nameTaken(tx, projectId, parentId, body.name, null)) throw nameTakenError()
  const id = Bun.randomUUIDv7()
  await tx.named('knowledge.folders.insert')`
    insert into knowledge_folders (id, org_id, project_id, parent_id, name, created_by)
    values (${id}, ${tx.orgId}, ${projectId}::uuid, ${parentId}::uuid, ${body.name}, ${actor.userId})`.catch(mapUnique)
  await recordFolder(tx, ctx, actor, 'specs.knowledge.folder_created', id, projectId, { project_id: projectId, parent_id: parentId })
  return folderJson(await requireFolder(tx, id))
}

/** SRC-6: a person makes a folder that is there and hidden from them: from now on it is a person's, which everyone sees. */
async function showFolder(tx: OrgTx, userId: string, projectId: string | null, body: { name: string; parentId?: string | null | undefined }): Promise<KnowledgeFolder | null> {
  const hidden = await hiddenFolders(tx, projectId)
  if (hidden.size === 0) return null
  const [there] = await tx.named('knowledge.folders.show')<{ id: string }>`
    update knowledge_folders set name = ${body.name}, created_by = ${userId}, created_at = now(), updated_at = now()
    where org_id = ${tx.orgId} and project_id is not distinct from ${projectId}::uuid and parent_id is not distinct from ${body.parentId ?? null}::uuid
      and lower(name) = lower(${body.name}) and id = any(${`{${[...hidden.keys()].join(',')}}`}::uuid[]) returning id`
  return there ? folderJson(await requireFolder(tx, there.id)) : null
}

/** 404 for a parent that is not a folder of the place, 409 `tree_invalid` for a cycle or more than five levels. */
function checkFolderMove(tree: Map<string, TreeNode>, folderId: string, parentId: string): void {
  if (!tree.has(parentId)) throw new ApiError('not_found', 'The folder it goes in is not one of the knowledge folders here.', { details: { field: 'parentId' } })
  if (isWithin(tree, parentId, folderId)) throw treeInvalid('cycle', 'A folder cannot go into itself or into one of its own folders.')
  if (depthOf(tree, parentId) + heightOf(tree, folderId) > KNOWLEDGE_FOLDER_MAX_DEPTH) {
    throw treeInvalid('too_deep', `There the folder and its folders would be more than ${KNOWLEDGE_FOLDER_MAX_DEPTH} levels deep.`, { max: KNOWLEDGE_FOLDER_MAX_DEPTH })
  }
}

/**
 * Whether the folder may go under `parentId` (null: the top) as the tree is now, without changing anything: what an
 * agent's proposal checks (`propose_move`); applying it checks again under the lock. Throws as `updateFolder` would.
 */
export async function planFolderMove(tx: OrgTx, folderId: string, parentId: string | null): Promise<void> {
  const folder = await requireFolder(tx, folderId)
  if (parentId !== null) checkFolderMove(await placeTree(tx, folder.projectId), folderId, parentId)
}

/**
 * Rename a folder, or move it (with what it holds) under another folder of its place, or to the top (`parentId`
 * null). The same name and parent change nothing and record nothing.
 */
export async function updateFolder(tx: OrgTx, ctx: KnowledgeContext, actor: KnowledgeActor, folderId: string, body: { name?: string | undefined; parentId?: string | null | undefined }): Promise<KnowledgeFolder> {
  await lockKnowledge(tx)
  const folder = await requireFolder(tx, folderId, { lock: true })
  const name = body.name ?? folder.name
  const parentId = body.parentId === undefined ? folder.parentId : body.parentId
  const renamed = name !== folder.name
  const moved = parentId !== folder.parentId
  if (!renamed && !moved) return folderJson(folder)
  if (moved && parentId !== null) checkFolderMove(await placeTree(tx, folder.projectId), folderId, parentId)
  // a change of case only is a rename of the same folder (the name stays its own)
  if (await nameTaken(tx, folder.projectId, parentId, name, folderId)) throw nameTakenError()
  await tx.named('knowledge.folders.update')`
    update knowledge_folders set name = ${name}, parent_id = ${parentId}::uuid, updated_at = now() where id = ${folderId} and org_id = ${tx.orgId}`.catch(mapUnique)
  if (renamed) await recordFolder(tx, ctx, actor, 'specs.knowledge.folder_renamed', folderId, folder.projectId, { project_id: folder.projectId })
  if (moved) await recordFolder(tx, ctx, actor, 'specs.knowledge.folder_moved', folderId, folder.projectId, { project_id: folder.projectId, from_parent_id: folder.parentId, to_parent_id: parentId })
  return folderJson(await requireFolder(tx, folderId))
}

/** Delete an empty folder; one that holds a live file, a note or a folder answers 409 `folder_not_empty`. */
export async function deleteFolder(tx: OrgTx, ctx: KnowledgeContext, actor: KnowledgeActor, folderId: string): Promise<{ projectId: string | null }> {
  await lockKnowledge(tx)
  const folder = await requireFolder(tx, folderId, { lock: true })
  if (folder.fileCount > 0 || folder.folderCount > 0) {
    throw new ApiError('folder_not_empty', 'This folder holds files or folders: move or delete them first.', { details: { files: Number(folder.fileCount), folders: Number(folder.folderCount) } })
  }
  // SRC-6: there may be files or folders in it that this person is not told of
  const inside = await tx.readFilesAs('platform', () => requireFolder(tx, folderId))
  if (inside.fileCount > 0 || inside.folderCount > 0) throw new ApiError('folder_not_empty', 'This folder holds files that not everyone may see: it cannot be deleted.', { details: { files: 0, folders: 0 } })
  // a deleted file still naming it is let go by the foreign key (`on delete set null`)
  await tx.named('knowledge.folders.delete')`delete from knowledge_folders where id = ${folderId} and org_id = ${tx.orgId}`
  await recordFolder(tx, ctx, actor, 'specs.knowledge.folder_deleted', folderId, folder.projectId, { project_id: folder.projectId })
  return { projectId: folder.projectId }
}

/**
 * The folder path of each folder (the names from the top down to it), for search hits and the agents' knowledge
 * tools. A folder the organisation does not have is left out.
 */
export async function folderPaths(tx: OrgTx, folderIds: Iterable<string | null>): Promise<Map<string, string[]>> {
  const ids = [...new Set([...folderIds].filter((id): id is string => id !== null && UUID.test(id)))]
  const out = new Map<string, string[]>()
  if (ids.length === 0) return out
  // a uuid[] literal: Bun binds a JS array as comma text
  const rows = await tx.named('knowledge.folders.paths')<{ start: string; name: string; depth: number }>`
    with recursive up as (
      select id as start, id, parent_id, name, 1 as depth from knowledge_folders where org_id = ${tx.orgId} and id = any(${`{${ids.join(',')}}`}::uuid[])
      union all
      select up.start, f.id, f.parent_id, f.name, up.depth + 1
      from knowledge_folders f join up on f.id = up.parent_id and f.org_id = ${tx.orgId}
      where up.depth < ${KNOWLEDGE_FOLDER_MAX_DEPTH * 2}
    )
    select start, name, depth from up order by start, depth desc`
  for (const r of rows) out.set(r.start, [...(out.get(r.start) ?? []), r.name])
  return out
}

/** One file's folder path (empty when it is in no folder). */
export async function folderPathOf(tx: OrgTx, folderId: string | null): Promise<string[]> {
  if (folderId === null) return []
  return (await folderPaths(tx, [folderId])).get(folderId) ?? []
}

/** KB-2: the folder path of each file (empty for a file in no folder), for search hits and the agents' tools. */
export async function fileFolderPaths(tx: OrgTx, fileIds: Iterable<string>): Promise<Map<string, string[]>> {
  const ids = [...new Set([...fileIds].filter((id) => UUID.test(id)))]
  const out = new Map<string, string[]>()
  if (ids.length === 0) return out
  const rows = await tx.named('knowledge.folders.of_files')<{ id: string; folderId: string | null }>`
    select id, folder_id as "folderId" from knowledge_files where org_id = ${tx.orgId} and id = any(${`{${ids.join(',')}}`}::uuid[])`
  const paths = await folderPaths(tx, rows.map((r) => r.folderId))
  for (const r of rows) out.set(r.id, r.folderId ? (paths.get(r.folderId) ?? []) : [])
  return out
}
