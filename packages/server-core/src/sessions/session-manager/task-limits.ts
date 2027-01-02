/**
 * AUT-5: the limits of the tasks of a workspace. The counting and the decision are `TaskLedger` (`@nexgile/shared/automations/task-ledger`);
 * this file tells it what the threads and chats of the runs cost and how they stand, asks it before each run begins, and carries its
 * messages on: to the page, to the platform and to the task's owner.
 *
 * Every way in which a task starts goes through `admitRun`: its time and an event of the workspace (`runReadyPrompts`), and "Run now", a wake
 * link, an event of GitHub and a message to its address (`runScheduledTask`).
 *
 * Part of SessionManager: functions that take `this: SessionManager` are the bodies of its methods.
 */
import { readFileSync, statSync } from 'node:fs'
import { CodedError } from '@nexgile/shared/protocol'
import { TaskLedger, type Admission, type LimitedTask, type LimitedTrigger, type PlaceStand, type RunPlace, type WaitingStart } from '@nexgile/shared/automations/task-ledger'
import {
  chosenTaskLimitsSchema,
  raisedLimitsSchema,
  taskLimitsSchema,
  type FullTask,
  type RaisedLimits,
  type TaskLimitNotice,
  type TaskLimitsView,
} from '@nexgile/shared/automations/task-limits'
import { resolveAutomationsConfigPath } from '@nexgile/shared/automations/resolve-config-path'
import { getWorkspaceByNameOrId } from '@nexgile/shared/config'
import { loadProjectById } from '@nexgile/shared/projects'
import { threadsToRead, type ThreadRecord } from '@nexgile/shared/threads'
import { scheduledTaskThreads } from '@nexgile/shared/threads/scheduled-tasks'
import { threadState, waitsForBudget } from '@nexgile/shared/threads/state'
import type { SessionManager } from '../SessionManager'
import { localTimeZone } from '../../threads/schedule-tool'
import { turnError } from './automations'
import type { ManagedSession } from './managed-session'
import { validCostLimit } from './chat-cost-limit'
import { sessionLog, sessionRuntimeHooks } from './runtime'
import { waitedArrived } from './task-starts'

interface Workspace {
  id: string
  rootPath: string
}

/** Something about a task changed: at most one push for a task in this time. */
const PUSH_MS = 400
/** After threads of a project changed. */
const LOOK_MS = 300
/** So long a person waits at most until the platform heard of the limits that they changed. */
const TELL_MS = 2_000

// ---- the tasks of automations.json ----

const NOTHING_KNOWN = Symbol('unreadable')
const read = new Map<string, { mtimeMs: number; size: number; tasks: LimitedTask[] }>()

/** The first words of a prompt, for an automation without a name. */
const firstWords = (text: unknown): string => (typeof text === 'string' ? text.replace(/\s+/g, ' ').trim().slice(0, 60) : '')

/** The automations of a workspace that start runs, as their file has them now; null when it cannot be read. */
export function limitedTasks(root: string): LimitedTask[] | null {
  const path = resolveAutomationsConfigPath(root)
  let stat: { mtimeMs: number; size: number }
  try {
    stat = statSync(path)
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? [] : null
  }
  const kept = read.get(path)
  if (kept && kept.mtimeMs === stat.mtimeMs && kept.size === stat.size) return kept.tasks
  const tasks = parseTasks(path)
  if (tasks === NOTHING_KNOWN) return null
  // two changes in the same tick of the file system's clock look alike: a file that was written just now is read again
  if (Date.now() - stat.mtimeMs > 100) read.set(path, { mtimeMs: stat.mtimeMs, size: stat.size, tasks })
  return tasks
}

function parseTasks(path: string): LimitedTask[] | typeof NOTHING_KNOWN {
  try {
    const { automations } = JSON.parse(readFileSync(path, 'utf-8')) as { automations?: Record<string, unknown> }
    const out: LimitedTask[] = []
    for (const [event, matchers] of Object.entries(automations ?? {})) {
      if (!Array.isArray(matchers)) continue
      for (const m of matchers as Array<Record<string, unknown> | null>) {
        const actions = Array.isArray(m?.actions) ? (m.actions as Array<Record<string, unknown> | null>) : []
        const prompt = actions.find(action => action?.type === 'prompt')
        if (!m || typeof m.id !== 'string' || !m.id || !prompt) continue
        const limits = chosenTaskLimitsSchema.safeParse(m.limits)
        out.push({
          id: m.id,
          name: typeof m.name === 'string' && m.name.trim() ? m.name.trim() : firstWords(prompt.prompt) || 'Scheduled task',
          event,
          enabled: m.enabled !== false,
          ...(typeof m.cron === 'string' ? { cron: m.cron } : {}),
          ...(typeof m.runAt === 'string' ? { runAt: m.runAt } : {}),
          ...(typeof m.projectId === 'string' && m.projectId ? { projectId: m.projectId } : {}),
          githubTrigger: m.githubTrigger !== undefined && m.githubTrigger !== null,
          ...(m.limits !== undefined && limits.success ? { limits: limits.data } : {}),
        })
      }
    }
    return out
  } catch {
    return NOTHING_KNOWN
  }
}

