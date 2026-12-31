/**
 * WI-4: a project's own work item statuses, as data (tested without a browser). A project that never customised its
 * statuses has the seven built-in ones (`custom: false`, `id: null`): their words are translated, and a choice sets
 * the category (`status`). A project with its own statuses names them: a choice sets one (`statusId`), and the item's
 * `statusName` is what the cells, cards and pages show. Every rule still reads the category, so Blocked asks for its
 * reason and Canceled keeps its own button whichever status of the category is picked.
 *
 * The settings screen edits a draft of the list (`StatusDraft`) and sends it whole (`statusesBody`); `draftProblem`
 * says what the server would refuse before it is sent.
 */
import {
  noBidiControls,
  statusNameKey,
  WORK_ITEM_DEFAULT_CATEGORIES,
  WORK_ITEM_STATUS_LIMITS,
  WORK_ITEM_STATUSES,
  type ReplaceWorkItemStatusesBody,
  type WorkItemStatus,
  type WorkItemStatusList,
} from '@nexgile/platform-client'
import { PICKABLE_STATUSES, STATUS_KEYS } from './model'

type T = (key: string, values?: Record<string, unknown>) => string

/** One status to choose: the value a menu holds (an id, or a category for a built-in status), its words, its category. */
export interface StatusChoice {
  value: string
  label: string
  category: WorkItemStatus
  id: string | null
}

/** The order of the work (menus): Blocked after In review, as `PICKABLE_STATUSES`; Canceled last. */
const WORK_ORDER: readonly WorkItemStatus[] = [...PICKABLE_STATUSES, 'canceled']

/** The words of an item's status: its own name, or its category's. */
export function statusLabel(t: T, item: { status: WorkItemStatus; statusName?: string | null }): string {
  return item.statusName ? item.statusName : t(STATUS_KEYS[item.status])
}

/** Whether a value of a menu, a group or a column is a status id (a category otherwise). */
export function isStatusId(value: string | null | undefined): value is string {
  return !!value && !(WORK_ITEM_STATUSES as readonly string[]).includes(value)
}

/**
 * The statuses to choose from: the project's own, or the built-in ones while it has none (or the list is not read
 * yet). `order: 'work'` for menus, `'board'` for columns and groups (`WORK_ITEM_STATUSES`); `canceled: false` leaves
 * category Canceled out (its own button).
 */
export function statusChoices(list: Pick<WorkItemStatusList, 'custom' | 'items'> | null | undefined, t: T, opts: { order?: 'work' | 'board'; canceled?: boolean } = {}): StatusChoice[] {
  const order = opts.order === 'board' ? WORK_ITEM_STATUSES : WORK_ORDER
  const rank = (c: WorkItemStatus) => order.indexOf(c)
  const keep = (c: WorkItemStatus) => opts.canceled !== false || c !== 'canceled'
  if (!list?.custom) return order.filter(keep).map((c) => ({ value: c, label: t(STATUS_KEYS[c]), category: c, id: null }))
  return list.items
    .filter((s) => s.id && keep(s.category))
    .map((s, i) => ({ s, i }))
    .sort((a, b) => rank(a.s.category) - rank(b.s.category) || a.s.position - b.s.position || a.i - b.i)
    .map(({ s }) => ({ value: s.id as string, label: s.name, category: s.category, id: s.id }))
}

/**
 * An item's value among the choices: its status id in a project with its own statuses (the category's first when the
 * id is not in the list: a status deleted since the item was read), its category otherwise.
 */
export function statusValue(item: { status: WorkItemStatus; statusId?: string | null }, choices: readonly StatusChoice[]): string {
  if (choices.some((c) => c.value === item.statusId)) return item.statusId as string
  return choices.find((c) => c.category === item.status)?.value ?? item.status
}

/** The change a choice makes, and what the row shows until the answer comes. */
export function statusChange(choice: StatusChoice): { change: { statusId: string } | { status: WorkItemStatus }; shown: { status: WorkItemStatus; statusId: string | null; statusName: string | null } } {
  return choice.id
    ? { change: { statusId: choice.id }, shown: { status: choice.category, statusId: choice.id, statusName: choice.label } }
    : { change: { status: choice.category }, shown: { status: choice.category, statusId: null, statusName: null } }
}

