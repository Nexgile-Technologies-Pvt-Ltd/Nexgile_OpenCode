/**
 * The table's rows (SPC-11 step 3), apart from React: the items in sections, one per group row when the table is
 * grouped (with the group's count from the groups route) or one without a header when it is not. Each section reads
 * its own pages (200 items, the next when its last row scrolls into view) with the group's value added to the filters,
 * so a group of 5,000 items never holds up the others. Folded groups read nothing until they are opened.
 *
 * Live updates and edits go through `mergeChanged`: the items an event named are read again with the section's query
 * and their ids (`id=`), so an item that no longer matches leaves, and one that does is put in its place (`order.ts`),
 * as long as that place is among the rows already read.
 */
import type { WorkItemGroup, WorkItemGroupField, WorkItemListItem, WorkItemViewQuery } from '@nexgile/platform-client'
import { compareItems, placeOf } from './order'
import type { ViewFilters } from './query-url'
import { isStatusId } from '../../items/statuses'

export interface Section {
  /** `''` when the table is not grouped; else the group's value, or `NONE` for no assignee, phase, label or spec. */
  id: string
  value: string | null
  /** A person's, phase's or label's name, where the group has one. */
  name: string | null
  /** The group's count from the groups route (null when not grouped). */
  count: number | null
  items: WorkItemListItem[]
  /** The cursor of the next page; null once every item is read (`complete`). */
  cursor: string | null
  /** The last item of the pages read, as it was then: the next page begins after it, wherever it is now. */
  end: WorkItemListItem | null
  complete: boolean
  status: 'idle' | 'loading' | 'error'
  error: unknown
  collapsed: boolean
}

/** The id of a group with no value ("No one", "No phase", "No label"). */
export const NONE = '∅'

export function emptySection(id = '', value: string | null = null, name: string | null = null, count: number | null = null, collapsed = false): Section {
  return { id, value, name, count, items: [], cursor: null, end: null, complete: false, status: 'idle', error: null, collapsed }
}

/** The sections of a grouped table, from the groups route's answer: a group already open keeps its rows. */
export function sectionsOfGroups(groups: readonly WorkItemGroup[], before: readonly Section[], collapsed: ReadonlySet<string>): Section[] {
  const old = new Map(before.map((s) => [s.id, s]))
  return groups.map((g) => {
    const id = g.value ?? NONE
    const kept = old.get(id)
    const fold = collapsed.has(id)
    if (kept) return { ...kept, value: g.value, name: g.name, count: g.count, collapsed: fold }
    // an empty group has nothing to read
    return { ...emptySection(id, g.value, g.name, g.count, fold), complete: g.count === 0 }
  })
}

/** The filters a section adds to the view's own: the group's value. */
export function groupFilter(groupBy: WorkItemGroupField, section: Pick<Section, 'value'>): Partial<WorkItemViewQuery> {
  const v = section.value
  switch (groupBy) {
    case 'status':
      // WI-4: a group of a project's own statuses is one status id
      return !v ? {} : isStatusId(v) ? { statusId: [v] } : { status: [v as never] }
    case 'priority':
      return v ? { priority: [v as never] } : {}
    case 'type':
      return v ? { type: [v as never] } : {}
    case 'assignee':
      return { assignee: [v ?? 'none'] }
    case 'phase':
      return { phase: [v ?? 'none'] }
    case 'label':
      return v ? { label: [v] } : { labeled: false }
    case 'spec':
      return { specId: [v ?? 'none'] }
  }
}

/**
 * Whether a section keeps an item it read. Only a label group can read too many: its label replaces the view's label
 * filter in the query (the API or-s the values of one filter), so an item must also have one of the view's labels.
 */
export function keptInSection(item: WorkItemListItem, filters: ViewFilters, groupBy: WorkItemGroupField | null, section: Pick<Section, 'value'>): boolean {
  if (groupBy !== 'label' || !section.value || !filters.label || filters.label.length === 0) return true
  const wanted = new Set(filters.label.map((l) => l.toLowerCase()))
  return (item.labels ?? []).some((l) => wanted.has(l.name.toLowerCase()))
}

/**
 * Whether an item read with the view's own filters belongs in a section: its group field holds the section's value (a
 * label group: one of its labels, case aside; "No label": none).
 */
export function memberOf(item: WorkItemListItem, groupBy: WorkItemGroupField | null, section: Pick<Section, 'value'>): boolean {
  const v = section.value
  switch (groupBy) {
    case null:
      return true
    case 'status':
      return isStatusId(v) ? item.statusId === v : item.status === v
    case 'priority':
      return item.priority === v
    case 'type':
      return item.type === v
    case 'assignee':
      return (item.assigneeId ?? null) === v
    case 'phase':
      return (item.phaseId ?? null) === v
    case 'label': {
      const names = (item.labels ?? []).map((l) => l.name.toLowerCase())
      return v === null ? names.length === 0 : names.includes(v.toLowerCase())
    }
    case 'spec':
      return (item.specId ?? null) === v
  }
}

export type Row =
  | { kind: 'group'; section: Section }
  | { kind: 'item'; item: WorkItemListItem; section: Section }
  /** The end of a section that has more to read: reading starts when it scrolls into view. */
  | { kind: 'more'; section: Section }

/** The rows the table draws, in order. */
export function rowsOf(sections: readonly Section[], grouped: boolean): Row[] {
  const rows: Row[] = []
  for (const section of sections) {
    if (grouped) rows.push({ kind: 'group', section })
    if (grouped && section.collapsed) continue
    for (const item of section.items) rows.push({ kind: 'item', item, section })
    if (!section.complete) rows.push({ kind: 'more', section })
  }
  return rows
}

