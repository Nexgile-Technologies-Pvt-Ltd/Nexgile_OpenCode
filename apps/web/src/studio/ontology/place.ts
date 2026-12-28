/** What the review of the map shows (ONT-6), as it stands in the address: the filters of the list, and the entry or the page that is open. */
import { STUDIO_MAP_KINDS, STUDIO_MAP_RISKS, STUDIO_MAP_STATES, type StudioMapKey, type StudioMapKind, type StudioMapQuery, type StudioMapRisk, type StudioMapState } from '@nexgile/platform-client'

export type MapState = 'open' | 'all' | StudioMapState
export const MAP_STATES: readonly MapState[] = ['open', ...STUDIO_MAP_STATES, 'all']

export interface MapFilters {
  state: MapState
  kind: StudioMapKind | null
  risk: StudioMapRisk | null
  owner: string | null
  source: string | null
  search: string
}
export const NO_FILTERS: MapFilters = { state: 'open', kind: null, risk: null, owner: null, source: null, search: '' }

/** Beside an entry: several entries that are approved together, a file with drafts or with results of checks, a service that is taken in, and who decided about how many. */
export const MAP_PAGES = ['together', 'drafts', 'service', 'people'] as const
export type MapPage = (typeof MAP_PAGES)[number]

export interface MapPlace {
  filters: MapFilters
  entry: StudioMapKey | null
  page: MapPage | null
}

export const keyText = ({ kind, id }: StudioMapKey): string => `${kind}/${id}`
export const sameKey = (one: StudioMapKey | null, other: StudioMapKey | null): boolean => one?.kind === other?.kind && one?.id === other?.id

/** Where the words stay that somebody wrote about an entry and did not send (`../unsent.ts`). */
export const unsentAbout = (projectId: string, key: StudioMapKey): string => `map.${projectId}.${keyText(key)}`

function keyOf(text: string | null): StudioMapKey | null {
  const [, kind, id] = /^([a-z]+)\/(.{1,64})$/.exec(text ?? '') ?? []
  return kind && id && among(kind, STUDIO_MAP_KINDS) ? { kind, id } : null
}
const among = <T extends string>(value: string | null, all: readonly T[]): value is T => (all as readonly (string | null)[]).includes(value)

/** An address that somebody typed or that is old: what it cannot say is left out. */
export function placeOf(search: string): MapPlace {
  const query = new URLSearchParams(search)
  const [state, kind, risk, page] = [query.get('state'), query.get('kind'), query.get('risk'), query.get('page')]
  const entry = keyOf(query.get('entry'))
  return {
    filters: {
      state: among(state, MAP_STATES) ? state : 'open',
      kind: among(kind, STUDIO_MAP_KINDS) ? kind : null,
      risk: among(risk, STUDIO_MAP_RISKS) ? risk : null,
      owner: query.get('owner')?.slice(0, 300) || null,
      source: query.get('source')?.slice(0, 1_100) || null,
      search: query.get('search')?.slice(0, 200) ?? '',
    },
    entry,
    page: entry === null && among(page, MAP_PAGES) ? page : null,
  }
}

/** The query of the address, for `studioProjectPath`. */
export function queryOf({ filters, entry, page }: MapPlace): Record<string, string | null> {
  return { ...filters, state: filters.state === 'open' ? null : filters.state, search: filters.search.trim() || null, entry: entry && keyText(entry), page: entry ? null : page }
}

/** The filters as the service takes them. */
export function askFor({ state, kind, risk, owner, source, search }: MapFilters): StudioMapQuery {
  return { state, ...(kind && { kind }), ...(risk && { risk }), ...(owner && { owner }), ...(source && { source }), ...(search.trim() && { search: search.trim() }) }
}
export const filterCount = ({ kind, risk, owner, source }: MapFilters): number => [kind, risk, owner, source].filter((one) => one !== null).length
