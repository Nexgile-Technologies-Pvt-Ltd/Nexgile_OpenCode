/**
 * KNW-1: the tree of a project's knowledge, with no React: its groups, the rows that show, the one sign of a row, and what a move means.
 *
 * - **Ours** has the folders, pages and files that people keep here, **Connected** a row for each connected source, with what it brought
 *   below it. A folder that has both stands in both places, each time with what belongs there. The order is the server's.
 * - **Only you** has what this person keeps for themselves (KNW-3), in a row of its own. It is another place for the server, so nothing is
 *   moved from here to there or back: a page is published, and what others could read stays readable to them.
 * - The clickable designs and slides (KNW-5) stand after the files under **Ours**, in a row of their own that nothing is moved into.
 * - A page can have others below it, and is then a row that opens (KNW-2). It stands in the folder that holds them, which the server makes with
 *   the first one, so a page with none is a folder that is not there yet.
 * - A level is read when its row is opened (`tree-store.ts`), so a row can have something below it that is not there yet.
 * - Only what people keep here can be moved, and only among itself: the source keeps the order of what it brought.
 */
import { KNOWLEDGE_TREE_LEVELS, KnowledgeTree, type TreeFolder } from '@nexgile/spec-model/knowledge-tree'
import type { Drawing, KnowledgeFile, KnowledgeFileNeed, KnowledgeFolder, KnowledgeSharedSource, KnowledgeSource, KnowledgeTreeItem, KnowledgeTreeMoveBody, KnowledgeTreeRef } from '@nexgile/platform-client'
import type { TreeArrow, TreeLine, TreePlace } from '../contents/spec-tree'
import { drawingPath, drawingsPath, knowledgeFilePath, knowledgeFolderPath, knowledgeMinePath, knowledgeSourcePath } from '../paths'
import { ancestorsOf } from './folders-model'

/** Whose files a level has: what people keep here, what this person keeps for themselves, or what the source with this id brought. */
export const OURS = 'ours'
export const MINE = 'mine'
export type TreeOf = string
export type KeptBy = typeof OURS | typeof MINE

/** What people keep in it can be moved and changed here; what a source brought cannot. */
export const isKeptBy = (of: TreeOf): of is KeptBy => of === OURS || of === MINE
/** A folder that something can be put into, or the top (null), of what everybody has here or of what the person keeps for themselves. */
export interface Spot {
  of: KeptBy
  folderId: string | null
}

export const levelKey = (of: TreeOf, folderId: string | null): string => `${of}/${folderId ?? ''}`

export interface TreeLevel {
  items: readonly KnowledgeTreeItem[]
  nextCursor: string | null
  /** `more`: those after them are being read. `failed`: they could not be read. `gone`: the folder is not there any more. */
  state: 'ready' | 'more' | 'failed' | 'gone'
  /** How many pages and files right here are only for other people. */
  hidden: number
  /** Why nothing of one's own can be made right here. */
  noPages: 'too_deep' | 'connected' | null
}
export type TreeLevels = ReadonlyMap<string, TreeLevel>

/** A connected source in the tree, of the project or shared with it. */
export type TreeSource = { source: KnowledgeSource; isShared: false } | { source: KnowledgeSharedSource; isShared: true }

interface NodeBase {
  key: string
  title: string
  href: string | null
  isButton?: boolean
}
export interface GroupNode extends NodeBase {
  kind: 'group'
  group: 'ours' | 'connected' | 'mine'
}
export interface SourceNode extends NodeBase {
  kind: 'source'
  from: TreeSource
}
/** `folder`: something can stand below it, in the folder `item.folderId`. */
export interface ItemNode extends NodeBase {
  kind: 'folder' | 'item'
  item: KnowledgeTreeItem
  of: TreeOf
}
/** KNW-3: what holds everything that the person keeps for themselves. */
export interface NotesNode extends NodeBase {
  kind: 'notes'
}
/** KNW-5: the clickable designs and slides of the project, after what people keep here, and one of them. */
export interface DrawingsNode extends NodeBase {
  kind: 'drawings'
}
export interface DrawingNode extends NodeBase {
  kind: 'drawing'
  drawing: Drawing
}
/** What stands in for files that are not read: they are on their way (`waiting`), a press reads them (`more`), or reads them again (`failed`); those that are only for others stay so (`hidden`). */
export interface GapNode extends NodeBase {
  kind: 'more' | 'waiting' | 'failed' | 'hidden'
  level: string
  /** How many they are; null: nobody counted. */
  left: number | null
}
export type KnowledgeNode = GroupNode | SourceNode | ItemNode | GapNode | NotesNode | DrawingsNode | DrawingNode

