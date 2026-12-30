/**
 * DOC-2.2, the pure parts of the feature tree navigator (`FeatureTree.tsx`): the rows each view shows, the keyboard
 * model of the tree (arrows, Home, End, Enter, and Alt with the arrows to move a feature), where a drop puts a dragged
 * feature, and the tree as it is after a move, before the server answers.
 *
 * - **Views.** Tree: the features as the server orders them (DOC-2.1: depth first, siblings by key), each with its
 *   sub-features, then the specs that change it (open ones first) and, past 50, a line for the rest. A-Z and Recently
 *   edited: every feature at the first level (by title, or last edited first), each with its specs.
 * - **Filter.** The features whose title holds the text (any case, NFKC); in Tree the features above a match stay, so
 *   its place shows. A new filter opens every feature again (`FeatureTree` keeps what the person closed per filter),
 *   and a feature closed under the filter stays closed.
 * - **Moves** (Tree view only, for people who may edit): Alt+Up and Alt+Down swap a feature with the sibling before or
 *   after it, Alt+Right puts it last under the sibling before it, Alt+Left puts it after its parent, one level up (with
 *   a filter, "the sibling" is the one the tree shows: hidden ones are passed over). A
 *   drop on the top or bottom quarter of a feature's row puts it before or after that feature, a drop on the middle
 *   under it. A move that cannot be made (the first one up, a cycle, more than five levels) is refused here with its
 *   reason; the server checks every move again (409 `tree_invalid`).
 */
import { FEATURE_TREE_MAX_DEPTH, type FeatureTreeNode, type FeatureTreeSpec, type MoveFeatureBody } from '@nexgile/platform-client'
import { collator, lowerCase } from '../../format'

export const FEATURE_VIEWS = ['tree', 'az', 'recent'] as const
export type FeatureView = (typeof FEATURE_VIEWS)[number]
/** EAS-1: with `open` the tree has what is open first; it is the tree in another order, in which nothing is moved. */
export type RowsView = FeatureView | 'open'

interface RowBase {
  key: string
  level: number
  /** The key of the row it sits under; null at the first level. */
  parentKey: string | null
  posinset: number
  setsize: number
}

export type TreeRow =
  | (RowBase & { kind: 'feature'; feature: FeatureTreeNode; hasChildren: boolean; expanded: boolean })
  | (RowBase & { kind: 'spec'; spec: FeatureTreeSpec; featureId: string })
  | (RowBase & { kind: 'more'; feature: FeatureTreeNode; count: number })

export const featureKey = (id: string): string => `f:${id}`
export const specKey = (featureId: string, specId: string): string => `s:${featureId}:${specId}`
const moreKey = (featureId: string): string => `m:${featureId}`

/** Text as the filter compares it: NFKC, lower case. */
export const fold = (text: string, locale?: string): string => lowerCase(text.normalize('NFKC'), locale)

export function titleMatches(title: string, filter: string, locale?: string): boolean {
  const wanted = fold(filter.trim(), locale)
  return wanted === '' || fold(title, locale).includes(wanted)
}

/** What the moves need to know of a feature: also those of the tree beside a document (`contents/spec-tree.ts`). */
export type PlacedFeature = Pick<FeatureTreeNode, 'id' | 'parentId' | 'level'>

/** The parent of a node as the tree shows it: null when its stored parent is not in the list. */
function treeParent(ids: ReadonlySet<string>, node: PlacedFeature): string | null {
  return node.parentId !== null && ids.has(node.parentId) ? node.parentId : null
}

/** Each feature's sub-features in the server's order (the top under null). */
export function childrenOf<N extends PlacedFeature>(nodes: readonly N[]): Map<string | null, N[]> {
  const ids = new Set(nodes.map((n) => n.id))
  return Map.groupBy(nodes, (n) => treeParent(ids, n))
}

/** How many features stand below each one, on every level; those without one are not in it. */
export function countsBelow(nodes: readonly PlacedFeature[]): Map<string, number> {
  const parents = new Map(nodes.map((n) => [n.id, n.parentId]))
  const counts = new Map<string, number>()
  for (const { id } of nodes) {
    // a loop of parents, which only a broken tree has, ends with the levels there can be
    for (let at = parents.get(id) ?? null, steps = 0; at !== null && parents.has(at) && steps < 64; at = parents.get(at) ?? null, steps++) counts.set(at, (counts.get(at) ?? 0) + 1)
  }
  return counts
}

/** From so many features on the tree opens with its first level only, and says how many stand below each. */
export const LONG_TREE = 200

