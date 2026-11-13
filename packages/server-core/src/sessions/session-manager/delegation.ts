/**
 * Delegation into modes (MSH-07): `new_task` and `new_parallel_tasks` start child sessions of the
 * calling session in the named modes and wait for their results; a child hands its result back
 * with `attempt_completion`.
 *
 * - A child is an ordinary session of the workspace with `parentSessionId` set, so the sidebar
 *   lists it under its parent. It runs in its mode, in the parent's folder and connection, at the
 *   parent's permission level (it asks for its own edits and commands in Ask).
 * - The calling tool waits until every child has reported. A turn that ends without
 *   `attempt_completion` is reminded once; a second one hands back its last reply.
 * - Stopping the parent stops its children, and the call answers that they were stopped.
 * - The user's Stop on a sub-task stops the whole chain (Coding Agent `cancelTask({ stopChain })`):
 *   the chat that delegated it stops too, with the rest of its batch, and so on up; each
 *   delegating call answers that the user stopped it, and nothing resumes or delegates again.
 * - Pure rules and texts: `@nexgile/shared/modes` (`modes/delegation.ts`).
 */

import { clampPermissionMode, getPermissionMode, setDelegatedCompletionCallbacks } from '@nexgile/shared/agent'
import {
  ATTEMPT_COMPLETION_ACK,
  ATTEMPT_COMPLETION_NUDGE,
  delegatedFirstMessage,
  delegatedResultBody,
  delegatedSessionName,
  delegationDepth,
  depthLimitRefusal,
  describeCancelledBatch,
  formatParallelBatchAggregate,
  formatSubtaskResult,
  MAX_DELEGATION_DEPTH,
  resolveDelegationMode,
  stoppedSubtaskToolResult,
  type DelegatedOutcome,
  type ModeConfig,
} from '@nexgile/shared/modes'
import { loadSessionModesFor } from '@nexgile/shared/modes/session-prompt'
import type { DelegationTaskInput, DelegationToolResult } from '@nexgile/session-tools-core'
import { spawnedSessionOptions } from '../spawn-options'
import { isAttendedSession, type ManagedSession } from './managed-session'
import { sessionLog } from './runtime'
import type { SessionManager } from '../SessionManager'
import type { SessionCompletionEvent } from './turn-helpers'

/** How long after a turn's completion a child is checked again (a mode switch or a queued message may start a new turn). */
const SETTLE_MS = 300

interface PendingChild {
  childId: string
  parentId: string
  modeSlug: string
  /** What `attempt_completion` said, once it was called. */
  result?: string
  nudged: boolean
  settle(outcome: DelegatedOutcome): void
}

/** The children each parent is waiting for, so a Stop of the parent stops them. */
const pendingByParent = new Map<string, Set<PendingChild>>()

function trackPending(pending: PendingChild): void {
  let set = pendingByParent.get(pending.parentId)
  if (!set) pendingByParent.set(pending.parentId, set = new Set())
  set.add(pending)
}

function untrackPending(pending: PendingChild): void {
  const set = pendingByParent.get(pending.parentId)
  set?.delete(pending)
  if (set?.size === 0) pendingByParent.delete(pending.parentId)
}

/** The sub-tasks a session is waiting for (tests and diagnostics). */
export function pendingDelegationsOf(parentId: string): string[] {
  return [...(pendingByParent.get(parentId) ?? [])].map(pending => pending.childId)
}

/**
 * The parent was stopped: its waiting children are stopped too, and the delegation answers that
 * they were stopped. Called from `cancelProcessing`.
 */
export function stopDelegationsOf(manager: SessionManager, parentId: string): void {
  const set = pendingByParent.get(parentId)
  if (!set) return
  for (const pending of [...set]) {
    pending.settle({ status: 'stopped' })
    void manager.cancelProcessing(pending.childId, true).catch(error =>
      sessionLog.warn(`Delegation: could not stop sub-task ${pending.childId}:`, error))
  }
}

/**
 * The user stopped a sub-task: the chain above it stops with it (Coding Agent `stopChain`). The chat
 * waiting for it is stopped like a Stop of its own, which stops the rest of its batch and, when it
 * is a sub-task too, the chat above it. Called from `cancelProcessing` for the user's Stop only.
 */
