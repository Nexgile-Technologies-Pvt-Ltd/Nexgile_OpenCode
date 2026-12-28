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
 *
 * CWK-2: the steps of a thread that has them go the same way, on their own (`emitSteps`): at most one report every 2 s, and one
 * that only says what they cost every 15 s. The plan goes with the first report that has it, and with the first after a restart.
 *
 * CWK-4: how a run's change was tried out in the running application goes once for each time (`emitTry`), before the report of the steps
 * that rests on it, with where its film is (CWK-5). After a restart the last one is told again; the platform knows it by its round and time.
 */
import { join } from 'node:path'
import { getProjectThreadsPath } from '@nexgile/shared/threads/storage'
import { readThreadsIndex } from '@nexgile/shared/threads'
import type { TryFilm } from '@nexgile/shared/threads/try-out'
import type { ThreadRecord } from '@nexgile/shared/threads/types'
import { workItemThreadSteps, workItemThreadStepsKey, workItemThreadTry, type WorkItemThreadSteps, type WorkItemThreadTry } from '@nexgile/shared/threads/run-steps'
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

/** The steps of a thread's run as the host gets them. */
export interface WorkItemThreadStepsChanged extends WorkItemThreadSteps {
  workspaceId: string
  projectId: string
}

/** How a thread's change was tried out, as the host gets it. */
export interface WorkItemThreadTried extends WorkItemThreadTry {
  workspaceId: string
  projectId: string
  /** CWK-5: its film, with the folder that its files are in. */
  film?: TryFilm & { folder: string }
}

/** The folder of the films of a thread's tries (CWK-5). */
export const tryFilmsPath = (root: string, slug: string, threadId: string): string => join(getProjectThreadsPath(root, slug), 'try-outs', threadId)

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

interface SentSteps {
  key: string
  at: number
  spentUsd: number
  /** The round whose plan was sent. */
  planOf?: number
  timer?: unknown
  /** What waits for the timer. */
  waits?: WorkItemThreadSteps
}

/** Whether a thread that is resolved by itself reported Finished without the platform having heard it. */
function finishedUnsaid(thread: ThreadRecord, lastSent: WorkItemThreadChange['state']): boolean {
  return thread.resolvedBy === 'auto' && !!thread.resolvedAt && thread.lastReport?.report.outcome === 'finished' && lastSent !== 'finished' && lastSent !== 'resolved'
}

export class WorkItemThreadEvents {
  private readonly sent = new Map<string, Sent>()
  private readonly sentSteps = new Map<string, SentSteps>()
  /** The last try that was handed over of each thread. */
  private readonly sentTry = new Map<string, string>()
  private readonly timers: WorkItemEventTimers

  constructor(
    private readonly deps: {
      /** The project's workspace folder and slug, or null when it is gone. */
      project(workspaceId: string, projectId: string): { root: string; slug: string } | null
      emit(change: WorkItemThreadChanged): void
      /** Where the host takes the steps of runs. */
      emitSteps?(steps: WorkItemThreadStepsChanged): void
      /** Where the host takes how a change was tried out. */
      emitTry?(tried: WorkItemThreadTried): void
      log?: { warn(message: string): void }
      timers?: WorkItemEventTimers
    },
  ) {
    this.timers = deps.timers ?? realTimers
  }

  /** A project's threads changed: hand over what changed of its work item threads. */
  changed(workspaceId: string, projectId: string): void {
    for (const thread of this.read(workspaceId, projectId)) {
      this.considerTry(workspaceId, projectId, thread)
      this.considerSteps(workspaceId, projectId, thread)
      this.consider(workspaceId, projectId, thread)
    }
  }

  /** Stops the waiting changes (tests, and a service that goes away). */
  dispose(): void {
    for (const entry of this.sent.values()) if (entry.pending) this.timers.clearTimeout(entry.pending.timer)
    this.sent.clear()
    for (const entry of this.sentSteps.values()) if (entry.timer !== undefined) this.timers.clearTimeout(entry.timer)
    this.sentSteps.clear()
    this.sentTry.clear()
  }

  private considerTry(workspaceId: string, projectId: string, thread: ThreadRecord): void {
    const tried = this.deps.emitTry ? workItemThreadTry(thread) : null
    if (!tried) return
    const id = `${workspaceId}/${projectId}/${thread.id}`
    const key = `${tried.round}-${tried.time}`
    const known = this.sentTry.get(id)
    if (known === key) return
    this.sentTry.set(id, key)
    // After a restart, a thread long since resolved tells the platform nothing new
    if (known === undefined && thread.resolvedAt) return
    const film = thread.runSteps?.tryOut?.film
    const project = film && this.deps.project(workspaceId, projectId)
    try {
      this.deps.emitTry?.({ ...tried, workspaceId, projectId, ...(film && project ? { film: { ...film, folder: tryFilmsPath(project.root, project.slug, thread.id) } } : {}) })
    } catch (error) {
      this.deps.log?.warn(`[threads] how ${thread.id} was tried out was not sent: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  private considerSteps(workspaceId: string, projectId: string, thread: ThreadRecord): void {
    if (!this.deps.emitSteps) return
    const steps = workItemThreadSteps(thread, new Date(this.timers.now()))
    if (!steps) return
    const id = `${workspaceId}/${projectId}/${thread.id}`
    // A round that a new one takes the place of tells how it ended first
    const before = this.sentSteps.get(id)?.waits
    if (before && before.round !== steps.round) this.sendSteps(id, workspaceId, projectId, before)
    const last = this.sentSteps.get(id)
    const key = workItemThreadStepsKey(steps)
    const same = last?.key === key
    // After a restart, a thread long since resolved tells the platform nothing new
    if (!last && thread.resolvedAt) {
      this.sentSteps.set(id, { key, at: 0, spentUsd: steps.spentUsd, planOf: steps.round })
      return
    }
    if (last && same && last.spentUsd === steps.spentUsd) return
    const wait = last ? last.at + (same ? WORK_ITEM_SPEND_MIN_MS : WORK_ITEM_EVENT_MIN_MS) - this.timers.now() : 0
    if (last?.timer !== undefined) this.timers.clearTimeout(last.timer)
    if (last && wait > 0) {
      last.waits = steps
      last.timer = this.timers.setTimeout(() => {
        last.timer = undefined
        const now = this.read(workspaceId, projectId).find(th => th.id === thread.id)
        if (now) this.considerSteps(workspaceId, projectId, now)
      }, wait)
      return
    }
    this.sendSteps(id, workspaceId, projectId, steps)
  }

  private sendSteps(id: string, workspaceId: string, projectId: string, steps: WorkItemThreadSteps): void {
    const last = this.sentSteps.get(id)
    if (last?.timer !== undefined) this.timers.clearTimeout(last.timer)
    const { plan, ...rest } = steps
    const withPlan = plan !== undefined && last?.planOf !== steps.round
    this.sentSteps.set(id, { key: workItemThreadStepsKey(steps), at: this.timers.now(), spentUsd: steps.spentUsd, ...(withPlan ? { planOf: steps.round } : last?.planOf !== undefined ? { planOf: last.planOf } : {}) })
    try {
      this.deps.emitSteps?.({ ...rest, ...(withPlan ? { plan } : {}), workspaceId, projectId })
    } catch (error) {
      this.deps.log?.warn(`[threads] the steps of ${id.slice(id.lastIndexOf('/') + 1)} were not sent: ${error instanceof Error ? error.message : String(error)}`)
    }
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
