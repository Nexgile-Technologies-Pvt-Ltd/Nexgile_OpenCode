/**
 * KNW-2 (#1941): the folder of a page (`knowledge_folders.page_id`). A page that has others below it is a note that lives in a folder of
 * its own; the folder's name follows the page's, so that every path reads the same. Whoever takes a page out of its folder, or deletes
 * it alone, leaves a folder without text behind (`leaveFolder`): what was below it stays where it is.
 */
import type { OrgTx } from '@nexgile/db'
import { KNOWLEDGE_FOLDER_NAME_MAX_CHARS } from '@nexgile/platform-client'
import { KNOWLEDGE_TREE_LEVELS } from '@nexgile/spec-model/knowledge-tree'
import { cutTo } from '../limits.ts'

export interface PageFolder {
  id: string
  projectId: string | null
  parentId: string | null
  name: string
}

/** The folder this file is the page of, or null. */
export async function folderOfPage(tx: OrgTx, fileId: string): Promise<PageFolder | null> {
  const [row] = await tx.named('knowledge.tree.folder_of')<PageFolder>`
    select id, project_id as "projectId", parent_id as "parentId", name from knowledge_folders where org_id = ${tx.orgId} and page_id = ${fileId}`
  return row ?? null
}

/** The file is no page of a folder any more: the folder stays, with what is in it. */
export async function leaveFolder(tx: OrgTx, fileId: string): Promise<void> {
  await tx.named('knowledge.tree.leave')`update knowledge_folders set page_id = null, updated_at = now() where org_id = ${tx.orgId} and page_id = ${fileId}`
}

/** A name for a page's folder, which nobody is shown beside the page's own: `wanted`, numbered when another folder there has it. */
export async function freeFolderName(tx: OrgTx, projectId: string | null, parentId: string | null, wanted: string, except: string | null): Promise<string> {
  const isTaken = async (name: string) =>
    (await tx.named('knowledge.folders.by_name')`
      select 1 from knowledge_folders
      where org_id = ${tx.orgId} and project_id is not distinct from ${projectId}::uuid and parent_id is not distinct from ${parentId}::uuid
        and lower(name) = lower(${name}) and (${except}::uuid is null or id <> ${except}::uuid)`).length > 0
  let name = cutTo(wanted, KNOWLEDGE_FOLDER_NAME_MAX_CHARS)
  for (let n = 2; await isTaken(name); n++) name = `${cutTo(wanted, KNOWLEDGE_FOLDER_NAME_MAX_CHARS - ` (${n})`.length)} (${n})`
  return name
}

/** The page has another name: so has its folder. */
export async function renameFolderOf(tx: OrgTx, fileId: string, name: string): Promise<void> {
  const folder = await folderOfPage(tx, fileId)
  if (!folder) return
  const free = await freeFolderName(tx, folder.projectId, folder.parentId, name, folder.id)
  if (free !== folder.name) await tx.named('knowledge.tree.rename_folder')`update knowledge_folders set name = ${free}, updated_at = now() where org_id = ${tx.orgId} and id = ${folder.id}`
}

/** Whether the folder is a page on the last level: it holds nothing. A folder without text there takes files, as folders always did. */
export async function isFullPage(tx: OrgTx, folderId: string): Promise<boolean> {
  const [row] = await tx.named('knowledge.tree.is_full')<{ levels: number }>`
    with recursive up as (
      select parent_id, 1 as level from knowledge_folders where org_id = ${tx.orgId} and id = ${folderId} and page_id is not null
      union all
      select k.parent_id, up.level + 1 from up join knowledge_folders k on k.org_id = ${tx.orgId} and k.id = up.parent_id where up.level < ${KNOWLEDGE_TREE_LEVELS}
    )
    select max(level)::int as levels from up`
  return Number(row?.levels ?? 0) >= KNOWLEDGE_TREE_LEVELS
}