export function stopChainAbove(manager: SessionManager, childId: string): void {
  for (const set of pendingByParent.values()) {
    for (const pending of set) {
      if (pending.childId !== childId) continue
      pending.settle({ status: 'stopped' })
      sessionLog.info(`Delegation: the user stopped sub-task ${childId}; stopping ${pending.parentId}, which delegated it`)
      void manager.cancelProcessing(pending.parentId).catch(error =>
        sessionLog.warn(`Delegation: could not stop ${pending.parentId} after its sub-task was stopped:`, error))
      return
    }
  }
}

/**
 * A delegating chat stopped with its sub-tasks: its turn ends before the call's answer can reach it,
 * so the answer is written on the call's row (as the Coding Agent writes the stopped delegation's
 * outcome into the parent's history), and the row no longer reads as running.
 */
function answerStoppedCall(
  manager: SessionManager,
  parent: ManagedSession,
  tool: 'new_task' | 'new_parallel_tasks',
  matches: (input: Record<string, unknown>) => boolean,
  text: string,
): void {
  if (!parent.stopRequested) return
  const row = [...parent.messages].reverse().find(message =>
    message.role === 'tool'
    && message.toolStatus === 'executing'
    && (message.toolName === tool || message.toolName?.endsWith(`__${tool}`))
    && matches((message.toolInput ?? {}) as Record<string, unknown>))
  if (!row?.toolUseId) return
  row.toolResult = text
  row.toolStatus = 'error'
  row.isError = true
  manager.sendEvent({
    type: 'tool_result',
    sessionId: parent.id,
    toolUseId: row.toolUseId,
    toolName: row.toolName ?? tool,
    result: text,
    turnId: row.turnId,
    isError: true,
    timestamp: row.timestamp,
  }, parent.workspace.id)
  manager.persistSession(parent)
}

/** Start one child and resolve with how it ended. */
async function runChild(
  manager: SessionManager,
  parent: ManagedSession,
  task: DelegationTaskInput,
  mode: ModeConfig,
  onStarted: (childId: string) => void,
): Promise<{ id: string; modeSlug: string; outcome: DelegatedOutcome }> {
  const session = await manager.createSession(parent.workspace.id, {
    ...spawnedSessionOptions({ name: delegatedSessionName(mode, task.message, task.name), modeSlug: mode.slug }, parent),
    // The parent's level: an Ask chat's sub-task asks for its own edits too
    permissionMode: clampPermissionMode(undefined, getPermissionMode(parent.id)),
    unattended: !isAttendedSession(parent) || undefined,
  })
  const childId = session.id
  onStarted(childId)

  const outcome = await new Promise<DelegatedOutcome>((resolve) => {
    let done = false
    let unsubscribe: (() => void) | undefined
    const pending: PendingChild = {
      childId,
      parentId: parent.id,
      modeSlug: mode.slug,
      nudged: false,
      settle(result) {
        if (done) return
        done = true
        unsubscribe?.()
        untrackPending(pending)
        setDelegatedCompletionCallbacks(childId, undefined)
        resolve(result)
      },
    }
    trackPending(pending)
    setDelegatedCompletionCallbacks(childId, {
      async complete(result: string) {
        pending.result = result
        return { message: ATTEMPT_COMPLETION_ACK }
      },
    })

    const onComplete = (evt: SessionCompletionEvent) => {
      if (evt.sessionId !== childId || done) return
      setTimeout(() => {
        if (done) return
        const child = manager.sessions.get(childId)
        if (!child) return pending.settle({ status: 'stopped' })
        // A switch_mode continuation or a message the person sent: wait for that turn
        if (child.isProcessing || child.messageQueue.length > 0) return
        if (pending.result !== undefined) {
          return pending.settle({ status: 'completed', result: pending.result, viaAttemptCompletion: true })
        }
        if (evt.reason === 'interrupted') return pending.settle({ status: 'stopped' })
        if (evt.reason === 'error' || evt.reason === 'timeout') {
          return pending.settle({ status: 'failed', error: evt.finalText?.trim() || `the turn ended with ${evt.reason}` })
        }
        if (!pending.nudged) {
          pending.nudged = true
          manager.sendMessage(childId, ATTEMPT_COMPLETION_NUDGE, undefined, undefined, { hidden: true }).catch(() =>
            pending.settle({ status: 'completed', result: evt.finalText ?? '', viaAttemptCompletion: false }))
          return
        }
        pending.settle({ status: 'completed', result: evt.finalText ?? '', viaAttemptCompletion: false })
      }, SETTLE_MS)
    }
    unsubscribe = manager.onSessionComplete(onComplete)

    manager.sendMessage(childId, delegatedFirstMessage(task.message, task.todos)).catch(err => {
      sessionLog.error(`Delegation: the first message to sub-task ${childId} failed:`, err)
      pending.settle({ status: 'failed', error: err instanceof Error ? err.message : String(err) })
    })
  })
  return { id: childId, modeSlug: mode.slug, outcome }
}

