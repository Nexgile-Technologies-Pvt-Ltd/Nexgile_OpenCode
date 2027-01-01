/**
 * The tabs of the company map, in their order. Whoever builds one adds a row: its page is loaded when it is opened, and gets the rest of the address.
 * The first one opens with the link **Map**.
 */
import { lazy, type ComponentType, type LazyExoticComponent } from 'react'

export interface MapTabProps {
  /** What stands in the address after the name of the tab, without the first `/`. */
  rest: string
}
export interface MapTab {
  id: string
  /** The key of its name. */
  label: string
  page: LazyExoticComponent<ComponentType<MapTabProps>> | ComponentType<MapTabProps>
}

export const MAP_TABS: readonly MapTab[] = [
  { id: 'graph', label: 'companyMap.tabs.graph', page: lazy(() => import('./graph/GraphPage')) },
  { id: 'entries', label: 'companyMap.tabs.entries', page: lazy(() => import('./EntriesPage')) },
  { id: 'ask', label: 'companyMap.tabs.ask', page: lazy(() => import('./ask/AskPage')) },
]
