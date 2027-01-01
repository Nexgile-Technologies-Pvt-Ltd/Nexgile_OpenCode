/** What the review of the map shows (ONT-6), as it stands in the address: the filters of the list, and the entry or the page that is open. */
import { startOfMaybe } from '@nexgile/agent-spec/cut'
import { STUDIO_MAP_KINDS, STUDIO_MAP_RISKS, STUDIO_MAP_STATES, STUDIO_TOOL_TEXTS_SHOWN, type StudioMapQuery, type StudioMapRisk, type StudioMapState, type StudioToolTextsSource } from '@nexgile/platform-client'
import type { MapKey, MapKind } from './map-entry'

export type MapState = 'open' | 'all' | StudioMapState
export const MAP_STATES: readonly MapState[] = ['open', ...STUDIO_MAP_STATES, 'all']

export interface MapFilters {
  state: MapState
  kind: MapKind | null
  risk: StudioMapRisk | null
  owner: string | null
  source: string | null
  search: string
}
export const NO_FILTERS: MapFilters = { state: 'open', kind: null, risk: null, owner: null, source: null, search: '' }

/** Beside an entry: several entries that are approved together, a file with drafts or with results of checks, a service or a database that is taken in, which tables an agent asks, a number that is written, and who decided about how many. */
export const MAP_PAGES = ['together', 'drafts', 'service', 'database', 'number', 'asking', 'people', 'texts'] as const
export type MapPage = (typeof MAP_PAGES)[number]

/** What the step shows: every entry by its risk, the tables and numbers that agents may be asked about (DAT-4), or what agents speak about (GRD-5). */
export const MAP_VIEWS = ['all', 'questions', 'content'] as const
export type MapViewName = (typeof MAP_VIEWS)[number]

/** What the page of better texts shows (TOL-3): of which service, which of its calls, and the one that is open. */
export type TextsShown = (typeof STUDIO_TOOL_TEXTS_SHOWN)[number]
export interface TextsPlace {
  source: StudioToolTextsSource | null
  show: TextsShown | null
  /** `read/ord_st_get` */
  call: string | null
}

export interface MapPlace {
  filters: MapFilters
  /** Null: what fits the project. */
  view: MapViewName | null
  entry: MapKey | null
  page: MapPage | null
  /** The work that a Runtime does for the page of a database, so that a reload finds it again. */
  work: string | null
  /** Only on that page. */
  texts?: TextsPlace
}

export const keyText = ({ kind, id }: MapKey): string => `${kind}/${id}`
export const sameKey = (one: MapKey | null, other: MapKey | null): boolean => one?.kind === other?.kind && one?.id === other?.id

/** Where the words stay that somebody wrote about an entry of this map (`MapCalls.name`) and did not send (`../unsent.ts`). */
export const unsentAbout = (map: string, key: MapKey): string => `map.${map}.${keyText(key)}`

function keyOf(text: string | null): MapKey | null {
  const [, kind, id] = /^([a-z]+)\/(.+)$/.exec(text ?? '') ?? []
  // a variant has the name of its rule and its own: `refund.austria`
  return kind && id && among(kind, STUDIO_MAP_KINDS) && id.length <= (kind === 'variant' ? 129 : 64) ? { kind, id } : null
}
const among = <T extends string>(value: string | null, all: readonly T[]): value is T => (all as readonly (string | null)[]).includes(value)

/** An address that somebody typed or that is old: what it cannot say is left out. */
export function placeOf(search: string): MapPlace {
  const query = new URLSearchParams(search)
  const [state, kind, risk, page, view] = [query.get('state'), query.get('kind'), query.get('risk'), query.get('page'), query.get('view')]
  const entry = keyOf(query.get('entry'))
  return {
    filters: {
      state: among(state, MAP_STATES) ? state : 'open',
      kind: among(kind, STUDIO_MAP_KINDS) ? kind : null,
      risk: among(risk, STUDIO_MAP_RISKS) ? risk : null,
      owner: startOfMaybe(query.get('owner'), 300) || null,
      source: startOfMaybe(query.get('source'), 1_100) || null,
      search: startOfMaybe(query.get('search'), 200) ?? '',
    },
    view: among(view, MAP_VIEWS) ? view : null,
    entry,
    page: entry === null && among(page, MAP_PAGES) ? page : null,
    work: entry === null && page === 'database' && UUID.test(query.get('work') ?? '') ? query.get('work') : null,
    ...(entry === null && page === 'texts' && { texts: { source: sourceOf(query.get('of')), show: among(query.get('show'), STUDIO_TOOL_TEXTS_SHOWN) ? (query.get('show') as TextsShown) : null, call: callOf(query.get('call')) } }),
  }
}
/** As the list of the map names a source: `service shop-api.yaml`, `tool crm`. */
const sourceOf = (text: string | null): StudioToolTextsSource | null => {
  const [, kind, ref] = /^(service|tool) (.{1,1000})$/u.exec(text ?? '') ?? []
  return kind && ref ? { kind: kind as StudioToolTextsSource['kind'], ref } : null
}
const callOf = (text: string | null): string | null => (/^(?:read|action)\/[^/\s]{1,64}$/u.test(text ?? '') ? text : null)
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

/** The query of the address, for `studioProjectPath`. */
export function queryOf({ filters, view, entry, page, work, texts }: MapPlace): Record<string, string | null> {
  return { ...filters, state: filters.state === 'open' ? null : filters.state, search: filters.search.trim() || null, view, entry: entry && keyText(entry), page: entry ? null : page, work: entry === null && page === 'database' ? work : null,
    ...(entry === null && page === 'texts' && texts && { of: texts.source && `${texts.source.kind} ${texts.source.ref}`, show: texts.show, call: texts.call }) }
}

/** The filters as the service takes them. */
export function askFor({ state, kind, risk, owner, source, search }: MapFilters): StudioMapQuery {
  return { state, ...(among(kind, STUDIO_MAP_KINDS) && { kind }), ...(risk && { risk }), ...(owner && { owner }), ...(source && { source }), ...(search.trim() && { search: search.trim() }) }
}
export const filterCount = ({ kind, risk, owner, source }: MapFilters): number => [kind, risk, owner, source].filter((one) => one !== null).length
