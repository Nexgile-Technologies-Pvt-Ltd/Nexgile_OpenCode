/**
 * The open runs of a release that nobody trusts any more. They stop before their next step, and an operator decides: take the stop away and
 * they go on, or end them. One stop holds all of them, so there is one decision and not one for each run.
 */
import type { Clock } from '../contracts/index.ts'
import { liftStopIn, nameOf, setStopIn, type StoppedBy } from '../stops/index.ts'
import { addNotices, type AreaTx, listOpenStops, listPeopleFor, type ReleaseRow } from '../store/index.ts'

/** No person did it: the keys of the settings are different. */
const SETTINGS: StoppedBy = { kind: 'server', name: 'settings' }
const LONGEST_REASON = 2_000

export async function holdRuns(tx: AreaTx, clock: Pick<Clock, 'now'>, { id, package: name, version }: ReleaseRow, why: string): Promise<void> {
  const result = await setStopIn(tx, clock, { covers: 'release', id, form: 'pause', reason: `Nobody trusts ${name} ${version} any more. ${why}`.slice(0, LONGEST_REASON) }, SETTINGS)
  if (result.kind === 'refused') throw new Error(result.message)
  const operators = await listPeopleFor(tx, { roles: ['operator'], people: [] })
  await addNotices(tx, { about: 'stop', id: result.stop.stopId }, 'asked', operators.map((person) => person.id), clock.now())
}

/** It is trusted again. A stop that a person has set stays. */
export async function letRunsGoOn(tx: AreaTx, clock: Pick<Clock, 'now'>, releaseId: string, why: string): Promise<void> {
  for (const { id, covers, target, setBy } of await listOpenStops(tx)) {
    if (covers === 'release' && target === releaseId && setBy === nameOf(SETTINGS)) await liftStopIn(tx, clock, id, why, SETTINGS)
  }
}
