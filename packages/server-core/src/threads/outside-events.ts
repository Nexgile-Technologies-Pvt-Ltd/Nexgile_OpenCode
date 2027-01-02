/**
 * DOR-1 (#2306): what a thread from outside tells the platform. Each change of its state, its question, its report, its pull request or its
 * branch is handed to the host (`outsideChanged`; the cloud runner sends it as `outside_thread.changed`). The desktop installs nothing.
 *
 * It runs from `ThreadsService.changed`, which every change of a workstream's threads passes. At most one change of a thread goes out every
 * 2 seconds: one within that time waits, and then the thread is read again, so that the latest state wins. What it spent alone goes
 * out every 15 seconds. A thread that has nothing left to review is resolved by itself right after its report: that it finished is
 * said first.
 *
 * What opens its pull request reports in the same breath, and the app then asks the code host for it. That the thread finished waits for that
 * answer, at most 20 seconds, so that whoever stops listening at "finished" has the pull request with it.
 *
 * After a restart, each thread says once how it stands (`ThreadsService.tellOutsideThreads`), so that the platform misses nothing of what
 * happened around the stop; one that was resolved over a day ago has nothing new to say. A thread that the stop cut off is resumed by itself
 * right after the start: only when that did not happen in a minute is it said to have stopped.
 */
import { readThreadsIndex } from '@nexgile/shared/threads'
import { outsideThreadChange, outsideThreadChangeKey, type OutsideThreadChange } from '@nexgile/shared/threads/outside'
import { openPr } from '@nexgile/shared/threads/pr-watch'
import type { ThreadRecord } from '@nexgile/shared/threads/types'
import type { WorkItemEventTimers } from './work-item-events'

export const OUTSIDE_EVENT_MIN_MS = 2_000
export const OUTSIDE_SPEND_MIN_MS = 15_000
/** How long a thread that a stop of the app cut off has to go on by itself. */
export const OUTSIDE_RESUME_MS = 60_000
/** How long "finished" waits for the pull request that is being looked for. */
export const OUTSIDE_PR_LOOKUP_MS = 20_000
/** A thread resolved longer ago than this before the start is not told again. */
export const OUTSIDE_RESOLVED_TOLD_MS = 24 * 60 * 60_000

export interface OutsideThreadChanged {
  workspaceId: string
  change: OutsideThreadChange
}

/** What of a workstream's threads somebody outside is told, and how: threads that came from outside, or all of a workstream that lives in a channel (AUT-8). */
export interface ThreadTelling<Change extends TellsThread> {
  /** Null: nobody is told of this thread. */
  changeOf(project: { id: string; slug: string }, thread: ThreadRecord, at: Date): Change | null
  /** Two changes with the same key say the same, but for the cost. */
  keyOf(change: Change): string
  /** What it spent alone is told too. */
  tellsCost: boolean
}
type TellsThread = Pick<OutsideThreadChange, 'state' | 'stopReason' | 'pr' | 'spentUsd'>
const FROM_OUTSIDE: ThreadTelling<OutsideThreadChange> = { changeOf: outsideThreadChange, keyOf: outsideThreadChangeKey, tellsCost: true }

interface Told {
  /** What was sent last. */
  last?: { key: string; state: OutsideThreadChange['state']; at: number; spentUsd: number }
  /** What waits, and for how much time to pass. `yields`: a change of anything else does not wait for it. */
  pending?: { timer: unknown; yields: boolean }
  /** When a stop of the app was seen to have cut it off. */
  cutOffAt?: number
  /** When it was seen to have finished while its pull request is still looked for. */
  looksSince?: number
}

const realTimers: WorkItemEventTimers = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
}

/** Whether a thread that is resolved by itself reported Finished without the platform having heard it. */
const finishedUnsaid = (thread: ThreadRecord, lastSent: OutsideThreadChange['state'] | undefined): boolean =>
  thread.resolvedBy === 'auto' && !!thread.resolvedAt && thread.lastReport?.report.outcome === 'finished' && lastSent !== 'finished' && lastSent !== 'resolved'

export class ThreadEvents<Change extends TellsThread> {
  private readonly told = new Map<string, Told>()
  private readonly timers: WorkItemEventTimers

