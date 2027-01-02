/**
 * The board (SPC-11 step 4), apart from React: which columns it draws for a field, the swimlanes of the cards read,
 * where a card lands when it is dropped or moved with "Move to…", and the body of the `move` call.
 *
 * - Columns: by status (the default, all seven statuses even when empty, or one per status of a project's own, WI-4;
 *   Done and Canceled folded until opened), or by
 *   priority, type, phase (the project's phases in their order, then "No phase") or assignee (the people with items,
 *   then "Unassigned"). Each column is a section of the store (`sections.ts`): 50 cards, more as it scrolls.
 * - Order: the cards of a column are in the project's own order (`order_key`); a drop between two cards sends them as
 *   `after` and `before`, and the server puts the card between them (`keyBetween`).
 * - Swimlanes (assignee, spec or phase) split each column's cards by that field; a card moves between columns of its
 *   own lane (a move changes one field).
 */
import {
  WORK_ITEM_PRIORITIES,
  WORK_ITEM_STATUSES,
  WORK_ITEM_TYPES,
  type MoveWorkItemBody,
  type WorkItemGroupField,
  type WorkItemListItem,
  type WorkItemQueryField,
} from '@nexgile/platform-client'
import { setInJira } from '../../items/model'
import { isStatusId, type StatusChoice } from '../../items/statuses'
import type { Lanes } from './query-url'
import { NONE, type Section } from './sections'
import { compareNames } from '../../by-name'

/** The fields the board's columns may follow (a label is not one place, so it is not a column). */
export const BOARD_FIELDS = ['status', 'priority', 'type', 'assignee', 'phase'] as const satisfies readonly WorkItemGroupField[]
export type BoardField = (typeof BOARD_FIELDS)[number]

/** Cards a column reads at a time. */
export const BOARD_PAGE = 50

/** The columns folded until opened: Done and Canceled. */
export const BOARD_FOLDED: Readonly<Record<BoardField, readonly string[]>> = { status: ['done', 'canceled'], priority: [], type: [], assignee: [], phase: [] }

/**
 * What a card shows, besides what its column and lane need. Every field `BoardCard` reads must be here: a card's
 * change is read again with these fields (the store's recheck), and a field left out vanishes from the card then.
 */
export const CARD_FIELDS: readonly WorkItemQueryField[] = ['title', 'status', 'blockedReason', 'priority', 'assigneeId', 'assigneeName', 'assigneeFormer', 'labels', 'pullRequests', 'waitsFor', 'orderKey', 'phaseId', 'specId', 'taskRef', 'detachedAt', 'rewordedCriteria']

export function boardField(group: WorkItemGroupField | null | undefined): BoardField {
  return group && (BOARD_FIELDS as readonly string[]).includes(group) ? (group as BoardField) : 'status'
}

export interface BoardColumn {
  /** The section id (`NONE` for no assignee or phase). */
  id: string
  value: string | null
  /** A person's or phase's name; null for the fixed values (their words come from the page's strings). */
  name: string | null
  count: number
  section: Section | null
}

interface Named {
  id: string
  name: string
}

/** The columns of what is done: the status itself, and each of a project's own. */
export const doneColumns = (statuses: readonly StatusChoice[]): string[] => ['done', ...statuses.filter((s) => s.id !== null && s.category === 'done').map((s) => s.value)]

/** The columns folded until opened: the statuses of category Done and Canceled (WI-4: each of a project's own). */
export function foldedColumns(field: BoardField, statuses: readonly StatusChoice[] = []): string[] {
  if (field !== 'status') return [...BOARD_FOLDED[field]]
  const own = statuses.filter((s) => s.id !== null && (s.category === 'done' || s.category === 'canceled')).map((s) => s.value)
  return [...BOARD_FOLDED.status, ...own]
}

/**
 * The board's columns for a field, in order, each with its section where one was read. By status: one per status of
 * the project's own when it has them (`statuses` with ids, WI-4), the seven categories otherwise.
 */
