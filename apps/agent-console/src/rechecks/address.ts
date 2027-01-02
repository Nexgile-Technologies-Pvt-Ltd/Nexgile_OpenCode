/** The pages on which people look again at cases that are done already, and how their addresses say which runs are meant (docs/agents/rechecks.md). */
import { addressOf, type Filter, filterOf } from '../runs/filter.ts'
import { areaPath } from '../state/address.ts'

/** So many runs the Runtime takes by their ids. Whoever means more of them has a filter for it. */
const MOST_NAMED = 500

export interface Asked {
  /** The ids of ticked runs. Null: the filter says it. */
  runs: readonly string[] | null
  filter: Filter
}
export function askedOf(query: URLSearchParams): Asked {
  const runs = [...new Set((query.get('runs') ?? '').split(',').map((one) => one.trim()).filter((one) => one !== ''))].slice(0, MOST_NAMED)
  return { runs: runs.length === 0 ? null : runs, filter: filterOf(query) }
}

/** Where somebody begins one. */
export const beginPath = (area: string, { runs = null, filter = {} }: Partial<Asked>): string => areaPath(area, 'runs', 'recheck') + (runs ? `?${new URLSearchParams({ runs: runs.join() }).toString()}` : addressOf(filter))