/** BIG-1: what is closed when a long tree opens: every feature with something below it, but those above `keep`. */
export function closedAtFirst(nodes: readonly FeatureTreeNode[], keep: string | null): ReadonlySet<string> {
  if (nodes.length <= LONG_TREE) return new Set()
  const parents = new Map(nodes.map((n) => [n.id, n.parentId]))
  const above = new Set<string>()
  for (let at = keep === null ? null : (parents.get(keep) ?? null); at !== null && !above.has(at); at = parents.get(at) ?? null) above.add(at)
  const below = countsBelow(nodes)
  return new Set(nodes.filter((n) => (below.has(n.id) || n.specs.length > 0) && !above.has(n.id)).map((n) => featureKey(n.id)))
}

export interface RowOptions {
  view: RowsView
  filter: string
  /** EAS-1: the features that the title and the other filters ask for; without it the title alone says it. */
  hits?: ReadonlySet<string> | null
  /** EAS-1: the order of the features of one parent in the view `open`. */
  order?: ((a: FeatureTreeNode, b: FeatureTreeNode) => number) | null
  /** Keys of the features the person collapsed (under this filter). */
  collapsed: ReadonlySet<string>
  locale: string
}

/**
 * The features the Tree view shows with this filter: those whose title matches (or that are among `hits`) and every feature above one; null
 * without a filter (all of them).
 */
export function shownInTree(nodes: readonly FeatureTreeNode[], filter: string, locale?: string, hits: ReadonlySet<string> | null = null): ReadonlySet<string> | null {
  if (filter.trim() === '' && hits === null) return null
  const children = childrenOf(nodes)
  const shows = new Set<string>()
  const visit = (n: FeatureTreeNode, depth: number): boolean => {
    let any = hits ? hits.has(n.id) : titleMatches(n.title, filter, locale)
    if (depth < 64) for (const c of children.get(n.id) ?? []) if (visit(c, depth + 1)) any = true
    if (any) shows.add(n.id)
    return any
  }
  for (const n of children.get(null) ?? []) visit(n, 0)
  return shows
}

/** The rows a view shows, in order, with the levels and positions the tree announces. */
export function visibleRows(nodes: readonly FeatureTreeNode[], opts: RowOptions): TreeRow[] {
  const hits = opts.hits ?? null
  const matches = (n: FeatureTreeNode) => (hits ? hits.has(n.id) : titleMatches(n.title, opts.filter, opts.locale))
  let tops: FeatureTreeNode[]
  let subsOf: (id: string) => FeatureTreeNode[]
  if (opts.view === 'tree' || opts.view === 'open') {
    const children = childrenOf(nodes)
    if (opts.view === 'open' && opts.order) for (const list of children.values()) list.sort(opts.order)
    // with a filter, a feature shows when it or one of its sub-features matches
    const shows = shownInTree(nodes, opts.filter, opts.locale, hits)
    const shown = (n: FeatureTreeNode) => shows === null || shows.has(n.id)
    tops = (children.get(null) ?? []).filter(shown)
    subsOf = (id) => (children.get(id) ?? []).filter(shown)
  } else {
    const flat = nodes.filter(matches)
    // one for the whole list: `localeCompare` with a language makes one for each pair
    const { compare } = collator(opts.locale)
    const byTitle = (a: FeatureTreeNode, b: FeatureTreeNode) => compare(a.title, b.title) || a.name.localeCompare(b.name)
    tops = opts.view === 'az' ? flat.sort(byTitle) : flat.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : byTitle(a, b)))
    subsOf = () => []
  }
  const rows: TreeRow[] = []
  const seen = new Set<string>()
  const add = (n: FeatureTreeNode, level: number, parentKey: string | null, posinset: number, setsize: number) => {
    if (seen.has(n.id)) return
    seen.add(n.id)
    const subs = subsOf(n.id)
    const more = Math.max(0, n.specCount - n.specs.length)
    const count = subs.length + n.specs.length + (more > 0 ? 1 : 0)
    const key = featureKey(n.id)
    const expanded = count > 0 && !opts.collapsed.has(key)
    rows.push({ kind: 'feature', key, level, parentKey, posinset, setsize, feature: n, hasChildren: count > 0, expanded })
    if (!expanded) return
    subs.forEach((c, i) => add(c, level + 1, key, i + 1, count))
    n.specs.forEach((s, i) => rows.push({ kind: 'spec', key: specKey(n.id, s.id), level: level + 1, parentKey: key, posinset: subs.length + i + 1, setsize: count, spec: s, featureId: n.id }))
    if (more > 0) rows.push({ kind: 'more', key: moreKey(n.id), level: level + 1, parentKey: key, posinset: count, setsize: count, feature: n, count: more })
  }
  tops.forEach((n, i) => add(n, 1, null, i + 1, tops.length))
  return rows
}

// ---- moves ----

