/**
 * DOC-7: the specification as the pages show it, with no React: the rows of the contents (folders, specs and documents, numbered), what a
 * filter leaves of them, what a key or a drop asks for, and the words of a refusal. What a move changes is decided by
 * `@nexgile/spec-model/spec-contents`, the same rules the server keeps to, so a page shows the result before the server has answered.
 */
import type { ContentsDocument, ContentsEntry, ContentsSpec, ContentsTree, MoveContentsBody, Spec, SpecContents, SpecFolder } from '@nexgile/platform-client'
import {
  applyContentsChanges,
  arrangeContents,
  contentsKey,
  contentsTotals,
  folderPath,
  foldersWithin,
  planContentsMove,
  type ContentsChanges,
  type ContentsItem,
  type ContentsMoveRefusal,
  type ContentsTotals,
  type CountedItem,
} from '@nexgile/spec-model/spec-contents'
import { documentsApart } from '../by-name'
import { designDocPath, projectDocPath, specPath } from '../paths'
import { phaseOf, type PhaseFilter } from '../phase'

export { contentsKey, folderPath, foldersWithin }
export type { ContentsTotals }

/** A spec or a document of the project, with where it is. */
export interface PartItem extends CountedItem {
  spec?: ContentsSpec
  document?: ContentsDocument
}

/** The specs and documents with the place that the tree gives them. */
export function itemsOf(contents: Pick<SpecContents, 'specs' | 'documents' | 'tree'>): PartItem[] {
  const places = new Map(contents.tree.places.map((p) => [`${p.kind}:${p.id}`, p]))
  const at = (kind: 'spec' | 'document', id: string) => {
    const place = places.get(`${kind}:${id}`)
    return { folderId: place?.folderId ?? null, position: place?.position ?? null }
  }
  const titles = documentsApart(contents.documents)
  return [
    ...contents.specs.map((spec): PartItem => ({ kind: 'spec', id: spec.id, title: spec.title, ...at('spec', spec.id), spec, finished: spec.finished, approved: phaseOf(spec) === 'allApproved', workItems: spec.workItems })),
    ...contents.documents.map((document): PartItem => ({ kind: 'document', id: document.id, title: titles.get(document.id)!, ...at('document', document.id), document })),
  ]
}

export interface PartRow {
  key: string
  number: string
  level: number
  parentId: string | null
  folder?: SpecFolder
  item?: PartItem
  title: string
  /** Of a folder: whether anything shows in it, and whether it is open. */
  hasChildren: boolean
  expanded: boolean
  /** Its place among the rows beside it that show, and how many those are. */
  posinset: number
  setsize: number
  /** It is there only because something in it matches. */
  onTheWay: boolean
}

export interface PartFilter {
  text: string
  type: 'all' | Spec['type'] | 'document'
  phase: 'all' | 'finished' | PhaseFilter
}

export const NO_FILTER: PartFilter = { text: '', type: 'all', phase: 'all' }
export const isFiltered = (f: PartFilter): boolean => f.text.trim() !== '' || f.type !== 'all' || f.phase !== 'all'

const plain = (s: string) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()

function matcher(filter: PartFilter): (row: { folder?: SpecFolder; item?: PartItem }) => boolean {
  const words = plain(filter.text).split(/\s+/).filter(Boolean)
  const byText = (...texts: (string | null | undefined)[]) => {
    const all = plain(texts.filter(Boolean).join(' '))
    return words.every((w) => all.includes(w))
  }
  return ({ folder, item }) => {
    // a folder is no spec: with a type or a phase asked for it shows only what is in it
    if (folder) return filter.type === 'all' && filter.phase === 'all' && byText(folder.name, folder.description)
    if (item!.document) return (filter.type === 'all' || filter.type === 'document') && filter.phase === 'all' && byText(item!.title, item!.document.name)
    const spec = item!.spec!
    if (filter.type !== 'all' && filter.type !== spec.type) return false
    if (filter.phase !== 'all' && (filter.phase === 'finished' ? !spec.finished : phaseOf(spec) !== filter.phase)) return false
    return byText(spec.title, spec.slug)
  }
}

