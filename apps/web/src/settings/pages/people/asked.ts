/** What the list of the members shows (SEE-5, docs/agents/members.md): the search, the filters and the order stand in the address of the page; the columns, a browser remembers. */
import {
  PEOPLE_COLUMNS, PEOPLE_COLUMNS_ALWAYS, PEOPLE_GROUPS, PEOPLE_NUMBER_COLUMNS, PEOPLE_USUAL_COLUMNS, peopleFilters, peopleWhere, type PeopleColumn, type PeopleFilter, type PeopleGroup, type PeopleRequest,
} from '@nexgile/platform-client'
import { MEMBERS_SEARCH_MAX } from '../members-model'

export type PeopleSort = 'name' | PeopleColumn
export interface Asked {
  q: string
  /** One of the numbers above the list. */
  group: PeopleGroup | null
  filters: readonly PeopleFilter[]
  sort: PeopleSort
  down: boolean
}
export const USUAL: Asked = { q: '', group: null, filters: [], sort: 'name', down: false }
/** What is open below the list, or in its place. */
export const PERSON = 'person'
const NAMES = ['q', 'group', 'where', 'sort', 'down'] as const
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

/** What cannot be read is as if it were not there. */
export function askedOf(search: string): Asked {
  const params = new URLSearchParams(search)
  const sort = params.get('sort')
  return {
    q: (params.get('q') ?? '').slice(0, MEMBERS_SEARCH_MAX),
    group: PEOPLE_GROUPS.find((one) => one === params.get('group')) ?? null,
    filters: peopleFilters(params.get('where') ?? undefined).filters,
    sort: PEOPLE_COLUMNS.find((one) => one === sort) ?? 'name',
    down: params.get('down') === 'true',
  }
}
/** Which person has the whole page. */
export function personOf(search: string): string | null {
  const id = new URLSearchParams(search).get(PERSON)?.toLowerCase()
  return id && UUID.test(id) ? id : null
}
/** The query of the address with another choice; whatever else stands there stays. What is usual is left out, so that a link stays short. */
export function searchWith(search: string, { q, group, filters, sort, down }: Asked): string {
  const params = new URLSearchParams(search)
  const next: Record<(typeof NAMES)[number], string | undefined> = { q: q.trim() || undefined, group: group ?? undefined, where: peopleWhere(filters), sort: sort === 'name' ? undefined : sort, down: down ? 'true' : undefined }
  for (const name of NAMES) {
    if (next[name] === undefined) params.delete(name)
    else params.set(name, next[name])
  }
  return params.size > 0 ? `?${params}` : ''
}
export function searchOfPerson(search: string, id: string | null): string {
  const params = new URLSearchParams(search)
  if (id === null) params.delete(PERSON)
  else params.set(PERSON, id)
  return params.size > 0 ? `?${params}` : ''
}

/** For the route, without the page and the columns. */
export const requestOf = ({ q, group, filters, sort, down }: Asked): PeopleRequest => {
  const where = peopleWhere(filters)
  return { ...(q.trim() && { q: q.trim() }), ...(group && { group }), ...(where && { where }), ...(sort !== 'name' && { sort }), ...(down && { down: 'true' }) } as PeopleRequest
}
export const isFiltered = ({ q, group, filters }: Asked): boolean => q.trim() !== '' || group !== null || filters.length > 0

/** One filter for each column. `rule` null takes the one of the column away. */
export const withFilter = (asked: Asked, column: PeopleColumn, rule: string | null): Asked => {
  const others = asked.filters.filter((one) => one.column !== column)
  return { ...asked, filters: rule === null ? others : [...others, { column, rule }] }
}
export const ruleOf = ({ filters }: Asked, column: PeopleColumn): string => filters.find((one) => one.column === column)?.rule ?? ''

const FROM_THE_MOST: readonly PeopleSort[] = [...PEOPLE_NUMBER_COLUMNS, 'signed_in', 'active', 'since']
/** Numbers and days begin with the most and the newest, words with A. */
export const sortBy = (asked: Asked, sort: PeopleSort): Asked => ({ ...asked, sort, down: FROM_THE_MOST.includes(sort) })
/** Of a head that is pressed: once more turns the order. */
export const pressHead = (asked: Asked, sort: PeopleSort): Asked => (asked.sort === sort ? { ...asked, down: !asked.down } : sortBy(asked, sort))

/** The columns that there are: without those about single people where the organisation shows them to nobody, and no runs that no Runtime tells. */
export const columnsThere = ({ shown, hasRuns }: { shown: boolean; hasRuns: boolean }): readonly PeopleColumn[] =>
  PEOPLE_COLUMNS.filter((column) => (shown || PEOPLE_COLUMNS_ALWAYS.includes(column)) && (column !== 'runs' || hasRuns))

const MEMORY = 'nexgile.settings.memberColumns'
const columnsOf = (text: string | null): readonly PeopleColumn[] | null => {
  const names = (text ?? '').split(',')
  const found = PEOPLE_COLUMNS.filter((column) => names.includes(column))
  return found.length > 0 ? found : null
}
/** A browser that keeps nothing shows the usual columns. */
export function keptColumns(): readonly PeopleColumn[] {
  try {
    return columnsOf(window.localStorage.getItem(MEMORY)) ?? PEOPLE_USUAL_COLUMNS
  } catch {
    return PEOPLE_USUAL_COLUMNS
  }
}
/** Null: the usual ones. */
export function keepColumns(columns: readonly PeopleColumn[] | null): void {
  try {
    if (columns) window.localStorage.setItem(MEMORY, columns.join())
    else window.localStorage.removeItem(MEMORY)
  } catch {
    // then they hold until the page is left
  }
}
