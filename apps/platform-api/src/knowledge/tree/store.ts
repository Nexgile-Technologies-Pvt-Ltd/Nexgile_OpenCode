/**
 * KNW-2 (#1941): the tree of a place as the database has it: the folders with their pages, and one level at a time as somebody sees it.
 *
 * What people put in an order has a key (`position`); the rest follows without one: folders and pages that hold others first, then
 * pages and files, each by name, with a number in a name counted as a number ("Interview 2" before "Interview 10").
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'
import type { KnowledgeTreeItem, KnowledgeTreeLevel, KnowledgeTreeLevelQuery, KnowledgeTreeRef } from '@nexgile/platform-client'
import { KnowledgeTree, type TreeFolder } from '@nexgile/spec-model/knowledge-tree'
import { ApiError } from '../../http/errors.ts'
import { everyFile } from '../files.ts'
import { NEEDS, placeState, UPLOAD_LOST } from '../needs.ts'
import { hiddenFolders } from '../readers/folders.ts'
import { API_SOURCE, standsApart } from '../source-kind.ts'

export interface PlaceFolder extends TreeFolder {
  name: string
  /** The name of its page, or its own. */
  title: string
  pageId: string | null
  position: string | null
  /** A connected source keeps it: a sync made it, and files of that source are in it or below it. */
  connected: boolean
}

interface FolderRow extends Omit<PlaceFolder, 'connected'> {
  bySync: boolean
  hasSourceFile: boolean
}

/** The files that are the page of a folder. */
const pageIds = (tx: OrgTx, projectId: string | null) =>
  tx.fragment`select k.page_id from knowledge_folders k where k.org_id = ${tx.orgId} and k.project_id is not distinct from ${projectId}::uuid and k.page_id is not null`

/**
 * Every folder of the place, whoever may see it: what decides where something may go. Without `leaves`, for somebody who only reads a
 * level, it does not look which folders hold a page or file (`leaves` is 0).
 */
export async function placeTree(tx: OrgTx, projectId: string | null, { leaves = true }: { leaves?: boolean } = {}): Promise<KnowledgeTree<PlaceFolder>> {
  const filed = tx.fragment`from knowledge_files f where f.org_id = ${tx.orgId} and f.folder_id is not null and f.status <> 'deleted'`
  const hasLeaves = leaves ? tx.fragment`k.id in (select f.folder_id ${filed} and f.id not in (${pageIds(tx, projectId)}))` : tx.fragment`false`
  const rows = await everyFile(tx, () => tx.named('knowledge.tree.folders')<Omit<FolderRow, 'hasPage' | 'leaves'> & { hasLeaves: boolean }>`
    with pages as materialized (select p.id, p.name from knowledge_files p where p.org_id = ${tx.orgId} and p.id = any(array(${pageIds(tx, projectId)})))
    select k.id, k.parent_id as "parentId", k.name, coalesce(p.name, k.name) as title,
      k.page_id as "pageId", k.position, k.created_by is null as "bySync",
      ${hasLeaves} as "hasLeaves",
      k.created_by is null and k.id in (
        select f.folder_id ${filed} and f.source_id in (select s.id from knowledge_sources s where s.org_id = ${tx.orgId} and ${standsApart(tx)})) as "hasSourceFile"
    from knowledge_folders k left join pages p on p.id = k.page_id
    where k.org_id = ${tx.orgId} and k.project_id is not distinct from ${projectId}::uuid`)
  const nodes = rows.map(({ hasLeaves: holds, ...r }) => ({ ...r, hasPage: r.pageId !== null, leaves: holds ? 1 : 0, connected: false }))
  const tree = new KnowledgeTree(nodes)
  for (const node of nodes) if (node.hasSourceFile) for (const above of tree.path(node.id)) above.connected ||= above.bySync
  return tree
}

/** `name` so that it sorts as a person reads it: without capitals, and with every number filled up to twenty digits. */
const readable = (tx: OrgTx, name: SqlFragment) =>
  tx.fragment`lower(regexp_replace(regexp_replace(${name}, '(\\d+)', ${'0'.repeat(20)} || '\\1', 'g'), '\\d*(\\d{20})', '\\1', 'g'))`