/** Every row of the contents, or what the filter leaves with the folders on the way to it. `closed`: the folders whose rows do not show. */
export function partRows(folders: readonly SpecFolder[], items: readonly PartItem[], opts: { filter?: PartFilter; closed?: ReadonlySet<string>; within?: string | null } = {}): PartRow[] {
  const all = arrangeContents(folders, items)
  const filter = opts.filter ?? NO_FILTER
  const filtered = isFiltered(filter)
  const matches = matcher(filter)
  const inside = opts.within ? foldersWithin(folders, opts.within) : null
  const shown = new Map<string, boolean>()
  const openAll = new Set<string>()
  if (filtered) {
    for (const row of all) {
      // what is in a folder whose name matches shows too: the person looked for that part
      const inMatch = row.parentId !== null && openAll.has(row.parentId)
      const own = matches(row)
      if (!own && !(inMatch && (filter.type === 'all' && filter.phase === 'all'))) continue
      if (row.folder) openAll.add(row.folder.id)
      shown.set(contentsKey(row.folder ? { kind: 'folder', id: row.folder.id } : row.item!), false)
      for (const f of folderPath(folders, row.parentId)) if (!shown.has(`folder:${f.id}`)) shown.set(`folder:${f.id}`, true)
    }
  }
  const visible = all.filter((row) => {
    const key = contentsKey(row.folder ? { kind: 'folder', id: row.folder.id } : row.item!)
    if (filtered && !shown.has(key)) return false
    if (inside && !(row.folder ? inside.has(row.folder.id) : row.parentId !== null && inside.has(row.parentId))) return false
    return true
  })
  const beside = new Map<string, number>()
  const parentKey = (row: { number: string; parentId: string | null }) => (row.number === '' ? 'loose' : (row.parentId ?? 'top'))
  for (const row of visible) beside.set(parentKey(row), (beside.get(parentKey(row)) ?? 0) + 1)
  const closed = opts.closed ?? new Set<string>()
  const hidden = new Set<string>()
  const counted = new Map<string, number>()
  const out: PartRow[] = []
  for (const row of visible) {
    const at = (counted.get(parentKey(row)) ?? 0) + 1
    counted.set(parentKey(row), at)
    const isHidden = row.parentId !== null && hidden.has(row.parentId)
    const hasChildren = row.folder !== undefined && (beside.get(row.folder.id) ?? 0) > 0
    const expanded = hasChildren && !closed.has(row.folder!.id)
    if (row.folder && (isHidden || !expanded)) hidden.add(row.folder.id)
    if (isHidden) continue
    const key = contentsKey(row.folder ? { kind: 'folder', id: row.folder.id } : row.item!)
    out.push({ ...row, key, title: row.folder?.name ?? row.item!.title, hasChildren, expanded, posinset: at, setsize: beside.get(parentKey(row))!, onTheWay: shown.get(key) === true })
  }
  return out
}

export function totalsOf(folders: readonly SpecFolder[], items: readonly PartItem[]): Map<string | null, ContentsTotals> {
  return contentsTotals(folders, items)
}

/** The page of a spec or a document. */
export function partHref(orgSlug: string, projectKey: string, item: PartItem): string {
  if (item.spec) return specPath(orgSlug, projectKey, item.spec.slug)
  const { kind, name } = item.document!
  return kind === 'system_design' ? designDocPath(orgSlug, projectKey, name) : projectDocPath(orgSlug, projectKey, name)
}

/** What a move needs to know of a row: also those of the tree beside a document (`spec-tree.ts`). */
export type PlacedRow = Pick<PartRow, 'key' | 'number' | 'parentId' | 'folder'> & { item?: ContentsItem }

export const entryOf = (row: PlacedRow): ContentsEntry => (row.folder ? { kind: 'folder', id: row.folder.id } : { kind: row.item!.kind, id: row.item!.id })

// ---- moves ----

/** Why nothing moved: the rules' reasons, and those of a key at the end of its folder. */
export type PartRefusal = ContentsMoveRefusal | 'first' | 'last' | 'noFolderBefore' | 'top' | 'loose' | 'readOnly'
export type PartMove = { ok: true; body: MoveContentsBody } | { ok: false; reason: PartRefusal; key: string | null }

