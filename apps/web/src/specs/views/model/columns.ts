/**
 * The table's columns (SPC-11 step 3): what each shows, the item fields it needs (the list asks only for those, with
 * `fields`), the sort key behind its header and what it edits in place. A view's layout keeps the columns chosen, their
 * order and widths (`ViewLayout.columns`); an id this version does not know is left out.
 */
import { ViewLayout, WORK_ITEM_DEFAULT_COLUMNS, WORK_ITEM_TABLE_COLUMNS, type WorkItemGroupField, type WorkItemQueryField, type WorkItemSortKey, type WorkItemTableColumn } from '@nexgile/platform-client'

/** The table's columns, in their order: the API's list, which the CSV export (WI-6) writes too. */
export const TABLE_COLUMNS = WORK_ITEM_TABLE_COLUMNS
export type TableColumnId = WorkItemTableColumn

/** What a cell edits in place. */
export type CellEdit = 'status' | 'priority' | 'type' | 'assignee' | 'phase' | 'labels' | 'startDate' | 'dueDate'

export interface ColumnDef {
  id: TableColumnId
  /** The header's words. */
  labelKey: string
  /** The fields its cells read (besides the ones every listed item carries). */
  fields: readonly WorkItemQueryField[]
  /** The sort its header asks for, where it has one. */
  sort?: WorkItemSortKey
  /** The group field of the same name, where there is one. */
  group?: WorkItemGroupField
  edit?: CellEdit
  /** Width in pixels when the view keeps none. */
  width: number
  /** Always shown (it cannot be hidden). */
  fixed?: boolean
}

export const COLUMNS: Readonly<Record<TableColumnId, ColumnDef>> = {
  key: { id: 'key', labelKey: 'specs.views.columns.key', fields: [], sort: 'key', width: 110, fixed: true },
  title: { id: 'title', labelKey: 'specs.views.columns.title', fields: ['title', 'rewordedCriteria'], sort: 'title', width: 320, fixed: true },
  status: { id: 'status', labelKey: 'specs.views.columns.status', fields: ['status', 'blockedReason'], sort: 'status', group: 'status', edit: 'status', width: 150 },
  priority: { id: 'priority', labelKey: 'specs.views.columns.priority', fields: ['priority'], sort: 'priority', group: 'priority', edit: 'priority', width: 120 },
  type: { id: 'type', labelKey: 'specs.views.columns.type', fields: ['type'], group: 'type', edit: 'type', width: 110 },
  assignee: { id: 'assignee', labelKey: 'specs.views.columns.assignee', fields: ['assigneeId', 'assigneeName', 'assigneeFormer'], sort: 'assignee', group: 'assignee', edit: 'assignee', width: 155 },
  phase: { id: 'phase', labelKey: 'specs.views.columns.phase', fields: ['phaseId'], group: 'phase', edit: 'phase', width: 125 },
  labels: { id: 'labels', labelKey: 'specs.views.columns.labels', fields: ['labels'], group: 'label', edit: 'labels', width: 190 },
  start: { id: 'start', labelKey: 'specs.views.columns.start', fields: ['startDate'], sort: 'start_date', edit: 'startDate', width: 140 },
  due: { id: 'due', labelKey: 'specs.views.columns.due', fields: ['dueDate'], sort: 'due_date', edit: 'dueDate', width: 140 },
  spec: { id: 'spec', labelKey: 'specs.views.columns.spec', fields: ['specId'], width: 170 },
  pullRequests: { id: 'pullRequests', labelKey: 'specs.views.columns.pullRequests', fields: ['pullRequests'], width: 170 },
  updated: { id: 'updated', labelKey: 'specs.views.columns.updated', fields: [], sort: 'updated_at', width: 185 },
}

/** A project's table when its view keeps no columns. */
export const DEFAULT_COLUMNS: readonly TableColumnId[] = WORK_ITEM_DEFAULT_COLUMNS

/** WRK-4: the list's rows when its view keeps no columns. */
export const LIST_COLUMNS: readonly TableColumnId[] = ['key', 'title', 'status', 'priority', 'assignee']

/** "My work"'s table (the key names the project). */
export const MY_WORK_COLUMNS: readonly TableColumnId[] = ['key', 'title', 'status', 'priority', 'due', 'updated']

/** The columns "My work" offers (every item is the person's; phases and specs belong to each project). */
export const MY_WORK_CHOICES: readonly TableColumnId[] = ['key', 'title', 'status', 'priority', 'type', 'labels', 'start', 'due', 'pullRequests', 'updated']

export interface ColumnChoice {
  id: TableColumnId
  width: number
}