export interface KnowledgeRow extends TreeLine {
  node: KnowledgeNode
  indent: number
}

// ---- the rows ----

const itemKey = (of: TreeOf, item: Pick<KnowledgeTreeItem, 'fileId' | 'folderId'>) => `${of}/${item.folderId ? `folder:${item.folderId}` : `file:${item.fileId}`}`
export const groupKey = (group: GroupNode['group']): string => `group:${group}`
export const DRAWINGS_KEY = 'drawings'
export const NOTES_KEY = 'notes'
export const drawingKey = (drawingId: string): string => `drawing:${drawingId}`
export const sourceKey = (sourceId: string): string => `source:${sourceId}`
export const fileKey = (of: TreeOf, fileId: string): string => itemKey(of, { fileId, folderId: null })
export const isFileKey = (key: string): boolean => key.includes('/file:')
export const folderKey = (of: TreeOf, folderId: string): string => itemKey(of, { fileId: null, folderId })

export function itemNode(place: TreePlace, item: KnowledgeTreeItem, of: TreeOf): ItemNode {
  const href = item.fileId ? knowledgeFilePath(place.orgSlug, place.projectKey, item.fileId) : knowledgeFolderPath(place.orgSlug, place.projectKey, item.folderId!)
  return { kind: item.folderId ? 'folder' : 'item', key: itemKey(of, item), title: item.name, href, item, of }
}

export interface TreeParts {
  place: TreePlace
  levels: TreeLevels
  sources: readonly TreeSource[]
  /** Null: the person has none here. */
  drawings?: readonly Drawing[] | null
  /** KNW-3: what the person keeps for themselves; `isMade` false: nothing yet. Null: they can have no such place here. */
  mine?: { isMade: boolean } | null
  titles: Record<'ours' | 'connected', string> & { drawings?: string; mine?: string; notes?: string }
  isOpen(key: string): boolean
}

type Level = { nodes: KnowledgeNode[]; levelOf: ReadonlyMap<KnowledgeNode, string> }

function levelNodes({ place, levels }: Pick<TreeParts, 'place' | 'levels'>, of: TreeOf, folderId: string | null, count: number | null): KnowledgeNode[] {
  const key = levelKey(of, folderId)
  const level = levels.get(key)
  const gap = (kind: GapNode['kind'], left: number | null): GapNode => ({ kind, key: `${kind}:${key}`, title: '', href: null, isButton: kind === 'more' || kind === 'failed', level: key, left })
  if (!level) return [gap('waiting', count)]
  const nodes: KnowledgeNode[] = level.items.map((item) => itemNode(place, item, of))
  if (level.state === 'more') nodes.push(gap('waiting', null))
  else if (level.state === 'failed') nodes.push(gap('failed', null))
  else if (level.nextCursor !== null) nodes.push(gap('more', count === null ? null : Math.max(0, count - level.items.length) || null))
  if (isKeptBy(of) && level.hidden > 0) nodes.push(gap('hidden', level.hidden))
  return nodes
}