export function boardColumns(field: BoardField, sections: readonly Section[], phases: readonly Named[], statuses: readonly StatusChoice[] = []): BoardColumn[] {
  const byId = new Map(sections.map((s) => [s.id, s]))
  const column = (value: string | null, name: string | null): BoardColumn => {
    const id = value ?? NONE
    const section = byId.get(id) ?? null
    return { id, value, name: section?.name ?? name, count: section?.count ?? section?.items.length ?? 0, section }
  }
  switch (field) {
    case 'status': {
      const own = statuses.filter((s) => s.id !== null)
      return own.length > 0 ? own.map((s) => column(s.value, s.label)) : WORK_ITEM_STATUSES.map((s) => column(s, null))
    }
    case 'priority':
      return WORK_ITEM_PRIORITIES.map((p) => column(p, null))
    case 'type':
      return WORK_ITEM_TYPES.map((p) => column(p, null))
    case 'phase':
      return [...phases.map((p) => column(p.id, p.name)), column(null, null)]
    case 'assignee': {
      const people = sections.filter((s) => s.value !== null)
      return [...people.map((s) => column(s.value, s.name)), column(null, null)]
    }
  }
}

/** The cards as they stand on the board, column by column, and with swimlanes lane by lane: what the next and the previous one are. */
export function cardsInOrder(columns: readonly BoardColumn[], lanes: Lanes | null, laneList: readonly Lane[], isFolded: (column: BoardColumn) => boolean): WorkItemListItem[] {
  const open = columns.filter((c) => c.section && !isFolded(c)).map((c) => c.section!.items)
  return lanes === null ? open.flat() : laneList.flatMap((lane) => open.flatMap((items) => items.filter((i) => (valueOf(i, lanes) ?? NONE) === lane.id)))
}

/** The move's field change for a card dropped into a column (nothing when the column holds its value already). */
export function fieldChange(field: BoardField, value: string | null): Partial<MoveWorkItemBody> {
  switch (field) {
    case 'status':
      return isStatusId(value) ? { statusId: value } : { status: (value ?? undefined) as MoveWorkItemBody['status'] }
    case 'priority':
      return { priority: value as MoveWorkItemBody['priority'] }
    case 'type':
      return { type: value as MoveWorkItemBody['type'] }
    case 'assignee':
      return { assigneeId: value }
    case 'phase':
      return { phaseId: value }
  }
}

/** The item's value of a field (a column's or a lane's). */
export function valueOf(item: WorkItemListItem, field: BoardField | Lanes): string | null {
  switch (field) {
    case 'status':
      // WI-4: a project's own status (its column), else the category
      return item.statusId ?? item.status ?? null
    case 'priority':
      return item.priority ?? null
    case 'type':
      return item.type ?? null
    case 'assignee':
      return item.assigneeId ?? null
    case 'phase':
      return item.phaseId ?? null
    case 'spec':
      return item.specId ?? null
  }
}

/** What the card shows of a move at once (before the answer). */
export function shownOf(change: Partial<MoveWorkItemBody>, names: { assigneeName?: string | null; status?: StatusChoice | null } = {}): Partial<WorkItemListItem> {
  const out: Partial<WorkItemListItem> = {}
  // a category (a project without its own statuses: no name to show)
  if (change.status !== undefined) out.status = change.status
  if (change.statusId !== undefined && names.status) {
    out.status = names.status.category
    out.statusId = change.statusId
    out.statusName = names.status.label
  }
  if (change.blockedReason !== undefined) out.blockedReason = change.blockedReason
  if (change.priority !== undefined) out.priority = change.priority
  if (change.type !== undefined) out.type = change.type
  if (change.assigneeId !== undefined) {
    out.assigneeId = change.assigneeId
    out.assigneeName = change.assigneeId === null ? null : (names.assigneeName ?? null)
    out.assigneeFormer = false
  }
  if (change.phaseId !== undefined) out.phaseId = change.phaseId
  return out
}

/**
 * A drop needs a word first: Blocked asks why, Canceled asks to confirm (its task line leaves tasks.md). A column of
 * a project's own status goes by its category (`statuses`).
 */
export function dropNeeds(field: BoardField, value: string | null, statuses: readonly StatusChoice[] = []): 'reason' | 'confirm' | null {
  if (field !== 'status') return null
  const category = isStatusId(value) ? statuses.find((s) => s.value === value)?.category : value
  if (category === 'blocked') return 'reason'
  if (category === 'canceled') return 'confirm'
  return null
}

/**
 * JSY-2: whether a card may go to a column of this value. When its ticket in Jira sets the field it may not; of a
 * project's own statuses it may go to those of the category it has, which are Nexgile's matter.
 */
