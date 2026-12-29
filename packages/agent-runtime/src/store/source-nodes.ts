/**
 * The folders and pages of a source with the one that each is in (KBS-8), for a document system whose lists do not say in which folder something is, or that only list everything that
 * is there. No text of a page stands here. The rules of the tree are in `@nexgile/document-systems/source-tree`.
 *
 * One listing (a UUIDv7) writes its rows page by page, and `chooseNodes` ends it. A row of a later listing is never changed or dropped by an earlier one, so two programs that both think
 * that they hold a reading do no harm.
 */
import type { ChosenNode, NodeChoice, NodeToAsk, SourceNode, SourceNodeKind, TreeNode } from '@nexgile/document-systems/source-tree'
import { treeOf } from '@nexgile/document-systems/source-tree'
import { all, type AreaTx, one, partOf, sqlOf } from './internal.ts'
import { words } from './knowledge-rows.ts'
import { saveableJson } from './saveable.ts'

const WRITTEN_AT_ONCE = 1_000
const cut = (text: string | null | undefined, most: number): string | null => (text === null || text === undefined ? null : text.replaceAll('\0', '').slice(0, most).toWellFormed())
const dateOf = (at: Date | null | undefined): string | null => (at && Number.isFinite(at.getTime()) ? at.toISOString() : null)
const ofSource = (tx: AreaTx, source: string) => partOf(tx)`n.area_id = ${tx.area} and n.source_id = ${source}::uuid`

/** What a part of a list says. The same node twice: the later one counts. */
export async function storeNodes(tx: AreaTx, source: string, listing: string, nodes: readonly SourceNode[]): Promise<void> {
  const rows = [...new Map(nodes.map((node) => [node.id, node])).values()].map((node) => ({
    id: node.id, kind: node.kind, parent: node.parentId, name: cut(node.name, 1_000), url: cut(node.url, 4_000), version: cut(node.version, 200), modified: dateOf(node.modifiedAt), made: dateOf(node.madeAt),
    asked: node.asked === true, type: cut(node.mediaType, 255), size: node.sizeBytes != null && node.sizeBytes >= 0 ? Math.trunc(node.sizeBytes) : null,
  }))
  for (let at = 0; at < rows.length; at += WRITTEN_AT_ONCE)
    await sqlOf(tx)`
      insert into knowledge_source_nodes as n (area_id, source_id, node_id, kind, parent_id, name, url, version, modified_at, made_at, media_type, size_bytes, listing, asked_in)
      select ${tx.area}, ${source}::uuid, g.id, g.kind, g.parent, g.name, g.url, g.version, g.modified, g.made, g.type, g.size, ${listing}::uuid, case when g.asked then ${listing}::uuid end
      from jsonb_to_recordset(${saveableJson(rows.slice(at, at + WRITTEN_AT_ONCE))}::text::jsonb) as g (id text, kind text, parent text, name text, url text, version text, modified timestamptz, made timestamptz, type text, size bigint, asked boolean)
      -- somebody can have taken the source away since the system was asked
      where exists (select 1 from knowledge_sources s where s.area_id = ${tx.area} and s.id = ${source}::uuid for key share)
      on conflict (area_id, source_id, node_id) do update set kind = excluded.kind, parent_id = excluded.parent_id, name = excluded.name, url = excluded.url,
        -- one that is asked for says no version, and what was known of it stays
        version = case when excluded.version is null and n.asked_in is not null then n.version else excluded.version end,
        modified_at = case when excluded.version is null and n.asked_in is not null then coalesce(excluded.modified_at, n.modified_at) else excluded.modified_at end,
        media_type = excluded.media_type, size_bytes = excluded.size_bytes, listing = excluded.listing, made_at = coalesce(excluded.made_at, n.made_at),
        asked_in = case when excluded.asked_in is not null or (n.asked_in is not null and n.version = excluded.version) then excluded.listing else n.asked_in end
      where n.listing <= excluded.listing`
}

