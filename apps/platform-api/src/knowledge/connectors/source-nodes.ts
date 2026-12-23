/**
 * The pages, folders and attached files of a connected source with the one each is below (SRC-4, `knowledge_source_nodes`),
 * for a document system whose lists do not say in which folder a page is, or that only list everything that is there.
 *
 * One listing (`listing`, the id of its run, a UUIDv7) writes its rows over several jobs, then `chooseNodes` ends it for
 * the pages: it drops the rows of older listings, and says of each page whether the source has it and in which folders its
 * file is. A job that goes on although another one took its run over does no harm: it writes the same rows, and a row of a
 * later listing is never changed or dropped.
 *
 * - **Tree:** a page with chosen pages below it is a folder, and its own file is in it. Folders of the document system are
 *   folders. `foldersOfPath` (sources.ts) joins what is deeper than Knowledge's folders go.
 * - **A document system without any list of its pages** (Notion, SRC-12): what is below a page is only known by asking for the
 *   page itself. `nodesToAsk` are the ones this listing has not asked for yet, and `asked` says so; a page whose version its
 *   list tells is not asked again while that stays the same, and `keepBelow` takes over what is below it.
 * - Two pages that are below each other (one was moved while the list was read) are cut apart where the circle closes.
 */
import type { OrgTx } from '@nexgile/db'
import { KNOWLEDGE_FOLDER_PATH_MAX_PARTS } from '@nexgile/platform-client/schemas/specs-knowledge'
import { pagesOfOurs } from '../../specs/publishing/store.ts'
import { cleanWords } from '../states/words.ts'
import { cleanOwner } from '../sync-rules.ts'
import type { SourceOwner } from './connector.ts'

export type SourceNodeKind = 'page' | 'folder' | 'attachment'

export interface SourceNode {
  id: string
  kind: SourceNodeKind
  /** The page or folder it is in; null at the top. */
  parentId: string | null
  name: string
  url?: string | null
  /** Absent, for a page that is asked for: what was known of it stays, with `modifiedAt`. */
  version?: string | null
  modifiedAt?: Date | null
  /** Since when it is there; the order of the rows of a table. */
  madeAt?: Date | null
  /** What is below it was asked for in this listing. */
  asked?: boolean
  mediaType?: string | null
  sizeBytes?: number | null
  /** It carries the label the source chose. */
  labelled?: boolean
  /** REG-3: the document system's words for its state, when its list says them. */
  stateWords?: readonly string[]
  /** TRC-5: who keeps the page: an account there, or a name. */
  owner?: SourceOwner | null
  /** SRC-15: its confidentiality labels, when its list says them (`markNodes` when another one does). */
  labels?: readonly string[]
}

/** What of the tree a source has: everything, one page with all below it, or the pages with the label it chose. */
export type NodeChoice = { of: 'all' } | { of: 'page'; id: string } | { of: 'label' }

export interface TreeNode {
  id: string
  kind: 'page' | 'folder'
  parentId: string | null
  name: string
  labelled: boolean
}

const FOLDER_NAME_MAX = 255
const WRITE_BATCH = 1000

/** The chosen pages, each with the names of the folders its file is in, from the top. */
export function treeOf(nodes: readonly TreeNode[], choice: NodeChoice): Map<string, string[]> {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const top = choice.of === 'page' ? choice.id : null
  const cut = new Set<string>()
  /** The node this one is in. What is above a chosen page is not in the source. */
  const above = (n: TreeNode) => (n.parentId === null || n.id === top || cut.has(n.id) ? undefined : byId.get(n.parentId))

  const paths = new Map<string, string[]>()
  /** The chosen page and what is below it. */
  const inside = new Set<string>()
  for (const start of nodes) {
    const line = new Set<TreeNode>()
    let last = start
    for (let at: TreeNode | undefined = start; at && !paths.has(at.id); at = above(at)) {
      if (line.has(at)) {
        cut.add(last.id)
        break
      }
      line.add(at)
      last = at
    }
    for (const n of [...line].reverse()) {
      const parent = above(n)
      paths.set(n.id, parent ? below(paths.get(parent.id)!, parent) : [])
      if (n.id === top || (parent && inside.has(parent.id))) inside.add(n.id)
    }
  }

  const chosen = nodes.filter((n) => n.kind === 'page' && (choice.of === 'all' || (choice.of === 'label' ? n.labelled : inside.has(n.id))))
  const holds = new Set<string>()
  for (const n of chosen) for (let at = above(n); at && !holds.has(at.id); at = above(at)) holds.add(at.id)
  return new Map(chosen.map((n) => [n.id, holds.has(n.id) ? below(paths.get(n.id)!, n) : paths.get(n.id)!]))
}