/** The rows that show, from the top, and the levels that they need: one that is not there yet has a row that waits. */
export function knowledgeRows(parts: TreeParts): { rows: KnowledgeRow[]; needed: string[] } {
  const rows: KnowledgeRow[] = []
  const needed: string[] = []
  /** What is below a node; null: nothing can be. */
  const below = (node: KnowledgeNode): { of: TreeOf; folderId: string | null; count: number | null } | null => {
    if (node.kind === 'group') return node.group === 'ours' ? { of: OURS, folderId: null, count: null } : null
    if (node.kind === 'notes') return parts.mine?.isMade ? { of: MINE, folderId: null, count: null } : null
    if (node.kind === 'source') return !node.from.isShared && node.from.source.fileCount > 0 ? { of: node.from.source.id, folderId: null, count: null } : null
    return node.kind === 'folder' && node.item.below > 0 ? { of: node.of, folderId: node.item.folderId, count: node.item.below } : null
  }
  const { place, drawings = null } = parts
  const notes: KnowledgeNode[] = [{ kind: 'notes', key: NOTES_KEY, title: parts.titles.notes ?? '', href: knowledgeMinePath(place.orgSlug, place.projectKey) }]
  const drawn: KnowledgeNode[] = drawings ? [{ kind: 'drawings', key: DRAWINGS_KEY, title: parts.titles.drawings ?? '', href: drawingsPath(place.orgSlug, place.projectKey) }] : []
  /** What stands below a node, and the level that it was read from. */
  const childrenOf = (node: KnowledgeNode): { nodes(): readonly KnowledgeNode[]; needs: string | null } | null => {
    const at = below(node)
    if (at) return { nodes: () => [...levelNodes(parts, at.of, at.folderId, at.count), ...(node.kind === 'group' ? drawn : [])], needs: levelKey(at.of, at.folderId) }
    if (node.kind === 'group') return { nodes: () => (node.group === 'mine' ? notes : parts.sources.map((from) => sourceNode(place, from))), needs: null }
    return node.kind === 'drawings' && drawings!.length > 0 ? { nodes: () => drawings!.map((drawing) => drawingNode(place, drawing)), needs: null } : null
  }
  /** The levels are read one after another: something that is moved meanwhile is in two of them, or in what was below it, and shows once. */
  const shown = new Set<string>()
  const add = (all: readonly KnowledgeNode[], level: number, parentKey: string | null) => {
    const nodes = all.filter((node) => !shown.has(node.key))
    for (const node of nodes) shown.add(node.key)
    nodes.forEach((node, i) => {
      const children = childrenOf(node)
      const expanded = children !== null && parts.isOpen(node.key)
      // what a group holds stands below its name, not to the right of it
      rows.push({ key: node.key, node, level, indent: Math.max(0, level - 2), parentKey, posinset: i + 1, setsize: nodes.length, hasChildren: children !== null, expanded })
      if (!expanded) return
      if (children.needs !== null) needed.push(children.needs)
      add(children.nodes(), level + 1, node.key)
    })
  }
  const groups: GroupNode[] = [{ kind: 'group', key: groupKey('ours'), title: parts.titles.ours, href: null, group: 'ours' }]
  if (parts.sources.length > 0) groups.push({ kind: 'group', key: groupKey('connected'), title: parts.titles.connected, href: null, group: 'connected' })
  if (parts.mine) groups.push({ kind: 'group', key: groupKey('mine'), title: parts.titles.mine ?? '', href: null, group: 'mine' })
  add(groups, 1, null)
  return { rows, needed }
}

function sourceNode(place: TreePlace, from: TreeSource): SourceNode {
  const { id, name } = from.source
  return { kind: 'source', key: sourceKey(id), title: name, href: knowledgeSourcePath(place.orgSlug, place.projectKey, id), from }
}

const drawingNode = (place: TreePlace, drawing: Drawing): DrawingNode => ({ kind: 'drawing', key: drawingKey(drawing.id), title: drawing.title, href: drawingPath(place.orgSlug, place.projectKey, drawing.id), drawing })

/** Files of a list that has no folders, and whose they are. */
export interface FlatPart {
  of: KeptBy
  files: readonly KnowledgeFile[]
  hasMore: boolean
}

/** The files of a list that has no folders: what a filter or a name finds, and the files of who sees a part of the project. */
export function flatRows(place: TreePlace, parts: readonly FlatPart[]): KnowledgeRow[] {
  const nodes = parts.flatMap(({ of, files, hasMore }): KnowledgeNode[] => [...files.map((file) => itemNode(place, itemOf(file), of)), ...(hasMore ? [{ kind: 'more' as const, key: `more:${of}`, title: '', href: null, isButton: true, level: of, left: null }] : [])])
  return nodes.map((node, i) => ({ key: node.key, node, level: 1, indent: 0, parentKey: null, posinset: i + 1, setsize: nodes.length, hasChildren: false, expanded: false }))
}

/** A file as the tree has it. */
export function itemOf(file: KnowledgeFile): KnowledgeTreeItem {
  return {
    kind: file.kind === 'note' ? 'page' : 'file',
    fileId: file.id,
    folderId: null,
    documentId: file.documentId,
    name: file.name,
    contentType: file.contentType,
    status: file.status,
    below: 0,
    needs: needOf(file),
    connected: isConnected(file),
  }
}

