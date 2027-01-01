/**
 * The views' query in the page's address (SPC-11 step 2): `?view=<id>&status=ready,in_progress&assignee=me&group=priority
 * &sort=priority,-due_date`. The filters and sort are `WorkItemViewQuery`'s, so the URL, a saved view and the API share
 * one shape; `view` names the saved view or built-in view that is open, `group` the field the table groups by (the
 * board's columns), `look` how the table is drawn (WRK-4: as a list), `lanes` the board's swimlanes or the roadmap's lanes, and
 * `zoom` the roadmap's scale. Of **By phase** only what differs from it is written: `?view=phase` is grouped and a list by itself.
 *
 * Reading never fails: a filter the schema refuses (an old link, a typo) is dropped and named in `refused`, and the rest
 * is kept. A copied link opens the same items for anyone who may see them.
 */
import {
  BOARD_SWIMLANES,
  dateInTimeZone,
  ROADMAP_ZOOMS,
  TABLE_LOOKS,
  isTimeZone,
  WORK_ITEM_GROUP_FIELDS,
  WORK_ITEM_RELATIVE_PHASES,
  WorkItemViewQuery,
  type BuiltInView,
  type WorkItemExportQueryInput,
  type WorkItemGroupField,
  type WorkItemQueryField,
  type WorkItemQueryInput,
  type WorkItemTableColumn,
  type WorkItemViewQuery as ViewQuery,
} from '@nexgile/platform-client'
import { serverNow } from '../../../server-clock'
import { workItemsPath } from '../../paths'

/** The filters the address may hold, in the order it writes them (`id` is the live updates' own, never in a link). */
export const URL_FILTER_KEYS = [
  'status',
  // WI-4: a project's own statuses, by id
  'statusId',
  'priority',
  'type',
  'assignee',
  'label',
  'labeled',
  'phase',
  'specId',
  'parent',
  'hasPullRequest',
  // WI-3: items whose Context links to these kinds, or to these targets (a spec: any of its documents)
  'linked',
  'linkedTo',
  'blocked',
  'reworded',
  'due',
  'dates',
  'q',
  'updatedSince',
  // PAS-2: work that was taken over from the history of the code is shown too, or alone (absent: it is folded away)
  'fromPast',
] as const satisfies ReadonlyArray<keyof ViewQuery>
export type UrlFilterKey = (typeof URL_FILTER_KEYS)[number]

/** The filters of a view (the query without its sort and columns). */
export type ViewFilters = Pick<ViewQuery, UrlFilterKey>

export interface ViewState {
  /** The open view: a saved view's id or a built-in view's name; null is the built-in "All items". */
  view: string | null
  filters: ViewFilters
  /** Sort terms (`priority`, `-due_date`); empty is the list's own order, by key. */
  sort: string[]
  /** The table's group rows (null: not grouped); the board's columns (null: by status). */
  group: WorkItemGroupField | null
  /** WRK-4: the items as quiet rows under headings (absent: the table with its columns). */
  look?: Look
  /** The board's swimlanes (null or absent: none); the roadmap's lanes (absent: by phase). */
  lanes?: Lanes | null
  /** The roadmap's scale (absent: month). */
  zoom?: Zoom
}

export type Lanes = (typeof BOARD_SWIMLANES)[number]
export type Zoom = (typeof ROADMAP_ZOOMS)[number]
export type Look = (typeof TABLE_LOOKS)[number]
/** The three pages of a project's items. */
export type ViewKind = 'table' | 'board' | 'roadmap'

export const EMPTY_VIEW_STATE: ViewState = { view: null, filters: {}, sort: [], group: null }

/** The built-in views the table offers (the board and the roadmap have their own pages). */
export const TABLE_BUILT_IN_VIEWS = ['phase', 'all', 'mine', 'blocked'] as const satisfies readonly BuiltInView[]
export type TableBuiltInView = (typeof TABLE_BUILT_IN_VIEWS)[number]

export function isTableBuiltIn(view: string | null): view is TableBuiltInView {
  return view !== null && (TABLE_BUILT_IN_VIEWS as readonly string[]).includes(view)
}

/** Every built-in view of a project, and the page each opens on. */
export const BUILT_IN_KINDS: Readonly<Record<BuiltInView, ViewKind>> = { phase: 'table', all: 'table', board: 'board', roadmap: 'roadmap', mine: 'table', blocked: 'table' }

export function isBuiltIn(view: string | null): view is BuiltInView {
  return view !== null && Object.hasOwn(BUILT_IN_KINDS, view)
}

/** The built-in view a page opens with when the address names none. */
export const DEFAULT_BUILT_IN: Readonly<Record<ViewKind, BuiltInView>> = { table: 'all', board: 'board', roadmap: 'roadmap' }

/**
 * What a built-in view shows: By phase (WRK-4: a list with a heading for each phase); All items, My items (assigned to me) and Blocked (blocked or waiting) in the table; the
 * board by status; the roadmap by phase, a month at a time.
 */
