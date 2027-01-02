/**
 * The tabs of the company map, in their order. Whoever builds one adds a row: its page is loaded when it is opened, and gets the rest of the address.
 * The first one opens with the link **Map**.
 */
import { lazy, type ComponentType, type LazyExoticComponent } from 'react'
import type { GuideId } from '../guides/guides'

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
  /** It says how many entries there are (`facts.ts`): on a phone they have a line of their own, which is there before they are, and in an empty map. */
  saysFacts?: true
  /** It is no tab of its own: it is opened from this one, which stays marked. */
  under?: string
}

const late = (load: () => Promise<{ default: ComponentType<MapTabProps> }>): Pick<MapTab, 'page' | 'load'> => ({ page: lazy(load), load })

/** Each with its guide, which stands under Help while the tab is open. */
export const MAP_TABS: ReadonlyArray<MapTab & { guide: GuideId }> = [
  { id: 'graph', label: 'companyMap.tabs.graph', guide: 'company-map-graph', ...late(() => import('./graph/GraphPage')), hasButton: true, saysFacts: true },
  { id: 'entries', label: 'companyMap.tabs.entries', guide: 'company-map-entries', ...late(() => import('./EntriesPage')), saysFacts: true },
  { id: 'watched', label: 'companyMap.watched.page', guide: 'company-map-watched', ...late(() => import('./watched/WatchedPage')), under: 'entries' },
  { id: 'sources', label: 'companyMap.tabs.sources', guide: 'company-map-sources', ...late(() => import('./sources/SourcesPage')), hasButton: true, saysFacts: true },
  { id: 'notes', label: 'companyMap.notes.title', guide: 'company-map-notes', ...late(() => import('./notes/NotesPage')), under: 'sources' },
  { id: 'ask', label: 'companyMap.tabs.ask', guide: 'company-map-ask', ...late(() => import('./ask/AskPage')) },
  { id: 'drafts', label: 'companyMap.tabs.drafts', guide: 'company-map-drafts', ...late(() => import('./drafts/DraftsPage')), hasButton: true, saysFacts: true },
  { id: 'versions', label: 'companyMap.tabs.versions', guide: 'company-map-versions', ...late(() => import('./versions/VersionsPage')), saysFacts: true },
  { id: 'quality', label: 'companyMap.tabs.quality', guide: 'company-map-quality', ...late(() => import('./quality/QualityPage')), hasButton: true, saysFacts: true },
]

/**
 * What the page at this address needs next, so that it comes beside the map's page and not one after the other: the code of its tab, and the routes. Those of the tab Entries
 * come with its first questions (`entries-ahead.ts`), and they are a few of them.
 * An error is of no interest here: whoever needs it loads it again and says so.
 */
export function loadAhead(pathname: string): Promise<unknown> {
  const tab = /^\/o\/[^/]+\/map\/([^/]+)/.exec(pathname)?.[1]
  return Promise.allSettled([MAP_TABS.find(({ id }) => id === tab)?.load?.(), tab === 'entries' ? null : import('@nexgile/platform-client/company-map-routes')])
}
