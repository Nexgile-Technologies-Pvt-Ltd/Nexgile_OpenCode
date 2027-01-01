/** From a number of the page of the use to the runs that it counts: the filter of the page Runs for a line (docs/agents/usage.md). */
import type { AreaOfMe } from '../pages/index.ts'
import { addressOf, ANY_MODEL, type Filter, NO_CENTRE } from '../runs/filter.ts'
import { areaPath } from '../state/address.ts'
import type { Days, Key } from './report.ts'

const DAY_MS = 86_400_000
const dayAfter = (day: string, days: number): string => new Date(Date.parse(day) + days * DAY_MS).toISOString().slice(0, 10)
const lastOf = (month: string): string => {
  const [year, number] = month.split('-').map(Number) as [number, number]
  return new Date(Date.UTC(year, number, 0)).toISOString().slice(0, 10)
}

/** What the runs of a line have in common. Null for what no filter of the runs can ask for: people who are not named, or calls without an agent. */
function filterOf(about: Key): Filter | null {
  switch (about.by) {
    case 'package': return { package: about.package }
    case 'workflow': return { package: about.package, workflow: about.workflow }
    case 'agent': return about.agent === '' ? null : { package: about.package, agent: about.agent }
    case 'release': return { package: about.package, release: about.release }
    case 'model': return about.model === '' ? null : { model: `${about.connection}/${about.model}` }
    case 'person': return about.kind === 'person' || about.kind === 'key' ? { who: `${about.kind === 'person' ? 'person' : 'api'}:${about.id}` } : null
    case 'cost_centre': return { costCentre: about.costCentre || NO_CENTRE }
    // the filter finds the runs with any of several choices, and not only those that have all of them
    case 'choice': return about.choices.length === 1 ? { package: about.package, choice: `${about.choices[0]!.name}:${about.choices[0]!.key}` } : null
    case 'day': return { from: about.at, to: about.at }
    case 'week': return { from: about.at, to: dayAfter(about.at, 6) }
    case 'month': return { from: `${about.at}-01`, to: lastOf(about.at) }
  }
}

/** The page of these runs, in an area that has it. Each run in the numbers has asked a model, and others stand in the list too. */
export function runsPath(area: Pick<AreaOfMe, 'id' | 'features'>, days: Days, filter: Filter | null = { model: ANY_MODEL }): string | null {
  return filter !== null && area.features?.includes('runs') ? `${areaPath(area.id, 'runs')}${addressOf({ ...filter, ...days })}` : null
}

/** The runs of a line, or of one within a line: `lines` has both then. */
export function pathOfLine(area: Pick<AreaOfMe, 'id' | 'features'>, days: Days, lines: readonly Key[]): string | null {
  const filters = lines.map(filterOf)
  const known = filters.filter((filter) => filter !== null)
  // a run belongs to one package, and so does the filter: of an agent in a workflow of another package there is no list
  if (known.length < filters.length || new Set(known.flatMap((filter) => filter.package ?? [])).size > 1) return null
  const all: Filter = Object.assign({}, ...known)
  // a week or a month at the edge of the days is there only in part
  const from = [days.from, ...known.flatMap((filter) => filter.from ?? [])].toSorted().at(-1)!
  const to = [days.to, ...known.flatMap((filter) => filter.to ?? [])].toSorted()[0]!
  return runsPath(area, { from, to }, { ...(all.agent === undefined && { model: ANY_MODEL }), ...all })
}