/** A group's or column's words: a status of the project's own by its id, or a category. */
export function statusGroupLabel(value: string | null, choices: readonly StatusChoice[], t: T, name?: string | null): string {
  if (!value) return ''
  const found = choices.find((c) => c.value === value)
  if (found) return found.label
  if (isStatusId(value)) return name ?? ''
  return t(STATUS_KEYS[value as WorkItemStatus] ?? value)
}

/**
 * The place of each status of a project's own in its project's list, by id (ids are unique across projects): the
 * views' client-side order follows the server's (category, then this place) when a changed item is placed again.
 */
const POSITIONS = new Map<string, number>()

/** Remember the places of a list's statuses (each time it is read). */
export function rememberStatusOrder(list: Pick<WorkItemStatusList, 'items'> | null | undefined): void {
  for (const s of list?.items ?? []) if (s.id) POSITIONS.set(s.id, s.position)
}

/** The server's status sort value of an item: its category's place times 100, plus its status's place. */
export function statusRank(item: { status: WorkItemStatus; statusId?: string | null }): number {
  return WORK_ITEM_STATUSES.indexOf(item.status) * 100 + (item.statusId ? (POSITIONS.get(item.statusId) ?? 0) : 0)
}

// ---- the settings screen's draft ----

/** One row of the draft: `key` stays with the row while it is edited (its id, or a new one's own). */
export interface StatusDraftRow {
  key: string
  id: string | null
  name: string
  category: WorkItemStatus
  isDefault: boolean
  /** Items in the status when the list was read (0 for a new one). */
  itemCount: number
  /** A built-in status of a project without its own: on Save it keeps its category's items wherever it is placed. */
  builtin?: boolean
}

export interface StatusDraft {
  rows: StatusDraftRow[]
  revision: string
}

/** The draft of a list as read: a project without its own statuses starts from the built-in ones, translated. */
export function draftOf(list: WorkItemStatusList, t: T): StatusDraft {
  return {
    revision: list.revision,
    rows: list.items.map((s, i) => ({
      key: s.id ?? `builtin-${s.category}-${i}`,
      id: s.id,
      name: list.custom ? s.name : t(STATUS_KEYS[s.category]),
      category: s.category,
      isDefault: s.isDefault,
      itemCount: s.itemCount,
      ...(list.custom ? {} : { builtin: true }),
    })),
  }
}

let fresh = 0

/** A new status at the end of its category. */
export function addStatus(draft: StatusDraft, category: WorkItemStatus, name: string): StatusDraft {
  const row: StatusDraftRow = { key: `new-${++fresh}`, id: null, name, category, isDefault: false, itemCount: 0 }
  const last = draft.rows.map((r) => r.category).lastIndexOf(category)
  const rows = [...draft.rows]
  rows.splice(last + 1, 0, row)
  return { ...draft, rows }
}

/** Move a row up (-1) or down (1) among the statuses of its category; nothing at either end. */
export function moveStatus(draft: StatusDraft, key: string, by: -1 | 1): StatusDraft {
  const at = draft.rows.findIndex((r) => r.key === key)
  const row = draft.rows[at]
  if (!row) return draft
  const same = draft.rows.map((r, i) => ({ r, i })).filter((x) => x.r.category === row.category)
  const mine = same.findIndex((x) => x.i === at)
  const other = same[mine + by]
  if (!other) return draft
  const rows = [...draft.rows]
  rows[at] = other.r
  rows[other.i] = row
  return { ...draft, rows }
}

/** Rename a row (as typed: the server trims). */
export function renameStatus(draft: StatusDraft, key: string, name: string): StatusDraft {
  return { ...draft, rows: draft.rows.map((r) => (r.key === key ? { ...r, name } : r)) }
}

/** The default for new items: this row (of category Backlog or Ready). */
export function setDefaultStatus(draft: StatusDraft, key: string): StatusDraft {
  return { ...draft, rows: draft.rows.map((r) => ({ ...r, isDefault: r.key === key })) }
}

/** Remove a row: refused (unchanged) for the last of its category and for the default. */
export function removeStatus(draft: StatusDraft, key: string): StatusDraft {
  const row = draft.rows.find((r) => r.key === key)
  if (!row || !mayRemove(draft, row)) return draft
  return { ...draft, rows: draft.rows.filter((r) => r.key !== key) }
}

/** Whether a row may go: not the last of its category, not the default. */
export function mayRemove(draft: StatusDraft, row: StatusDraftRow): boolean {
  return !row.isDefault && draft.rows.filter((r) => r.category === row.category).length > 1
}

