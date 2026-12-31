/**
 * Background tasks started by agents: stop, output, eviction and orphan tracking.
 *
 * Part of SessionManager, split out of SessionManager.ts (issue #90). Functions that take
 * `this: SessionManager` are the bodies of SessionManager methods; the class delegates to them.
 */

import type { BackgroundTaskOutput, StopBackgroundTaskResult } from '@nexgile/shared/protocol'
import { maskTexts, sessionSecretMask } from '@nexgile/shared/agent/secret-output'
import { resultUnderRules } from '@nexgile/shared/message-rules'
import { launchOutputFile, readBackgroundTaskOutput } from '../background-task-output'
import { sessionLog } from './runtime'
import type { RunningBackgroundTask, ManagedSession } from './managed-session'
import type { SessionManager } from '../SessionManager'

/**
 * Stop one background task (shell, agent or workflow) through the session's live agent (SDK
 * `stop_task`). The stopped status arrives as a task_completed event, which resolves the chip.
 * Without a live query the task cannot still be running: it ended with the subprocess that ran it.
 * (This replaced a `pgrep -f <command>` + SIGTERM that also killed same-command processes of other
 * sessions and projects.)
 */
export async function stopBackgroundTask(this: SessionManager, sessionId: string, taskId: string): Promise<StopBackgroundTaskResult> {
  const managed = this.sessions.get(sessionId)
  if (!managed) return { success: false, error: 'Session not found' }
  const entry = managed.backgroundTaskRegistry.get(taskId)
  // Nothing alive to stop: record it, so status queries agree with the chip
  const notRunning = (): StopBackgroundTaskResult => {
    if (entry?.status === 'running') {
      entry.status = 'stopped'
      entry.completedAt = Date.now()
    }
    return { success: false, error: 'not-running' }
  }
  if (entry && entry.status !== 'running') return { success: false, error: 'not-running' }
  const stop = managed.agent?.stopBackgroundTask
  if (!stop) return notRunning()
  if (entry) entry.stopRequestedAt = Date.now()
  try {
    const stopped = await stop.call(managed.agent, taskId)
    sessionLog.info(`[bg-lifecycle] stop requested`, { sessionId, taskId, delivered: stopped })
    return stopped ? { success: true } : notRunning()
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    // The CLI no longer knows the task (it finished, or died with an earlier subprocess), or the
    // query is gone: the task is not running — not a failure to report.
    if (/no task found|is not running|query closed|not running/i.test(message)) return notRunning()
    if (entry) entry.stopRequestedAt = undefined
    sessionLog.warn(`[bg-lifecycle] stop failed for task ${taskId}:`, error)
    return { success: false, error: 'failed' }
  }
}

/**
 * What a background task of the session has written so far, digested for the chip's card: a
 * shell's output tail, or an agent's latest message and recent steps. The file is the one the SDK
 * reported on completion, else the `<taskId>.output` named in the launching tool call's result
 * (see launchOutputFile). The values of secrets are replaced by their names, as in the
 * chat. Null when there is nothing to read yet.
 */
export async function getBackgroundTaskOutput(this: SessionManager, sessionId: string, taskId: string, kind?: 'agent' | 'shell' | 'workflow'): Promise<BackgroundTaskOutput | null> {
  const managed = this.sessions.get(sessionId)
  if (!managed) return null
  const path = this.backgroundTaskOutputFile(managed, taskId)
  if (!path) return null
  try {
    const output = await readBackgroundTaskOutput(path, kind)
    const mask = sessionSecretMask(managed.envOverrides)
    return await resultUnderRules(sessionId, { tool: kind === 'shell' ? 'BashOutput' : 'TaskOutput', id: `task:${taskId}` }, mask ? maskTexts(output, mask) : output)
  } catch (error) {
    sessionLog.debug(`[bg-lifecycle] no readable output for task ${taskId} (${path}):`, error)
    return null
  }
}

