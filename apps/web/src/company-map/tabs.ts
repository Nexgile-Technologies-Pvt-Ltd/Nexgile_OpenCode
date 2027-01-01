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
  /** It has a button of its own beside the map's name (`InHead`), in the place of the one for a new entry. */
  hasButton?: true
  /** It is no tab of its own: it is opened from this one, which stays marked. */
  under?: string
}

export const MAP_TABS: readonly MapTab[] = [
  { id: 'graph', label: 'companyMap.tabs.graph', page: lazy(() => import('./graph/GraphPage')), hasButton: true },
  { id: 'entries', label: 'companyMap.tabs.entries', page: lazy(() => import('./EntriesPage')) },
  { id: 'sources', label: 'companyMap.tabs.sources', page: lazy(() => import('./sources/SourcesPage')), hasButton: true },
  { id: 'notes', label: 'companyMap.notes.title', page: lazy(() => import('./notes/NotesPage')), under: 'sources' },
  { id: 'ask', label: 'companyMap.tabs.ask', page: lazy(() => import('./ask/AskPage')) },
  { id: 'drafts', label: 'companyMap.tabs.drafts', page: lazy(() => import('./drafts/DraftsPage')), hasButton: true },
  { id: 'versions', label: 'companyMap.tabs.versions', page: lazy(() => import('./versions/VersionsPage')) },
  { id: 'quality', label: 'companyMap.tabs.quality', page: lazy(() => import('./quality/QualityPage')), hasButton: true },
]
