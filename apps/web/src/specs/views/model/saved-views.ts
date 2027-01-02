/**
 * Saved views in the page (SPC-11 step 2), apart from React: what a view opens with, what it saves, and whether the
 * page shows something other than the view it names.
 *
 * - A stored query that no longer parses (`outdated`, or a key this version refuses) opens the built-in filters and
 *   says so ("This view's filters are out of date", **Fix view** saves the filters shown).
 * - A link's own filters win over the view's: `?view=<id>&status=ready` shows Ready items with the view still named
 *   (and "Save changes" offered); a bare `?view=<id>` opens the view's filters.
 * - A view id the person cannot see (another person's personal view, another organisation's) is not found among
 *   their views: the page opens the built-in view with the link's own filters, never an error page.
 */
import { ViewLayout, type SavedView } from '@nexgile/platform-client'
import { columnsOfLayout, layoutColumns, type ColumnChoice, type TableColumnId } from './columns'
import { builtInState, filtersOf, parseViewQuery, URL_FILTER_KEYS, sameQuery, type ViewKind, type ViewState } from './query-url'
import { compareNames } from '../../by-name'

export interface OpenedView {
  state: ViewState
  columns: ColumnChoice[]
  collapsed: string[]
  outdated: boolean
}

/** What a saved view opens with (`base`: the built-in filters an outdated view falls back to). */
export function openSaved(view: SavedView, base: ViewState, fallbackColumns: readonly TableColumnId[]): OpenedView {
  const { query, refused } = parseViewQuery(view.query)
  const layout = ViewLayout.safeParse(view.layout ?? {})
  const groupBy = layout.success ? (layout.data.groupBy ?? null) : null
  const outdated = view.outdated || refused.length > 0
  const columns = columnsOfLayout(view.layout, fallbackColumns)
  const collapsed = layout.success ? (layout.data.collapsed ?? []) : []
  if (outdated) return { state: { ...base, view: view.id }, columns, collapsed, outdated }
  const state: ViewState = { view: view.id, filters: filtersOf(query), sort: query.sort ?? [], group: groupBy }
  if (layout.success && layout.data.look) state.look = layout.data.look
  if (layout.success && layout.data.swimlanes) state.lanes = layout.data.swimlanes
  if (layout.success && layout.data.zoom) state.zoom = layout.data.zoom
  return { state, columns, collapsed, outdated }
}

/** WRK-4: the groups that a list view was saved with folded, while it is grouped as it was saved. */
export function savedFoldsOf(view: SavedView | null, group: ViewState['group']): readonly string[] {
  const layout = ViewLayout.safeParse(view?.layout ?? {})
  return layout.success && layout.data.look === 'list' && (layout.data.groupBy ?? null) === group ? (layout.data.collapsed ?? []) : []
}

/**
 * The layout a view saves: the table's columns and widths, group rows, look and folded groups; the board's columns field,
 * swimlanes and folded columns; the roadmap's lanes and zoom.
 */
export function layoutOf(state: Pick<ViewState, 'group' | 'look' | 'lanes' | 'zoom'>, columns: readonly ColumnChoice[], collapsed: Iterable<string>, kind: ViewKind = 'table'): ViewLayout {
  const folded = [...collapsed].slice(0, 50)
  if (kind === 'board') return { groupBy: state.group, swimlanes: state.lanes ?? null, collapsed: folded }
  if (kind === 'roadmap') return { ...(state.lanes ? { swimlanes: state.lanes } : {}), ...(state.zoom ? { zoom: state.zoom } : {}) }
  return { columns: layoutColumns(columns), groupBy: state.group, ...(state.look ? { look: state.look } : {}), collapsed: folded }
}

/** The page shows something other than the saved view: different filters, sort, group rows or columns. */
export function viewChanged(view: SavedView, state: ViewState, columns: readonly ColumnChoice[], fallbackColumns: readonly TableColumnId[]): boolean {
  const opened = openSaved(view, state, fallbackColumns)
  if (opened.outdated) return true
  if (!sameQuery(opened.state, state) || opened.state.group !== state.group || (opened.state.look ?? null) !== (state.look ?? null)) return true
  if ((opened.state.lanes ?? null) !== (state.lanes ?? null) || (opened.state.zoom ?? null) !== (state.zoom ?? null)) return true
  if (view.kind !== 'table') return false
  return JSON.stringify(layoutColumns(opened.columns)) !== JSON.stringify(layoutColumns(columns))
}

/** The address holds filters, a sort, group rows, a look, lanes or a zoom of its own (not only `?view=`). */
export function hasOwnQuery(search: string): boolean {
  const p = new URLSearchParams(search)
  return [...URL_FILTER_KEYS, 'sort', 'group', 'look', 'lanes', 'zoom'].some((k) => p.has(k))
}

/** The views the bar lists: the person's own (personal) ones, then the shared ones, each in their order. */
export function viewGroups(views: readonly SavedView[]): { personal: SavedView[]; shared: SavedView[] } {
  const byPlace = (a: SavedView, b: SavedView) => a.position - b.position || compareNames(a.name, b.name)
  return { personal: views.filter((v) => !v.shared).sort(byPlace), shared: views.filter((v) => v.shared).sort(byPlace) }
}

/**
 * WRK-4: the same items the other way: as the list, or as the table. Between **By phase** and **All items**, the two that a project
 * opens with, it is the whole view that changes, so that the table is the one of before; any other keeps its groups.
 */
export function otherLook(state: ViewState): ViewState {
  const { look, ...rest } = state
  if (look === 'list') return state.view === 'phase' && state.group === 'phase' ? { ...builtInState('all'), filters: state.filters, sort: state.sort } : rest
  return state.view === 'all' && state.group === null ? { ...builtInState('phase'), filters: state.filters, sort: state.sort } : { ...state, look: 'list' }
}
