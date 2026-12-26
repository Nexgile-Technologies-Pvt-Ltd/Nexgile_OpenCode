/**
 * HND-02 step 3: what a work item thread's changes tell the platform. While a thread has `workItem`, each change of
 * its state, its pull request (address or state), its branch or its stop reason is handed to the host's
 * `workItemChanged` (the cloud runner sends it as PLT-15's runner event `work_item_thread.changed`; the desktop
 * installs nothing, so this does nothing there and HND-03 follows `threads:changed`).
 *
 * It runs from `ThreadsService.changed`, the place every change of a project's threads already passes. At most one
 * change per thread is handed over every `WORK_ITEM_EVENT_MIN_MS` (2 s): a change within that time waits, and when
 * the time is up the thread is read again, so the latest state wins and the ones between are not sent. One state is
 * never left out: a thread that finishes with nothing to review is resolved by itself at once, and the platform takes
 * the run's answer from its Finished, so that is handed over first and Resolved after it. A change that leaves the state as it was last sent sends nothing, except what the thread has spent: that is handed over at
 * most every `WORK_ITEM_SPEND_MIN_MS`, so that the item's page shows the cost of a run that works. A thread first
 * seen already resolved (after a restart) is remembered without being sent.
 */
import { readThreadsIndex } from '@nexgile/shared/threads'
import type { ThreadRecord } from '@nexgile/shared/threads/types'
import { workItemThreadChange, workItemThreadChangeKey, type WorkItemThreadChange } from '@nexgile/shared/threads/work-items'

/** At most one change per thread is handed over in this time. */
export const WORK_ITEM_EVENT_MIN_MS = 2_000
/** A change of nothing but the cost waits this long after what was last handed over. */
export const WORK_ITEM_SPEND_MIN_MS = 15_000

/** A change as the host gets it: the thread's change, with its workspace and project. */
export interface WorkItemThreadChanged extends WorkItemThreadChange {
  workspaceId: string
  projectId: string
}

export interface WorkItemEventTimers {
  now(): number
  setTimeout(fn: () => void, ms: number): unknown
  clearTimeout(handle: unknown): void
}

const realTimers: WorkItemEventTimers = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
}

interface Sent {
  key: string
  state: WorkItemThreadChange['state']
  at: number
  spentUsd: number
  /** A later change waits for its time to pass; `spend`: only the cost moved, so a change of the state does not wait for it. */
  pending?: { timer: unknown; spend: boolean }
}

/** Whether a thread that is resolved by itself reported Finished without the platform having heard it. */
function finishedUnsaid(thread: ThreadRecord, lastSent: WorkItemThreadChange['state']): boolean {
  return thread.resolvedBy === 'auto' && !!thread.resolvedAt && thread.lastReport?.report.outcome === 'finished' && lastSent !== 'finished' && lastSent !== 'resolved'
}

export class WorkItemThreadEvents {
  private readonly sent = new Map<string, Sent>()
  private readonly timers: WorkItemEventTimers

  constructor(
    private readonly deps: {
      /** The project's workspace folder and slug, or null when it is gone. */
      project(workspaceId: string, projectId: string): { root: string; slug: string } | null
      emit(change: WorkItemThreadChanged): void
      log?: { warn(message: string): void }
      timers?: WorkItemEventTimers
    },
  ) {
    this.timers = deps.timers ?? realTimers
  }

  /** A project's threads changed: hand over what changed of its work item threads. */
  changed(workspaceId: string, projectId: string): void {
    for (const thread of this.read(workspaceId, projectId)) this.consider(workspaceId, projectId, thread)
  }

  /** Stops the waiting changes (tests, and a service that goes away). */
  dispose(): void {
    for (const entry of this.sent.values()) if (entry.pending) this.timers.clearTimeout(entry.pending.timer)
    this.sent.clear()
  }

  private read(workspaceId: string, projectId: string): ThreadRecord[] {
    try {
      const project = this.deps.project(workspaceId, projectId)
      if (!project) return []
      return readThreadsIndex(project.root, project.slug).threads.filter(th => th.workItem || th.cloudTask)
    } catch (error) {
      this.deps.log?.warn(`[threads] work item threads of ${projectId} not read: ${error instanceof Error ? error.message : String(error)}`)
      return []
    }
  }

  private consider(workspaceId: string, projectId: string, thread: ThreadRecord): void {
    let change = workItemThreadChange(thread, new Date(this.timers.now()))
    if (!change) return
    const id = `${workspaceId}/${projectId}/${thread.id}`
    const last = this.sent.get(id)
    const finishedFirst = !!last && finishedUnsaid(thread, last.state)
    if (finishedFirst) change = { ...change, state: 'finished' }
    const key = workItemThreadChangeKey(change)
    if (!last) {
      // After a restart, a thread long since resolved tells the platform nothing new
      if (change.state === 'resolved') {
        this.sent.set(id, { key, state: change.state, at: 0, spentUsd: change.spentUsd })
        return
      }
      this.send(id, workspaceId, projectId, change, key)
      return
    }
    const spend = last.key === key
    if (spend && change.spentUsd === last.spentUsd) return
    if (last.pending) {
      if (spend || !last.pending.spend) return
      this.timers.clearTimeout(last.pending.timer)
      last.pending = undefined
    }
    const wait = last.at + (spend ? WORK_ITEM_SPEND_MIN_MS : WORK_ITEM_EVENT_MIN_MS) - this.timers.now()
    if (wait <= 0) {
      this.send(id, workspaceId, projectId, change, key)
      // The Resolved that comes after it waits its two seconds
      if (finishedFirst) this.consider(workspaceId, projectId, thread)
      return
    }
    const timer = this.timers.setTimeout(() => {
      last.pending = undefined
      // The latest state wins: read the thread again when the time is up
      const now = this.read(workspaceId, projectId).find(th => th.id === thread.id)
      if (now) this.consider(workspaceId, projectId, now)
    }, wait)
    last.pending = { timer, spend }
  }

  private send(id: string, workspaceId: string, projectId: string, change: WorkItemThreadChange, key: string): void {
    this.sent.set(id, { key, state: change.state, at: this.timers.now(), spentUsd: change.spentUsd })
    try {
      this.deps.emit({ ...change, workspaceId, projectId })
    } catch (error) {
      this.deps.log?.warn(`[threads] work item change of ${change.threadId} not sent: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
}