const REFUSAL_KEYS: Record<PartRefusal, string> = {
  not_found: 'specs.contents.refused.gone',
  cycle: 'specs.contents.refused.cycle',
  too_deep: 'specs.contents.refused.tooDeep',
  not_sibling: 'specs.contents.refused.gone',
  name_taken: 'specs.contents.refused.nameTaken',
  first: 'specs.contents.refused.first',
  last: 'specs.contents.refused.last',
  noFolderBefore: 'specs.contents.refused.noFolderBefore',
  top: 'specs.contents.refused.top',
  loose: 'specs.contents.refused.loose',
  readOnly: 'specs.contents.refused.readOnly',
}
export const refusalKey = (reason: PartRefusal): string => REFUSAL_KEYS[reason]

/** The move, or why the rules refuse it. */
export function checkedMove(folders: readonly SpecFolder[], items: readonly ContentsItem[], body: MoveContentsBody): PartMove {
  const plan = planContentsMove(folders, items, body)
  return plan.ok ? { ok: true, body } : { ok: false, reason: plan.reason, key: plan.ref ? contentsKey(plan.ref) : null }
}

/** The move of Alt and an arrow: past the one before or after it, into the folder before it, or out of its folder. */
export function arrowMove(folders: readonly SpecFolder[], items: readonly ContentsItem[], rows: readonly PlacedRow[], key: string, arrow: 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight'): PartMove {
  const row = rows.find((r) => r.key === key)
  const no = (reason: PartRefusal): PartMove => ({ ok: false, reason, key })
  if (!row) return no('not_found')
  const entries = [entryOf(row)]
  if (row.number === '') {
    if (arrow !== 'ArrowRight') return no('loose')
    const last = [...rows].reverse().find((r) => r.folder && r.parentId === null)
    return last ? checkedMove(folders, items, { entries, to: last.folder!.id }) : no('noFolderBefore')
  }
  const siblings = rows.filter((r) => r.parentId === row.parentId && r.number !== '')
  const at = siblings.findIndex((r) => r.key === key)
  if (arrow === 'ArrowUp') return at <= 0 ? no('first') : checkedMove(folders, items, { entries, to: row.parentId, before: entryOf(siblings[at - 1]!) })
  if (arrow === 'ArrowDown') return at >= siblings.length - 1 ? no('last') : checkedMove(folders, items, { entries, to: row.parentId, after: entryOf(siblings[at + 1]!) })
  if (arrow === 'ArrowRight') {
    const into = siblings.slice(0, at).reverse().find((r) => r.folder)
    return into ? checkedMove(folders, items, { entries, to: into.folder!.id }) : no('noFolderBefore')
  }
  if (row.parentId === null) return no('top')
  const parent = folders.find((f) => f.id === row.parentId)!
  // at the top there are folders only: a spec that leaves a folder of the top is in none
  if (row.item && parent.parentId === null) return checkedMove(folders, items, { entries, to: null })
  return checkedMove(folders, items, { entries, to: parent.parentId, after: { kind: 'folder', id: parent.id } })
}

export type PartZone = 'before' | 'inside' | 'after'

/** Where a drop at `offset` pixels from the top of a row goes. A row that is no folder has no inside. */
export function zoneAt(row: PlacedRow, dragged: readonly ContentsEntry[], offset: number, height: number): PartZone {
  const share = height > 0 ? offset / height : 0.5
  if (!row.folder) return share < 0.5 ? 'before' : 'after'
  // beside a folder of the top there is no place for a spec
  if (row.parentId === null && dragged.some((e) => e.kind !== 'folder')) return 'inside'
  return share < 0.25 ? 'before' : share > 0.75 ? 'after' : 'inside'
}

/** The move of a drop on a row; `null` for a row that moves itself. */
export function dropOn(folders: readonly SpecFolder[], items: readonly ContentsItem[], dragged: readonly ContentsEntry[], row: PlacedRow, zone: PartZone): PartMove | null {
  if (dragged.some((e) => contentsKey(e) === row.key)) return null
  const entries = [...dragged]
  if (row.number === '') return checkedMove(folders, items, { entries, to: null })
  if (zone === 'inside' && row.folder) return checkedMove(folders, items, { entries, to: row.folder.id })
  const anchor = entryOf(row)
  return checkedMove(folders, items, { entries, to: row.parentId, ...(zone === 'before' ? { before: anchor } : { after: anchor }) })
}