const isColumn = (id: string): id is TableColumnId => (TABLE_COLUMNS as readonly string[]).includes(id)

/** Width a person may drag a column to. */
export const COLUMN_WIDTH = { min: 60, max: 800 } as const

export const clampWidth = (w: number): number => Math.round(Math.min(COLUMN_WIDTH.max, Math.max(COLUMN_WIDTH.min, w)))

/**
 * The columns of a view's layout, in its order with its widths; the fixed columns first when the layout left them
 * out. `fallback` when the layout keeps none (or none this version knows).
 */
export function columnsOfLayout(layout: unknown, fallback: readonly TableColumnId[] = DEFAULT_COLUMNS): ColumnChoice[] {
  const parsed = ViewLayout.safeParse(layout ?? {})
  const kept = parsed.success ? (parsed.data.columns ?? []) : []
  const seen = new Set<TableColumnId>()
  const out: ColumnChoice[] = []
  for (const c of kept) {
    if (!isColumn(c.id) || seen.has(c.id)) continue
    seen.add(c.id)
    out.push({ id: c.id, width: clampWidth(c.width ?? COLUMNS[c.id].width) })
  }
  if (out.length === 0) return fallback.map((id) => ({ id, width: COLUMNS[id].width }))
  const fixed = TABLE_COLUMNS.filter((id) => COLUMNS[id].fixed && !seen.has(id)).map((id) => ({ id, width: COLUMNS[id].width }))
  return [...fixed, ...out]
}

/** The layout's `columns` for these choices (a width equal to the column's own is not kept). */
export function layoutColumns(columns: readonly ColumnChoice[]): Array<{ id: string; width?: number }> {
  return columns.map((c) => (c.width === COLUMNS[c.id].width ? { id: c.id } : { id: c.id, width: c.width }))
}

/** A column shown or hidden (a fixed one stays). Shown columns go back to their place in `TABLE_COLUMNS`' order. */
export function toggleColumn(columns: readonly ColumnChoice[], id: TableColumnId): ColumnChoice[] {
  if (COLUMNS[id].fixed) return [...columns]
  if (columns.some((c) => c.id === id)) return columns.filter((c) => c.id !== id)
  const order = (x: TableColumnId) => TABLE_COLUMNS.indexOf(x)
  const next = [...columns]
  const at = next.findIndex((c) => order(c.id) > order(id))
  next.splice(at === -1 ? next.length : at, 0, { id, width: COLUMNS[id].width })
  return next
}

/** The fields a sort term needs on each item, so a changed item can be put back in its place (`order.ts`). */
const SORT_FIELDS: Readonly<Record<WorkItemSortKey, readonly WorkItemQueryField[]>> = {
  key: [],
  title: ['title'],
  status: ['status'],
  priority: ['priority'],
  assignee: ['assigneeName'],
  due_date: ['dueDate'],
  start_date: ['startDate'],
  updated_at: [],
  order: ['orderKey'],
}

/**
 * The `fields` of the list's query: the columns', the sort's, what a row always shows (its title and status, read out
 * with the key) and what the group rows need (`extra`).
 */
export function fieldsFor(columns: readonly TableColumnId[], sort: readonly string[], extra: readonly WorkItemQueryField[] = []): WorkItemQueryField[] {
  const out = new Set<WorkItemQueryField>(['title', 'status'])
  for (const id of columns) for (const f of COLUMNS[id].fields) out.add(f)
  for (const term of sort) for (const f of SORT_FIELDS[term.replace(/^-/, '') as WorkItemSortKey] ?? []) out.add(f)
  for (const f of extra) out.add(f)
  return [...out].sort()
}

/** The fields a group field needs, so an edited item can be told which group it belongs to now. */
export const GROUP_FIELDS: Readonly<Record<WorkItemGroupField, readonly WorkItemQueryField[]>> = {
  status: ['status'],
  priority: ['priority'],
  type: ['type'],
  assignee: ['assigneeId'],
  phase: ['phaseId'],
  label: ['labels'],
  spec: ['specId'],
}

/** The sort term a header click gives: by this column, then reversed, then the list's own order again. */
export function nextSort(sort: readonly string[], key: WorkItemSortKey): string[] {
  const first = sort[0]
  if (first === key) return [`-${key}`]
  if (first === `-${key}`) return []
  return [key]
}

/** How a column's header says its sort: `ascending`, `descending` or `none` (`aria-sort`). */
export function ariaSort(sort: readonly string[], key: WorkItemSortKey | undefined): 'ascending' | 'descending' | 'none' {
  if (!key) return 'none'
  if (sort[0] === key) return 'ascending'
  if (sort[0] === `-${key}`) return 'descending'
  return 'none'
}
