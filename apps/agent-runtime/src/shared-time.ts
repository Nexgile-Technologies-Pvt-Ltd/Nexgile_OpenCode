/**
 * The time that all Runtimes of a database share (#1459, #1690). Every part that decides about a case has it. Only what others outside check has
 * the clock of the machine: signatures, tokens, and the certificates that this program looks at.
 */
import { ClocksFarApart, type ClocksSeen, SharedClock } from '@nexgile/agent-runtime/clock'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import { errorWords, type Log } from './log.ts'
import { SettingsError } from './settings.ts'

export interface SharedTime {
  clock: Clock
  /** Looks at the clocks of the machine and of the database again. The part of the gateway does so once a minute, because machines drift. */
  measure(): Promise<void>
  /** Does so at once when the clock of the machine has jumped: after a machine slept, its cases have waited long enough. */
  measureAfterJump(): Promise<void>
}

/**
 * `timeOf`: null when the clock of the machine is that of everybody already, as in a test that brings its own. Rejects when nobody can say what
 * time it is: with the wrong one, every open case could end.
 */
export async function createSharedTime(machine: Clock, timeOf: (() => Promise<Date>) | null, log: Log): Promise<SharedTime> {
  if (!timeOf) return { clock: machine, measure: async () => {}, measureAfterJump: async () => {} }
  const clock = new SharedClock({ clock: machine, timeOf, onChange: (seen) => tell(log, seen) })
  await clock.measure({ isStart: true }).catch((err: unknown) => {
    throw err instanceof ClocksFarApart ? new SettingsError([{ field: 'clock', message: sayFarApart(err.seen) }]) : err
  })
  const measure = () => clock.measure().catch((err: unknown) => log.warn('clock_not_compared', errorWords(err)))
  return { clock, measure, measureAfterJump: async () => (clock.hasJumped() ? await measure() : undefined) }
}

function tell(log: Log, { aheadMs, wrong, machine, database }: ClocksSeen): void {
  const seconds = Math.round(aheadMs / 1000)
  if (wrong !== null) log.error('clock_is_wrong', { of: wrong, seconds, machine: machine.toISOString(), database: database.toISOString(), hint: 'the Runtime goes on in the time that it had. Set the clock right before it starts again: with both so far apart it does not start' })
  else if (aheadMs === 0) log.warn('clock_is_right_again', { seconds })
  else log.warn('clock_differs_from_database', { seconds })
}

const sayFarApart = ({ machine, database }: Pick<ClocksSeen, 'machine' | 'database'>): string =>
  `it is ${machine.toISOString()} on this machine and ${database.toISOString()} in its database, and nobody can say here which one is right. With a wrong one, deadlines that are not over would end every open case. Set the wrong clock right, and start again. Nothing was changed`