/** The tree after a move, or null when the rules refuse it. */
export function treeAfter(tree: ContentsTree, items: readonly ContentsItem[], body: MoveContentsBody): ContentsTree | null {
  const plan = planContentsMove(tree.folders, items, body)
  return plan.ok ? withChanges(tree, items, plan) : null
}

function withChanges(tree: ContentsTree, items: readonly ContentsItem[], changes: ContentsChanges): ContentsTree {
  const next = applyContentsChanges(tree.folders, items, changes)
  return {
    folders: next.folders,
    places: next.items.flatMap((i) => (i.folderId !== null && i.position !== null ? [{ kind: i.kind, id: i.id, folderId: i.folderId, position: i.position }] : [])),
  }
}

/** The names of the folders down to `folderId`, itself the last. */
export const pathNames = (folders: readonly SpecFolder[], folderId: string | null): string[] => folderPath(folders, folderId).map((f) => f.name)

// ---- the keyboard ----

export type PartKeyResult = { type: 'focus'; key: string } | { type: 'toggle'; folderId: string; open: boolean } | { type: 'open'; row: PartRow } | { type: 'select'; key: string } | { type: 'move'; arrow: 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight' } | null

const ARROWS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'] as const

/** What a key does on a row (ARIA's tree grid, rows only): the arrows, Home, End, Enter and Space; Alt with an arrow moves it. */
export function partKey(rows: readonly PartRow[], focusKey: string, input: { key: string; altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }, mayMove: boolean): PartKeyResult {
  const at = rows.findIndex((r) => r.key === focusKey)
  const row = rows[at]
  if (!row || input.ctrlKey || input.metaKey || input.shiftKey) return null
  const arrow = ARROWS.find((a) => a === input.key)
  if (input.altKey) return arrow && mayMove ? { type: 'move', arrow } : null
  const go = (to: PartRow | undefined): PartKeyResult => (to ? { type: 'focus', key: to.key } : null)
  if (arrow === 'ArrowDown') return go(rows[at + 1])
  if (arrow === 'ArrowUp') return go(rows[at - 1])
  if (input.key === 'Home') return go(rows[0])
  if (input.key === 'End') return go(rows[rows.length - 1])
  if (arrow === 'ArrowRight') {
    if (!row.folder || !row.hasChildren) return null
    return row.expanded ? go(rows[at + 1]) : { type: 'toggle', folderId: row.folder.id, open: true }
  }
  if (arrow === 'ArrowLeft') {
    if (row.folder && row.expanded) return { type: 'toggle', folderId: row.folder.id, open: false }
    return row.parentId === null ? null : go(rows.find((r) => r.folder?.id === row.parentId))
  }
  if (input.key === 'Enter') return row.folder ? (row.hasChildren ? { type: 'toggle', folderId: row.folder.id, open: !row.expanded } : null) : { type: 'open', row }
  if (input.key === ' ' && mayMove) return { type: 'select', key: row.key }
  return null
}

/** The part before and after a spec or a document in the order of the index: what is in no folder has none. */
export function neighbours(folders: readonly SpecFolder[], items: readonly PartItem[], key: string): { number: string; before: PartRow | null; after: PartRow | null } | null {
  const rows = partRows(folders, items).filter((r) => r.item && r.number !== '')
  const at = rows.findIndex((r) => r.key === key)
  return at < 0 ? null : { number: rows[at]!.number, before: rows[at - 1] ?? null, after: rows[at + 1] ?? null }
}

/** The folders as choices, in the order of the index: `2.1 Checkout`, with their level. */
export function folderChoices(folders: readonly SpecFolder[], items: readonly ContentsItem[]): { id: string; name: string; number: string; level: number }[] {
  return arrangeContents(folders, items).flatMap((r) => (r.folder ? [{ id: r.folder.id, name: r.folder.name, number: r.number, level: r.level }] : []))
}