export function backgroundTaskOutputFile(this: SessionManager, managed: ManagedSession, taskId: string): string | undefined {
  const reported = managed.backgroundTaskOutputs.get(taskId)?.outputFile
  if (reported) return reported
  const toolUseId = managed.backgroundTaskRegistry.get(taskId)?.toolUseId
  if (!toolUseId) return undefined
  const launch = managed.messages.find(message => message.toolUseId === toolUseId && message.toolResult)
  return launch?.toolResult ? launchOutputFile(launch.toolResult, taskId) : undefined
}

/**
 * Evict stale entries from both background-task maps to bound memory.
 * - backgroundTaskOutputs: completed outputs older than 1h (existing behavior).
 * - backgroundTaskRegistry: terminal/orphaned entries older than 1h. Running
 *   entries are never evicted here (they are resolved on completion or orphaned
 *   at turn end).
 */
export function evictStaleBackgroundTasks(this: SessionManager, managed: ManagedSession): void {
  const ONE_HOUR = 3_600_000
  const now = Date.now()
  for (const [tid, info] of managed.backgroundTaskOutputs) {
    if (now - info.completedAt > ONE_HOUR) {
      managed.backgroundTaskOutputs.delete(tid)
    }
  }
  for (const [tid, info] of managed.backgroundTaskRegistry) {
    if (info.status !== 'running' && info.completedAt && now - info.completedAt > ONE_HOUR) {
      managed.backgroundTaskRegistry.delete(tid)
    }
  }
}

/**
 * Mark still-running background tasks for a session as `orphaned`.
 *
 * Called when a turn finishes (onProcessingStopped). With the default per-turn
 * subprocess model, background sub-agents die when the query/subprocess is torn
 * down at turn end, but their terminal notifications may never arrive (or arrive
 * only on a later turn's subprocess). Marking them `orphaned` here keeps a
 * "status?" query truthful — it must never report a dead task as "running".
 *
 * No-op once WS2 keep-alive is enabled: with a persistent query the tasks
 * genuinely outlive the turn, so `keepBackgroundTasksAlive` short-circuits this.
 */
export function markOrphanedBackgroundTasks(this: SessionManager, sessionId: string): void {
  if (this.keepBackgroundTasksAlive) return
  const managed = this.sessions.get(sessionId)
  if (!managed) return
  const now = Date.now()
  let orphaned = 0
  for (const info of managed.backgroundTaskRegistry.values()) {
    if (info.status === 'running') {
      info.status = 'orphaned'
      info.completedAt = now
      orphaned++
    }
  }
  if (orphaned > 0) {
    sessionLog.info(`[bg-lifecycle] turn ended — orphaned ${orphaned} still-running background task(s)`, {
      sessionId,
    })
  }
}

/**
 * Background agents and Workflows the session's own agent launched that are still running.
 * Only keep-alive lets them outlive the turn (otherwise they were just marked orphaned), and
 * their completion wakes the idle session. Shells and other tasks are left out: a dev server or
 * a watcher may never end, and a task step must not wait for it.
 */
export function countRunningBackgroundWork(this: SessionManager, managed: ManagedSession): number {
  if (!this.keepBackgroundTasksAlive) return 0
  let running = 0
  for (const task of managed.backgroundTaskRegistry.values()) {
    if (task.status === 'running' && !task.untracked && (task.kind === 'agent' || task.kind === 'workflow')) running++
  }
  return running
}

/**
 * Enumerate background tasks for a session for a "status?" query.
 * Returns the main-process registry snapshot — the real source of truth across
 * subprocess boundaries (the SDK's in-subprocess task tools cannot see tasks
 * from a prior, torn-down subprocess).
 */
export function listBackgroundTasks(this: SessionManager, sessionId: string): RunningBackgroundTask[] {
  const managed = this.sessions.get(sessionId)
  if (!managed) return []
  return Array.from(managed.backgroundTaskRegistry.values())
    .map((t) => ({ ...t }))
    .sort((a, b) => b.startTime - a.startTime)
}
