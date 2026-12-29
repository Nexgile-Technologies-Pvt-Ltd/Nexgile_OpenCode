/** From a number of the page Cost to the runs that it counts: the filter of the page Runs for a line (docs/agents/usage.md). */
import type { AreaOfMe } from '../pages/index.ts'
import { addressOf, ANY_MODEL, type Filter, NO_CENTRE } from '../runs/filter.ts'
import { areaPath } from '../state/address.ts'
import type { By, Line } from './report.ts'

/** The first and the last day of `2026-12`. */
export function daysOfMonth(month: string): { from: string; to: string } {
  const [year, number] = month.split('-').map(Number) as [number, number]
  return { from: `${month}-01`, to: `${month}-${new Date(Date.UTC(year, number, 0)).getUTCDate()}` }
}

/** What the runs of a line have in common. Null for what no filter of the runs can ask for: people who are not named, or calls without an agent. */
export function filterOfLine(by: By, { payer, package: pkg, workflow, agent, model, costCentres: [centre] }: Line): Filter | null {
  // each run in the sums has asked a model, and others stand in the list too
  const asked = { model: ANY_MODEL }
  switch (by) {
    case 'package': return pkg ? { ...asked, package: pkg } : null
    case 'workflow': return pkg && workflow ? { ...asked, package: pkg, workflow: workflow.id } : null
    case 'agent': return pkg && agent?.id ? { package: pkg, agent: agent.id } : null
    case 'model': return model?.model ? { model: `${model.connection}/${model.model}` } : null
    case 'person': return payer?.kind === 'person' || payer?.kind === 'key' ? { ...asked, who: `${payer.kind === 'person' ? 'person' : 'api'}:${payer.id}` } : null
    case 'cost_centre': return { ...asked, costCentre: centre?.id || NO_CENTRE }
  }
}

/** The page of these runs, in an area that has it. */
export function runsPath(area: Pick<AreaOfMe, 'id' | 'features'>, days: { from: string; to: string }, filter: Filter | null = { model: ANY_MODEL }): string | null {
  return filter !== null && area.features?.includes('runs') ? `${areaPath(area.id, 'runs')}${addressOf({ ...filter, ...days })}` : null
}