export function mayMoveTo(item: Pick<WorkItemListItem, 'status' | 'ticket'>, field: BoardField, value: string | null, statuses: readonly StatusChoice[] = []): boolean {
  return !setInJira(item, field) || (field === 'status' && statuses.find((s) => s.value === value)?.category === item.status)
}

/**
 * The neighbours a card gets at `index` of a column's cards (the card itself left out): `after` the card before it,
 * `before` the one after it. An empty column gives neither (the card keeps its place in the project's order).
 */
export function neighboursAt(items: readonly WorkItemListItem[], movingId: string, index: number): { after?: string; before?: string; index: number } {
  const others = items.filter((i) => i.id !== movingId)
  const at = Math.max(0, Math.min(index, others.length))
  const after = others[at - 1]?.key
  const before = others[at]?.key
  return { ...(after ? { after } : {}), ...(before ? { before } : {}), index: at }
}

/** Where "Move to…" puts a card: the top, the bottom (of the cards read), or after a chosen card. */
export type MovePlace = { at: 'top' } | { at: 'bottom' } | { at: 'after'; key: string }

export function indexOfPlace(items: readonly WorkItemListItem[], movingId: string, place: MovePlace): number {
  const others = items.filter((i) => i.id !== movingId)
  if (place.at === 'top') return 0
  if (place.at === 'bottom') return others.length
  const i = others.findIndex((x) => x.key === place.key)
  return i < 0 ? others.length : i + 1
}

/** The index a card dropped on another card takes: before it in its upper half, after it in its lower half. */
export function dropIndex(items: readonly WorkItemListItem[], movingId: string, overId: string | null, lowerHalf: boolean): number {
  const others = items.filter((i) => i.id !== movingId)
  if (overId === null) return others.length
  const i = others.findIndex((x) => x.id === overId)
  if (i < 0) return others.length
  return lowerHalf ? i + 1 : i
}

/** The words of each kind of swimlane. */
export const LANE_KEYS: Readonly<Record<Lanes, string>> = { assignee: 'specs.views.lanes.assignee', phase: 'specs.views.lanes.phase', spec: 'specs.views.lanes.spec' }

export interface Lane {
  /** `NONE` for no assignee, spec or phase. */
  id: string
  value: string | null
  name: string | null
}

/**
 * The swimlanes of the cards read: by phase in the project's order, by assignee or spec by name; the lane of the cards
 * without one last.
 */
export function lanesOf(items: readonly WorkItemListItem[], lanes: Lanes, names: { phases: readonly Named[]; specs: ReadonlyMap<string, { name: string }> }): Lane[] {
  const seen = new Map<string, Lane>()
  let none = false
  for (const item of items) {
    const v = valueOf(item, lanes)
    if (v === null) {
      none = true
      continue
    }
    if (seen.has(v)) continue
    const name = lanes === 'assignee' ? (item.assigneeName ?? null) : lanes === 'spec' ? (names.specs.get(v)?.name ?? null) : (names.phases.find((p) => p.id === v)?.name ?? null)
    seen.set(v, { id: v, value: v, name })
  }
  let out = [...seen.values()]
  if (lanes === 'phase') {
    const place = new Map(names.phases.map((p, i) => [p.id, i]))
    // every phase gets its lane, even before a card is in it
    for (const p of names.phases) if (!seen.has(p.id)) out.push({ id: p.id, value: p.id, name: p.name })
    out = out.sort((a, b) => (place.get(a.id) ?? 1e9) - (place.get(b.id) ?? 1e9))
  } else {
    out = out.sort((a, b) => compareNames(a.name, b.name))
  }
  if (none || out.length === 0) out.push({ id: NONE, value: null, name: null })
  return out
}

/** What the item waits for that is not Done or Canceled yet, open requests to other projects (SGN-5) included: the card's "waits for 2" badge. */
export function waitingOn(item: WorkItemListItem): number {
  return (item.waitsFor ?? []).filter((w) => w.status !== 'done' && w.status !== 'canceled').length + (item.openRequests ?? 0)
}

/** The state the card shows of its pull requests: an open one first, then draft, merged, closed. */
export function prStateOf(item: WorkItemListItem): 'open' | 'draft' | 'merged' | 'closed' | null {
  const states = new Set((item.pullRequests ?? []).map((p) => p.state).filter((s) => s !== null))
  for (const s of ['open', 'draft', 'merged', 'closed'] as const) if (states.has(s)) return s
  return null
}