/** Where a removed row's items go: the first status left in its category (by the draft's order). */
export function movesTo(draft: StatusDraft, row: StatusDraftRow): StatusDraftRow | null {
  return draft.rows.find((r) => r.category === row.category && r.key !== row.key) ?? null
}

export type DraftProblem =
  | { kind: 'empty'; key: string }
  | { kind: 'tooLong'; key: string }
  | { kind: 'turned'; key: string }
  | { kind: 'repeated'; key: string }
  | { kind: 'tooMany' }
  | { kind: 'noDefault' }

const chars = (s: string) => Array.from(s).length

/** What the server would refuse in the draft, the first row's first problem first; null when it may be sent. */
export function draftProblem(draft: StatusDraft): DraftProblem | null {
  const seen = new Set<string>()
  for (const r of draft.rows) {
    const name = r.name.trim()
    if (!name) return { kind: 'empty', key: r.key }
    // characters as the server counts them (code points: an emoji is one)
    if (chars(name) > WORK_ITEM_STATUS_LIMITS.nameChars) return { kind: 'tooLong', key: r.key }
    if (!noBidiControls(name)) return { kind: 'turned', key: r.key }
    const lower = statusNameKey(name)
    if (seen.has(lower)) return { kind: 'repeated', key: r.key }
    seen.add(lower)
  }
  if (draft.rows.length > WORK_ITEM_STATUS_LIMITS.statusesPerProject) return { kind: 'tooMany' }
  const defaults = draft.rows.filter((r) => r.isDefault)
  if (defaults.length !== 1 || !(WORK_ITEM_DEFAULT_CATEGORIES as readonly string[]).includes(defaults[0]!.category)) return { kind: 'noDefault' }
  return null
}

/** Characters a name may still take (what the field's counter shows). */
export function charsLeft(name: string): number {
  return WORK_ITEM_STATUS_LIMITS.nameChars - chars(name.trim())
}

/**
 * Whether the draft differs from the list it was made from. A project without its own statuses compares with the
 * built-in words as shown, so Save stays off until something is changed.
 */
export function draftChanged(draft: StatusDraft, list: WorkItemStatusList, t: T): boolean {
  const from = draftOf(list, t)
  const pick = (d: StatusDraft) => JSON.stringify(d.rows.map((r) => [r.id, r.name.trim(), r.category, r.isDefault]))
  return pick(from) !== pick(draft)
}

/** The PUT body: the rows in order, with the revision read (a change made meanwhile answers 409). */
export function statusesBody(draft: StatusDraft): ReplaceWorkItemStatusesBody {
  return {
    revision: draft.revision,
    statuses: draft.rows.map((r) => ({
      ...(r.id ? { id: r.id } : {}),
      name: r.name.trim(),
      category: r.category,
      ...(r.isDefault ? { isDefault: true } : {}),
      ...(r.builtin && !r.id ? { builtin: true as const } : {}),
    })),
  }
}

/** A name no row has yet (case aside): `base`, else `base 2`, `base 3`, … */
export function freshName(draft: StatusDraft, base: string): string {
  const taken = new Set(draft.rows.map((r) => statusNameKey(r.name)))
  if (!taken.has(statusNameKey(base))) return base
  for (let n = 2; ; n++) if (!taken.has(statusNameKey(`${base} ${n}`))) return `${base} ${n}`
}

/** A status of the list read that the draft leaves out: its items and the status they move to on Save. */
export interface RemovedStatus {
  key: string
  name: string
  itemCount: number
  to: string | null
}

/** The statuses the draft removes, in the list's order, each with where its items go (its category's first row left). */
export function removedStatuses(draft: StatusDraft, list: WorkItemStatusList, t: T): RemovedStatus[] {
  const kept = new Set(draft.rows.map((r) => r.key))
  return draftOf(list, t)
    .rows.filter((r) => !kept.has(r.key))
    .map((r) => ({ key: r.key, name: r.name, itemCount: r.itemCount, to: draft.rows.find((d) => d.category === r.category)?.name.trim() ?? null }))
}

/** A draft joined with what somebody else saved: `both` are the names that the two of them changed, as the other one wrote them. */
export interface JoinedDraft {
  draft: StatusDraft
  both: { was: string; theirs: string }[]
}

/**
 * Somebody else saved the statuses (`now`) while this person changed the ones read before (`before`): the list as it is now, with
 * what this person did done again. A name that both changed is this person's. A status that the other one removed is gone; one that
 * this person removed stays only where it may not go any more (it is the default now, or the last of its category). The order of a
 * category is this person's where they moved something in it, else the other one's. `earlier`: the names of both that this person was
 * told of when somebody saved before; one stands on while it is still so.
 */
