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
 *
 * CWK-2: the steps of a run that has them go as `work_item_thread.steps` in the same way (`workItemThreadStepsChanged`): how each step
 * stands, its counts, a sentence and its cost. A plan too long for an event is cut.
 *
 * CWK-4: how its change was tried out in the running application goes as `work_item_thread.tried` (`workItemThreadTried`), once for each
 * time. Its texts are cut when they are too long for an event; the results and the seconds never are.
 */
import { randomUUID } from 'node:crypto'
import { RUNNER_EVENT_DATA_MAX_BYTES, RUNNER_EVENT_TYPES } from '@nexgile/platform-client/internal'
import { tryWithinBytes, withinBytes, type WorkItemThreadSteps, type WorkItemThreadTry } from '@nexgile/shared/threads/run-steps'
import type { TryFilm } from '@nexgile/shared/threads/try-out'
import type { RunnerEventEntry } from './events-outbox.ts'
import { logEvent } from './log.ts'

export const WORK_ITEM_THREAD_EVENT = 'work_item_thread.changed'
export const WORK_ITEM_STEPS_EVENT = 'work_item_thread.steps'
export const WORK_ITEM_TRIED_EVENT = 'work_item_thread.tried'

/** A change as server-core hands it (`WorkItemThreadChanged`). */
export interface WorkItemThreadChangedInput {
  workspaceId: string
  projectId: string
  runId: string
  threadId: string
  /** CWK-2: the round of the run, once a change was asked for. */
  round?: number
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
    ...(change.round !== undefined ? { round: change.round } : {}),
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

/** The steps of a thread's run as server-core hands them (`WorkItemThreadStepsChanged`). */
export interface WorkItemThreadStepsInput extends WorkItemThreadSteps {
  workspaceId: string
  projectId: string
}

/** The event the steps of a run are sent as, or null (logged) when the platform's schema would refuse it. */
export function workItemStepsEvent(input: WorkItemThreadStepsInput, now: () => number = Date.now): RunnerEventEntry | null {
  const { workspaceId: _workspace, projectId: _project, ...steps } = input
  const data = withinBytes(steps, RUNNER_EVENT_DATA_MAX_BYTES)
  if (!RUNNER_EVENT_TYPES[WORK_ITEM_STEPS_EVENT].safeParse(data).success) {
    logEvent('runner.events_outbox', { result: 'work_item_steps_not_sent', thread_id: input.threadId.slice(0, 200) }, 'warn')
    return null
  }
  return { id: randomUUID(), type: WORK_ITEM_STEPS_EVENT, at: new Date(now()).toISOString(), threadId: input.threadId.slice(0, 200), data: { ...data } }
}

/** The `workItemThreadStepsChanged` hook. */
export function workItemStepsNotifier(deps: { emit: (events: RunnerEventEntry[]) => void; now?: () => number }): (steps: WorkItemThreadStepsInput) => void {
  return (steps) => {
    const event = workItemStepsEvent(steps, deps.now)
    if (event) deps.emit([event])
  }
}

/** How a thread's change was tried out as server-core hands it (`WorkItemThreadTried`). */
export interface WorkItemThreadTriedInput extends WorkItemThreadTry {
  workspaceId: string
  projectId: string
  /** CWK-5: its film with the folder of its files. It does not fit into an event: `run-films.ts` sends it. */
  film?: TryFilm & { folder: string }
}

/** The event a try is sent as, or null (logged) when the platform's schema would refuse it. */
export function workItemTriedEvent(input: WorkItemThreadTriedInput, now: () => number = Date.now): RunnerEventEntry | null {
  const { workspaceId: _workspace, projectId: _project, film: _film, ...tried } = input
  const data = tryWithinBytes(tried, RUNNER_EVENT_DATA_MAX_BYTES)
  if (!RUNNER_EVENT_TYPES[WORK_ITEM_TRIED_EVENT].safeParse(data).success) {
    logEvent('runner.events_outbox', { result: 'work_item_try_not_sent', thread_id: input.threadId.slice(0, 200) }, 'warn')
    return null
  }
  return { id: randomUUID(), type: WORK_ITEM_TRIED_EVENT, at: new Date(now()).toISOString(), threadId: input.threadId.slice(0, 200), data: { ...data } }
}

/** The `workItemThreadTried` hook. */
export function workItemTriedNotifier(deps: { emit: (events: RunnerEventEntry[]) => void; now?: () => number }): (tried: WorkItemThreadTriedInput) => void {
  return (tried) => {
    const event = workItemTriedEvent(tried, deps.now)
    if (event) deps.emit([event])
  }
}
