/**
 * The time that all Runtimes of a database share (#1459), for the parts that decide about something together: the gateway with its ledger, and
 * the calls of action workers. Everything else keeps the clock of its machine, because signatures and tokens need the true time.
 */
import { SharedClock } from '@nexgile/agent-runtime/clock'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import { errorWords, type Log } from './log.ts'

export interface SharedTime {
  clock: Clock
  /** That of the machine: the deadline of a stop is a time of it. */
  ownClock: Clock
  /** Looks how far the two are from each other. The part of the gateway does so once a minute, because machines drift. */
  measure(): Promise<void>
}

/** `timeOf`: null when the clock of the machine is that of everybody already, as in a test that brings its own. */
export async function createSharedTime(ownClock: Clock, timeOf: (() => Promise<Date>) | null, log: Log): Promise<SharedTime> {
  if (!timeOf) return { clock: ownClock, ownClock, measure: async () => {} }
  const shared = new SharedClock({ clock: ownClock, timeOf, onChange: (aheadMs) => log.warn(aheadMs === 0 ? 'clock_is_right_again' : 'clock_differs_from_database', { seconds: Math.round(aheadMs / 1000) }) })
  const measure = () => shared.measure().catch((err: unknown) => log.warn('clock_not_compared', errorWords(err)))
  await measure()
  return { clock: shared, ownClock, measure }
}
