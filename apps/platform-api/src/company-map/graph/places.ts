/**
 * Which places of the graph somebody gets and may set (GRF-1, docs/cloud/company-map-graph.md). A place names an entry or a group, so one of an entry that the person may not
 * see would say that it is there. Pure.
 */
import { type GraphEntry, graphKey, graphOf, GRAPH_KINDS, groupKey, groupsOf } from '@nexgile/agent-ontology/graph'
import { COMPANY_MAP_GRAPH_VIEWS, type CompanyMapGraphPlace, type CompanyMapGraphView } from '@nexgile/platform-client'

export interface KeptPlace extends CompanyMapGraphPlace { view: CompanyMapGraphView }

/** The boxes that the person can have in this view: their entries, and the groups that these make. The objects of a thing can stand beside it, so they count too. */
export function keysOf(entries: readonly GraphEntry[], view: CompanyMapGraphView): ReadonlySet<string> {
  const keys = new Set(entries.filter(({ kind }) => kind !== 'link').map(graphKey))
  if (view === 'none') return keys
  for (const isApart of [false, true]) for (const { name } of groupsOf(graphOf(entries, { kinds: GRAPH_KINDS, isApart }), view)) keys.add(groupKey(name))
  return keys
}

export function placesFor(entries: readonly GraphEntry[], kept: readonly KeptPlace[]): Record<CompanyMapGraphView, CompanyMapGraphPlace[]> {
  const byView = Map.groupBy(kept, ({ view }) => view)
  return Object.fromEntries(COMPANY_MAP_GRAPH_VIEWS.map((view) => {
    const own = byView.get(view)
    if (!own) return [view, []]
    const keys = keysOf(entries, view)
    return [view, own.flatMap(({ key, x, y }) => (keys.has(key) ? [{ key, x, y }] : []))]
  })) as Record<CompanyMapGraphView, CompanyMapGraphPlace[]>
}
