/**
 * KNW-1: the tree of a project's knowledge, with no React: its groups, the rows that show, the one sign of a row, and what a move means.
 *
 * - **Ours** has the folders, pages and files that people keep here, **Connected** a row for each connected source, with what it brought
 *   below it. A folder that has both stands in both places, each time with what belongs there. The order is the server's.
 * - The clickable designs and slides (KNW-5) stand after the files under **Ours**, in a row of their own that nothing is moved into.
 * - A level is read when its row is opened (`tree-store.ts`), so a row can have something below it that is not there yet.
 * - Only what people keep here can be moved, and only among itself: the source keeps the order of what it brought.
 */
import { KNOWLEDGE_FOLDER_MAX_DEPTH, type Drawing, type KnowledgeFile, type KnowledgeFileNeed, type KnowledgeFolder, type KnowledgeSharedSource, type KnowledgeSource, type KnowledgeTreeItem, type KnowledgeTreeMoveBody, type KnowledgeTreeRef } from '@nexgile/platform-client'
import type { TreeArrow, TreeLine, TreePlace } from '../contents/spec-tree'
import { drawingPath, drawingsPath, knowledgeFilePath, knowledgeFolderPath, knowledgeSourcePath } from '../paths'
import { ancestorsOf, folderDepth, folderHeight } from './folders-model'

/** Whose files a level has: what people keep here, or what the source with this id brought. */
export const OURS = 'ours'
export type TreeOf = string

export const levelKey = (of: TreeOf, folderId: string | null): string => `${of}/${folderId ?? ''}`

export interface TreeLevel {
  items: readonly KnowledgeTreeItem[]
  nextCursor: string | null
  /** `more`: those after them are being read. `failed`: they could not be read. `gone`: the folder is not there any more. */
  state: 'ready' | 'more' | 'failed' | 'gone'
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
  group: 'ours' | 'connected'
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
/** KNW-5: the clickable designs and slides of the project, after what people keep here, and one of them. */
export interface DrawingsNode extends NodeBase {
  kind: 'drawings'
}
export interface DrawingNode extends NodeBase {
  kind: 'drawing'
  drawing: Drawing
}
/** What stands in for files that are not read: they are on their way (`waiting`), a press reads them (`more`), or reads them again (`failed`). */
export interface GapNode extends NodeBase {
  kind: 'more' | 'waiting' | 'failed'
  level: string
  /** How many are left; null: nobody counted. */
  left: number | null
}
export type KnowledgeNode = GroupNode | SourceNode | ItemNode | GapNode | DrawingsNode | DrawingNode

export interface KnowledgeRow extends TreeLine {
  node: KnowledgeNode
  indent: number
}

// ---- the rows ----

const itemKey = (of: TreeOf, item: Pick<KnowledgeTreeItem, 'fileId' | 'folderId'>) => `${of}/${item.folderId ? `folder:${item.folderId}` : `file:${item.fileId}`}`
export const groupKey = (group: GroupNode['group']): string => `group:${group}`
export const DRAWINGS_KEY = 'drawings'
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
  titles: Record<GroupNode['group'], string> & { drawings?: string }
  isOpen(key: string): boolean
}

type Level = { nodes: KnowledgeNode[]; levelOf: ReadonlyMap<KnowledgeNode, string> }

function levelNodes({ place, levels }: Pick<TreeParts, 'place' | 'levels'>, of: TreeOf, folderId: string | null, count: number | null): KnowledgeNode[] {
  const key = levelKey(of, folderId)
  const level = levels.get(key)
  const gap = (kind: GapNode['kind'], left: number | null): GapNode => ({ kind, key: `${kind}:${key}`, title: '', href: null, isButton: kind !== 'waiting', level: key, left })
  if (!level) return [gap('waiting', count)]
  const nodes: KnowledgeNode[] = level.items.map((item) => itemNode(place, item, of))
  if (level.state === 'more') nodes.push(gap('waiting', null))
  else if (level.state === 'failed') nodes.push(gap('failed', null))
  else if (level.nextCursor !== null) nodes.push(gap('more', count === null ? null : Math.max(0, count - level.items.length) || null))
  return nodes
}