/** Which of these the listing has already. */
export async function knownNodes(tx: AreaTx, source: string, listing: string, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set()
  const rows = all(await sqlOf(tx)<{ id: string }>`select n.node_id as id from knowledge_source_nodes n where ${ofSource(tx, source)} and n.listing = ${listing}::uuid and n.node_id = any(${words(tx, ids)})`)
  return new Set(rows.map(({ id }) => id))
}

/** The next ones of this listing for which nobody has asked yet what is below them. */
export async function nodesToAsk(tx: AreaTx, source: string, listing: string, limit: number): Promise<NodeToAsk[]> {
  return all(await sqlOf(tx)<NodeToAsk>`
    select n.node_id as id, n.kind, n.parent_id as "parentId", n.name, n.url, n.version, n.modified_at as "modifiedAt" from knowledge_source_nodes n
    where ${ofSource(tx, source)} and n.listing = ${listing}::uuid and n.asked_in is distinct from n.listing and n.kind in ('page', 'folder') order by n.node_id limit ${limit}`)
}

/** From this listing or an earlier one. */
export async function lastKnownNodes(tx: AreaTx, source: string, ids: readonly string[]): Promise<Map<string, { parentId: string | null; name: string; listing: string }>> {
  if (ids.length === 0) return new Map()
  const rows = all(await sqlOf(tx)<{ id: string; parentId: string | null; name: string; listing: string }>`
    select n.node_id as id, n.parent_id as "parentId", n.name, n.listing::text as listing from knowledge_source_nodes n where ${ofSource(tx, source)} and n.node_id = any(${words(tx, ids)})`)
  return new Map(rows.map(({ id, ...known }) => [id, known]))
}

/** The pages directly below one, the oldest first. */
export async function nodesBelow(tx: AreaTx, source: string, listing: string, parent: string): Promise<Array<{ id: string; version: string | null; modifiedAt: Date | null }>> {
  return all(await sqlOf(tx)<{ id: string; version: string | null; modifiedAt: Date | null }>`
    select n.node_id as id, n.version, n.modified_at as "modifiedAt" from knowledge_source_nodes n
    where ${ofSource(tx, source)} and n.listing = ${listing}::uuid and n.parent_id = ${parent} and n.kind = 'page' order by n.made_at nulls last, n.node_id`)
}

/** Takes over into this listing what was below those children of `parent` that did not change: nobody has to ask for them. `except`: ids that begin so are found in another way. */
export async function keepNodesBelow(tx: AreaTx, source: string, listing: string, parent: string, except: string): Promise<void> {
  await sqlOf(tx)`
    update knowledge_source_nodes n set listing = ${listing}::uuid from knowledge_source_nodes p
    where p.area_id = ${tx.area} and p.source_id = ${source}::uuid and p.parent_id = ${parent} and p.listing = ${listing}::uuid and p.asked_in = p.listing
      and ${ofSource(tx, source)} and n.parent_id = p.node_id and n.listing < ${listing}::uuid and n.kind in ('page', 'folder') and not starts_with(n.node_id, ${except})`
}

/** One that turned out not to be there, or not to belong to the source, or what is directly below it. */
export async function dropNodes(tx: AreaTx, source: string, which: { ids: readonly string[] } | { below: string }): Promise<void> {
  if ('below' in which) await sqlOf(tx)`delete from knowledge_source_nodes n where ${ofSource(tx, source)} and n.parent_id = ${which.below}`
  else if (which.ids.length > 0) await sqlOf(tx)`delete from knowledge_source_nodes n where ${ofSource(tx, source)} and n.node_id = any(${words(tx, which.ids)})`
}