export function draftOfBoth(draft: StatusDraft, before: WorkItemStatusList, now: WorkItemStatusList, t: T, earlier: JoinedDraft['both'] = []): JoinedDraft {
  const was = draftOf(before, t).rows
  const theirs = draftOf(now, t).rows
  const lower = (name: string) => name.trim().toLowerCase()
  const both: JoinedDraft['both'] = []
  // which row of the list read before a row is now: by its key, and where one side has the built-in statuses, whose rows have no id, by its name
  const wasOf = new Map<string, StatusDraftRow>()
  for (const r of theirs) {
    const same = was.filter((w) => w.category === r.category)
    const found = before.custom === now.custom ? same.find((w) => w.key === r.key) : same.find((w) => lower(w.name) === lower(r.name))
    if (found) wasOf.set(r.key, found)
  }
  // the first save of a project's own statuses gave each built-in one a name: what is left of a category is its built-in status
  if (!before.custom && now.custom) {
    for (const w of was) {
      if ([...wasOf.values()].includes(w)) continue
      const first = theirs.find((r) => r.category === w.category && !wasOf.has(r.key))
      if (first) wasOf.set(first.key, w)
    }
  }
  const nowOf = new Map([...wasOf].map(([key, w]) => [w.key, key]))
  const mine = new Map(draft.rows.map((r) => [r.key, r]))
  const isNew = (r: StatusDraftRow) => !was.some((w) => w.key === r.key)

  const myDefault = draft.rows.find((r) => r.isDefault)
  const moved = myDefault && !was.find((w) => w.key === myDefault.key)?.isDefault ? (isNew(myDefault) ? myDefault.key : nowOf.get(myDefault.key)) : undefined
  const defaultKey = moved ?? theirs.find((r) => r.isDefault)?.key

  const rows: StatusDraftRow[] = []
  for (const category of WORK_ITEM_STATUSES) {
    const there = theirs.filter((r) => r.category === category)
    const own = draft.rows.filter((r) => r.category === category)
    const isRemoved = (r: StatusDraftRow) => {
      const w = wasOf.get(r.key)
      return w !== undefined && !mine.has(w.key) && r.key !== defaultKey
    }
    const left = there.filter((r) => !isRemoved(r))
    const kept = (left.length > 0 || own.some(isNew) ? left : there).map((r): StatusDraftRow => {
      const w = wasOf.get(r.key)
      const m = w && mine.get(w.key)
      if (!w || !m || m.name.trim() === w.name.trim() || m.name.trim() === r.name.trim()) return r
      if (r.name !== w.name) both.push({ was: w.name, theirs: r.name })
      return { ...r, name: m.name }
    })
    const added = own.filter(isNew)
    const wasKeys = was.filter((w) => w.category === category && mine.has(w.key)).map((w) => w.key)
    const myKeys = own.filter((r) => !isNew(r)).map((r) => r.key)
    // one of the two orders, and what only the other one has behind the row that it follows there
    const isMoved = wasKeys.join() !== myKeys.join()
    const myOrder = own.map((r) => (isNew(r) ? r.key : nowOf.get(r.key))).filter((key): key is string => key !== undefined)
    const byKey = new Map([...kept, ...added].map((r) => [r.key, r]))
    const [first, second] = isMoved ? [myOrder, kept.map((r) => r.key)] : [kept.map((r) => r.key), myOrder]
    const order = first.filter((key) => byKey.has(key))
    for (const [i, key] of second.entries()) {
      if (!byKey.has(key) || order.includes(key)) continue
      const after = second.slice(0, i).findLast((k) => order.includes(k))
      let at = after === undefined ? 0 : order.indexOf(after) + 1
      while (at < order.length && !second.includes(order[at]!)) at++
      order.splice(at, 0, key)
    }
    rows.push(...order.map((key) => byKey.get(key)!))
  }
  const isStill = ({ theirs: name }: JoinedDraft['both'][number]) => {
    const there = theirs.find((r) => r.name === name)
    const here = there && rows.find((r) => r.key === there.key)
    return here !== undefined && here.name.trim() !== name && !both.some((one) => one.theirs === name)
  }
  return { draft: { revision: now.revision, rows: rows.map((r) => ({ ...r, isDefault: r.key === defaultKey })) }, both: [...earlier.filter(isStill), ...both] }
}