export type MoveRefusal = 'first' | 'last' | 'noPrevious' | 'top' | 'tooDeep' | 'cycle' | 'self' | 'notInTree' | 'readOnly'
export type MovePlan = { ok: true; featureId: string; body: MoveFeatureBody } | { ok: false; featureId: string; reason: MoveRefusal }

/** How many levels a feature and its sub-features take (1 for one without). */
export function heightOf(nodes: readonly PlacedFeature[], id: string): number {
  const children = childrenOf(nodes)
  const walk = (at: string, depth: number): number => (depth > 64 ? 1 : 1 + (children.get(at) ?? []).reduce((most, c) => Math.max(most, walk(c.id, depth + 1)), 0))
  return walk(id, 0)
}

/** True when `candidate` is `id` or one of its sub-features. */
export function isWithin(nodes: readonly PlacedFeature[], candidate: string, id: string): boolean {
  const ids = new Set(nodes.map((n) => n.id))
  const byId = new Map(nodes.map((n) => [n.id, n]))
  let at: string | null = candidate
  for (let steps = 0; at !== null && steps <= nodes.length; steps++) {
    if (at === id) return true
    const node = byId.get(at)
    at = node ? treeParent(ids, node) : null
  }
  return false
}

const refuse = (featureId: string, reason: MoveRefusal): MovePlan => ({ ok: false, featureId, reason })

/** The move Alt with an arrow asks for. */
export function keyMove(nodes: readonly PlacedFeature[], id: string, arrow: 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight', shown: ReadonlySet<string> | null = null): MovePlan {
  const me = nodes.find((n) => n.id === id)
  if (!me) return refuse(id, 'notInTree')
  const ids = new Set(nodes.map((n) => n.id))
  const parentId = treeParent(ids, me)
  // with a filter the move is among the siblings the tree shows: Alt+Up passes the one shown above
  const siblings = (childrenOf(nodes).get(parentId) ?? []).filter((n) => shown === null || shown.has(n.id))
  const at = siblings.findIndex((n) => n.id === id)
  switch (arrow) {
    case 'ArrowUp':
      return at <= 0 ? refuse(id, 'first') : { ok: true, featureId: id, body: { parentId, before: siblings[at - 1]!.id } }
    case 'ArrowDown':
      return at >= siblings.length - 1 ? refuse(id, 'last') : { ok: true, featureId: id, body: { parentId, after: siblings[at + 1]!.id } }
    case 'ArrowRight': {
      if (at <= 0) return refuse(id, 'noPrevious')
      const under = siblings[at - 1]!
      if (under.level + heightOf(nodes, id) > FEATURE_TREE_MAX_DEPTH) return refuse(id, 'tooDeep')
      return { ok: true, featureId: id, body: { parentId: under.id } }
    }
    case 'ArrowLeft': {
      if (parentId === null) return refuse(id, 'top')
      const parent = nodes.find((n) => n.id === parentId)!
      return { ok: true, featureId: id, body: { parentId: treeParent(ids, parent), after: parent.id } }
    }
  }
}

export type DropZone = 'before' | 'inside' | 'after'

/** Where on a row a drop at `offset` pixels from its top, of `height`, goes. */
export function dropZoneAt(offset: number, height: number): DropZone {
  if (height <= 0) return 'inside'
  const share = offset / height
  return share < 0.25 ? 'before' : share > 0.75 ? 'after' : 'inside'
}

/** The move a drop of `draggedId` on `targetId`'s row asks for. */
export function dropMove(nodes: readonly PlacedFeature[], draggedId: string, targetId: string, zone: DropZone): MovePlan {
  const target = nodes.find((n) => n.id === targetId)
  if (!target || !nodes.some((n) => n.id === draggedId)) return refuse(draggedId, 'notInTree')
  if (draggedId === targetId) return refuse(draggedId, 'self')
  if (isWithin(nodes, targetId, draggedId)) return refuse(draggedId, 'cycle')
  const ids = new Set(nodes.map((n) => n.id))
  const height = heightOf(nodes, draggedId)
  if (zone === 'inside') {
    if (target.level + height > FEATURE_TREE_MAX_DEPTH) return refuse(draggedId, 'tooDeep')
    return { ok: true, featureId: draggedId, body: { parentId: target.id } }
  }
  if (target.level - 1 + height > FEATURE_TREE_MAX_DEPTH) return refuse(draggedId, 'tooDeep')
  const parentId = treeParent(ids, target)
  return { ok: true, featureId: draggedId, body: zone === 'before' ? { parentId, before: target.id } : { parentId, after: target.id } }
}