/** All pages are listed: older ones go, and each one that is there is chosen or not, with the folders in which its document is. How many are chosen. */
export async function chooseNodes(tx: AreaTx, source: string, listing: string, choice: NodeChoice): Promise<number> {
  const sql = sqlOf(tx)
  await sql`delete from knowledge_source_nodes n where ${ofSource(tx, source)} and n.listing < ${listing}::uuid and n.kind in ('page', 'folder')`
  const rows = all(await sql<Omit<TreeNode, 'labelled'> & { chosen: boolean; folders: string }>`
    select n.node_id as id, n.kind, n.parent_id as "parentId", n.name, n.chosen, n.folders::text as folders from knowledge_source_nodes n where ${ofSource(tx, source)} and n.listing = ${listing}::uuid and n.kind in ('page', 'folder')`)
  const tree = treeOf(rows.map((row) => ({ ...row, labelled: false })), choice)
  const changed = rows.flatMap(({ id, chosen, folders: before }) => {
    const folders = tree.get(id)
    if (!folders) return chosen ? [{ id, chosen: false, folders: [] }] : []
    return chosen && JSON.stringify(JSON.parse(before)) === JSON.stringify(folders) ? [] : [{ id, chosen: true, folders }]
  })
  for (let at = 0; at < changed.length; at += WRITTEN_AT_ONCE)
    await sql`
      update knowledge_source_nodes n set chosen = g.chosen, folders = g.folders from jsonb_to_recordset(${saveableJson(changed.slice(at, at + WRITTEN_AT_ONCE))}::text::jsonb) as g (id text, chosen boolean, folders jsonb)
      where ${ofSource(tx, source)} and n.node_id = g.id and n.listing = ${listing}::uuid`
  return tree.size
}

/** All attached files are listed, too. */
export async function dropOldAttachments(tx: AreaTx, source: string, listing: string): Promise<void> {
  await sqlOf(tx)`delete from knowledge_source_nodes n where ${ofSource(tx, source)} and n.listing < ${listing}::uuid and n.kind = 'attachment'`
}

/** The chosen pages behind `after`, by their ids. */
export async function chosenPages(tx: AreaTx, source: string, after: string, limit: number): Promise<string[]> {
  return all(await sqlOf(tx)<{ id: string }>`select n.node_id as id from knowledge_source_nodes n where ${ofSource(tx, source)} and n.kind = 'page' and n.chosen and n.node_id > ${after} order by n.node_id limit ${limit}`).map(({ id }) => id)
}

export async function chosenAmong(tx: AreaTx, source: string, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set()
  const rows = all(await sqlOf(tx)<{ id: string }>`select n.node_id as id from knowledge_source_nodes n where ${ofSource(tx, source)} and n.kind = 'page' and n.chosen and n.node_id = any(${words(tx, ids)})`)
  return new Set(rows.map(({ id }) => id))
}

/**
 * What the source has, so many at a time by their ids: the chosen pages, and the files attached to them. The picture that draw.io keeps of a drawing beside it (`plan.png` of `plan`) is no
 * file of its own. The page of a file is looked up for each file, because PostgreSQL has no statistics yet of a source that was just listed, and would compare each one with each page.
 */
export async function chosenNodes(tx: AreaTx, source: string, after: string, limit: number): Promise<ChosenNode[]> {
  const rows = all(await sqlOf(tx)<Pick<ChosenNode, 'id' | 'kind' | 'name' | 'url' | 'version' | 'modifiedAt' | 'mediaType' | 'sizeBytes'> & { folders: string; pageId: string | null; pageName: string | null }>`
    select n.node_id as id, n.kind, n.name, n.url, n.version, n.modified_at as "modifiedAt", n.media_type as "mediaType", n.size_bytes::float8 as "sizeBytes", coalesce(p.folders, n.folders)::text as folders, p.node_id as "pageId", p.name as "pageName"
    from knowledge_source_nodes n
      left join lateral (
        select u.node_id, u.name, u.folders from knowledge_source_nodes u
        where n.kind = 'attachment' and u.area_id = n.area_id and u.source_id = n.source_id and u.node_id = n.parent_id and u.kind = 'page' and u.chosen limit 1) p on true
    where ${ofSource(tx, source)} and n.node_id > ${after} and ((n.kind = 'page' and n.chosen) or p.node_id is not null)
      and not (n.kind = 'attachment' and right(n.name, 4) = '.png' and exists (
        select 1 from knowledge_source_nodes d
        where d.area_id = n.area_id and d.source_id = n.source_id and d.parent_id = n.parent_id and d.kind = 'attachment' and d.media_type = 'application/vnd.jgraph.mxfile' and d.name || '.png' = n.name))
    order by n.node_id limit ${limit}`)
  return rows.map(({ pageId, pageName, folders, ...node }) => ({ ...node, folders: JSON.parse(folders) as string[], stateWords: null, labels: null, ownerRef: null, ownerName: null, page: pageId === null ? null : { id: pageId, name: pageName! } }))
}