/** The folders of what is in the node, whose own folders are `path`. */
const below = (path: readonly string[], node: TreeNode) => [...path, node.name.slice(0, FOLDER_NAME_MAX).toWellFormed()].slice(0, KNOWLEDGE_FOLDER_PATH_MAX_PARTS)

const cutOf = (text: string | null | undefined, max: number) => (text === null || text === undefined ? null : text.replaceAll('\0', '').slice(0, max).toWellFormed())

const dateOf = (at: Date | null | undefined) => (at && Number.isFinite(at.getTime()) ? at.toISOString() : null)

/** Writes what a page of the source's list says. The same node twice in a listing: the later one counts. */
export async function storeNodes(tx: OrgTx, sourceId: string, listing: string, nodes: readonly SourceNode[]): Promise<void> {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  if (byId.size === 0) return
  const rows = [...byId.values()].map((n) => ({ n, owner: cleanOwner(n.owner ?? null) })).map(({ n, owner }) => ({
    node_id: n.id, kind: n.kind, parent_id: n.parentId, name: cutOf(n.name, 1000), url: cutOf(n.url, 4000), version: cutOf(n.version, 200), modified_at: dateOf(n.modifiedAt), made_at: dateOf(n.madeAt), asked: n.asked === true,
    media_type: cutOf(n.mediaType, 255), size_bytes: n.sizeBytes != null && n.sizeBytes >= 0 ? Math.trunc(n.sizeBytes) : null, labelled: n.labelled === true,
    state_words: n.stateWords ? cleanWords(n.stateWords) : null, owner_ref: owner?.ref ?? null, owner_name: owner?.name ?? null, labels: n.labels ? [...n.labels] : null,
  }))
  await tx.named('knowledge.nodes.store')`
    insert into knowledge_source_nodes as n (org_id, source_id, node_id, kind, parent_id, name, url, version, modified_at, media_type, size_bytes, listing, labelled_in, state_words, owner_ref, owner_name, labels, made_at, asked_in)
    select ${tx.orgId}, ${sourceId}, g.node_id, g.kind, g.parent_id, g.name, g.url, g.version, g.modified_at, g.media_type, g.size_bytes, ${listing}::uuid, case when g.labelled then ${listing}::uuid end, g.state_words, g.owner_ref, g.owner_name, g.labels, g.made_at, case when g.asked then ${listing}::uuid end
    from jsonb_to_recordset((${{ rows }}::jsonb) -> 'rows') as g (node_id text, kind text, parent_id text, name text, url text, version text, modified_at timestamptz, media_type text, size_bytes bigint, labelled boolean, state_words text[], labels text[], owner_ref text, owner_name text, made_at timestamptz, asked boolean)
    on conflict (org_id, source_id, node_id) do update set kind = excluded.kind, parent_id = excluded.parent_id, name = excluded.name, url = excluded.url,
      version = case when excluded.version is null and n.asked_in is not null then n.version else excluded.version end,
      modified_at = case when excluded.version is null and n.asked_in is not null then coalesce(excluded.modified_at, n.modified_at) else excluded.modified_at end, media_type = excluded.media_type, size_bytes = excluded.size_bytes, listing = excluded.listing, labelled_in = coalesce(excluded.labelled_in, n.labelled_in), state_words = excluded.state_words,
      owner_ref = excluded.owner_ref, owner_name = excluded.owner_name, labels = excluded.labels, made_at = coalesce(excluded.made_at, n.made_at),
      asked_in = case when excluded.asked_in is not null or (n.asked_in is not null and n.version = excluded.version) then excluded.listing else n.asked_in end
    where n.listing <= excluded.listing`
}

/** Marks pages of this listing that carry the chosen label. */
export async function labelNodes(tx: OrgTx, sourceId: string, listing: string, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return
  await tx.named('knowledge.nodes.label')`
    update knowledge_source_nodes set labelled_in = listing
    where org_id = ${tx.orgId} and source_id = ${sourceId} and listing = ${listing} and kind = 'page' and node_id in (select jsonb_array_elements_text((${{ ids }}::jsonb) -> 'ids'))`
}

