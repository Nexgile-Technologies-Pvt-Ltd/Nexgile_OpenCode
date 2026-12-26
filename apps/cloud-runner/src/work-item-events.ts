/**
 * Work item threads to the platform (HND-02 step 3): server-core's `workItemThreadChanged` hook, installed by the
 * runner, sends each change of a work item thread (Run in cloud) as PLT-15's runner event `work_item_thread.changed`
 * through RUN-01's events outbox (kept across restarts, sent in order, retried). server-core hands at most one change
 * per thread every 2 seconds, the latest state winning (`threads/work-item-events.ts`).
 *
 * The envelope carries the thread (`threadId`); `data` is what PLT-15's schema takes: the run id, the state, the
 * pull request, the branch, the stop code, the spend, and the last report's summary (secrets already masked and cut to
 * 2,000 characters by server-core). platform-api finds the run by `runId` and checks it against the runner's own
 * workspace, never anything the event says.
 */
import { randomUUID } from 'node:crypto'
import { RUNNER_EVENT_TYPES } from '@nexgile/platform-client/internal'
import type { RunnerEventEntry } from './events-outbox.ts'
import { logEvent } from './log.ts'

export const WORK_ITEM_THREAD_EVENT = 'work_item_thread.changed'

/** A change as server-core hands it (`WorkItemThreadChanged`). */
export interface WorkItemThreadChangedInput {
  workspaceId: string
  projectId: string
  runId: string
  threadId: string
  state: string
  pr?: { url: string; number: number; state: string }
  branch?: string
  summary?: string
  stopReason?: string
  spentUsd: number
  budgetUsd?: number
  at: string
}

/** The event a change is sent as, or null (logged) when PLT-15's schema would refuse it. */
export function workItemThreadEvent(change: WorkItemThreadChangedInput, now: () => number = Date.now): RunnerEventEntry | null {
  const data = {
    runId: change.runId,
    threadId: change.threadId,
    state: change.state,
    ...(change.pr ? { pr: { url: change.pr.url, number: change.pr.number, state: change.pr.state } } : {}),
    ...(change.branch ? { branch: change.branch } : {}),
    ...(change.summary ? { summary: change.summary } : {}),
    ...(change.stopReason ? { stopReason: change.stopReason } : {}),
    spentUsd: change.spentUsd,
    ...(change.budgetUsd !== undefined ? { budgetUsd: change.budgetUsd } : {}),
    at: change.at,
  }
  if (!RUNNER_EVENT_TYPES[WORK_ITEM_THREAD_EVENT].safeParse(data).success) {
    logEvent('runner.events_outbox', { result: 'work_item_change_not_sent', thread_id: change.threadId.slice(0, 200), state: String(change.state).slice(0, 20) }, 'warn')
    return null
  }
  return { id: randomUUID(), type: WORK_ITEM_THREAD_EVENT, at: new Date(now()).toISOString(), threadId: change.threadId.slice(0, 200), data }
}

/** The `workItemThreadChanged` hook. */
export function workItemThreadNotifier(deps: { emit: (events: RunnerEventEntry[]) => void; now?: () => number }): (change: WorkItemThreadChangedInput) => void {
  return (change) => {
    const event = workItemThreadEvent(change, deps.now)
    if (event) deps.emit([event])
  }
}
