/** What the page of the company map shows, as it stands in the address (CMP-4). Nothing of what somebody writes is ever in it. */
import { startOfMaybe } from '@nexgile/agent-spec/cut'
import { COMPANY_MAP_KINDS, type CompanyMapKind } from '@nexgile/platform-client'
import type { MapKey } from '../studio/ontology/map-entry'
import { filterCount, keyText, NO_FILTERS, placeOf as placeInProject, type MapFilters } from '../studio/ontology/place'

export interface CompanyFilters extends MapFilters {
  /** The part of the company, such as "Sales". `none`: entries without one. */
  area: string | null
  /** Only what the agent wrote in one piece of work (DRF-1), and of that only one group. */
  draft: string | null
  group: string | null
}
/** People come here to find something, so the list begins with everything. In Studio they come to decide. */
export const ALL: CompanyFilters = { ...NO_FILTERS, state: 'all', area: null, draft: null, group: null }

/** Beside the list: several entries that are approved together, or a new one that is written by hand. */
export const ENTRY_PAGES = ['together', 'new'] as const
export type EntryPage = (typeof ENTRY_PAGES)[number]

export interface EntriesPlace {
  filters: CompanyFilters
  entry: MapKey | null
  page: EntryPage | null
  /** Of a new entry. Null: the person chooses it first. */
  make: CompanyMapKind | null
  /** Of a new object: the table that it begins with, and its source (CMP-8). */
  begin?: BeginTable | undefined
}
export interface BeginTable { source: string; table: string }
const among = <T extends string>(value: string | null, all: readonly T[]): value is T => (all as readonly (string | null)[]).includes(value)
const AREA = 60
const GROUP = 200
const RUN = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
const NAME = 300

/** An address that somebody typed or that is old: what it cannot say is left out. */
export function placeOf(search: string): EntriesPlace {
  const query = new URLSearchParams(search)
  const { filters } = placeInProject(search)
  const [kind, page, make, state] = [query.get('kind'), query.get('page'), query.get('make'), query.get('state')]
  const [, kindOfEntry = null, id = ''] = /^([a-z]+)\/(.{1,64})$/u.exec(query.get('entry') ?? '') ?? []
  const entry = among(kindOfEntry, COMPANY_MAP_KINDS) ? { kind: kindOfEntry, id } : null
  const shown = entry === null && among(page, ENTRY_PAGES) ? page : null
  const [source, table] = [query.get('from') ?? '', query.get('table') ?? '']
  const draft = RUN.test(query.get('draft') ?? '') ? query.get('draft') : null
  const isBegun = shown === 'new' && make === 'object' && source !== '' && table !== '' && source.length <= NAME && table.length <= 2 * NAME
  return {
    filters: { ...filters, state: filters.state === state ? filters.state : 'all', kind: among(kind, COMPANY_MAP_KINDS) ? kind : null, area: startOfMaybe(query.get('area'), AREA) || null, draft, group: (draft !== null && startOfMaybe(query.get('group'), GROUP)) || null },
    entry,
    page: shown,
    make: shown === 'new' && among(make, COMPANY_MAP_KINDS) ? make : null,
    ...(isBegun && { begin: { source, table } }),
  }
}

/** The query of the address. Null takes a name out of it. */
export function queryOf({ filters: { state, search, ...filters }, entry, page, make, begin }: EntriesPlace): Record<string, string | null> {
  const shown = entry ? null : page
  const begun = shown === 'new' && make === 'object' ? begin : undefined
  return { ...filters, state: state === 'all' ? null : state, search: search.trim() || null, entry: entry && keyText(entry), page: shown, make: shown === 'new' ? make : null, from: begun?.source ?? null, table: begun?.table ?? null }
}

export const filtersChosen = (filters: CompanyFilters): number => filterCount(filters) + (filters.area === null ? 0 : 1)