/**
 * SRC-15, for a list that tells the labels after the pages. `null`: they are being told from now on, so a page that nothing
 * is said of has none.
 */
export async function markNodes(tx: OrgTx, sourceId: string, listing: string, marks: ReadonlyArray<{ id: string; label: string }> | null): Promise<void> {
  if (marks === null) {
    await tx.named('knowledge.nodes.unmark')`
      update knowledge_source_nodes set labels = '{}' where org_id = ${tx.orgId} and source_id = ${sourceId} and listing = ${listing} and kind = 'page' and labels is distinct from '{}'`
    return
  }
  if (marks.length === 0) return
  await tx.named('knowledge.nodes.mark')`
    update knowledge_source_nodes n set labels = array(select distinct l from unnest(coalesce(n.labels, '{}') || g.labels) l order by l)
    from (select r.id, array_agg(r.label) as labels from jsonb_to_recordset((${{ rows: marks }}::jsonb) -> 'rows') as r (id text, label text) group by r.id) g
    where n.org_id = ${tx.orgId} and n.source_id = ${sourceId} and n.listing = ${listing} and n.kind = 'page' and n.node_id = g.id`
}

/** Which of these nodes the listing has already. */
export async function knownNodes(tx: OrgTx, sourceId: string, listing: string, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set()
  const rows = await tx.named('knowledge.nodes.known')<{ id: string }>`
    select node_id as id from knowledge_source_nodes
    where org_id = ${tx.orgId} and source_id = ${sourceId} and listing = ${listing} and node_id in (select jsonb_array_elements_text((${{ ids }}::jsonb) -> 'ids'))`
  return new Set(rows.map((r) => r.id))
}

// ── a document system without a list of its pages ────────────────────────────

export interface NodeToAsk {
  id: string
  kind: SourceNodeKind
  parentId: string | null
  name: string
  url: string | null
  /** As it was last known. */
  version: string | null
  modifiedAt: Date | null
}

/** The next nodes of this listing for which nobody asked yet what is below them. */
export async function nodesToAsk(tx: OrgTx, sourceId: string, listing: string, limit: number): Promise<NodeToAsk[]> {
  return tx.named('knowledge.nodes.to_ask')<NodeToAsk>`
    select node_id as id, kind, parent_id as "parentId", name, url, version, modified_at as "modifiedAt" from knowledge_source_nodes
    where org_id = ${tx.orgId} and source_id = ${sourceId} and listing = ${listing} and asked_in is distinct from listing and kind in ('page', 'folder')
    order by node_id limit ${limit}`
}

/** What is known of these nodes, from this listing or an earlier one. */
export async function lastKnown(tx: OrgTx, sourceId: string, ids: readonly string[]): Promise<Map<string, { parentId: string | null; name: string; listing: string }>> {
  if (ids.length === 0) return new Map()
  const rows = await tx.named('knowledge.nodes.last_known')<{ id: string; parentId: string | null; name: string; listing: string }>`
    select node_id as id, parent_id as "parentId", name, listing from knowledge_source_nodes
    where org_id = ${tx.orgId} and source_id = ${sourceId} and node_id in (select jsonb_array_elements_text((${{ ids }}::jsonb) -> 'ids'))`
  return new Map(rows.map(({ id, ...known }) => [id, known]))
}

/** What is directly below a node in this listing, the oldest first. */
export async function nodesBelow(tx: OrgTx, sourceId: string, listing: string, parentId: string): Promise<Array<{ id: string; version: string | null; modifiedAt: Date | null }>> {
  return tx.named('knowledge.nodes.below')<{ id: string; version: string | null; modifiedAt: Date | null }>`
    select node_id as id, version, modified_at as "modifiedAt" from knowledge_source_nodes
    where org_id = ${tx.orgId} and source_id = ${sourceId} and listing = ${listing} and parent_id = ${parentId} and kind = 'page' order by made_at nulls last, node_id`
}

/**
 * Takes over into this listing what was below the children of `parentId` that did not change, without asking for them: it
 * is asked for itself. `except`: ids that begin so are found another way.
 */