/** Whether a connected source brought it. What a script sends belongs to us, as on the server. */
export const isConnected = (file: Pick<KnowledgeFile, 'source'>): boolean => file.source !== null && file.source.kind !== 'api'

/** Why a file needs somebody, as the server says it in the tree (`knowledge/needs.ts`). */
export function needOf(file: Pick<KnowledgeFile, 'status' | 'refused' | 'personalData' | 'withdrawn' | 'documentState' | 'validity' | 'replacedBy'>): KnowledgeFileNeed | null {
  const rule = file.refused?.rule
  // a label that forbids to copy a file does what it is for
  if (file.status === 'refused') return rule === 'personal_data' ? 'personal_data' : rule === 'label' ? null : 'secret'
  if (file.status === 'failed') return 'unread'
  if (file.personalData?.state === 'held' || file.personalData?.state === 'listed') return 'personal_data'
  const isOld = file.withdrawn !== null || file.documentState.state === 'replaced' || file.validity?.holds === 'ended' || file.replacedBy !== null
  return file.status === 'ready' && isOld ? 'old' : null
}

// ---- where the open file is ----

/** Where the tree has what is open: its row, and the rows above it. */
export interface OpenRow {
  key: string
  above: readonly string[]
}

/** The row of a file or folder that is in the folder `folderId`, among `of`. */
export function openRow(of: TreeOf, own: { fileId: string } | { folderId: string }, inFolder: string | null, folders: readonly KnowledgeFolder[]): OpenRow {
  const top = of === OURS ? [groupKey('ours')] : of === MINE ? [groupKey('mine'), NOTES_KEY] : [groupKey('connected'), sourceKey(of)]
  const above = inFolder === null ? [] : [...ancestorsOf(folders, inFolder).reverse(), inFolder]
  return { key: 'fileId' in own ? itemKey(of, { fileId: own.fileId, folderId: null }) : folderKey(of, own.folderId), above: [...top, ...above.map((id) => folderKey(of, id))] }
}

/** Where a file or folder stands among the levels that were read: whose it is (null: a source's, of which nobody knows which), and the folder it is in. */
export interface PlacedItem {
  item: KnowledgeTreeItem
  of: TreeOf | null
  inFolder: string | null
}

export function placeInTree(levels: TreeLevels, own: { fileId: string } | { folderId: string }): PlacedItem | null {
  let found: PlacedItem | null = null
  for (const [key, level] of levels) {
    const [of, folderId] = key.split('/') as [string, string]
    const item = level.items.find((one) => ('fileId' in own ? one.fileId === own.fileId : one.folderId === own.folderId))
    // the page of a folder lists what is ours and what a source brought together
    if (item) found = { item, of: of || (item.connected ? null : OURS), inFolder: folderId || null }
    if (item && of) break
  }
  return found
}

/** What the person keeps for themselves: the id of that place, and its folders, which are among all folders too. */
export interface OwnPlace {
  id: string
  folders: readonly KnowledgeFolder[]
}
export const isIn = (mine: OwnPlace | null, folderId: string): boolean => mine !== null && mine.folders.some((one) => one.id === folderId)

/** The row of what the page shows, or null when the tree has none for it. */
export function openAt({ levels, folders }: { levels: TreeLevels; folders: readonly KnowledgeFolder[] }, opened: { is: string; id?: string }, file: KnowledgeFile | null, projectId: string, mine: OwnPlace | null = null): OpenRow | null {
  if (opened.is === 'drawings') return { key: DRAWINGS_KEY, above: [groupKey('ours')] }
  if (opened.is === 'mine') return { key: NOTES_KEY, above: [groupKey('mine')] }
  if (opened.id === undefined) return null
  if (opened.is === 'drawing') return { key: drawingKey(opened.id), above: [groupKey('ours'), DRAWINGS_KEY] }
  if (opened.is === 'source') return { key: sourceKey(opened.id), above: [groupKey('connected')] }
  const isFile = opened.is === 'file'
  if (!isFile && opened.is !== 'folder') return null
  const placed = placeInTree(levels, isFile ? { fileId: opened.id } : { folderId: opened.id })
  if (placed?.of) return openRow(placed.of, placed.item.folderId ? { folderId: placed.item.folderId } : { fileId: placed.item.fileId! }, placed.inFolder, folders)
  // its level was not read yet: what is above it is opened, and that reads it
  const folder = folders.find((one) => (isFile ? one.pageId === opened.id : one.id === opened.id))
  if (folder) return openRow(isIn(mine, folder.id) ? MINE : OURS, { folderId: folder.id }, folder.parentId, folders)
  if (file && mine && file.projectId === mine.id) return openRow(MINE, { fileId: file.id }, file.folderId, folders)
  if (!file || file.projectId !== projectId) return null
  return openRow(file.source && isConnected(file) ? file.source.id : OURS, { fileId: file.id }, file.folderId, folders)
}