/** As it was last listed. */
export async function nodeOf(tx: AreaTx, source: string, id: string): Promise<{ kind: SourceNodeKind; parentId: string | null; name: string; url: string | null; version: string | null } | null> {
  return one(await sqlOf(tx)<{ kind: SourceNodeKind; parentId: string | null; name: string; url: string | null; version: string | null }>`
    select n.kind, n.parent_id as "parentId", n.name, n.url, n.version from knowledge_source_nodes n where ${ofSource(tx, source)} and n.node_id = ${id}`)
}

/** The addresses of pages by their titles, however they are written. One without a page is not in the answer. */
export async function addressesOfPages(tx: AreaTx, source: string, titles: readonly string[]): Promise<Map<string, string>> {
  if (titles.length === 0) return new Map()
  const rows = all(await sqlOf(tx)<{ title: string; url: string }>`
    select t.title, n.url from jsonb_array_elements_text(${saveableJson(titles)}::text::jsonb) as t (title)
      join knowledge_source_nodes n on ${ofSource(tx, source)} and n.kind = 'page' and lower(left(n.name, 200)) = lower(left(t.title, 200)) and lower(n.name) = lower(t.title)
    where n.url is not null`)
  return new Map(rows.map(({ title, url }) => [title, url]))
}

/** This listing says of these folders that others may read now what is below them. It does not name the files. */
export async function markShared(tx: AreaTx, source: string, listing: string, ids: readonly string[]): Promise<void> {
  if (ids.length > 0) await sqlOf(tx)`update knowledge_source_nodes n set shared_in = ${listing}::uuid where ${ofSource(tx, source)} and n.kind = 'folder' and n.node_id = any(${words(tx, ids)})`
}

export interface FolderRow {
  id: string
  name: string
  parentId: string | null
  /** The last listing that has said that others may read now what is below it. */
  sharedIn: string | null
}
/** Every folder that the source knows, with the one that it is in. */
export async function foldersOfSource(tx: AreaTx, source: string): Promise<FolderRow[]> {
  return all(await sqlOf(tx)<FolderRow>`select n.node_id as id, n.name, n.parent_id as "parentId", n.shared_in::text as "sharedIn" from knowledge_source_nodes n where ${ofSource(tx, source)} and n.kind = 'folder'`)
}

/** Of these folders, those that the source knows. */
export async function foldersAmong(tx: AreaTx, source: string, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set()
  const rows = all(await sqlOf(tx)<{ id: string }>`select n.node_id as id from knowledge_source_nodes n where ${ofSource(tx, source)} and n.kind = 'folder' and n.node_id = any(${words(tx, ids)})`)
  return new Set(rows.map(({ id }) => id))
}

/** Folders of a system whose list says what has changed: a full listing has seen every one that is there. */
export async function dropOldFolders(tx: AreaTx, source: string, listing: string): Promise<void> {
  await sqlOf(tx)`delete from knowledge_source_nodes n where ${ofSource(tx, source)} and n.listing < ${listing}::uuid and n.kind = 'folder'`
}
