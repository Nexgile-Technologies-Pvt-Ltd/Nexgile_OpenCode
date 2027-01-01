/**
 * What the page of all agents shows, as it stands in its address (LIB-1, BLD-3). Without React.
 *
 *   ?search=invoice&starts=chat&starts=schedule&can=files&version=older&note=SAP+module%3AFI&changed=2026-06-01..&sort=used&columns=version&columns=cost
 *
 * A filter that stands there several times leaves the agents with one of its values. In a `Filters` it is one word, or the list of its words from
 * A to Z, so the same filters are always the same address. The addresses of the page before it go on working: `?stage=works` says the same as
 * `?state=works`.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { manyOf, noteFilterOf, registryKeyOf, STUDIO_REGISTRY_LIMITS as L, STUDIO_VALUES_LIMITS as V, StudioRegistryFilters, type StudioRegistryColumn, type StudioRegistryItem } from '@nexgile/platform-client'
import { studioAgentsPath } from '../../paths'

export type Filters = StudioRegistryFilters
export const EVERYTHING: Filters = { search: '', sort: 'name' }
export type FilterName = Exclude<keyof Filters, 'search' | 'sort' | 'columns'>
/** In this order they stand above the list. */
export const FILTER_NAMES = [
  'does', 'starts', 'can', 'answer', 'version', 'used', 'cost', 'made', 'changed', 'language', 'state', 'owner', 'folder', 'tag', 'model', 'tool', 'kind', 'runtime', 'project', 'note', 'incomplete', 'unused',
] as const satisfies readonly FilterName[]
/** Those that hold one thing, and no list of words. */
const ONE: ReadonlySet<string> = new Set(['cost', 'made', 'changed', 'incomplete', 'unused'] satisfies FilterName[])

const inOrder = (words: Iterable<string>): string | string[] | undefined => {
  const all = [...new Set(words)].toSorted().slice(0, L.values)
  return all.length > 1 ? all : all[0]
}

/** What is no such word in the address is left out, and the rest holds. */
export function filtersOf(query: string): Filters {
  const params = new URLSearchParams(query)
  if (!params.has('state') && params.has('stage')) params.set('state', params.get('stage')!)
  const { search: _search, sort, columns, ...rest } = StudioRegistryFilters.shape
  const found: Array<[string, unknown]> = [['search', startOf(params.get('search') ?? '', 200)]]
  const order = sort.safeParse(params.get('sort') ?? undefined)
  if (order.success) found.push(['sort', order.data])
  const seen = new Set(params.getAll('columns').filter((column) => columns.safeParse(column).success))
  if (seen.size > 0) found.push(['columns', [...seen].slice(0, V.columns)])
  for (const [name, field] of Object.entries(rest)) {
    const words = params.getAll(name).filter((word) => field.safeParse(word).success)
    const value = ONE.has(name) ? words[0] : inOrder(words)
    if (value !== undefined) found.push([name, value])
  }
  return { ...EVERYTHING, ...(Object.fromEntries(found) as Partial<Filters>) }
}

/** `change`: undefined or an empty list takes a filter away. */
export const withFilters = (filters: Filters, change: Partial<Record<keyof Filters, string | readonly string[] | undefined>>): Filters => {
  const next = Object.entries({ ...filters, ...change }).flatMap(([name, value]) => {
    const is = name === 'columns' || typeof value === 'string' || value === undefined ? value : inOrder(value)
    return is === undefined || is.length === 0 && name !== 'search' ? [] : [[name, is]]
  })
  return { ...EVERYTHING, ...(Object.fromEntries(next) as Partial<Filters>) }
}

/** The words of one filter. */
export const wordsOf = (filters: Filters, name: FilterName): readonly string[] => manyOf<string>(filters[name] as string | string[] | undefined)
/** With `word`, or without it when it was there. */
export function flipped(filters: Filters, name: FilterName, word: string): Filters {
  const now = wordsOf(filters, name)
  return withFilters(filters, { [name]: now.includes(word) ? now.filter((one) => one !== word) : [...now, word] })
}

export function filtersPath(orgSlug: string, { search, sort, columns, ...filters }: Filters): string {
  const query = new URLSearchParams()
  if (search.trim() !== '') query.set('search', search.trim())
  for (const name of FILTER_NAMES) {
    const words = manyOf<string>(filters[name] as string | string[] | undefined)
    for (const word of ONE.has(name) ? words : words.toSorted()) query.append(name, word)
  }
  if (sort !== EVERYTHING.sort) query.set('sort', sort)
  for (const column of manyOf<string>(columns)) query.append('columns', column)
  const said = query.toString()
  return `${studioAgentsPath(orgSlug)}${said && `?${said}`}`
}

/** Whether something is left out. The order and the columns leave nothing out. */
export const isFiltered = ({ search, ...filters }: Filters): boolean => search.trim() !== '' || FILTER_NAMES.some((name) => filters[name] !== undefined)
export const isSameFilters = (a: Filters, b: Filters): boolean => filtersPath('', a) === filtersPath('', b)
/** Without what leaves nothing out. */
export const onlyFilters = ({ columns: _columns, ...filters }: Filters): Filters => ({ ...filters, sort: EVERYTHING.sort })
/** Null: the columns that every list has. */
export const columnsOf = ({ columns }: Filters): readonly StudioRegistryColumn[] | null => (columns === undefined ? null : manyOf<StudioRegistryColumn>(columns))

// ── what stands above the list ───────────────────────────────────────────────

/** One thing by which the list is taken apart: a filter, or one of the notes, each of which is a filter of its own. */
export type ChipKey = Exclude<FilterName, 'note'> | `note:${string}`
/** A note by the id of its field or by its name, however somebody wrote it. */
export const noteKey = (note: string): `note:${string}` => `note:${registryKeyOf(note)}`

/** The filters that are there, in the order in which they stand above the list. `more`: one that is about to be chosen. */
export function chipsOf(filters: Filters, more: ChipKey | null = null): ChipKey[] {
  const notes = [...new Set([...wordsOf(filters, 'note').map((filter) => noteKey(noteFilterOf(filter).note)), ...(more?.startsWith('note:') ? [more as `note:${string}`] : [])])].toSorted()
  return FILTER_NAMES.flatMap((name): ChipKey[] => (name === 'note' ? notes : filters[name] !== undefined || more === name ? [name] : []))
}
/** What the list asks of one note. */
export const asksOf = (filters: Filters, chip: ChipKey): string[] => wordsOf(filters, 'note').filter((filter) => noteKey(noteFilterOf(filter).note) === chip)
export function withoutChip(filters: Filters, chip: ChipKey): Filters {
  if (!chip.startsWith('note:')) return withFilters(filters, { [chip]: undefined })
  const gone = asksOf(filters, chip)
  return withFilters(filters, { note: wordsOf(filters, 'note').filter((filter) => !gone.includes(filter)) })
}

export const keyOfItem = (item: StudioRegistryItem): string => (item.kind === 'own' ? `${item.agent.project.id}/${item.agent.id}` : `outside/${item.outside.id}`)
