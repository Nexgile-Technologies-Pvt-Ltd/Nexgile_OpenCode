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
import { filtersOf, parseViewQuery, URL_FILTER_KEYS, sameQuery, type ViewState } from './query-url'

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
  return { state: { view: view.id, filters: filtersOf(query), sort: query.sort ?? [], group: groupBy }, columns, collapsed, outdated }
}

/** The layout a view saves: its columns and widths, the group rows and the folded groups. */
export function layoutOf(state: Pick<ViewState, 'group'>, columns: readonly ColumnChoice[], collapsed: Iterable<string>): ViewLayout {
  return { columns: layoutColumns(columns), groupBy: state.group, collapsed: [...collapsed].slice(0, 50) }
}

/** The page shows something other than the saved view: different filters, sort, group rows or columns. */
export function viewChanged(view: SavedView, state: ViewState, columns: readonly ColumnChoice[], fallbackColumns: readonly TableColumnId[]): boolean {
  const opened = openSaved(view, state, fallbackColumns)
  if (opened.outdated) return true
  if (!sameQuery(opened.state, state) || opened.state.group !== state.group) return true
  return JSON.stringify(layoutColumns(opened.columns)) !== JSON.stringify(layoutColumns(columns))
}

/** The address holds filters, a sort or group rows of its own (not only `?view=`). */
export function hasOwnQuery(search: string): boolean {
  const p = new URLSearchParams(search)
  return [...URL_FILTER_KEYS, 'sort', 'group'].some((k) => p.has(k))
}

/** The views the bar lists: the person's own (personal) ones, then the shared ones, each in their order. */
export function viewGroups(views: readonly SavedView[]): { personal: SavedView[]; shared: SavedView[] } {
  const byPlace = (a: SavedView, b: SavedView) => a.position - b.position || a.name.localeCompare(b.name)
  return { personal: views.filter((v) => !v.shared).sort(byPlace), shared: views.filter((v) => v.shared).sort(byPlace) }
}