/** Check the call (modes, depth) before any child starts. */
function prepare(
  manager: SessionManager,
  parent: ManagedSession,
  tasks: DelegationTaskInput[],
): { ok: true; modes: ModeConfig[] } | { ok: false; error: string } {
  const depth = delegationDepth(parent.id, id => manager.sessions.get(id)?.parentSessionId)
  if (depth >= MAX_DELEGATION_DEPTH) return { ok: false, error: depthLimitRefusal(depth) }
  const customModes = loadSessionModesFor({ workspaceRootPath: parent.workspace.rootPath, workingDirectory: parent.workingDirectory })
  const modes: ModeConfig[] = []
  for (const task of tasks) {
    const resolved = resolveDelegationMode(task.mode, customModes)
    if (!resolved.ok) return { ok: false, error: `${resolved.error} No sub-task was started.` }
    modes.push(resolved.mode)
  }
  return { ok: true, modes }
}

/** `new_task`: one child; the answer is its result. */
export async function delegateNewTask(
  this: SessionManager,
  parentId: string,
  task: DelegationTaskInput,
): Promise<DelegationToolResult> {
  const parent = this.sessions.get(parentId)
  if (!parent) return { ok: false, error: 'Session not found.' }
  const checked = prepare(this, parent, [task])
  if (!checked.ok) return checked
  const mode = checked.modes[0]!
  sessionLog.info(`Session ${parentId}: new_task in ${mode.slug}`)
  const child = await runChild(this, parent, task, mode, () => {})
  if (child.outcome.status === 'stopped') {
    const error = stoppedSubtaskToolResult(child.id)
    answerStoppedCall(this, parent, 'new_task', input => input.message === task.message && input.mode === task.mode, error)
    return { ok: false, error }
  }
  return { ok: true, text: formatSubtaskResult(child.id, child.modeSlug, child.outcome) }
}

/** `new_parallel_tasks`: every child at once; the answer has one section per child. */
export async function delegateNewParallelTasks(
  this: SessionManager,
  parentId: string,
  input: { tasks: DelegationTaskInput[]; team?: boolean },
): Promise<DelegationToolResult> {
  const parent = this.sessions.get(parentId)
  if (!parent) return { ok: false, error: 'Session not found.' }
  const checked = prepare(this, parent, input.tasks)
  if (!checked.ok) return checked
  sessionLog.info(`Session ${parentId}: new_parallel_tasks in ${checked.modes.map(mode => mode.slug).join(', ')}`)
  const children = await Promise.all(input.tasks.map((task, index) =>
    runChild(this, parent, task, checked.modes[index]!, () => {}).catch(error => ({
      id: '(not started)',
      modeSlug: checked.modes[index]!.slug,
      outcome: { status: 'failed', error: error instanceof Error ? error.message : String(error) } as DelegatedOutcome,
    }))))
  // Stopped by the user: every child the stop ended is named, the others hand back their reports
  if (children.some(child => child.outcome.status === 'stopped')) {
    const error = describeCancelledBatch(children.map(child => ({
      id: child.id,
      mode: child.modeSlug,
      result: child.outcome.status === 'stopped' ? undefined : delegatedResultBody(child.modeSlug, child.outcome),
    })))
    answerStoppedCall(this, parent, 'new_parallel_tasks', callInput => Array.isArray(callInput.tasks) && callInput.tasks.length === input.tasks.length, error)
    return { ok: false, error }
  }
  return { ok: true, text: formatParallelBatchAggregate(children, { teamRequested: input.team === true }) }
}
