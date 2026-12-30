/**
 * SRC-6 (#908): the folders that a sync made (nobody is `created_by`) have the names they have at the source, and a name can
 * say as much as a file. So such a folder is there for who may read a file in it or below it, and for nobody else. A folder
 * that a person made is there for everyone, as long as they have an account: after that nobody is its `created_by` either. In a
 * place where everyone reads every source nothing is hidden, also not a folder that a sync left empty. A source that is shared
 * with some projects (SRC-8) is not read by everyone.
 */
import { forNobody, type OrgTx } from '@nexgile/db'
import { countsIn } from '../shared/rule.ts'
import { API_SOURCE } from '../source-kind.ts'

/**
 * The folders of a place that the transaction's reader is not told of, with the folder each is in: those of `unreadFolders`, and (KNW-2) the
 * folder of a page that only other people may read, with every folder below it.
 */
export async function hiddenFolders(tx: OrgTx, projectId: string | null, inProject: string | null = null): Promise<Map<string, string | null>> {
  if (tx.fileReader === 'platform') return new Map()
  const rows = await tx.named('knowledge.folders.closed')<{ id: string; parentId: string | null }>`
    with recursive hidden (ids) as (select hidden_knowledge_files_of(limited_list_viewer())),
    shut (id) as (
      select k.id from hidden h, knowledge_folders k where k.org_id = ${tx.orgId} and k.project_id is not distinct from ${projectId}::uuid and k.page_id = any(h.ids)
      union
      select k.id from shut s join knowledge_folders k on k.org_id = ${tx.orgId} and k.parent_id = s.id
    )
    select k.id, k.parent_id as "parentId" from shut s join knowledge_folders k on k.org_id = ${tx.orgId} and k.id = s.id`
  return new Map([...(await unreadFolders(tx, projectId, inProject)), ...rows.map((r) => [r.id, r.parentId] as const)])
}

/**
 * The folders that a sync made and that hold nothing the transaction's reader may read, with the folder each is in. With `inProject`, a
 * folder of the organisation that holds only files of sources which are not shared with this project is one of them.
 */
export async function unreadFolders(tx: OrgTx, projectId: string | null, inProject: string | null = null): Promise<Map<string, string | null>> {
  if (tx.fileReader === 'platform') return new Map()
  const rows = await tx.named('knowledge.folders.hidden')<{ id: string; parentId: string | null }>`
    with recursive place as materialized (
      select id, parent_id, created_by from knowledge_folders where org_id = ${tx.orgId} and project_id is not distinct from ${projectId}::uuid
        and exists (select 1 from knowledge_sources s where s.org_id = ${tx.orgId} and s.project_id is not distinct from ${projectId}::uuid and s.kind <> ${API_SOURCE} and (s.shared or coalesce(s.readers_rule, 'source') <> 'everyone'))
    ),
    told (id) as (
      select p.id from place p where p.created_by is not null
        or p.id in (select f.folder_id from knowledge_files f where f.org_id = ${tx.orgId} and f.folder_id is not null and f.status <> 'deleted' and ${countsIn(tx, inProject)})
      union
      select p.parent_id from place p join told t on t.id = p.id where p.parent_id is not null
    )
    select id, parent_id as "parentId" from place where id not in (select id from told)`
  return new Map(rows.map((r) => [r.id, r.parentId]))
}

/**
 * Which of these deletions (`knowledge_deletions`) the list of deleted things leaves out for the transaction's reader (`../tree/deletions.ts`): what
 * was below a page that they may not open, and what had such a file in it. The rows themselves are there for everybody who reads the project.
 */
export async function untoldDeletions(tx: OrgTx, ids: readonly string[]): Promise<string[]> {
  if (ids.length === 0 || tx.fileReader === 'platform') return []
  const [closed] = await tx.named('knowledge.tree.closed')<{ ids: string[] | null }>`select array_to_json(hidden_knowledge_files()) as ids`
  const shut = `{${(closed?.ids ?? []).join(',')}}`
  const rows = await forNobody(tx, () => tx.readFilesAs('platform', () => tx.named('knowledge.tree.untold')<{ id: string }>`
    select d.id from knowledge_deletions d where d.org_id = ${tx.orgId} and d.id = any(${`{${ids.join(',')}}`}::uuid[])
      and (d.above && ${shut}::uuid[] or exists (select 1 from knowledge_files f where f.org_id = d.org_id and f.deletion_id = d.id and f.id = any(${shut}::uuid[])))`))
  return rows.map((r) => r.id)
}

/** Whether the folder of this place is there for the transaction's reader. */
export async function isFolderShown(tx: OrgTx, folderId: string, projectId: string | null): Promise<boolean> {
  return !(await hiddenFolders(tx, projectId)).has(folderId.toLowerCase())
}

/** A source whose files not everyone read is gone with them: the folders a sync made that hold nothing now go too, or their names would be there for everyone. */
export async function dropEmptyFolders(tx: OrgTx, projectId: string | null): Promise<void> {
  await tx.readFilesAs('platform', () => tx.named('knowledge.folders.drop_empty')`
    with recursive place as materialized (
      select id, parent_id, created_by from knowledge_folders where org_id = ${tx.orgId} and project_id is not distinct from ${projectId}::uuid
    ),
    kept (id) as (
      select p.id from place p where p.created_by is not null
        or exists (select 1 from knowledge_files f where f.org_id = ${tx.orgId} and f.folder_id = p.id and f.status <> 'deleted')
      union
      select p.parent_id from place p join kept k on k.id = p.id where p.parent_id is not null
    )
    delete from knowledge_folders where org_id = ${tx.orgId} and id in (select id from place where id not in (select id from kept))`)
}