/** Where something new goes from the page that is open: the open folder, or that of the open file, or the top of what holds it. */
export function spotHere({ state, levels, folders }: { state: string; levels: TreeLevels; folders: readonly KnowledgeFolder[] }, opened: { isMine: boolean; folderId: string | null }, file: KnowledgeFile | null, projectId: string, mine: OwnPlace | null = null): Spot {
  if (opened.isMine || (mine && (file ? file.projectId === mine.id : opened.folderId !== null && isIn(mine, opened.folderId)))) return { of: MINE, folderId: opened.folderId ?? file?.folderId ?? null }
  // before the folders are read the server is the one to say whether something can go there
  const isOurs = (id: string) => (state !== 'ready' || folders.some((one) => one.id === id)) && levels.get(levelKey('', id))?.noPages !== 'connected'
  const at = opened.folderId ?? (file && file.projectId === projectId && !isConnected(file) ? file.folderId : null)
  return { of: OURS, folderId: at !== null && isOurs(at) ? at : null }
}

// ---- moves ----

/** `mine`: it would come to what the person keeps for themselves; `others`: it would leave that. */
export type MoveRefusal = 'connected' | 'edge' | 'cycle' | 'too_deep' | 'noPlace' | 'mine' | 'others'
export interface PlannedMove {
  ok: true
  item: KnowledgeTreeItem
  body: KnowledgeTreeMoveBody
  /** The level it leaves, the one it comes to (null: that of a page with nothing below it yet), and its place there; null: as the last. */
  from: string
  to: string | null
  at: number | null
  /** The folder or page it goes into, and the one it comes after, for the words. */
  into: ItemNode | null
  after: ItemNode | null
}
/** The same move, once the person said that others may open it where it goes. */
export const openedToAll = (plan: PlannedMove): PlannedMove => ({ ...plan, body: { ...plan.body, openToAll: true } })
export type MovePlan = PlannedMove | { ok: false; reason: MoveRefusal; item: KnowledgeTreeItem }

export const refOf = (item: Pick<KnowledgeTreeItem, 'fileId' | 'folderId'>): KnowledgeTreeRef => (item.fileId ? { fileId: item.fileId } : { folderId: item.folderId! })

const isItem = (row: KnowledgeRow | undefined): row is KnowledgeRow & { node: ItemNode } => row !== undefined && (row.node.kind === 'folder' || row.node.kind === 'item')
const isKept = (node: ItemNode): node is ItemNode & { of: KeptBy } => isKeptBy(node.of) && !node.item.connected
/** The row that has the top level of a place below it. */
const topKey = (of: TreeOf): string => (of === MINE ? NOTES_KEY : groupKey('ours'))

/** Whether a row can be taken somewhere else. */
export const canMove = (row: KnowledgeRow): boolean => isItem(row) && isKept(row.node)

/** Whether something can stand below it: a folder, or a page that people wrote here. */
export const holdsOthers = (item: Pick<KnowledgeTreeItem, 'kind' | 'folderId'>): boolean => item.folderId !== null || item.kind === 'page'

/** The folders as the rules of the tree see them (`@nexgile/spec-model/knowledge-tree`), which the server keeps to as well. */
export const rulesOf = (folders: readonly KnowledgeFolder[]): KnowledgeTree<TreeFolder> =>
  new KnowledgeTree(folders.map((f) => ({ id: f.id, parentId: f.parentId, hasPage: f.pageId !== undefined, leaves: f.fileCount - (f.pageId === undefined ? 0 : 1) })))