interface LevelRow {
  kind: KnowledgeTreeItem['kind']
  fileId: string | null
  folderId: string | null
  documentId: string | null
  name: string
  contentType: KnowledgeTreeItem['contentType']
  status: KnowledgeTreeItem['status']
  needs: KnowledgeTreeItem['needs']
  isFromSource: boolean
  position: string | null
  /** 0 for what holds others, 1 for the rest. */
  rank: number
  sortName: string
  id: string
}

/** Whose files of a place are asked for: those that people keep there, or those of one connected source. */
type Of = KnowledgeTreeLevelQuery['of']

/** A file `f` that belongs to what is asked for. */
function isOf(tx: OrgTx, of: Of): SqlFragment {
  if (of === undefined) return tx.fragment`true`
  if (of !== 'ours') return tx.fragment`f.source_id = ${of}`
  return tx.fragment`not exists (select 1 from knowledge_sources s where s.org_id = f.org_id and s.id = f.source_id and ${standsApart(tx)})`
}

/** The folders on the way to those files, as the transaction's reader sees them; with `ours` also every folder that no source keeps. Null: every folder. */
async function foldersOf(tx: OrgTx, projectId: string | null, tree: KnowledgeTree<PlaceFolder>, of: Of): Promise<ReadonlySet<string> | null> {
  if (of === undefined) return null
  const rows = await tx.named('knowledge.tree.folders_of')<{ id: string }>`
    select distinct f.folder_id as id from knowledge_files f
    where f.org_id = ${tx.orgId} and f.project_id is not distinct from ${projectId}::uuid and f.folder_id is not null and f.status <> 'deleted' and ${isOf(tx, of)}`
  const ids = new Set<string>()
  const add = (id: string) => {
    if (tree.has(id)) for (const above of tree.path(id)) ids.add(above.id)
  }
  for (const { id } of rows) add(id)
  if (of === 'ours') for (const folder of tree.all()) if (!folder.connected) add(folder.id)
  return ids
}

/**
 * What stands right in the folder (null: at the top), in the order people see. `hidden`: folders the reader is not told of; `only`: the
 * folders asked for. The files are gone over a fixed number of times, never once for each row: an organisation that has just brought its
 * files is not in PostgreSQL's statistics yet, and a join by id then reads all of them for every row.
 */
function levelRows(tx: OrgTx, projectId: string | null, folderId: string | null, hidden: readonly string[], more: { further: SqlFragment; limit: number; of?: Of; only?: ReadonlySet<string> | null }): Promise<LevelRow[]> {
  const place = projectId === null ? tx.fragment`project_id is null` : tx.fragment`project_id = ${projectId}`
  const inside = folderId === null ? tx.fragment`folder_id is null` : tx.fragment`folder_id = ${folderId}`
  const isAsked = more.only ? tx.fragment`k.id = any(${`{${[...more.only].join(',')}}`}::uuid[])` : tx.fragment`true`
  return tx.named('knowledge.tree.level')<LevelRow>`
    with folders as materialized (
      select k.id, k.page_id, k.name, k.position from knowledge_folders k
      where k.org_id = ${tx.orgId} and k.${place} and k.parent_id is not distinct from ${folderId}::uuid and k.id <> all(${`{${hidden.join(',')}}`}::uuid[]) and ${isAsked}
    ),
    pages as materialized (select p.id, p.name from knowledge_files p where p.org_id = ${tx.orgId} and p.id = any(array(select page_id from folders where page_id is not null)) and p.status <> 'deleted'),
    here as (
      select k.id as "folderId", p.id as "fileId", coalesce(p.name, k.name) as name, k.position, 0 as rank, k.id, false as "isFromSource"
      from folders k left join pages p on p.id = k.page_id
      union all
      select null, f.id, f.name, f.position, 1, f.id, exists (select 1 from knowledge_sources s where s.org_id = f.org_id and s.id = f.source_id and s.kind <> ${API_SOURCE})
      from knowledge_files f
      where f.org_id = ${tx.orgId} and f.${place} and f.${inside} and f.status <> 'deleted' and ${isOf(tx, more.of)} and f.id not in (${pageIds(tx, projectId)})
    ),
    sorted as (select h.*, ${readable(tx, tx.fragment`h.name`)} as "sortName" from here h),
    shown as materialized (select * from sorted s where true ${more.further} order by s.position is null, s.position, s.rank, s."sortName", s.id limit ${more.limit}),
    files as materialized (select f.* from knowledge_files f where f.org_id = ${tx.orgId} and f.id = any(array(select "fileId" from shown where "fileId" is not null))),
    versions as materialized (select v.* from knowledge_versions v where v.org_id = ${tx.orgId} and v.file_id = any(array(select id from files)))
    select case when s."fileId" is null then 'folder' when f.kind = 'note' then 'page' else 'file' end as kind, s."fileId", s."folderId", f.document_id as "documentId", s.name,
      v.content_type as "contentType", case when ${UPLOAD_LOST(tx)} then 'failed' else f.status end as status, ${NEEDS(tx)} as needs, s."isFromSource", s.position, s.rank, s."sortName", s.id
    from shown s left join files f on f.id = s."fileId" left join versions v on v.file_id = f.id and v.version = f.current_version
    order by s.position is null, s.position, s.rank, s."sortName", s.id`
}