// ---- what the runs cost and how they stand ----

function threadsOf(root: string, projectId: string, kept: Map<string, readonly ThreadRecord[]>): readonly ThreadRecord[] {
  let threads = kept.get(projectId)
  if (!threads) {
    try {
      const project = loadProjectById(root, projectId)
      threads = project ? threadsToRead(root, project.config.slug) : []
    } catch {
      threads = []
    }
    kept.set(projectId, threads)
  }
  return threads
}

function standOfThread(manager: SessionManager, thread: ThreadRecord): PlaceStand {
  const state = threadState(thread)
  const isTold = (thread.pendingNotes?.length ?? 0) > 0 && state !== 'needs_you' && state !== 'resolved'
  const working = ((state === 'working' || state === 'queued') && !waitsForBudget(thread)) || isTold
  return {
    working,
    settled: !working,
    failed: state === 'failed',
    usd: Math.max((thread.sessionId ? manager.costWithSubtasks(thread.sessionId) : undefined) ?? 0, thread.budget?.spentUsd ?? 0),
    ...(thread.budget ? { capUsd: thread.budget.usd } : {}),
    ...(thread.budget?.withoutPrice ? { withoutPrice: true } : {}),
  }
}

function standOfChat(manager: SessionManager, managed: ManagedSession): PlaceStand {
  const usage = managed.tokenUsage
  const working = managed.isProcessing && manager.pendingPermissionAsks(managed.id).length === 0
  const failed = turnError(managed.messages) !== null
  const last = managed.messages?.findLast(message => message.role === 'user' || (message.role === 'assistant' && !message.isIntermediate))
  return {
    working,
    // a chat of which nothing was read after a restart ended long ago
    settled: !working && (failed || managed.isProcessing || !last || last.role === 'assistant'),
    failed,
    usd: manager.costWithSubtasks(managed.id) ?? usage?.costUsd ?? 0,
    ...(managed.costLimitUsd !== undefined ? { capUsd: managed.costLimitUsd } : {}),
    ...(usage && usage.outputTokens > 0 && usage.costUsd === 0 ? { withoutPrice: true } : {}),
  }
}

/** The thread that the next run of an `inside_thread` task goes on in, or undefined when it starts a new one. */
export function threadGoingOn(root: string, projectId: string, taskId: string): ThreadRecord | undefined {
  const [latest] = scheduledTaskThreads(threadsOf(root, projectId, new Map()), taskId)
  return latest && !latest.resolvedAt ? latest : undefined
}

// ---- the ledger of a workspace ----

export class WorkspaceLimits {
  readonly ledger: TaskLedger
  private readonly pushes = new Map<string, ReturnType<typeof setTimeout>>()
  private lookTimer: ReturnType<typeof setTimeout> | undefined
  private lookFor = new Set<string>()
  /** What the platform heard last of the tasks that are full. */
  private toldFull = '[]'

  constructor(
    private readonly manager: SessionManager,
    private readonly workspace: Workspace,
  ) {
    const { rootPath: root } = workspace
    this.ledger = new TaskLedger({
      root,
      timeZone: () => localTimeZone() ?? 'UTC',
      tasks: () => limitedTasks(root),
      stands: places => {
        const kept = new Map<string, readonly ThreadRecord[]>()
        return places.map(place => this.stand(place, kept))
      },
      past: task => this.past(task),
      switchOff: taskId => this.switchOff(taskId),
      startWaiting: (taskId, start) => this.startWaiting(taskId, start),
      tell: notice => this.tell(notice),
      changed: taskId => this.push(taskId),
      log: { info: message => sessionLog.info(message), warn: message => sessionLog.warn(message) },
    })
  }

  private stand(place: RunPlace, kept: Map<string, readonly ThreadRecord[]>): PlaceStand | null {
    if (place.threadId && place.projectId) {
      const thread = threadsOf(this.workspace.rootPath, place.projectId, kept).find(th => th.id === place.threadId)
      return thread ? standOfThread(this.manager, thread) : null
    }
    const managed = place.sessionId ? this.manager.sessions.get(place.sessionId) : undefined
    return managed ? standOfChat(this.manager, managed) : null
  }