/** "My work"'s heading of a project, before its first row. */
export interface ProjectRow {
  kind: 'project'
  projectId: string
  key: string
  name: string
}

/**
 * "My work"'s rows with a heading before each project's first row. The list's own order (by key) keeps a project's
 * items together; sorted by another column the rows mix projects, so no headings are added (the key names the project).
 */
export function withProjectRows(rows: readonly Row[], sort: readonly string[], projects: ReadonlyMap<string, { key: string; name: string }>): Array<Row | ProjectRow> {
  const first = sort[0]?.replace(/^-/, '')
  if (first !== undefined && first !== 'key') return [...rows]
  const out: Array<Row | ProjectRow> = []
  let last: string | null = null
  for (const row of rows) {
    if (row.kind === 'item' && row.item.projectId !== last) {
      last = row.item.projectId
      const known = projects.get(last)
      const key = known?.key ?? row.item.key.slice(0, row.item.key.lastIndexOf('-'))
      out.push({ kind: 'project', projectId: last, key, name: known?.name ?? key })
    }
    out.push(row)
  }
  return out
}

/** A page read into a section. */
export function withPage(section: Section, items: readonly WorkItemListItem[], nextCursor: string | null, keep: (item: WorkItemListItem) => boolean = () => true): Section {
  const have = new Set(section.items.map((i) => i.id))
  const added = items.filter((i) => !have.has(i.id) && keep(i))
  return { ...section, items: [...section.items, ...added], cursor: nextCursor, end: items.at(-1) ?? section.end, complete: nextCursor === null, status: 'idle', error: null }
}

/**
 * The items an event or an edit named, read again with the section's query (`fresh`: those that still match): the
 * named items leave, and each fresh one goes back in its place when that place is among the rows read (or every row
 * is read): not after `end`, where the next page begins. Rows the section had not read stay unread; scrolling reads them.
 */
export function mergeChanged(section: Section, named: ReadonlySet<string>, fresh: readonly WorkItemListItem[], sort: readonly string[]): Section {
  const items = section.items.filter((i) => !named.has(i.id))
  const { end, complete } = section
  for (const item of fresh) {
    if (!named.has(item.id)) continue
    const at = placeOf(items, item, sort)
    if (at < items.length || complete || (end && compareItems(item, end, sort) <= 0)) items.splice(at, 0, item)
  }
  return { ...section, items }
}

/** Why a held item stands where its values no longer put it: it does not match the filters, or its place is another one. */
export type Stray = 'filter' | 'place'

/**
 * WRK-1: the item that is open beside the list stays in the row where the person opened it, whatever they change in it: the next one
 * is then still the next one. `after` is what the change makes of `before`. `keepsPlace` false (the board): it goes to its new
 * column at once, also to one that is folded, and stays only when the filters leave it out. `isMatch`: whether they let it in, where
 * the caller knows; without it, it is out when every row was read and it is not among them.
 */
export function holdItem(before: readonly Section[], after: readonly Section[], id: string, { keepsPlace = true, isMatch }: { keepsPlace?: boolean; isMatch?: boolean } = {}): { sections: Section[]; stray: Stray | null } {
  const was = new Map(before.flatMap((s) => {
    const at = s.items.findIndex((i) => i.id === id)
    return at < 0 ? [] : [[s.id, { at, item: s.items[at]!, above: s.items[at - 1]?.id, below: s.items[at + 1]?.id }] as const]
  }))
  const now = after.filter((s) => s.items.some((i) => i.id === id))
  const same = { sections: [...after], stray: null }
  const isIn = isMatch ?? (now.length > 0 || after.some((s) => s.collapsed || !s.complete))
  if (was.size === 0 || (isIn && !keepsPlace)) return same
  const isWhereItWas = (s: Section) => {
    const place = was.get(s.id)
    const at = s.items.findIndex((i) => i.id === id)
    if (!place || at < 0) return !place && at < 0
    // Rows that came or went around it did not move it
    return s.items[at - 1]?.id === place.above || s.items[at + 1]?.id === place.below
  }
  if (after.every(isWhereItWas)) return same
  const item = now[0]?.items.find((i) => i.id === id)
  let isKept = false
  const sections = after.map((s) => {
    const items = s.items.filter((i) => i.id !== id)
    const place = was.get(s.id)
    if (!place) return items.length === s.items.length ? s : { ...s, items }
    isKept = true
    const [above, below] = [place.above, place.below].map((other) => items.findIndex((i) => i.id === other)) as [number, number]
    const at = above >= 0 ? above + 1 : below >= 0 ? below : Math.min(place.at, items.length)
    return { ...s, items: [...items.slice(0, at), item ?? place.item, ...items.slice(at)] }
  })
  // Its group is gone with it: there is no row to stay in
  return isKept ? { sections, stray: isIn ? 'place' : 'filter' } : same
}

/** The item with these changes, in every section (an edit shown before the server answers). */
export function patchItems(sections: readonly Section[], id: string, patch: Partial<WorkItemListItem>): Section[] {
  return sections.map((s) => (s.items.some((i) => i.id === id) ? { ...s, items: s.items.map((i) => (i.id === id ? { ...i, ...patch } : i)) } : s))
}

/** The item as the sections hold it now (the first section that has it). */
export function findItem(sections: readonly Section[], id: string): WorkItemListItem | null {
  for (const s of sections) {
    const found = s.items.find((i) => i.id === id)
    if (found) return found
  }
  return null
}

/** Every item read, once each, in row order. */
export function loadedItems(sections: readonly Section[]): WorkItemListItem[] {
  const seen = new Set<string>()
  const out: WorkItemListItem[] = []
  for (const s of sections) {
    for (const i of s.items) {
      if (seen.has(i.id)) continue
      seen.add(i.id)
      out.push(i)
    }
  }
  return out
}