export function builtInState(view: BuiltInView): ViewState {
  switch (view) {
    case 'phase':
      return { view: 'phase', filters: {}, sort: [], group: 'phase', look: 'list' }
    case 'all':
      return { view: 'all', filters: {}, sort: [], group: null }
    case 'mine':
      return { view: 'mine', filters: { assignee: ['me'] }, sort: [], group: null }
    case 'blocked':
      return { view: 'blocked', filters: { blocked: true }, sort: [], group: null }
    // their defaults are the pages' own (columns by status, no swimlanes; lanes by phase, a month at a time)
    case 'board':
      return { view: 'board', filters: {}, sort: [], group: null }
    case 'roadmap':
      return { view: 'roadmap', filters: {}, sort: [], group: null }
  }
}

/** The statuses of an item that is still to do. */
const OPEN_STATUSES: NonNullable<ViewState['filters']['status']> = ['backlog', 'ready', 'blocked', 'in_progress', 'in_review']

/**
 * What the roadmap's Unscheduled list reads: what is left to plan. An item that is Done or Canceled needs no dates any
 * more, so it is there only when the person's own status filter asks for it.
 */
export function unscheduledFilters(filters: ViewState['filters']): ViewState['filters'] {
  return filters.status?.length ? filters : { ...filters, status: OPEN_STATUSES }
}

/** "My work"'s own default: items assigned to me that are not Done or Canceled, project by project. */
export const MY_WORK_DEFAULT: ViewState = {
  view: null,
  filters: { status: OPEN_STATUSES },
  sort: [],
  group: null,
}

/** The query values of `raw` that parse, and the names of those that do not. */
export function parseViewQuery(raw: Record<string, unknown>): { query: ViewQuery; refused: string[] } {
  const rest = { ...raw }
  const refused: string[] = []
  for (let round = 0; round < 20; round++) {
    const parsed = WorkItemViewQuery.safeParse(rest)
    if (parsed.success) return { query: parsed.data, refused: refused.sort() }
    const keys = new Set(parsed.error.issues.map((i) => (i.path.length > 0 ? String(i.path[0]) : '')))
    // an unknown key is named by the issue's `keys`, not its path
    for (const issue of parsed.error.issues) for (const k of (issue as { keys?: string[] }).keys ?? []) keys.add(k)
    keys.delete('')
    if (keys.size === 0) break
    for (const k of keys) {
      delete rest[k]
      refused.push(k)
    }
  }
  return { query: {}, refused: [...new Set([...refused, ...Object.keys(raw)])].sort() }
}

/** The group and the look that a view has by itself, so that its address does not have to say them. */
const ownOf = (view: string | null): { group: WorkItemGroupField | null; look: Look | null } => (view === 'phase' ? { group: 'phase', look: 'list' } : { group: null, look: null })

/** The view state of an address's query string (`location.search`). */
export function readViewSearch(search: string): { state: ViewState; refused: string[] } {
  const params = new URLSearchParams(search)
  const raw: Record<string, unknown> = {}
  for (const key of [...URL_FILTER_KEYS, 'sort'] as const) {
    const all = params.getAll(key).filter((v) => v !== '')
    if (all.length > 0) raw[key] = all.length === 1 ? all[0] : all
  }
  const { query, refused } = parseViewQuery(raw)
  const view = params.get('view')?.trim() || null
  const own = ownOf(view)
  const groupValue = params.get('group')
  const isGroup = (value: string | null): value is WorkItemGroupField => (WORK_ITEM_GROUP_FIELDS as readonly (string | null)[]).includes(value)
  const group = isGroup(groupValue) ? groupValue : groupValue === 'none' ? null : own.group
  if (groupValue && groupValue !== 'none' && !isGroup(groupValue)) refused.push('group')
  const lookValue = params.get('look')
  const isLook = (value: string | null): value is Look => (TABLE_LOOKS as readonly (string | null)[]).includes(value)
  const look = isLook(lookValue) ? lookValue : lookValue === 'table' ? null : own.look
  if (lookValue && lookValue !== 'table' && !isLook(lookValue)) refused.push('look')
  const lanesValue = params.get('lanes')
  const lanes = lanesValue && (BOARD_SWIMLANES as readonly string[]).includes(lanesValue) ? (lanesValue as Lanes) : null
  if (lanesValue && !lanes) refused.push('lanes')
  const zoomValue = params.get('zoom')
  const zoom = zoomValue && (ROADMAP_ZOOMS as readonly string[]).includes(zoomValue) ? (zoomValue as Zoom) : null
  if (zoomValue && !zoom) refused.push('zoom')
  const state: ViewState = { view: view && view.length <= 64 ? view : null, filters: filtersOf(query), sort: query.sort ?? [], group }
  if (look) state.look = look
  if (lanes) state.lanes = lanes
  if (zoom) state.zoom = zoom
  return { state, refused: refused.sort() }
}

/** The filters of a parsed query (its sort, columns and ids left out). */
export function filtersOf(query: ViewQuery): ViewFilters {
  const out: Record<string, unknown> = {}
  for (const key of URL_FILTER_KEYS) if (query[key] !== undefined) out[key] = query[key]
  // the lists do that by themselves
  if (out.fromPast === 'without') delete out.fromPast
  return out as ViewFilters
}