export async function keepBelow(tx: OrgTx, sourceId: string, listing: string, parentId: string, except: string): Promise<void> {
  await tx.named('knowledge.nodes.keep_below')`
    update knowledge_source_nodes c set listing = ${listing}
    from knowledge_source_nodes p
    where p.org_id = ${tx.orgId} and p.source_id = ${sourceId} and p.parent_id = ${parentId} and p.listing = ${listing} and p.asked_in = ${listing}
      and c.org_id = p.org_id and c.source_id = p.source_id and c.parent_id = p.node_id and c.listing < ${listing} and c.kind in ('page', 'folder') and not starts_with(c.node_id, ${except})`
}

/** One that turned out not to be there, or not to belong to the source; `below`: what is directly below it instead. */
export async function dropNodes(tx: OrgTx, sourceId: string, which: { id: string } | { below: string }): Promise<void> {
  const [id, below] = 'id' in which ? [which.id, null] : [null, which.below]
  await tx.named('knowledge.nodes.drop')`
    delete from knowledge_source_nodes where org_id = ${tx.orgId} and source_id = ${sourceId} and (node_id = ${id} or parent_id = ${below})`
}

// ── the end of a listing ─────────────────────────────────────────────────────

/**
 * The pages are all listed: drops older ones and says which are chosen, and where their files go. Answers how many are chosen.
 * The pages that we published in `system` (SRC-17) are none of them: their text is ours already. `null`: we publish nothing there.
 */
export async function chooseNodes(tx: OrgTx, sourceId: string, listing: string, choice: NodeChoice, system: string | null): Promise<number> {
  await tx.named('knowledge.nodes.drop_pages')`
    delete from knowledge_source_nodes where org_id = ${tx.orgId} and source_id = ${sourceId} and listing < ${listing} and kind in ('page', 'folder')`
  const rows = await tx.named('knowledge.nodes.tree')<TreeNode & { chosen: boolean; folders: string[] }>`
    select node_id as id, kind, parent_id as "parentId", name, labelled_in is not distinct from listing as labelled, chosen, folders
    from knowledge_source_nodes where org_id = ${tx.orgId} and source_id = ${sourceId} and listing = ${listing} and kind in ('page', 'folder')`
  const tree = treeOf(rows, choice)
  if (system !== null) for (const id of await pagesOfOurs(tx, system, [...tree.keys()])) tree.delete(id)
  const changed = rows.flatMap((row) => {
    const folders = tree.get(row.id)
    if (!folders) return row.chosen ? [{ id: row.id, chosen: false, folders: [] }] : []
    return row.chosen && JSON.stringify(row.folders) === JSON.stringify(folders) ? [] : [{ id: row.id, chosen: true, folders }]
  })
  for (let i = 0; i < changed.length; i += WRITE_BATCH) {
    await tx.named('knowledge.nodes.choose')`
      update knowledge_source_nodes n set chosen = g.chosen, folders = g.folders
      from jsonb_to_recordset((${{ rows: changed.slice(i, i + WRITE_BATCH) }}::jsonb) -> 'rows') as g (id text, chosen boolean, folders jsonb)
      where n.org_id = ${tx.orgId} and n.source_id = ${sourceId} and n.node_id = g.id and n.listing = ${listing}`
  }
  return tree.size
}

/** Every attached file is listed too: drops the ones of older listings. */
export async function dropOldAttachments(tx: OrgTx, sourceId: string, listing: string): Promise<void> {
  await tx.named('knowledge.nodes.drop_files')`
    delete from knowledge_source_nodes where org_id = ${tx.orgId} and source_id = ${sourceId} and listing < ${listing} and kind = 'attachment'`
}

/** The next chosen pages after `after`, by id. */
export async function chosenPages(tx: OrgTx, sourceId: string, after: string, limit: number): Promise<string[]> {
  const rows = await tx.named('knowledge.nodes.pages')<{ id: string }>`
    select node_id as id from knowledge_source_nodes
    where org_id = ${tx.orgId} and source_id = ${sourceId} and kind = 'page' and chosen and node_id > ${after} order by node_id limit ${limit}`
  return rows.map((r) => r.id)
}

/** Of these pages, the chosen ones. */
export async function chosenAmong(tx: OrgTx, sourceId: string, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set()
  const rows = await tx.named('knowledge.nodes.chosen')<{ id: string }>`
    select node_id as id from knowledge_source_nodes
    where org_id = ${tx.orgId} and source_id = ${sourceId} and kind = 'page' and chosen and node_id in (select jsonb_array_elements_text((${{ ids }}::jsonb) -> 'ids'))`
  return new Set(rows.map((r) => r.id))
}

