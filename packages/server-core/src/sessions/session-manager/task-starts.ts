/**
 * AUT-1: what came in from outside for tasks of this workspace starts their runs (`automations:startTasks`).
 *
 * The platform keeps each start until this workspace says what became of it, and hands it over again when it hears nothing: after a
 * restart, a lost connection, or from its other copy. So each start is looked for before it is run: in the thread's task from its first
 * write, in what a thread that goes on was told, or on the chat. Only what is on the disk is told as settled.
 *
 * One call after the other, and each start after the one before it: the runs come in the order of the messages. AUT-5: a task that is full
 * and lets its starts wait is `held`: they stay with the platform, and the other tasks go on.
 *
 * Part of SessionManager: functions that take `this: SessionManager` are the bodies of its methods.
 */
import { getWorkspaceByNameOrId } from '@nexgile/shared/config'
import { parseTaskStart, TASK_STARTS_PER_CALL, type HeldTask, type StampedStart, type TaskRunState, type TaskStart, type TaskStartResult, type TaskStartsAnswer } from '@nexgile/shared/threads/task-starts'
import type { SessionManager } from '../SessionManager'
import { ScheduledTaskRefusal, turnError } from './automations'
import type { ManagedSession } from './managed-session'
import { sessionLog, sessionRuntimeHooks } from './runtime'

/** After this time a call begins no further start: what is left has no result and comes again. */
const CALL_MS = 20_000
/** How long a call waits until a message to a thread that goes on is in its chat. */
const KEPT_WAIT_MS = 15_000
const KEPT_CHECK_MS = 50
/** A message that did not arrive in its chat in this time never will: the start is run again. */
const ON_ITS_WAY_MS = 10 * 60_000

type Given = { projectId: string; threadId: string; at: number }

/** Starts that were handed to a thread and are not in its chat yet (a worktree that comes back takes minutes). */
const onTheirWay = new Map<string, Given>()
/** The call that a workspace works on, of each program: the next one waits for it. */
const callsOf = new WeakMap<SessionManager, Map<string, Promise<unknown>>>()

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

export async function startTasks(this: SessionManager, workspaceId: string, starts: unknown): Promise<TaskStartsAnswer> {
  const workspace = getWorkspaceByNameOrId(workspaceId)
  if (!workspace) throw new Error('Workspace not found')
  if (!Array.isArray(starts) || starts.length > TASK_STARTS_PER_CALL) throw new Error(`The starts of tasks are a list of at most ${TASK_STARTS_PER_CALL}`)
  const calls = callsOf.get(this) ?? new Map<string, Promise<unknown>>()
  callsOf.set(this, calls)
  const before = calls.get(workspace.id) ?? Promise.resolve()
  const until = Date.now() + CALL_MS
  const own = before.catch(() => undefined).then(() => startInOrder.call(this, workspace.id, starts, until))
  calls.set(workspace.id, own)
  try {
    return await own
  } finally {
    if (calls.get(workspace.id) === own) calls.delete(workspace.id)
  }
}

async function startInOrder(this: SessionManager, workspaceId: string, starts: readonly unknown[], until: number): Promise<TaskStartsAnswer> {
  const results: TaskStartResult[] = []
  const held = new Map<string, HeldTask>()
  const asked = new Set<string>()
  for (const value of starts) {
    if (Date.now() >= until) break
    const parsed = parseTaskStart(value)
    if (!parsed) {
      const id = (value as { id?: unknown } | null)?.id
      if (typeof id === 'string') results.push({ id, state: 'refused', code: 'invalid', message: 'This workspace cannot read what came in.' })
      continue
    }
    const { skippedBefore, ...start } = parsed
    asked.add(start.taskId)
    if (held.has(start.taskId)) continue
    if (skippedBefore) await this.heardOfSkips(workspaceId, start.taskId, skippedBefore)
    const result = await startOne.call(this, workspaceId, start)
    // What is not settled holds back what came after it, or the runs would change their order
    if (!result) break
    if ('taskId' in result) held.set(result.taskId, result)
    else results.push(result)
  }
  return { results, held: [...held.values()], full: (this.fullTasks(workspaceId) ?? []).filter(task => asked.has(task.taskId)) }
}

