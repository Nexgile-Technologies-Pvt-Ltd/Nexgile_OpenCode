/**
 * What the page of all agents shows, as it stands in its address (LIB-1). Without React.
 *
 *   ?search=invoice&folder=<id>&tag=pilot&owner=nobody&model=main&tool=read:get-invoice&state=draft&kind=outside&does=acts&runtime=<id>&project=<id>&unused=yes&sort=used
 *
 * The addresses of the page before it go on working: `?stage=works` says the same as `?state=works`.
 */
import { StudioRegistryFilters, type StudioRegistryItem } from '@nexgile/platform-client'
import { studioAgentsPath } from '../../paths'

export type Filters = StudioRegistryFilters
export const EVERYTHING: Filters = { search: '', sort: 'name' }
export type FilterName = Exclude<keyof Filters, 'search' | 'sort'>
export const FILTER_NAMES = ['folder', 'tag', 'owner', 'model', 'tool', 'state', 'kind', 'does', 'runtime', 'project', 'unused'] as const satisfies readonly FilterName[]

/** What is no such word in the address is left out, and the rest holds. */
export function filtersOf(query: string): Filters {
  const params = new URLSearchParams(query)
  if (!params.has('state') && params.has('stage')) params.set('state', params.get('stage')!)
  const found = Object.entries(StudioRegistryFilters.shape).flatMap(([name, field]) => {
    const value = params.get(name)
    if (value === null) return []
    const read = field.safeParse(name === 'search' ? value.slice(0, 200) : value)
    return read.success && read.data !== undefined ? [[name, read.data]] : []
  })
  return { ...EVERYTHING, ...(Object.fromEntries(found) as Partial<Filters>) }
}

/** `change`: undefined takes a filter away. */
export const withFilters = (filters: Filters, change: Partial<Record<keyof Filters, string | undefined>>): Filters => {
  const next = Object.entries({ ...filters, ...change }).filter(([, value]) => value !== undefined)
  return { ...EVERYTHING, ...(Object.fromEntries(next) as Partial<Filters>) }
}

export const filtersPath = (orgSlug: string, { search, sort, ...filters }: Filters): string =>
  studioAgentsPath(orgSlug, { search: search.trim(), ...Object.fromEntries(FILTER_NAMES.map((name) => [name, filters[name]])), sort: sort === EVERYTHING.sort ? null : sort })

/** Whether something is left out. The order leaves nothing out. */
export const isFiltered = ({ search, ...filters }: Filters): boolean => search.trim() !== '' || FILTER_NAMES.some((name) => filters[name] !== undefined)
export const isSameFilters = (a: Filters, b: Filters): boolean => filtersPath('', a) === filtersPath('', b)

export const keyOfItem = (item: StudioRegistryItem): string => (item.kind === 'own' ? `${item.agent.project.id}/${item.agent.id}` : `outside/${item.outside.id}`)