type Mark = [position: string | null, rank: number, sortName: string, id: string]

const markOf = (r: LevelRow): string => Buffer.from(JSON.stringify([r.position, r.rank, r.sortName, r.id] satisfies Mark), 'utf8').toString('base64url')

function readMark(cursor: string): Mark {
  try {
    const m = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as unknown
    if (Array.isArray(m) && m.length === 4 && (m[0] === null || typeof m[0] === 'string') && (m[1] === 0 || m[1] === 1) && typeof m[2] === 'string' && typeof m[3] === 'string' && /^[0-9a-f-]{36}$/.test(m[3])) return m as Mark
  } catch {
    // answered below
  }
  throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is not a cursor of this list' }] })
}

/** How many things of what is asked for the reader sees right in each of these folders, their own pages not counted. */
async function countBelow(tx: OrgTx, tree: KnowledgeTree<PlaceFolder>, folderIds: readonly string[], hidden: ReadonlyMap<string, string | null>, { of, only }: { of?: Of; only?: ReadonlySet<string> | null } = {}): Promise<Map<string, number>> {
  if (folderIds.length === 0) return new Map()
  const pages = folderIds.flatMap((id) => tree.get(id)?.pageId ?? [])
  const rows = await tx.named('knowledge.tree.below')<{ id: string; files: number }>`
    select f.folder_id as id, count(*)::int as files from knowledge_files f
    where f.org_id = ${tx.orgId} and f.folder_id = any(${`{${folderIds.join(',')}}`}::uuid[]) and f.status <> 'deleted' and f.id <> all(${`{${pages.join(',')}}`}::uuid[]) and ${isOf(tx, of)}
    group by f.folder_id`
  const files = new Map(rows.map((r) => [r.id, Number(r.files)]))
  return new Map(folderIds.map((id) => [id, (files.get(id) ?? 0) + tree.foldersIn(id).filter((k) => !hidden.has(k.id) && (!only || only.has(k.id))).length]))
}