/** Why something cannot go into `folderId` (null: the top), or, with `page`, below this page, which is there and holds nothing yet. */
export function refusesIn(rules: KnowledgeTree<TreeFolder>, item: Pick<KnowledgeTreeItem, 'fileId' | 'folderId'>, folderId: string | null, page: Pick<KnowledgeTreeItem, 'fileId'> | null = null): 'cycle' | 'too_deep' | null {
  if (!page) return item.folderId ? rules.refusesFolder(item.folderId, folderId) : rules.refusesLeaf(folderId)
  if (!item.folderId) return page.fileId === item.fileId ? 'cycle' : rules.refusesFirstBelow(folderId)
  if (folderId !== null && rules.path(folderId).some((f) => f.id === item.folderId)) return 'cycle'
  return rules.level(folderId) + 1 + rules.height(item.folderId) > KNOWLEDGE_TREE_LEVELS ? 'too_deep' : null
}

/** Where a file or folder would go: into `parent` (null: the top of `of`), after `after` there (null: as the first, absent: as the last). */
function plan(rows: readonly KnowledgeRow[], folders: readonly KnowledgeFolder[], moving: KnowledgeRow & { node: ItemNode }, parent: ItemNode | null, of: TreeOf, after?: ItemNode | null): MovePlan {
  const { item } = moving.node
  const refuse = (reason: MoveRefusal): MovePlan => ({ ok: false, reason, item })
  if (!isKept(moving.node) || (parent && !isKept(parent))) return refuse('connected')
  if (of !== moving.node.of) return refuse(of === MINE ? 'mine' : 'others')
  const from = folderOf(rows, moving)
  const into = parent?.item.folderId ?? null
  const isFirst = parent !== null && into === null
  const reason = isFirst ? refusesIn(rulesOf(folders), item, folderOf(rows, rows.find((r) => r.key === parent.key)!), parent.item) : into === from ? null : refusesIn(rulesOf(folders), item, into)
  if (reason !== null) return refuse(reason)
  const beside = rows.filter((r): r is KnowledgeRow & { node: ItemNode } => isItem(r) && r.key !== moving.key && r.parentKey === (parent?.key ?? topKey(of)))
  return {
    ok: true,
    item,
    body: { item: refOf(item), under: parent ? refOf(parent.item) : null, ...(after === undefined ? {} : { after: after && refOf(after.item) }) },
    from: levelKey(of, from),
    to: isFirst ? null : levelKey(of, into),
    at: after === undefined ? null : after === null ? 0 : beside.findIndex((r) => r.key === after.key) + 1,
    into: parent,
    after: after ?? null,
  }
}

const parentOf = (rows: readonly KnowledgeRow[], row: KnowledgeRow): ItemNode | null => {
  const parent = rows.find((r) => r.key === row.parentKey)
  return isItem(parent) ? parent.node : null
}
/** The folder that a row stands in; null: the top. */
export const folderOf = (rows: readonly KnowledgeRow[], row: KnowledgeRow): string | null => parentOf(rows, row)?.item.folderId ?? null

/** Where something new goes at a row: into the folder itself, or into the one that a file is in. Undefined: nothing can go there. */
export function spotAt(rows: readonly KnowledgeRow[], row: KnowledgeRow): Spot | undefined {
  const { node } = row
  if (node.kind === 'group') return node.group === 'ours' ? { of: OURS, folderId: null } : undefined
  if (node.kind === 'notes') return { of: MINE, folderId: null }
  if (!isItem(row) || !isKept(row.node)) return undefined
  return { of: row.node.of, folderId: row.node.kind === 'folder' ? row.node.item.folderId : folderOf(rows, row) }
}

/** Move… in a menu: into another folder, or below a page, as the last one there. */
export function moveInto(item: KnowledgeTreeItem, from: Spot, under: KnowledgeTreeRef | null): PlannedMove {
  const to = under === null ? levelKey(from.of, null) : 'folderId' in under ? levelKey(from.of, under.folderId) : null
  return { ok: true, item, body: { item: refOf(item), under }, from: levelKey(from.of, from.folderId), to, at: null, into: null, after: null }
}

