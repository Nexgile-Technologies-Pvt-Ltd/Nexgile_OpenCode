/**
 * Which places of the graph somebody gets and may set (GRF-1, docs/cloud/company-map-graph.md). A place names an entry or a group, so one of an entry that the person may not
 * see would say that it is there. Pure.
 */
import { type GraphEntry, graphOf, GRAPH_KINDS, groupKey, groupOf } from '@nexgile/agent-ontology/graph'
import { COMPANY_MAP_GRAPH_VIEWS, type CompanyMapGraphPlace, type CompanyMapGraphView } from '@nexgile/platform-client'

/** `within`: the group in which the box stands there. The places in two groups have nothing to do with each other. */
export interface KeptPlace extends CompanyMapGraphPlace { view: CompanyMapGraphView; within: string }

/**
 * The boxes that the person can have in this view, each with the group in which it stands: their entries, and the groups that these make. The objects of a thing can stand beside it, so
 * they count too.
 */
export function boxesOf(entries: readonly GraphEntry[], view: CompanyMapGraphView): ReadonlyMap<string, string> {
  const boxes = new Map<string, string>()
  for (const isApart of [false, true]) {
    for (const box of graphOf(entries, { kinds: GRAPH_KINDS, isApart }).boxes) {
      const within = view === 'none' ? '' : groupOf(box, view)
      boxes.set(box.key, within)
      if (view !== 'none') boxes.set(groupKey(within), '')
    }
  }
  return boxes
}
/** What they may put somewhere, as it is kept. The rest is left out. */
export function toKeep(entries: readonly GraphEntry[], view: CompanyMapGraphView, places: readonly CompanyMapGraphPlace[]): Array<Omit<KeptPlace, 'view'>> {
  const boxes = boxesOf(entries, view)
  return places.flatMap(({ key, x, y }) => { const within = boxes.get(key); return within === undefined ? [] : [{ within, key, x, y }] })
}

export function placesFor(entries: readonly GraphEntry[], kept: readonly KeptPlace[]): Record<CompanyMapGraphView, CompanyMapGraphPlace[]> {
  const byView = Map.groupBy(kept, ({ view }) => view)
  return Object.fromEntries(COMPANY_MAP_GRAPH_VIEWS.map((view) => {
    const own = byView.get(view)
    if (!own) return [view, []]
    const boxes = boxesOf(entries, view)
    return [view, own.flatMap(({ within, key, x, y }) => (boxes.get(key) === within ? [{ key, x, y }] : []))]
  })) as Record<CompanyMapGraphView, CompanyMapGraphPlace[]>
}
