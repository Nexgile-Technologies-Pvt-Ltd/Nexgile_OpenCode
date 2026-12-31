/** Where the secrets of an area are: `areas/finance/secrets` for all of them, and `areas/finance/secrets/shop-key` for one, below the list where the window has room for both. */
import { areaPath } from '../state/address.ts'

export const FILTERS = ['soon', 'unused', 'old'] as const
export type Filter = (typeof FILTERS)[number]

export interface Asked {
  /** What somebody looks for. */
  find: string
  only: Filter | null
  /** The last one of the page before. */
  after: string
}
export const ALL: Asked = { find: '', only: null, after: '' }

export function askedOf(query: URLSearchParams): Asked {
  return { find: query.get('find')?.trim() ?? '', only: FILTERS.find((one) => one === query.get('only')) ?? null, after: query.get('after') ?? '' }
}

/** `name`: the one that is open. What was looked for stays while somebody goes from one to the next. */
export function secretsPath(area: string, name: string | null = null, { find, only, after }: Asked = ALL): string {
  const query = new URLSearchParams(Object.entries({ find, only: only ?? '', after }).filter(([, value]) => value !== ''))
  return areaPath(area, 'secrets', ...(name === null ? [] : [name])) + (query.size > 0 ? `?${query}` : '')
}