  private chatsOf(taskId: string): ManagedSession[] {
    return [...this.manager.sessions.values()].filter(managed => managed.workspace.id === this.workspace.id && managed.triggeredBy?.automationId === taskId)
  }

  private past(task: LimitedTask) {
    const threads = task.projectId ? scheduledTaskThreads(threadsOf(this.workspace.rootPath, task.projectId, new Map()), task.id) : []
    const places = [
      ...threads.map(thread => ({ projectId: task.projectId!, threadId: thread.id, at: Date.parse(thread.scheduled?.lastRunAt ?? thread.createdAt), usd: standOfThread(this.manager, thread).usd })),
      ...this.chatsOf(task.id).map(managed => ({ sessionId: managed.id, at: managed.triggeredBy?.timestamp ?? managed.lastMessageAt ?? 0, usd: standOfChat(this.manager, managed).usd })),
    ].sort((a, b) => a.at - b.at)
    return {
      places,
      runs: places.map(({ at, usd }) => ({ at, usd })),
      outside: task.githubTrigger || threads.some(thread => thread.scheduled?.start !== undefined || thread.scheduled?.trigger === 'wake_link' || thread.scheduled?.trigger === 'github') || this.chatsOf(task.id).some(managed => managed.triggeredBy?.startId !== undefined),
    }
  }

  /** When the latest run of a task began (ms), or null: as its threads and chats say, whatever the ledger had time to write. */
  beganAt(taskId: string): number | null {
    const task = limitedTasks(this.workspace.rootPath)?.find(({ id }) => id === taskId)
    return task ? this.past(task).places.at(-1)?.at ?? null : null
  }

  private async switchOff(taskId: string): Promise<void> {
    const { updateAutomationsFile } = await import('../../handlers/rpc/automations')
    await updateAutomationsFile(this.workspace.rootPath, config => {
      const matcher = Object.values(config.automations ?? {}).flat().find(m => m?.id === taskId)
      if (!matcher || matcher.enabled === false) return { changed: false, result: undefined }
      matcher.enabled = false
      return { changed: true, result: undefined }
    })
    this.manager.broadcastAutomationsChanged(this.workspace.id)
  }

  private async startWaiting(taskId: string, start: WaitingStart): Promise<boolean> {
    const data = (start.data ?? {}) as { text?: string; event?: import('@nexgile/shared/threads/github-events').GitHubEvent }
    if (start.trigger === 'start' || start.trigger === 'prompt') return false
    const run = await this.manager.runScheduledTask({ workspaceId: this.workspace.id, taskId, trigger: start.trigger, ...data, waited: start.id })
    if (run.limit) return true
    if (run.continued && run.projectId && run.threadId) await waitedArrived.call(this.manager, this.workspace.id, start.id, { projectId: run.projectId, threadId: run.threadId })
    return false
  }

  private tell(notice: TaskLimitNotice): void {
    const project = notice.projectId ? loadProjectById(this.workspace.rootPath, notice.projectId) : null
    sessionLog.info(`[task-limits] task ${notice.taskId}: ${notice.kind === 'off' ? 'it switched itself off' : 'starts were skipped'} (${notice.why}${notice.by ? `, ${notice.by}` : ''}, ${notice.count})`)
    sessionRuntimeHooks.taskLimitReached?.({ workspaceId: this.workspace.id, ...notice, ...(project ? { projectSlug: project.config.slug } : {}) })
  }

  /** The page reads the task again, and the platform hears when a task is full, or is not any more. */
  private push(taskId: string): void {
    if (this.pushes.has(taskId)) return
    const timer = setTimeout(() => {
      this.pushes.delete(taskId)
      this.manager.broadcastTaskLimitsChanged(this.workspace.id, taskId)
      this.tellFull()
    }, PUSH_MS)
    timer.unref?.()
    this.pushes.set(taskId, timer)
  }

  private tellFull(): void {
    if (!sessionRuntimeHooks.taskFullChanged) return
    const full = this.fullNow()
    if (full === this.toldFull) return
    this.toldFull = full
    void sessionRuntimeHooks.taskFullChanged(this.workspace.id)
  }

  private fullNow(): string {
    return JSON.stringify(this.ledger.full().map(({ skips: _skips, heard: _heard, ...task }) => task))
  }