  constructor(
    private readonly deps: {
      /** The workstream's workspace folder and slug, or null when it is gone. */
      project(workspaceId: string, projectId: string): { root: string; slug: string } | null
      emit(changed: { workspaceId: string; change: Change }): void
      log?: { warn(message: string): void }
      timers?: WorkItemEventTimers
    },
    private readonly telling: ThreadTelling<Change>,
  ) {
    this.timers = deps.timers ?? realTimers
  }

  changed(workspaceId: string, projectId: string): void {
    const project = this.deps.project(workspaceId, projectId)
    if (!project) return
    for (const thread of this.read(project, projectId)) this.consider(workspaceId, projectId, project.slug, thread)
  }

  dispose(): void {
    for (const entry of this.told.values()) if (entry.pending) this.timers.clearTimeout(entry.pending.timer)
    this.told.clear()
  }

  private read(project: { root: string; slug: string }, projectId: string): ThreadRecord[] {
    try {
      return readThreadsIndex(project.root, project.slug).threads
    } catch (error) {
      this.deps.log?.warn(`[threads] the threads of ${projectId} not read: ${error instanceof Error ? error.message : String(error)}`)
      return []
    }
  }

  private consider(workspaceId: string, projectId: string, slug: string, thread: ThreadRecord): void {
    const now = this.timers.now()
    let change = this.telling.changeOf({ id: projectId, slug }, thread, new Date(now))
    if (!change) return
    const id = `${workspaceId}/${projectId}/${thread.id}`
    const entry: Told = this.told.get(id) ?? {}
    this.told.set(id, entry)
    const { last } = entry
    if (!last && thread.resolvedAt && Date.parse(thread.resolvedAt) < now - OUTSIDE_RESOLVED_TOLD_MS) return
    const finishedFirst = finishedUnsaid(thread, last?.state)
    if (finishedFirst) change = { ...change, state: 'finished' }
    const key = this.telling.keyOf(change)
    const spend = last?.key === key
    if (spend && (!this.telling.tellsCost || change.spentUsd === last.spentUsd)) return

    const isCutOff = (change.state === 'stopped' && change.stopReason === 'app_closed') || (change.state === 'needs_you' && !!thread.stopped?.waited)
    entry.cutOffAt = isCutOff ? entry.cutOffAt ?? now : undefined
    const isLooking = change.state === 'finished' && !(thread.pr && openPr(thread.pr)) && thread.prLookup !== undefined && last?.state !== 'finished'
    entry.looksSince = isLooking ? entry.looksSince ?? now : undefined
    const wait = Math.max(
      last ? last.at + (spend ? OUTSIDE_SPEND_MIN_MS : OUTSIDE_EVENT_MIN_MS) - now : 0,
      entry.cutOffAt === undefined ? 0 : entry.cutOffAt + OUTSIDE_RESUME_MS - now,
      entry.looksSince === undefined ? 0 : entry.looksSince + OUTSIDE_PR_LOOKUP_MS - now,
    )
    const yields = spend || isCutOff || isLooking
    if (entry.pending) {
      // The one that waits reads the thread again: another timer is needed only when this one goes out sooner
      if (yields || !entry.pending.yields) return
      this.timers.clearTimeout(entry.pending.timer)
      entry.pending = undefined
    }
    if (wait > 0) {
      const timer = this.timers.setTimeout(() => {
        entry.pending = undefined
        this.changed(workspaceId, projectId)
      }, wait)
      entry.pending = { timer, yields }
      return
    }
    entry.last = { key, state: change.state, at: now, spentUsd: change.spentUsd }
    try {
      this.deps.emit({ workspaceId, change })
    } catch (error) {
      this.deps.log?.warn(`[threads] the change of ${thread.id} was not sent: ${error instanceof Error ? error.message : String(error)}`)
    }
    // The Resolved that comes after it waits its two seconds
    if (finishedFirst) this.consider(workspaceId, projectId, slug, thread)
  }
}

/** Those of the threads that somebody started from outside. */
export class OutsideThreadEvents extends ThreadEvents<OutsideThreadChange> {
  constructor(deps: ConstructorParameters<typeof ThreadEvents<OutsideThreadChange>>[0]) {
    super(deps, FROM_OUTSIDE)
  }
}