/** The query string of a view state (`?…`, or `''`): stable, so the same state always gives the same address. */
export function viewSearch(state: ViewState): string {
  const p = new URLSearchParams()
  if (state.view) p.set('view', state.view)
  for (const key of URL_FILTER_KEYS) {
    const value = state.filters[key]
    if (value === undefined) continue
    // a label name may hold a comma: one `label=` each
    if (key === 'label') for (const name of value as string[]) p.append('label', name)
    else if (Array.isArray(value)) p.set(key, value.join(','))
    else p.set(key, String(value))
  }
  if (state.sort.length > 0) p.set('sort', state.sort.join(','))
  const own = ownOf(state.view)
  if (state.group !== own.group) p.set('group', state.group ?? 'none')
  if ((state.look ?? null) !== own.look) p.set('look', state.look ?? 'table')
  if (state.lanes) p.set('lanes', state.lanes)
  if (state.zoom) p.set('zoom', state.zoom)
  const text = p.toString().replace(/%2C/gi, ',')
  return text ? `?${text}` : ''
}

/** The project's list with one spec's items only (the way on from a spec whose documents are all approved). */
export function specWorkItemsPath(orgSlug: string, projectKey: string, specId: string): string {
  return `${workItemsPath(orgSlug, projectKey)}${viewSearch({ ...EMPTY_VIEW_STATE, filters: { specId: [specId] } })}`
}

/** The query a saved view stores for this state (its filters and sort; the columns are in its layout). */
export function savedQueryOf(state: ViewState): ViewQuery {
  return { ...state.filters, ...(state.sort.length > 0 ? { sort: state.sort } : {}) }
}

/** The same filters and sort, compared as the address writes them. */
export function sameQuery(a: Pick<ViewState, 'filters' | 'sort'>, b: Pick<ViewState, 'filters' | 'sort'>): boolean {
  return viewSearch({ ...EMPTY_VIEW_STATE, filters: a.filters, sort: a.sort }) === viewSearch({ ...EMPTY_VIEW_STATE, filters: b.filters, sort: b.sort })
}

/** The list route's query for a state: its filters, sort and columns, with a page size and cursor. */
export function listQuery(
  state: { filters: ViewFilters; sort: readonly string[] },
  fields: readonly WorkItemQueryField[],
  limit: number,
  extra: { cursor?: string | null; filters?: Partial<ViewQuery> } = {},
): WorkItemQueryInput {
  return withTimeZone({
    ...state.filters,
    ...(extra.filters ?? {}),
    ...(state.sort.length > 0 ? { sort: state.sort } : {}),
    ...(fields.length > 0 ? { fields: [...fields] } : {}),
    limit,
    ...(extra.cursor ? { cursor: extra.cursor } : {}),
  } as WorkItemQueryInput & { phase?: string[] }) as WorkItemQueryInput
}

/**
 * WI-6: the CSV export's query: the view's filters and sort as the table reads them, the table's columns in their order,
 * and the viewer's time zone when a filter follows the calendar.
 */
export function exportQuery(state: Pick<ViewState, 'filters' | 'sort'>, columns: readonly WorkItemTableColumn[], tz: string | null = viewerTimeZone()): WorkItemExportQueryInput {
  return withTimeZone({ ...state.filters, ...(state.sort.length > 0 ? { sort: [...state.sort] } : {}), columns: [...columns] } as WorkItemExportQueryInput & { phase?: string[] }, tz) as WorkItemExportQueryInput
}

/** The downloaded file's name: the project's key and today where the viewer is (`NEX-work-items-2027-03-14.csv`). */
export function exportFileName(projectKey: string, now: number = serverNow(), tz: string | null = viewerTimeZone()): string {
  return `${projectKey}-work-items-${dateInTimeZone(now, tz ?? 'UTC')}.csv`
}

/** The browser's time zone (`Europe/Berlin`), or null when it has none the API would take. */
export function viewerTimeZone(): string | null {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone
    return tz && isTimeZone(tz) ? tz : null
  } catch {
    return null
  }
}

/**
 * WI-5: a query with a filter that follows the calendar (a phase such as `current` or `next`, `due=overdue`,
 * `due=this_week`) carries the viewer's time zone, so "today" is theirs and not UTC's; any other query is returned as it
 * is (its rows and its cache key do not change).
 */
export function withTimeZone<T extends { phase?: readonly string[] | undefined; due?: string | undefined }>(query: T, tz: string | null = viewerTimeZone()): T & { tz?: string } {
  const relative = query.due === 'overdue' || query.due === 'this_week' || (query.phase ?? []).some((v) => (WORK_ITEM_RELATIVE_PHASES as readonly string[]).includes(v))
  return relative && tz ? { ...query, tz } : query
}

/** A filter changed in a state: `undefined` or an empty list removes it, and the view is no longer the saved one's. */
export function withFilter<K extends UrlFilterKey>(state: ViewState, key: K, value: ViewFilters[K] | undefined): ViewState {
  const filters = { ...state.filters }
  if (value === undefined || (Array.isArray(value) && value.length === 0)) delete filters[key]
  else filters[key] = value
  return { ...state, filters }
}
