/**
 * AUT-1: how the runs stand that something from outside started, for the platform, which shows it beside the message that came in. While
 * a thread has `scheduled.start`, each change of its state, and of what it has spent, is handed to the host's `taskRunChanged` (the
 * cloud runner sends it as the runner event `task_start.changed`; the desktop app installs nothing, so this does nothing there).
 *
 * It runs from `ThreadsService.changed`. At most one change of a thread goes out every two seconds, and one of nothing but the cost
 * every fifteen: the thread is read again when the time is up, so the latest state wins. A thread first seen resolved, after a restart,
 * is remembered and not told: what the platform still waits for, it asks for by itself (`tell`).
 */
import { readThreadsIndex } from '@nexgile/shared/threads'
import { taskRunState } from '@nexgile/shared/threads/scheduled-tasks'
import type { TaskRunChange } from '@nexgile/shared/threads/task-starts'
import type { ThreadRecord } from '@nexgile/shared/threads/types'
import { WORK_ITEM_EVENT_MIN_MS, WORK_ITEM_SPEND_MIN_MS, type WorkItemEventTimers } from './work-item-events'

export interface TaskRunChanged extends TaskRunChange {
  workspaceId: string
}

interface Sent {
  key: string
  spentUsd: number
  at: number
  /** What waits until its time comes; `spend`: only the cost moved, so a change of the state does not wait for it. */
  waits?: { timer: unknown; spend: boolean }
}

const realTimers: WorkItemEventTimers = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: handle => clearTimeout(handle as ReturnType<typeof setTimeout>),
}

export class TaskRunEvents {
  private readonly sent = new Map<string, Sent>()
  private readonly timers: WorkItemEventTimers

  constructor(
    private readonly deps: {
      /** The project's workspace folder and slug, or null when it is gone. */
      project(workspaceId: string, projectId: string): { root: string; slug: string } | null
      emit(change: TaskRunChanged): void
      /** What a thread has spent so far, in US dollars. */
      spentUsd(thread: ThreadRecord): number
      log?: { warn(message: string): void }
      timers?: WorkItemEventTimers
    },
  ) {
    this.timers = deps.timers ?? realTimers
  }

  /** A project's threads changed: hand over what changed of its runs. */
  changed(workspaceId: string, projectId: string): void {
    for (const thread of this.read(workspaceId, projectId)) this.consider(workspaceId, projectId, thread)
  }

  /** The platform asks how a run stands: it is told, also when nothing changed. A thread that is gone counts as stopped. */
  tell(workspaceId: string, asked: { startId: string; taskId: string; projectId: string; threadId: string }): void {
    const thread = this.read(workspaceId, asked.projectId).find(th => th.id === asked.threadId)
    if (thread) this.send(workspaceId, asked.projectId, thread, asked.startId)
    else this.emit({ ...asked, workspaceId, state: 'stopped', spentUsd: 0, at: new Date(this.timers.now()).toISOString() })
  }

  dispose(): void {
    for (const { waits } of this.sent.values()) if (waits) this.timers.clearTimeout(waits.timer)
    this.sent.clear()
  }

  private read(workspaceId: string, projectId: string): ThreadRecord[] {
    try {
      const project = this.deps.project(workspaceId, projectId)
      return project ? readThreadsIndex(project.root, project.slug).threads.filter(th => th.scheduled?.start) : []
    } catch (error) {
      this.deps.log?.warn(`[threads] runs of tasks of ${projectId} not read: ${error instanceof Error ? error.message : String(error)}`)
      return []
    }
  }

  private consider(workspaceId: string, projectId: string, thread: ThreadRecord): void {
    const id = `${workspaceId}/${projectId}/${thread.id}`
    const { key, spentUsd } = this.standOf(thread)
    const last = this.sent.get(id)
    if (!last && thread.resolvedAt) {
      this.sent.set(id, { key, spentUsd, at: 0 })
      return
    }
    if (last) {
      const spend = last.key === key
      if (spend && last.spentUsd === spentUsd) return
      if (last.waits) {
        if (spend || !last.waits.spend) return
        this.timers.clearTimeout(last.waits.timer)
        last.waits = undefined
      }
      const wait = last.at + (spend ? WORK_ITEM_SPEND_MIN_MS : WORK_ITEM_EVENT_MIN_MS) - this.timers.now()
      if (wait > 0) {
        const timer = this.timers.setTimeout(() => {
          last.waits = undefined
          const now = this.read(workspaceId, projectId).find(th => th.id === thread.id)
          if (now) this.consider(workspaceId, projectId, now)
        }, wait)
        last.waits = { timer, spend }
        return
      }
    }
    this.send(workspaceId, projectId, thread)
  }

  private send(workspaceId: string, projectId: string, thread: ThreadRecord, startId = thread.scheduled!.start!.id): void {
    const { key, spentUsd, ...stand } = this.standOf(thread)
    const at = this.timers.now()
    const id = `${workspaceId}/${projectId}/${thread.id}`
    const waits = this.sent.get(id)?.waits
    this.sent.set(id, { key, spentUsd, at, ...(waits ? { waits } : {}) })
    this.emit({ workspaceId, projectId, threadId: thread.id, taskId: thread.scheduled!.taskId, startId, ...stand, spentUsd, at: new Date(at).toISOString() })
  }

  private standOf(thread: ThreadRecord) {
    const { state, nothingNew } = taskRunState(thread)
    const spentUsd = Math.round(this.deps.spentUsd(thread) * 10_000) / 10_000
    return { state, ...(nothingNew ? { nothingNew } : {}), spentUsd, key: `${thread.scheduled!.start!.id} ${state} ${nothingNew ?? false}` }
  }

  private emit(change: TaskRunChanged): void {
    try {
      this.deps.emit(change)
    } catch (error) {
      this.deps.log?.warn(`[threads] how the run ${change.threadId} stands was not sent: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
}

