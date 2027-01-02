/**
 * The open runs of a release that nobody trusts any more. They stop before their next step, and an operator decides: take the stop away and
 * they go on, or end them. One stop holds all of them, so there is one decision and not one for each run.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import type { Clock } from '../contracts/index.ts'
import { liftStopIn, nameOf, setStopIn, type StoppedBy } from '../stops/index.ts'
import { addNotices, type AreaTx, listEndedStopsOfRelease, listOpenStops, listPeopleFor, lockStops, releaseRevokedAt, type ReleaseRow } from '../store/index.ts'

/** No person did it: the keys of the settings are different. */
const SETTINGS: StoppedBy = { kind: 'server', name: 'settings' }
const LONGEST_REASON = 2_000

export async function holdRuns(tx: AreaTx, clock: Pick<Clock, 'now'>, { id, package: name, version }: ReleaseRow, why: string): Promise<void> {
  const result = await setStopIn(tx, clock, { covers: 'release', id, form: 'pause', reason: startOf(`Nobody trusts ${name} ${version} any more. ${why}`, LONGEST_REASON) }, SETTINGS)
  if (result.kind === 'refused') throw new Error(result.message)
  const operators = await listPeopleFor(tx, { roles: ['operator'], people: [] })
  await addNotices(tx, { about: 'stop', id: result.stop.stopId }, 'asked', operators.map((person) => person.id), clock.now())
}

/**
 * A run that was over is about to go on. When nobody trusts its release any more, it stops like those that were open then, unless an operator
 * has let the runs of this release go on since. A stop that ended by itself, because no run was open any more, is no such decision.
 */
export async function holdRunThatGoesOn(tx: AreaTx, clock: Pick<Clock, 'now'>, release: ReleaseRow): Promise<void> {
  if (release.state !== 'revoked') return
  // No stop of it ends by itself from here on until the run is open again
  await lockStops(tx)
  if ((await listOpenStops(tx)).some(({ covers, target }) => covers === 'release' && target === release.id)) return
  const since = await releaseRevokedAt(tx, release.id)
  const [last] = since === null ? [] : await listEndedStopsOfRelease(tx, release.id, since)
  if (last && last.endedBy !== 'system') return
  await holdRuns(tx, clock, release, release.stateReason ?? '')
}

/** It is trusted again. A stop that a person has set stays. */
export async function letRunsGoOn(tx: AreaTx, clock: Pick<Clock, 'now'>, releaseId: string, why: string): Promise<void> {
  for (const { id, covers, target, setBy } of await listOpenStops(tx)) {
    if (covers === 'release' && target === releaseId && setBy === nameOf(SETTINGS)) await liftStopIn(tx, clock, id, why, SETTINGS)
  }
}