  /** A person changed a limit: when they hear that it is saved, the next message is treated by it. A platform that is away holds nobody up. */
  async changedByPerson(): Promise<void> {
    if (!sessionRuntimeHooks.taskFullChanged) return
    this.toldFull = this.fullNow()
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<void>(resolve => { timer = setTimeout(resolve, TELL_MS) })
    try {
      await Promise.race([sessionRuntimeHooks.taskFullChanged(this.workspace.id, true), late])
    } catch (error) {
      sessionLog.warn('[task-limits] the platform did not hear of a changed limit:', error)
    } finally {
      clearTimeout(timer)
    }
  }

  /** A turn ended, or threads of a project changed: a moment later the tasks concerned are looked at. */
  lookSoon(taskIds: readonly string[]): void {
    for (const id of taskIds) this.lookFor.add(id)
    if (this.lookFor.size === 0 || this.lookTimer !== undefined) return
    this.lookTimer = setTimeout(() => {
      this.lookTimer = undefined
      const ids = [...this.lookFor]
      this.lookFor = new Set()
      try {
        this.ledger.look(ids)
      } catch (error) {
        sessionLog.warn('[task-limits] the tasks could not be looked at:', error)
      }
    }, LOOK_MS)
    this.lookTimer.unref?.()
  }

  close(): void {
    clearTimeout(this.lookTimer)
    for (const timer of this.pushes.values()) clearTimeout(timer)
    this.pushes.clear()
    this.ledger.close()
  }
}

// ---- SessionManager ----

/** The limits of a workspace's tasks; what the runs cost is known once the sessions are read. */
export async function limitsOfWorkspace(this: SessionManager, workspace: Workspace): Promise<WorkspaceLimits> {
  await this.waitForSessionsLoaded()
  let limits = this.taskLimitsOf.get(workspace.rootPath)
  if (!limits) {
    limits = new WorkspaceLimits(this, workspace)
    this.taskLimitsOf.set(workspace.rootPath, limits)
    limits.ledger.sync()
  }
  return limits
}

/** automations.json changed, or the workspace was opened. */
export async function syncTaskLimits(this: SessionManager, workspace: Workspace): Promise<void> {
  try {
    const limits = await limitsOfWorkspace.call(this, workspace)
    limits.ledger.sync()
  } catch (error) {
    sessionLog.warn('[task-limits] the tasks of the workspace could not be read:', error)
  }
}

/** Threads of a project changed: its tasks may have room again. */
export function threadsOfTasksChanged(this: SessionManager, workspaceId: string, projectId: string): void {
  const workspace = getWorkspaceByNameOrId(workspaceId)
  const limits = workspace && this.taskLimitsOf.get(workspace.rootPath)
  if (!limits) return
  limits.lookSoon((limitedTasks(workspace.rootPath) ?? []).filter(task => task.projectId === projectId).map(task => task.id))
}

/** A turn of a chat ended: when a task's run is this chat, it is over or cost more. */
export function turnOfTaskEnded(this: SessionManager, managed: Pick<ManagedSession, 'workspace' | 'triggeredBy'>): void {
  const taskId = managed.triggeredBy?.automationId
  if (taskId) this.taskLimitsOf.get(managed.workspace.rootPath)?.lookSoon([taskId])
}

export interface AdmittedStart {
  trigger: LimitedTrigger
  joins?: boolean
  data?: unknown
  waited?: string
}

/** Whether a run of this automation may start now. Null: it is none that has limits (a page that is made fresh, an entry without an id). */
export async function admitRun(this: SessionManager, workspace: Workspace, taskId: string | undefined, start: AdmittedStart): Promise<Admission | null> {
  if (!taskId) return null
  const task = limitedTasks(workspace.rootPath)?.find(other => other.id === taskId)
  if (!task) return null
  const { ledger } = await limitsOfWorkspace.call(this, workspace)
  return ledger.admit(task, start)
}

/** The owner's **Test**: it costs money as any run does, and does not wait. */
export async function admitTaskTest(this: SessionManager, workspaceId: string, taskId: string): Promise<Admission | null> {
  return admitRun.call(this, workspaceOf(workspaceId), taskId, { trigger: 'prompt' })
}

/** Whether `usd` lets a chat that a task started cost more than it may now; null is no limit. */
export function isAboveTaskLimit(this: SessionManager, sessionId: string, usd: number | null): boolean {
  const managed = this.sessions.get(sessionId)
  if (!managed?.triggeredBy?.automationId || managed.costLimitUsd === undefined) return false
  const next = validCostLimit(usd)
  return next === undefined || next > managed.costLimitUsd
}

// ---- the platform ----