export interface ChosenNode {
  id: string
  kind: 'page' | 'attachment'
  name: string
  url: string | null
  version: string | null
  modifiedAt: Date | null
  mediaType: string | null
  sizeBytes: number | null
  folders: string[]
  stateWords: string[] | null
  /** SRC-15: the page's confidentiality labels, also of a file attached to it; null: nobody could say. */
  labels: string[] | null
  /** The page's; a file attached to it has the same. */
  ownerRef: string | null
  ownerName: string | null
  /** The page a file is attached to. */
  page: { id: string; name: string } | null
}

/**
 * What the source has, `limit` at a time by id: the chosen pages, and the files attached to them. The picture that
 * draw.io keeps of a drawing beside it (`plan.png` of `plan`) is not a file of its own.
 *
 * The page of a file is looked up for each file (`lateral … limit 1`): joined as a table, PostgreSQL compared each node
 * with each page as long as it had no statistics of a source that was just listed, four seconds an answer at 12,000 pages.
 */
export async function chosenNodes(tx: OrgTx, sourceId: string, after: string, limit: number): Promise<ChosenNode[]> {
  const rows = await tx.named('knowledge.nodes.out')<Omit<ChosenNode, 'page'> & { pageId: string | null; pageName: string | null }>`
    select n.node_id as id, n.kind, n.name, n.url, n.version, n.modified_at as "modifiedAt", n.media_type as "mediaType", n.size_bytes::float8 as "sizeBytes",
      coalesce(p.folders, n.folders) as folders, n.state_words as "stateWords", coalesce(n.owner_ref, p.owner_ref) as "ownerRef", coalesce(n.owner_name, p.owner_name) as "ownerName", case when n.kind = 'attachment' then p.labels else n.labels end as labels, p.node_id as "pageId", p.name as "pageName"
    from knowledge_source_nodes n
      left join lateral (
        select u.node_id, u.name, u.folders, u.owner_ref, u.owner_name, u.labels from knowledge_source_nodes u
        where n.kind = 'attachment' and u.org_id = n.org_id and u.source_id = n.source_id and u.node_id = n.parent_id and u.kind = 'page' and u.chosen limit 1
      ) p on true
    where n.org_id = ${tx.orgId} and n.source_id = ${sourceId} and n.node_id > ${after} and ((n.kind = 'page' and n.chosen) or p.node_id is not null)
      and not (n.kind = 'attachment' and right(n.name, 4) = '.png' and exists (
        select 1 from knowledge_source_nodes d
        where d.org_id = n.org_id and d.source_id = n.source_id and d.parent_id = n.parent_id and d.kind = 'attachment' and d.media_type = 'application/vnd.jgraph.mxfile' and d.name || '.png' = n.name))
    order by n.node_id limit ${limit}`
  return rows.map(({ pageId, pageName, ...n }) => ({ ...n, page: pageId === null ? null : { id: pageId, name: pageName! } }))
}

/** One node as it was last listed. */
export async function nodeOf(tx: OrgTx, sourceId: string, id: string): Promise<{ kind: SourceNodeKind; parentId: string | null; name: string; url: string | null; version: string | null } | null> {
  const [row] = await tx.named('knowledge.nodes.one')<{ kind: SourceNodeKind; parentId: string | null; name: string; url: string | null; version: string | null }>`
    select kind, parent_id as "parentId", name, url, version from knowledge_source_nodes where org_id = ${tx.orgId} and source_id = ${sourceId} and node_id = ${id}`
  return row ?? null
}

/** The addresses of pages by title (in any case), as the last listing found them; a title without a page is not in the answer. */
export async function pageAddresses(tx: OrgTx, sourceId: string, titles: readonly string[]): Promise<Map<string, string>> {
  if (titles.length === 0) return new Map()
  const rows = await tx.named('knowledge.nodes.addresses')<{ title: string; url: string }>`
    select t.title, n.url from jsonb_array_elements_text((${{ titles }}::jsonb) -> 'titles') as t (title)
      join knowledge_source_nodes n on n.org_id = ${tx.orgId} and n.source_id = ${sourceId} and n.kind = 'page' and lower(left(n.name, 200)) = lower(left(t.title, 200)) and lower(n.name) = lower(t.title)
    where n.url is not null`
  return new Map(rows.map((r) => [r.title, r.url]))
}
