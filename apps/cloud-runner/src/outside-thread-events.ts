/**
 * DOR-1 (#2306): threads from outside the app to the platform. server-core hands each change of one (`outsideThreadChanged`, at most one every 2
 * seconds for a thread); it goes as the runner event `outside_thread.changed` through the events outbox, which keeps it across restarts and
 * sends in order. platform-api finds the thread by `outsideId` and checks it against the runner's own workspace.
 *
 * Secrets are masked by server-core already. A report too long for an event is cut here.
 */
import { randomUUID } from 'node:crypto'
import { RUNNER_EVENT_DATA_MAX_BYTES, RUNNER_EVENT_TYPES } from '@nexgile/platform-client/internal'
import { outsideChangeWithin, type OutsideThreadChange } from '@nexgile/shared/threads/outside'
import type { RunnerEventEntry } from './events-outbox.ts'
import { logEvent } from './log.ts'

export const OUTSIDE_THREAD_EVENT = 'outside_thread.changed'
/** The switch of work from outside the app. */
export const START_OUTSIDE_FEATURE = 'cloud.start_outside'

/** The event a change is sent as, or null (logged) when the platform would refuse it. */
export function outsideThreadEvent(change: OutsideThreadChange, now: () => number = Date.now): RunnerEventEntry | null {
  const data = outsideChangeWithin(change, RUNNER_EVENT_DATA_MAX_BYTES)
  if (!RUNNER_EVENT_TYPES[OUTSIDE_THREAD_EVENT].safeParse(data).success) {
    logEvent('runner.events_outbox', { result: 'outside_change_not_sent', thread_id: change.threadId.slice(0, 200), state: String(change.state).slice(0, 20) }, 'warn')
    return null
  }
  return { id: randomUUID(), type: OUTSIDE_THREAD_EVENT, at: new Date(now()).toISOString(), threadId: change.threadId.slice(0, 200), data: { ...data } }
}

/** The `outsideThreadChanged` hook. */
export function outsideThreadNotifier(deps: { emit: (events: RunnerEventEntry[]) => void; now?: () => number }): (changed: { change: OutsideThreadChange }) => void {
  return ({ change }) => {
    const event = outsideThreadEvent(change, deps.now)
    if (event) deps.emit([event])
  }
}