/** The tree after `id` moved as `body` says, depth first with new levels (the keys stay until the server answers). */
export function applyMove<N extends PlacedFeature>(nodes: readonly N[], id: string, body: MoveFeatureBody): N[] {
  const me = nodes.find((n) => n.id === id)
  if (!me) return [...nodes]
  const children = childrenOf(nodes)
  for (const [key, list] of children) children.set(key, list.filter((n) => n.id !== id))
  const into = [...(children.get(body.parentId) ?? [])]
  const anchor = body.before ?? body.after
  let at = into.length
  if (anchor !== undefined) {
    const i = into.findIndex((n) => n.id === anchor)
    if (i >= 0) at = body.before !== undefined ? i : i + 1
  }
  into.splice(at, 0, { ...me, parentId: body.parentId })
  children.set(body.parentId, into)
  const out: N[] = []
  const seen = new Set<string>()
  const walk = (n: N, parentId: string | null, level: number) => {
    if (seen.has(n.id)) return
    seen.add(n.id)
    out.push({ ...n, parentId, level: Math.min(level, FEATURE_TREE_MAX_DEPTH) })
    for (const c of children.get(n.id) ?? []) walk(c, n.id, level + 1)
  }
  for (const n of children.get(null) ?? []) walk(n, null, 1)
  // a feature cut off by a bad move (only a cycle makes one) goes to the top rather than out
  for (const n of nodes) if (!seen.has(n.id)) walk(n, null, 1)
  return out
}

/** Where a feature is in a tree: its level, its parent and its position among its siblings. */
export function placeOf<N extends PlacedFeature>(nodes: readonly N[], id: string): { level: number; parent: N | null; position: number; count: number } | null {
  const me = nodes.find((n) => n.id === id)
  if (!me) return null
  const ids = new Set(nodes.map((n) => n.id))
  const parentId = treeParent(ids, me)
  const siblings = childrenOf(nodes).get(parentId) ?? []
  return { level: me.level, parent: parentId ? nodes.find((n) => n.id === parentId)! : null, position: siblings.findIndex((n) => n.id === id) + 1, count: siblings.length }
}

// ---- keyboard ----

export type TreeKeyResult =
  | { type: 'focus'; key: string }
  | { type: 'toggle'; key: string; expanded: boolean }
  | { type: 'open'; row: TreeRow }
  | { type: 'move'; plan: MovePlan }
  | null

export interface KeyInput {
  key: string
  altKey: boolean
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
}

/**
 * What a key does on the row `focusKey` of `rows` (ARIA's tree pattern): Up and Down go to the row before or after,
 * Home and End to the first and last, Right opens a closed feature or goes to its first child, Left closes an open one
 * or goes to its parent, Enter opens the feature or spec; with Alt, the arrows move the feature (`keyMove`), in the
 * Tree view and for people who may edit only. Null for any other key.
 */
export function treeKey(rows: readonly TreeRow[], focusKey: string, input: KeyInput, opts: { view: RowsView; mayMove: boolean; nodes: readonly FeatureTreeNode[]; shown?: ReadonlySet<string> | null }): TreeKeyResult {
  const at = rows.findIndex((r) => r.key === focusKey)
  if (at < 0) return rows.length > 0 ? { type: 'focus', key: rows[0]!.key } : null
  const row = rows[at]!
  const arrows = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'] as const
  const arrow = (arrows as readonly string[]).includes(input.key) ? (input.key as (typeof arrows)[number]) : null
  if (input.ctrlKey || input.metaKey) return null
  if (input.altKey) {
    if (!arrow || input.shiftKey) return null
    if (row.kind !== 'feature') return null
    if (!opts.mayMove) return { type: 'move', plan: refuse(row.feature.id, 'readOnly') }
    if (opts.view !== 'tree') return { type: 'move', plan: refuse(row.feature.id, 'notInTree') }
    return { type: 'move', plan: keyMove(opts.nodes, row.feature.id, arrow, opts.shown ?? null) }
  }
  if (input.shiftKey) return null
  switch (input.key) {
    case 'ArrowDown':
      return at < rows.length - 1 ? { type: 'focus', key: rows[at + 1]!.key } : null
    case 'ArrowUp':
      return at > 0 ? { type: 'focus', key: rows[at - 1]!.key } : null
    case 'Home':
      return { type: 'focus', key: rows[0]!.key }
    case 'End':
      return { type: 'focus', key: rows[rows.length - 1]!.key }
    case 'ArrowRight':
      if (row.kind !== 'feature' || !row.hasChildren) return null
      if (!row.expanded) return { type: 'toggle', key: row.key, expanded: true }
      return at < rows.length - 1 && rows[at + 1]!.parentKey === row.key ? { type: 'focus', key: rows[at + 1]!.key } : null
    case 'ArrowLeft':
      if (row.kind === 'feature' && row.expanded) return { type: 'toggle', key: row.key, expanded: false }
      return row.parentKey ? { type: 'focus', key: row.parentKey } : null
    case 'Enter':
      return { type: 'open', row }
    default:
      return null
  }
}