/** Alt with an arrow: up and down among what stands beside it, right into the folder above it, left out of its folder and right after it. */
export function arrowMove(rows: readonly KnowledgeRow[], folders: readonly KnowledgeFolder[], key: string, arrow: TreeArrow): MovePlan | null {
  const row = rows.find((r) => r.key === key)
  if (!isItem(row)) return null
  const refuse = (reason: MoveRefusal): MovePlan => ({ ok: false, reason, item: row.node.item })
  if (!isKept(row.node)) return refuse('connected')
  const { of } = row.node
  const beside = rows.filter((r): r is KnowledgeRow & { node: ItemNode } => isItem(r) && r.parentKey === row.parentKey)
  const at = beside.indexOf(row)
  const parent = parentOf(rows, row)
  switch (arrow) {
    case 'ArrowUp':
      return at === 0 ? refuse('edge') : plan(rows, folders, row, parent, of, beside[at - 2]?.node ?? null)
    case 'ArrowDown':
      return at === beside.length - 1 ? refuse('edge') : plan(rows, folders, row, parent, of, beside[at + 1]!.node)
    case 'ArrowRight': {
      const before = beside[at - 1]
      return before && holdsOthers(before.node.item) ? plan(rows, folders, row, before.node, of) : refuse('noPlace')
    }
    case 'ArrowLeft': {
      const above = rows.find((r) => r.key === row.parentKey)
      return isItem(above) ? plan(rows, folders, row, parentOf(rows, above), of, above.node) : refuse('edge')
    }
  }
}

export interface DropPlan {
  zone: 'before' | 'inside' | 'after'
  plan: MovePlan
}

/** What a drop on `over` means, `share` of its height down: a quarter at each end of a folder or page is beside it, the rest is in it. */
export function dropMove(rows: readonly KnowledgeRow[], folders: readonly KnowledgeFolder[], dragged: KnowledgeRow, over: KnowledgeRow, share: number): DropPlan | null {
  if (!isItem(dragged)) return null
  if (over.node.kind === 'group' && over.node.group !== 'connected') return { zone: 'inside', plan: plan(rows, folders, dragged, null, over.node.group) }
  if (over.node.kind === 'notes') return { zone: 'inside', plan: plan(rows, folders, dragged, null, MINE) }
  if (over.node.kind === 'group') return { zone: 'inside', plan: { ok: false, reason: 'connected', item: dragged.node.item } }
  if (over.node.kind === 'source') return { zone: 'inside', plan: { ok: false, reason: 'connected', item: dragged.node.item } }
  if (!isItem(over)) return null
  // below an open one comes what is in it, so nothing can be right after it there
  const zone = holdsOthers(over.node.item) ? (share < 0.25 ? 'before' : share > 0.75 && !over.expanded ? 'after' : 'inside') : share < 0.5 ? 'before' : 'after'
  if (!isKept(over.node)) return { zone, plan: { ok: false, reason: 'connected', item: dragged.node.item } }
  const { of } = over.node
  if (zone === 'inside') return { zone, plan: plan(rows, folders, dragged, over.node, of) }
  const parent = parentOf(rows, over)
  if (zone === 'after') return { zone, plan: plan(rows, folders, dragged, parent, of, over.node) }
  const beside = rows.filter((r): r is KnowledgeRow & { node: ItemNode } => isItem(r) && r.key !== dragged.key && r.parentKey === over.parentKey)
  return { zone, plan: plan(rows, folders, dragged, parent, of, beside[beside.indexOf(over) - 1]?.node ?? null) }
}

/** The levels as they are once the move is made; the server's answer replaces them. */
export function applyMove(levels: TreeLevels, move: PlannedMove): TreeLevels {
  const next = new Map(levels)
  const isIt = (item: KnowledgeTreeItem) => item.fileId === move.item.fileId && item.folderId === move.item.folderId
  const change = (key: string, items: (now: readonly KnowledgeTreeItem[]) => KnowledgeTreeItem[]) => {
    const level = next.get(key)
    if (level) next.set(key, { ...level, items: items(level.items) })
  }
  change(move.from, (items) => items.filter((item) => !isIt(item)))
  // the end of a level that is not read to its end is not here
  if (move.to !== null && (move.at !== null || next.get(move.to)?.nextCursor === null)) change(move.to, (items) => items.toSpliced(move.at ?? items.length, 0, move.item))
  if (move.from !== move.to) {
    for (const [key, level] of next) {
      const of = key.slice(0, key.indexOf('/'))
      if (!isKeptBy(of)) continue
      const items = level.items.map((item) => {
        if (item.folderId === null) return item
        const own = levelKey(of, item.folderId)
        return own === move.from ? { ...item, below: Math.max(0, item.below - 1) } : own === move.to ? { ...item, below: item.below + 1 } : item
      })
      next.set(key, { ...level, items })
    }
  }
  return next
}