/** One level of a place as the transaction's reader sees it. 404 for a folder that is not there for them. */
export async function readLevel(tx: OrgTx, projectId: string | null, q: KnowledgeTreeLevelQuery): Promise<KnowledgeTreeLevel> {
  const folderId = q.in ?? null
  const [tree, hidden] = [await placeTree(tx, projectId, { leaves: false }), await hiddenFolders(tx, projectId)]
  if (folderId !== null && (!tree.has(folderId) || hidden.has(folderId))) throw new ApiError('not_found')
  const at = q.cursor === undefined ? null : readMark(q.cursor)
  const behind = at && tx.fragment`(s.rank, s."sortName", s.id) > (${at[1]}, ${at[2]}, ${at[3]}::uuid)`
  const further =
    !at ? tx.fragment``
    : at[0] === null ? tx.fragment`and s.position is null and ${behind!}`
    : tx.fragment`and (s.position is null or s.position > ${at[0]} or (s.position = ${at[0]} and ${behind!}))`
  const asked = { of: q.of, only: await foldersOf(tx, projectId, tree, q.of) }
  const rows = await levelRows(tx, projectId, folderId, [...hidden.keys()], { further, limit: q.limit + 1, ...asked })
  const page = rows.slice(0, q.limit)
  const below = await countBelow(tx, tree, page.flatMap((r) => r.folderId ?? []), hidden, asked)
  const [closed] = await tx.named('knowledge.tree.hidden')<{ n: number }>`select hidden_pages_in(${projectId}::uuid, ${folderId}::uuid) as n`
  return {
    path: folderId === null ? [] : tree.path(folderId).map((f) => ({ fileId: f.pageId, folderId: f.id, name: f.title })),
    items: page.map((r) => itemJson(r, tree, below)),
    hidden: Number(closed?.n ?? 0),
    noPages: whyNoPages(tree, folderId),
    place: folderId === null && at === null ? await placeState(tx, projectId) : null,
    nextCursor: rows.length > q.limit ? markOf(page[page.length - 1]!) : null,
  }
}

const itemJson = (r: LevelRow, tree: KnowledgeTree<PlaceFolder>, below: ReadonlyMap<string, number>): KnowledgeTreeItem => ({
  kind: r.kind,
  fileId: r.fileId,
  folderId: r.folderId,
  documentId: r.documentId,
  name: r.name,
  contentType: r.contentType,
  status: r.status,
  needs: r.needs,
  below: r.folderId === null ? 0 : (below.get(r.folderId) ?? 0),
  connected: r.folderId === null ? r.isFromSource : (tree.get(r.folderId)?.connected ?? false),
})

/** Why no page can be made right in the folder, or null when it can. */
export function whyNoPages(tree: KnowledgeTree<PlaceFolder>, folderId: string | null): KnowledgeTreeLevel['noPages'] {
  if (folderId === null) return null
  if (tree.get(folderId)?.connected) return 'connected'
  return tree.refusesLeaf(folderId) ? 'too_deep' : null
}

/** One thing as its level shows it. */
export async function readItem(tx: OrgTx, projectId: string | null, at: string | null, ref: KnowledgeTreeRef): Promise<KnowledgeTreeItem> {
  const hidden = await hiddenFolders(tx, projectId)
  const only = 'folderId' in ref ? tx.fragment`and s."folderId" = ${ref.folderId}` : tx.fragment`and s."fileId" = ${ref.fileId}`
  const [row] = await levelRows(tx, projectId, at, [...hidden.keys()], { further: only, limit: 1 })
  if (!row) throw new ApiError('not_found')
  const tree = await placeTree(tx, projectId, { leaves: false })
  return itemJson(row, tree, await countBelow(tx, tree, row.folderId === null ? [] : [row.folderId], hidden))
}

/** What stands in a level and where, for whoever puts something between: everything there, whoever may see it. */
export interface Standing {
  kind: 'folder' | 'file'
  id: string
  position: string | null
}

export async function standing(tx: OrgTx, projectId: string | null, folderId: string | null, most: number): Promise<Standing[]> {
  const rows = await everyFile(tx, () => levelRows(tx, projectId, folderId, [], { further: tx.fragment``, limit: most }))
  return rows.map((r) => ({ kind: r.folderId === null ? 'file' : 'folder', id: r.id, position: r.position }))
}

/** Gives these their keys. */
export async function setPositions(tx: OrgTx, items: readonly Standing[]): Promise<void> {
  for (const kind of ['folder', 'file'] as const) {
    const rows = items.filter((i) => i.kind === kind).map(({ id, position }) => ({ id, position }))
    if (rows.length === 0) continue
    const given = tx.fragment`jsonb_to_recordset((${{ rows }}::jsonb) -> 'rows') as g (id uuid, position text)`
    if (kind === 'folder') await tx.named('knowledge.tree.order_folders')`update knowledge_folders k set position = g.position from ${given} where k.org_id = ${tx.orgId} and k.id = g.id`
    else await tx.named('knowledge.tree.order_files')`update knowledge_files f set position = g.position from ${given} where f.org_id = ${tx.orgId} and f.id = g.id`
  }
}