/** One start's result, or null while it is on its way. A `HeldTask`: the task takes it later. */
async function startOne(this: SessionManager, workspaceId: string, start: TaskStart): Promise<TaskStartResult | HeldTask | null> {
  const waiting = onTheirWay.get(start.id)
  if (waiting && Date.now() - waiting.at < ON_ITS_WAY_MS) {
    if (!await isKept.call(this, workspaceId, start, waiting)) return null
    return { id: start.id, state: 'started', threadId: waiting.threadId, projectId: waiting.projectId, continued: true, repeated: true }
  }
  onTheirWay.delete(start.id)
  try {
    const run = await this.runScheduledTask({ workspaceId, taskId: start.taskId, trigger: 'start', start })
    // AUT-3: the task's own look at GitHub starts it for the same event at this moment
    if (run.underWay) return null
    if (run.limit?.waits) return { taskId: start.taskId, by: run.limit.by, until: run.limit.until }
    if (run.skipped !== undefined) return { id: start.id, state: 'skipped', reason: run.skipped, ...(run.limit ? { limit: { by: run.limit.by, until: run.limit.until } } : {}) }
    if (run.threadId && run.projectId && run.continued) {
      const given = { projectId: run.projectId, threadId: run.threadId, at: Date.now() }
      onTheirWay.set(start.id, given)
      if (!await isKept.call(this, workspaceId, start, given)) return null
    }
    return {
      id: start.id,
      state: 'started',
      ...(run.threadId ? { threadId: run.threadId } : {}),
      ...(run.projectId ? { projectId: run.projectId } : {}),
      ...(run.sessionId ? { sessionId: run.sessionId } : {}),
      ...(run.continued ? { continued: true as const } : {}),
      ...(run.repeated ? { repeated: true as const } : {}),
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    sessionLog.warn(`[Automations] start ${start.id} of task ${start.taskId} was refused: ${message}`)
    return { id: start.id, state: 'refused', code: error instanceof ScheduledTaskRefusal ? error.code : 'failed', message: message.slice(0, 300) }
  }
}

/** Waits a while until the thread has the start, and until that is on the disk. */
async function isKept(this: SessionManager, workspaceId: string, start: TaskStart, given: Given): Promise<boolean> {
  if (!await hasArrived.call(this, workspaceId, start, given, KEPT_WAIT_MS)) return false
  onTheirWay.delete(start.id)
  return true
}

/** AUT-5: a start that waited for the limits of its task and went to a thread that is there: until its words are on the disk. */
export async function waitedArrived(this: SessionManager, workspaceId: string, waited: string, given: { projectId: string; threadId: string }): Promise<void> {
  await stampArrived.call(this, workspaceId, { waited }, given)
}

/** Waits until a start is in the thread that it was given to; false when it never came. */
export async function stampArrived(this: SessionManager, workspaceId: string, start: StampedStart, given: { projectId: string; threadId: string }): Promise<boolean> {
  return hasArrived.call(this, workspaceId, start, given, ON_ITS_WAY_MS)
}

async function hasArrived(this: SessionManager, workspaceId: string, start: StampedStart, given: { projectId: string; threadId: string }, forMs: number): Promise<boolean> {
  const until = Date.now() + forMs
  const keptIn = () => sessionRuntimeHooks.startKeptIn ? sessionRuntimeHooks.startKeptIn({ workspaceId, projectId: given.projectId, threadId: given.threadId, start }) : {}
  let kept = keptIn()
  while (!kept) {
    if (Date.now() >= until) return false
    await wait(KEPT_CHECK_MS)
    kept = keptIn()
  }
  if (kept.chat) await this.flushSession(kept.chat)
  return true
}

// ─── How the runs stand ─────────────────────────────────────────────────────

/** A run that the platform has heard nothing of for a while: of a thread, or of a chat. */
export interface AskedTaskRun {
  startId: string
  taskId: string
  projectId?: string
  threadId?: string
  sessionId?: string
}

/** Tells how each of these runs stands (`taskRunChanged`): after a restart, or when what was told got lost. */
export async function tellTaskRuns(this: SessionManager, workspaceId: string, asked: readonly AskedTaskRun[]): Promise<void> {
  const workspace = getWorkspaceByNameOrId(workspaceId)
  if (!workspace) return
  await this.waitForSessionsLoaded()
  for (const { startId, taskId, projectId, threadId, sessionId } of asked) {
    try {
      if (threadId && projectId) sessionRuntimeHooks.tellThreadRun?.({ workspaceId: workspace.id, projectId, threadId, taskId, startId })
      else if (sessionId) {
        const managed = this.sessions.get(sessionId)
        if (managed) await this.ensureMessagesLoaded(managed)
        if (managed?.triggeredBy?.startId === startId) this.tellChatRun(sessionId)
        else sessionRuntimeHooks.taskRunChanged?.({ workspaceId: workspace.id, startId, taskId, sessionId, state: 'stopped', spentUsd: 0, at: new Date().toISOString() })
      }
    } catch (error) {
      sessionLog.warn(`[Automations] how the run of start ${startId} stands is not known: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
}

export function tellChatRun(this: SessionManager, sessionId: string): void {
  const managed = this.sessions.get(sessionId)
  const { startId, automationId } = managed?.triggeredBy ?? {}
  if (!managed || !startId || !automationId) return
  sessionRuntimeHooks.taskRunChanged?.({
    workspaceId: managed.workspace.id,
    startId,
    taskId: automationId,
    sessionId,
    state: chatRunState(managed, this.pendingPermissionAsks(sessionId).length > 0),
    spentUsd: Math.round((this.costWithSubtasks(sessionId) ?? managed.tokenUsage?.costUsd ?? 0) * 10_000) / 10_000,
    at: new Date().toISOString(),
  })
}

function chatRunState(managed: Pick<ManagedSession, 'isProcessing' | 'messages'>, asks: boolean): TaskRunState {
  if (managed.isProcessing) return asks ? 'needs_you' : 'working'
  if (turnError(managed.messages) !== null) return 'failed'
  // A turn that ended has an answer; one that was cut off with its runner has none
  return managed.messages.findLast(message => message.role === 'user' || (message.role === 'assistant' && !message.isIntermediate))?.role === 'assistant' ? 'finished' : 'stopped'
}
