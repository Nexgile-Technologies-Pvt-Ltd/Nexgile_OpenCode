/** Which runs somebody wants to have judged, as the address of the page says it: a filter of the list of the runs, or ticked ones (EVA-4). */
import { type AreaOfMe, isHere } from '../../pages/index.ts'
import { addressOf, type Filter, filterOf } from '../../runs/filter.ts'
import { areaPath } from '../../state/address.ts'

/** The Runtime takes no more of them (`MOST_ROUND_RUNS`). A test holds the two together. */
export const MOST_RUNS = 500
/** So many ticked runs an address can carry on the way through every proxy. Whoever means more of them has a filter for it. */
export const MOST_TICKED = 100

export interface AgentAsked { package: string; agent: string }

export interface Asked {
  /** The ids of ticked runs. Null: the filter says it. */
  runs: readonly string[] | null
  filter: Filter
  /** Only what these agents did. Null: every agent. */
  agents: readonly AgentAsked[] | null
  /** The ids of the judges that are chosen at first, as in the round that somebody wants again. Null: those of the daily sample. */
  judges: readonly string[] | null
  most: number
}

const partsOf = (text: string | null): string[] => (text ?? '').split(',').map((one) => one.trim()).filter((one) => one !== '')

/** What the address of the page says. A number that nobody can choose is as if it were not there. */
export function askedOf(query: URLSearchParams): Asked {
  const runs = [...new Set(partsOf(query.get('runs')))]
  const agents = partsOf(query.get('agents')).flatMap((one) => {
    const [name, agent, ...more] = one.split('/')
    return name && agent && more.length === 0 ? [{ package: name, agent }] : []
  })
  const judges = [...new Set(partsOf(query.get('judges')))]
  const most = /^\d{1,3}$/.test(query.get('most') ?? '') ? Number(query.get('most')) : 0
  return { runs: runs.length === 0 ? null : runs.slice(0, MOST_RUNS), filter: filterOf(query), agents: agents.length === 0 ? null : agents, judges: judges.length === 0 ? null : judges, most: most >= 1 && most <= MOST_RUNS ? most : MOST_RUNS }
}

export function judgePath(area: string, { runs, filter, agents, judges, most }: Omit<Partial<Asked>, 'filter'> & { filter: Filter }): string {
  const more = { ...(agents && { agents: agents.map((one) => `${one.package}/${one.agent}`).join() }), ...(judges && { judges: judges.join() }), ...(most !== undefined && most !== MOST_RUNS && { most: String(most) }) }
  const words = runs ? `?${new URLSearchParams({ runs: runs.join(), ...more }).toString()}` : addressOf(filter, { more })
  return areaPath(area, 'quality', 'judge-runs') + words
}
/** Where somebody chooses runs: in the list with its filter. Without that part of the program, the page itself begins with all runs of the last days. */
export const choosePath = (area: AreaOfMe): string => (isHere({ feature: 'runs' }, area) ? areaPath(area.id, 'runs') : judgePath(area.id, { filter: filterOf(new URLSearchParams()) }))
export const roundPath = (area: string, round: string, more: Readonly<Record<string, string>> = {}): string => `${areaPath(area, 'quality', 'rounds', round)}${Object.keys(more).length === 0 ? '' : `?${new URLSearchParams(more).toString()}`}`
export const roundsPath = (area: string): string => areaPath(area, 'quality', 'rounds')
