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
  /** Loads the code of `page`. */
  load?(): Promise<unknown>
  /** It has a button of its own beside the map's name (`InHead`), in the place of the one for a new entry. */
  hasButton?: true
  /** It is no tab of its own: it is opened from this one, which stays marked. */
  under?: string
}

const late = (load: () => Promise<{ default: ComponentType<MapTabProps> }>): Pick<MapTab, 'page' | 'load'> => ({ page: lazy(load), load })

export const MAP_TABS: readonly MapTab[] = [
  { id: 'graph', label: 'companyMap.tabs.graph', ...late(() => import('./graph/GraphPage')), hasButton: true },
  { id: 'entries', label: 'companyMap.tabs.entries', ...late(() => import('./EntriesPage')) },
  { id: 'watched', label: 'companyMap.watched.page', ...late(() => import('./watched/WatchedPage')), under: 'entries' },
  { id: 'sources', label: 'companyMap.tabs.sources', ...late(() => import('./sources/SourcesPage')), hasButton: true },
  { id: 'notes', label: 'companyMap.notes.title', ...late(() => import('./notes/NotesPage')), under: 'sources' },
  { id: 'ask', label: 'companyMap.tabs.ask', ...late(() => import('./ask/AskPage')) },
  { id: 'drafts', label: 'companyMap.tabs.drafts', ...late(() => import('./drafts/DraftsPage')), hasButton: true },
  { id: 'versions', label: 'companyMap.tabs.versions', ...late(() => import('./versions/VersionsPage')) },
  { id: 'quality', label: 'companyMap.tabs.quality', ...late(() => import('./quality/QualityPage')), hasButton: true },
]

/**
 * What the page at this address needs next, so that it comes beside the map's page and not one after the other: the code of its tab, and the routes.
 * An error is of no interest here: whoever needs it loads it again and says so.
 */
export function loadAhead(pathname: string): Promise<unknown> {
  const tab = /^\/o\/[^/]+\/map\/([^/]+)/.exec(pathname)?.[1]
  return Promise.allSettled([MAP_TABS.find(({ id }) => id === tab)?.load?.(), import('@nexgile/platform-client/company-map-routes')])
}
