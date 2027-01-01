/** Runs of schedules that call a web address by themselves (STP-6, #2174): no package has their workflow, so the schedule stands in its place. */
import { type AreaOfMe, isHere, maySee } from '../pages/index.ts'
import { areaPath } from '../state/address.ts'

export const isOfCall = ({ package: name }: { package: string }): boolean => name === 'call._'

/** The way to its schedule. `caseKey`: "Send the turnover of the day · k3f9a2xy 2027-01-12T05:30:00.000Z". Null: it is no such run, or the person has no page of schedules. */
export function scheduleOfRun(area: AreaOfMe, run: { package: string; caseKey: string }): string | null {
  const name = isOfCall(run) ? / · ([a-z0-9]{8}) \S+$/.exec(run.caseKey)?.[1] : undefined
  if (name === undefined || !isHere({ feature: 'schedules' }, area) || !maySee({ needs: 'schedules.list' }, area.roles)) return null
  return `${areaPath(area.id, 'starts', 'clock')}?open=call._${name}`
}
