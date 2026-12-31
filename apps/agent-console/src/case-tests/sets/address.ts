/** Which runs somebody wants tests of, as the address of the page says it: a filter of the list of the runs, ticked ones, or those of a round of judging (EVA-6). */
import { addressOf, type Filter, filterOf } from '../../runs/filter.ts'
import { areaPath } from '../../state/address.ts'

/** The Runtime takes no more of them (`MOST_IN_SET`). A test holds the two together. */
export const MOST_RUNS = 500
export const PLANS = ['lot', 'results', 'reasons', 'kinds', 'marked', 'corrected'] as const
export type Plan = (typeof PLANS)[number]

/** `reason`: one line of "Why marks were low". Without it all runs with a low mark. */
export interface OfRound { id: string; reason: string | null }
export interface Asked {
  /** The ids of ticked runs. Null: the filter says it, or a round. */
  runs: readonly string[] | null
  filter: Filter
  round: OfRound | null
}

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

export function askedOf(query: URLSearchParams): Asked {
  const runs = [...new Set((query.get('runs') ?? '').split(',').map((one) => one.trim()).filter((one) => one !== ''))].slice(0, MOST_RUNS)
  const round = query.get('round') ?? ''
  return { runs: runs.length === 0 ? null : runs, filter: filterOf(query), round: UUID.test(round) ? { id: round, reason: query.get('reason') } : null }
}

export function makePath(area: string, { runs, filter = {}, round }: Partial<Asked>): string {
  const words = round ? new URLSearchParams({ round: round.id, ...(round.reason !== null && { reason: round.reason }) }) : runs ? new URLSearchParams({ runs: runs.join() }) : null
  return areaPath(area, 'quality', 'make-tests') + (words ? `?${words.toString()}` : addressOf(filter))
}
export const setPath = (area: string, set: string, more: Readonly<Record<string, string>> = {}): string => `${areaPath(area, 'quality', 'test-sets', set)}${Object.keys(more).length === 0 ? '' : `?${new URLSearchParams(more).toString()}`}`
export const setsPath = (area: string): string => areaPath(area, 'quality', 'test-sets')