/** The tasks of the workspace that a limit holds back now; null while that is not known (the program just started). */
export function fullTasks(this: SessionManager, workspaceId: string): FullTask[] | null {
  const workspace = getWorkspaceByNameOrId(workspaceId)
  return (workspace && this.taskLimitsOf.get(workspace.rootPath)?.ledger.full()) ?? null
}

/** Which tasks have an address, and how many messages the platform skipped by itself while a task was full, since the task began. */
export async function heardOfTaskStarts(this: SessionManager, workspaceId: string, told: Parameters<TaskLedger['heardOfPlatform']>[0]): Promise<void> {
  const { ledger } = await limitsOfWorkspace.call(this, workspaceOf(workspaceId))
  ledger.heardOfPlatform(told)
}

/** The same for one task, which came with a start of it. */
export async function heardOfSkips(this: SessionManager, workspaceId: string, taskId: string, skipped: Parameters<TaskLedger['heardOfSkips']>[1]): Promise<void> {
  const { ledger } = await limitsOfWorkspace.call(this, workspaceOf(workspaceId))
  ledger.heardOfSkips(taskId, skipped)
}

/** When something of a task's limits is due after `from`: a start that waits for the next hour or day, or a message. */
export function nextTaskLimitAt(this: SessionManager, from: number): number | null {
  const times = [...this.taskLimitsOf.values()].map(limits => limits.ledger.nextAt()).filter((at): at is number => at !== null && at > from)
  return times.length > 0 ? Math.min(...times) : null
}

// ---- what a person does ----

function workspaceOf(workspaceId: string): Workspace {
  const workspace = getWorkspaceByNameOrId(workspaceId)
  if (!workspace) throw new Error('Workspace not found')
  return workspace
}

export async function getTaskLimits(this: SessionManager, workspaceId: string, taskId: unknown): Promise<TaskLimitsView | null> {
  if (typeof taskId !== 'string' || !taskId) throw new Error('No task named')
  const { ledger } = await limitsOfWorkspace.call(this, workspaceOf(workspaceId))
  return ledger.view(taskId)
}

const same = (a: object, b: object): boolean => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort())

/** Saves the limits that somebody chose. `from`: the ones they saw. */
export async function setTaskLimits(this: SessionManager, workspaceId: string, taskId: unknown, limits: unknown, from: unknown): Promise<TaskLimitsView> {
  const next = taskLimitsSchema.parse(limits)
  const seen = taskLimitsSchema.parse(from)
  const workspace = workspaceOf(workspaceId)
  if (typeof taskId !== 'string' || !taskId) throw new Error('No task named')
  const workspaceLimits = await limitsOfWorkspace.call(this, workspace)
  const { ledger } = workspaceLimits
  const { updateAutomationsFile } = await import('../../handlers/rpc/automations')
  await updateAutomationsFile(workspace.rootPath, config => {
    const matcher = Object.values(config.automations ?? {}).flat().find(m => m?.id === taskId)
    const now = ledger.view(taskId)
    if (!matcher || !now) throw new Error('Task not found')
    // a task that got its address just now is not known here as one yet, but its page is right
    if (!same(now.limits, seen) && !(now.outside && !now.chosen && same(now.outside, seen))) throw new CodedError('TASK_LIMITS_CHANGED', 'Somebody changed the limits of this task meanwhile. Look at them again.')
    const chosen = { ...next, ...(next.runUsd === null ? {} : { runUsd: Math.round(next.runUsd * 100) / 100 }), ...(next.monthUsd === null ? {} : { monthUsd: Math.round(next.monthUsd * 100) / 100 }) }
    matcher.limits = chosen
    return { changed: true, result: undefined }
  })
  ledger.chosen(taskId)
  this.broadcastAutomationsChanged(workspace.id)
  await workspaceLimits.changedByPerson()
  const view = ledger.view(taskId)
  if (!view) throw new Error('Task not found')
  return view
}

/** "Raise for today", or the end of it (null). */
export async function raiseTaskLimits(this: SessionManager, workspaceId: string, taskId: unknown, raised: unknown, by?: string): Promise<TaskLimitsView> {
  const next: RaisedLimits | null = raised === null ? null : raisedLimitsSchema.parse(raised)
  const workspace = workspaceOf(workspaceId)
  const task = limitedTasks(workspace.rootPath)?.find(other => other.id === taskId)
  if (!task) throw new Error('Task not found')
  const workspaceLimits = await limitsOfWorkspace.call(this, workspace)
  const { ledger } = workspaceLimits
  ledger.raise(task, next, by)
  await workspaceLimits.changedByPerson()
  const view = ledger.view(task.id)
  if (!view) throw new Error('Task not found')
  return view
}