/** The rows that show, from the top, and the levels that they need: one that is not there yet has a row that waits. */
export function knowledgeRows(parts: TreeParts): { rows: KnowledgeRow[]; needed: string[] } {
  const rows: KnowledgeRow[] = []
  const needed: string[] = []
  /** What is below a node; null: nothing can be. */
  const below = (node: KnowledgeNode): { of: TreeOf; folderId: string | null; count: number | null } | null => {
    if (node.kind === 'group') return node.group === 'ours' ? { of: OURS, folderId: null, count: null } : null
    if (node.kind === 'source') return !node.from.isShared && node.from.source.fileCount > 0 ? { of: node.from.source.id, folderId: null, count: null } : null
    return node.kind === 'folder' && node.item.below > 0 ? { of: node.of, folderId: node.item.folderId, count: node.item.below } : null
  }
  const { place, drawings = null } = parts
  const drawn: KnowledgeNode[] = drawings ? [{ kind: 'drawings', key: DRAWINGS_KEY, title: parts.titles.drawings ?? '', href: drawingsPath(place.orgSlug, place.projectKey) }] : []
  /** What stands below a node, and the level that it was read from. */
  const childrenOf = (node: KnowledgeNode): { nodes(): readonly KnowledgeNode[]; needs: string | null } | null => {
    const at = below(node)
    if (at) return { nodes: () => [...levelNodes(parts, at.of, at.folderId, at.count), ...(node.kind === 'group' ? drawn : [])], needs: levelKey(at.of, at.folderId) }
    if (node.kind === 'group') return { nodes: () => parts.sources.map((from) => sourceNode(place, from)), needs: null }
    return node.kind === 'drawings' && drawings!.length > 0 ? { nodes: () => drawings!.map((drawing) => drawingNode(place, drawing)), needs: null } : null
  }
  const add = (nodes: readonly KnowledgeNode[], level: number, parentKey: string | null) => {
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
  add(groups, 1, null)
  return { rows, needed }
}

function sourceNode(place: TreePlace, from: TreeSource): SourceNode {
  const { id, name } = from.source
  return { kind: 'source', key: sourceKey(id), title: name, href: knowledgeSourcePath(place.orgSlug, place.projectKey, id), from }
}

const drawingNode = (place: TreePlace, drawing: Drawing): DrawingNode => ({ kind: 'drawing', key: drawingKey(drawing.id), title: drawing.title, href: drawingPath(place.orgSlug, place.projectKey, drawing.id), drawing })

/** The files of a list that has no folders: what a filter or a name finds, and the files of who sees a part of the project. */
export function flatRows(place: TreePlace, files: readonly KnowledgeFile[], hasMore: boolean): KnowledgeRow[] {
  const nodes: KnowledgeNode[] = files.map((file) => itemNode(place, itemOf(file), OURS))
  if (hasMore) nodes.push({ kind: 'more', key: 'more:', title: '', href: null, isButton: true, level: '', left: null })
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
  const top = of === OURS ? [groupKey('ours')] : [groupKey('connected'), sourceKey(of)]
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

/** The row of what the page shows, or null when the tree has none for it. */
export function openAt({ levels, folders }: { levels: TreeLevels; folders: readonly KnowledgeFolder[] }, opened: { is: string; id?: string }, file: KnowledgeFile | null, projectId: string): OpenRow | null {
  if (opened.is === 'drawings') return { key: DRAWINGS_KEY, above: [groupKey('ours')] }
  if (opened.id === undefined) return null
  if (opened.is === 'drawing') return { key: drawingKey(opened.id), above: [groupKey('ours'), DRAWINGS_KEY] }
  if (opened.is === 'source') return { key: sourceKey(opened.id), above: [groupKey('connected')] }
  const isFile = opened.is === 'file'
  if (!isFile && opened.is !== 'folder') return null
  const placed = placeInTree(levels, isFile ? { fileId: opened.id } : { folderId: opened.id })
  if (placed?.of) return openRow(placed.of, placed.item.folderId ? { folderId: placed.item.folderId } : { fileId: placed.item.fileId! }, placed.inFolder, folders)
  // its level was not read yet: what is above it is opened, and that reads it
  const folder = folders.find((one) => (isFile ? one.pageId === opened.id : one.id === opened.id))
  if (folder) return openRow(OURS, { folderId: folder.id }, folder.parentId, folders)
  if (!file || file.projectId !== projectId) return null
  return openRow(file.source && isConnected(file) ? file.source.id : OURS, { fileId: file.id }, file.folderId, folders)
}

/** The folder that something new goes into from the page that is open: the open folder, or that of the open file; null: the top. */
export function folderHere({ state, levels, folders }: { state: string; levels: TreeLevels; folders: readonly KnowledgeFolder[] }, folderId: string | null, file: KnowledgeFile | null, projectId: string): string | null {
  // before the folders are read the server is the one to say whether something can go there
  const isOurs = (id: string) => (state !== 'ready' || folders.some((one) => one.id === id)) && levels.get(levelKey('', id))?.noPages !== 'connected'
  if (folderId !== null) return isOurs(folderId) ? folderId : null
  return file && file.projectId === projectId && !isConnected(file) && file.folderId !== null && isOurs(file.folderId) ? file.folderId : null
}

// ---- moves ----

export type MoveRefusal = 'connected' | 'edge' | 'cycle' | 'tooDeep' | 'noPlace'
export interface PlannedMove {
  ok: true
  item: KnowledgeTreeItem
  body: KnowledgeTreeMoveBody
  /** The level it leaves, the one it comes to, and its place there; null: as the last. */
  from: string
  to: string
  at: number | null
  /** The folder it goes into, and the one it comes after, for the words. */
  into: ItemNode | null
  after: ItemNode | null
}
export type MovePlan = PlannedMove | { ok: false; reason: MoveRefusal; item: KnowledgeTreeItem }

export const refOf = (item: Pick<KnowledgeTreeItem, 'fileId' | 'folderId'>): KnowledgeTreeRef => (item.fileId ? { fileId: item.fileId } : { folderId: item.folderId! })

const isItem = (row: KnowledgeRow | undefined): row is KnowledgeRow & { node: ItemNode } => row !== undefined && (row.node.kind === 'folder' || row.node.kind === 'item')
const isKept = (node: ItemNode): boolean => node.of === OURS && !node.item.connected

/** Whether a row can be taken somewhere else. */
export const canMove = (row: KnowledgeRow): boolean => isItem(row) && isKept(row.node)

/** Where a file or folder would go: into `parent` (null: the top), after `after` there (null: as the first, absent: as the last). */
function plan(rows: readonly KnowledgeRow[], folders: readonly KnowledgeFolder[], moving: KnowledgeRow & { node: ItemNode }, parent: ItemNode | null, after?: ItemNode | null): MovePlan {
  const { item } = moving.node
  const refuse = (reason: MoveRefusal): MovePlan => ({ ok: false, reason, item })
  if (!isKept(moving.node) || (parent && !isKept(parent))) return refuse('connected')
  const into = parent?.item.folderId ?? null
  if (item.folderId && into !== null) {
    if (into === item.folderId || ancestorsOf(folders, into).includes(item.folderId)) return refuse('cycle')
  }
  if (item.folderId && (into === null ? 0 : folderDepth(folders, into)) + folderHeight(folders, item.folderId) > KNOWLEDGE_FOLDER_MAX_DEPTH) return refuse('tooDeep')
  const beside = rows.filter((r): r is KnowledgeRow & { node: ItemNode } => isItem(r) && r.key !== moving.key && r.parentKey === (parent?.key ?? groupKey('ours')))
  return {
    ok: true,
    item,
    body: { item: refOf(item), under: parent ? refOf(parent.item) : null, ...(after === undefined ? {} : { after: after && refOf(after.item) }) },
    from: levelKey(OURS, folderOf(rows, moving)),
    to: levelKey(OURS, into),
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

/** The folder that something new goes into at a row: the folder itself, or the one that a file is in. Undefined: nothing can go there. */
export function folderAt(rows: readonly KnowledgeRow[], row: KnowledgeRow): string | null | undefined {
  if (row.node.kind === 'group') return row.node.group === 'ours' ? null : undefined
  if (!isItem(row) || !isKept(row.node)) return undefined
  return row.node.kind === 'folder' ? row.node.item.folderId : folderOf(rows, row)
}

/** Move… in a menu: into another folder, as the last one there. */
export function moveInto(item: KnowledgeTreeItem, from: string | null, into: string | null): PlannedMove {
  return { ok: true, item, body: { item: refOf(item), under: into === null ? null : { folderId: into } }, from: levelKey(OURS, from), to: levelKey(OURS, into), at: null, into: null, after: null }
}

/** Alt with an arrow: up and down among what stands beside it, right into the folder above it, left out of its folder and right after it. */
export function arrowMove(rows: readonly KnowledgeRow[], folders: readonly KnowledgeFolder[], key: string, arrow: TreeArrow): MovePlan | null {
  const row = rows.find((r) => r.key === key)
  if (!isItem(row)) return null
  const refuse = (reason: MoveRefusal): MovePlan => ({ ok: false, reason, item: row.node.item })
  if (!isKept(row.node)) return refuse('connected')
  const beside = rows.filter((r): r is KnowledgeRow & { node: ItemNode } => isItem(r) && r.parentKey === row.parentKey)
  const at = beside.indexOf(row)
  const parent = parentOf(rows, row)
  switch (arrow) {
    case 'ArrowUp':
      return at === 0 ? refuse('edge') : plan(rows, folders, row, parent, beside[at - 2]?.node ?? null)
    case 'ArrowDown':
      return at === beside.length - 1 ? refuse('edge') : plan(rows, folders, row, parent, beside[at + 1]!.node)
    case 'ArrowRight': {
      const before = beside[at - 1]
      return before?.node.kind === 'folder' ? plan(rows, folders, row, before.node) : refuse('noPlace')
    }
    case 'ArrowLeft': {
      const above = rows.find((r) => r.key === row.parentKey)
      return isItem(above) ? plan(rows, folders, row, parentOf(rows, above), above.node) : refuse('edge')
    }
  }
}

export interface DropPlan {
  zone: 'before' | 'inside' | 'after'
  plan: MovePlan
}

/** What a drop on `over` means, `share` of its height down: a quarter at each end of a folder is beside it, the rest is in it. */
export function dropMove(rows: readonly KnowledgeRow[], folders: readonly KnowledgeFolder[], dragged: KnowledgeRow, over: KnowledgeRow, share: number): DropPlan | null {
  if (!isItem(dragged)) return null
  if (over.node.kind === 'group') return over.node.group === 'ours' ? { zone: 'inside', plan: plan(rows, folders, dragged, null) } : { zone: 'inside', plan: { ok: false, reason: 'connected', item: dragged.node.item } }
  if (over.node.kind === 'source') return { zone: 'inside', plan: { ok: false, reason: 'connected', item: dragged.node.item } }
  if (!isItem(over)) return null
  const isFolder = over.node.kind === 'folder'
  // below an open folder comes what is in it, so nothing can be right after it there
  const zone = isFolder ? (share < 0.25 ? 'before' : share > 0.75 && !over.expanded ? 'after' : 'inside') : share < 0.5 ? 'before' : 'after'
  if (!isKept(over.node)) return { zone, plan: { ok: false, reason: 'connected', item: dragged.node.item } }
  if (zone === 'inside') return { zone, plan: plan(rows, folders, dragged, over.node) }
  const parent = parentOf(rows, over)
  if (zone === 'after') return { zone, plan: plan(rows, folders, dragged, parent, over.node) }
  const beside = rows.filter((r): r is KnowledgeRow & { node: ItemNode } => isItem(r) && r.key !== dragged.key && r.parentKey === over.parentKey)
  return { zone, plan: plan(rows, folders, dragged, parent, beside[beside.indexOf(over) - 1]?.node ?? null) }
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
  if (move.at !== null || next.get(move.to)?.nextCursor === null) change(move.to, (items) => items.toSpliced(move.at ?? items.length, 0, move.item))
  if (move.from !== move.to) {
    for (const [key, level] of next) {
      const items = level.items.map((item) => {
        const own = item.folderId && key.startsWith(`${OURS}/`) ? levelKey(OURS, item.folderId) : null
        return own === move.from ? { ...item, below: Math.max(0, item.below - 1) } : own === move.to ? { ...item, below: item.below + 1 } : item
      })
      next.set(key, { ...level, items })
    }
  }
  return next
}
