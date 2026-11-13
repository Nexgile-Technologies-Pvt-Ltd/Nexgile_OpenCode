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

import { clampPermissionMode, getPermissionMode, setDelegatedCompletionCallbacks, setDelegatedTurnCap } from '@nexgile/shared/agent'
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
  partialResultAtTurnCap,
  resolveDelegationMode,
  stoppedSubtaskToolResult,
  backgroundDeliveryTexts,
  backgroundBatchIsolationRefusal,
  backgroundBatchResult,
  backgroundIsolationRefusal,
  backgroundStartedResult,
  backgroundStoppedReason,
  BACKGROUND_RESULTS_BEFORE_FINISH,
  followUpText,
  messageDeliveredToBackground,
  messageResumedBackground,
  messageTaskRefusal,
  type BackgroundDelivery,
  type DelegatedOutcome,
  type ModeConfig,
} from '@nexgile/shared/modes'
import { loadSessionModesFor } from '@nexgile/shared/modes/session-prompt'
import type { DelegationTaskInput, DelegationToolResult } from '@nexgile/session-tools-core'
import { spawnedSessionOptions } from '../spawn-options'
import { isAttendedSession, type ManagedSession } from './managed-session'
import { applyDelegatedModeSettings } from './mode-profiles'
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
  /** The partial result, once the run reached its mode's turn limit. */
  partial?: string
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
  // Nobody waits for a background sub-task: its parent is told it stopped, and goes on
  if (childRecords.get(childId)?.background) return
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
  tool: 'new_task' | 'new_parallel_tasks' | 'message_task',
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

/** What this window knows of a sub-task it started: for message_task and background results. */
interface ChildRecord {
  parentId: string
  modeSlug: string
  task: string
  background: boolean
  status: 'running' | 'completed' | 'stopped' | 'failed'
}

const childRecords = new Map<string, ChildRecord>()

/** The background sub-tasks each chat waits for to finish (attempt_completion waits on them). */
const backgroundRuns = new Map<string, Map<string, Promise<void>>>()

/** Deliveries a chat reads with its next message (it was stopped, so nothing woke it). */
const backgroundInbox = new Map<string, string[]>()

/** While attempt_completion waits on its background sub-tasks: what reached the chat meanwhile. */
const waitingForBackground = new Map<string, string[]>()

/** Deliveries waiting for a chat's next message, taken once (send-message.ts adds them to the turn). */
export function takeBackgroundInbox(sessionId: string): string | undefined {
  const texts = backgroundInbox.get(sessionId)
  if (!texts?.length) return undefined
  backgroundInbox.delete(sessionId)
  return texts.join('\n\n')
}

/** Whether a session is a sub-task running in the background (it asks nobody for approval). */
export function isBackgroundSubtask(sessionId: string): boolean {
  const record = childRecords.get(sessionId)
  return record?.background === true && record.status === 'running'
}

/** Create the child session in its mode, on its mode's profile and effort. */
async function startChild(
  manager: SessionManager,
  parent: ManagedSession,
  task: DelegationTaskInput,
  mode: ModeConfig,
  background: boolean,
): Promise<string> {
  const session = await manager.createSession(parent.workspace.id, {
    ...spawnedSessionOptions({ name: delegatedSessionName(mode, task.message, task.name), modeSlug: mode.slug }, parent),
    // The parent's level: an Ask chat's sub-task asks for its own edits too
    permissionMode: clampPermissionMode(undefined, getPermissionMode(parent.id)),
    unattended: !isAttendedSession(parent) || undefined,
  })
  const childId = session.id
  childRecords.set(childId, { parentId: parent.id, modeSlug: mode.slug, task: task.message, background, status: 'running' })
  // The mode's model:, the profile it remembers and its effort: (Coding Agent G6, #363)
  const childSession = manager.sessions.get(childId)
  if (childSession) {
    await applyDelegatedModeSettings.call(manager, childSession, mode).catch(error =>
      sessionLog.warn(`Delegation: could not apply mode ${mode.slug}'s profile or effort to sub-task ${childId}:`, error))
  }
  return childId
}

/**
 * One run of a sub-task: send it `message` and resolve with how the run ended (its
 * attempt_completion result, its last reply, a partial result at its turn limit, stopped, failed).
 * A sub-task run again with message_task is a new run: its turn count starts again.
 */
function runOnce(
  manager: SessionManager,
  parentId: string,
  childId: string,
  mode: ModeConfig,
  message: string,
): Promise<DelegatedOutcome> {
  const record = childRecords.get(childId)
  if (record) record.status = 'running'
  return new Promise<DelegatedOutcome>((resolve) => {
    let done = false
    let unsubscribe: (() => void) | undefined
    const pending: PendingChild = {
      childId,
      parentId,
      modeSlug: mode.slug,
      nudged: false,
      settle(result) {
        if (done) return
        done = true
        unsubscribe?.()
        untrackPending(pending)
        setDelegatedCompletionCallbacks(childId, undefined)
        setDelegatedTurnCap(childId, undefined)
        const now = childRecords.get(childId)
        if (now) now.status = result.status
        resolve(result)
      },
    }
    trackPending(pending)
    // maxTurns (G6): past its requests the run stops and hands back what it has, marked partial
    const maxTurns = mode.maxTurns
    if (maxTurns !== undefined) {
      setDelegatedTurnCap(childId, {
        maxTurns,
        onReached() {
          const child = manager.sessions.get(childId)
          const lastText = child ? lastAssistantText(child) : undefined
          const result = partialResultAtTurnCap({ maxTurns, childTaskId: childId, lastText, canMessage: true })
          sessionLog.info(`Delegation: sub-task ${childId} reached its turn limit (maxTurns: ${maxTurns}); stopping it`)
          pending.partial = result
          void manager.cancelProcessing(childId, true)
            .catch(error => sessionLog.warn(`Delegation: could not stop sub-task ${childId} at its turn limit:`, error))
            .finally(() => pending.settle({ status: 'completed', result, viaAttemptCompletion: true }))
        },
      })
    }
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
        if (pending.partial !== undefined) return pending.settle({ status: 'completed', result: pending.partial, viaAttemptCompletion: true })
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

    manager.sendMessage(childId, message).catch(err => {
      sessionLog.error(`Delegation: the message to sub-task ${childId} failed:`, err)
      pending.settle({ status: 'failed', error: err instanceof Error ? err.message : String(err) })
    })
  })
}

/** Start one child and resolve with how it ended. */
async function runChild(
  manager: SessionManager,
  parent: ManagedSession,
  task: DelegationTaskInput,
  mode: ModeConfig,
): Promise<{ id: string; modeSlug: string; outcome: DelegatedOutcome }> {
  const childId = await startChild(manager, parent, task, mode, false)
  const outcome = await runOnce(manager, parent.id, childId, mode, delegatedFirstMessage(task.message, task.todos))
  return { id: childId, modeSlug: mode.slug, outcome }
}

/**
 * A run of a background sub-task (G3): beside its parent, which keeps working. How it ended
 * reaches the parent as a message: at once while it works or waits in attempt_completion, as a
 * new turn while it is idle, or with its next message when the person stopped it.
 */
function runInBackground(manager: SessionManager, parentId: string, childId: string, mode: ModeConfig, message: string): void {
  let runs = backgroundRuns.get(parentId)
  if (!runs) backgroundRuns.set(parentId, runs = new Map())
  const run = runOnce(manager, parentId, childId, mode, message).then((outcome) => {
    const delivery: BackgroundDelivery = outcome.status === 'completed'
      ? { kind: 'result', fromId: childId, mode: mode.slug, text: delegatedResultBody(mode.slug, outcome) }
      : { kind: 'stopped', fromId: childId, mode: mode.slug, text: backgroundStoppedReason(outcome) }
    deliverToParent(manager, parentId, backgroundDeliveryTexts([delivery])[0]!, outcome.status === 'stopped')
  }).finally(() => {
    const now = backgroundRuns.get(parentId)
    now?.delete(childId)
    if (now?.size === 0) backgroundRuns.delete(parentId)
  })
  runs.set(childId, run)
}

/** A background delivery reaches the chat that started the sub-task. */
function deliverToParent(manager: SessionManager, parentId: string, text: string, stopped: boolean): void {
  const waiting = waitingForBackground.get(parentId)
  if (waiting) {
    waiting.push(text)
    return
  }
  const parent = manager.sessions.get(parentId)
  if (!parent) return
  // Stopped with its parent, or the person stopped the parent: nothing wakes it
  if (stopped && parent.stopRequested) {
    backgroundInbox.set(parentId, [...(backgroundInbox.get(parentId) ?? []), text])
    return
  }
  // `sender: 'app'`: not shown, and a turn that is running reads it at its next step
  manager.sendMessage(parentId, text, undefined, undefined, { sender: 'app' }).catch((error) => {
    sessionLog.warn(`Delegation: could not hand a background result to ${parentId}; it reads it with its next message:`, error)
    backgroundInbox.set(parentId, [...(backgroundInbox.get(parentId) ?? []), text])
  })
}

/**
 * attempt_completion of a chat with background sub-tasks still working (Coding Agent
 * `handOverBackgroundResults`): wait for them, then refuse with what they sent, so the chat takes
 * it into account and completes again. Undefined when it has none.
 */
export async function waitForBackgroundSubtasks(parentId: string): Promise<string | undefined> {
  const runs = backgroundRuns.get(parentId)
  const inbox = takeBackgroundInbox(parentId)
  if (!runs?.size && !inbox) return undefined
  const arrived: string[] = inbox ? [inbox] : []
  waitingForBackground.set(parentId, arrived)
  try {
    while (backgroundRuns.get(parentId)?.size) await Promise.all([...backgroundRuns.get(parentId)!.values()])
  } finally {
    waitingForBackground.delete(parentId)
  }
  return arrived.length > 0 ? `${BACKGROUND_RESULTS_BEFORE_FINISH}\n\n${arrived.join('\n\n')}` : undefined
}

/** The sub-task's last words: its latest reply text, where its work stood. */
function lastAssistantText(child: ManagedSession): string | undefined {
  for (let i = child.messages.length - 1; i >= 0; i--) {
    const message = child.messages[i]!
    if (message.role === 'assistant' && typeof message.content === 'string' && message.content.trim()) return message.content
  }
  return undefined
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
  // G3: asked for by the call, or by the mode's own background: true
  if (task.background === true || mode.background === true) {
    if (mode.isolation === 'worktree') return { ok: false, error: backgroundIsolationRefusal(task.mode) }
    sessionLog.info(`Session ${parentId}: new_task in ${mode.slug}, in the background`)
    const childId = await startChild(this, parent, task, mode, true)
    runInBackground(this, parentId, childId, mode, delegatedFirstMessage(task.message, task.todos))
    return { ok: true, text: backgroundStartedResult(childId, mode.slug) }
  }
  sessionLog.info(`Session ${parentId}: new_task in ${mode.slug}`)
  const child = await runChild(this, parent, task, mode)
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
  input: { tasks: DelegationTaskInput[]; team?: boolean; background?: boolean },
): Promise<DelegationToolResult> {
  const parent = this.sessions.get(parentId)
  if (!parent) return { ok: false, error: 'Session not found.' }
  const checked = prepare(this, parent, input.tasks)
  if (!checked.ok) return checked
  // G9: beside this chat, which keeps working; each child's result comes as a message
  if (input.background === true) {
    const isolated = checked.modes.flatMap((mode, index) => (mode.isolation === 'worktree' ? [input.tasks[index]!.mode] : []))
    if (isolated.length > 0) return { ok: false, error: backgroundBatchIsolationRefusal(isolated) }
    sessionLog.info(`Session ${parentId}: new_parallel_tasks in ${checked.modes.map(mode => mode.slug).join(', ')}, in the background`)
    const started: Array<{ taskId: string; mode: string }> = []
    for (const [index, task] of input.tasks.entries()) {
      const mode = checked.modes[index]!
      const childId = await startChild(this, parent, task, mode, true)
      runInBackground(this, parentId, childId, mode, delegatedFirstMessage(task.message, task.todos))
      started.push({ taskId: childId, mode: mode.slug })
    }
    return { ok: true, text: backgroundBatchResult(started) }
  }
  sessionLog.info(`Session ${parentId}: new_parallel_tasks in ${checked.modes.map(mode => mode.slug).join(', ')}`)
  const children = await Promise.all(input.tasks.map((task, index) =>
    runChild(this, parent, task, checked.modes[index]!).catch(error => ({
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

/**
 * `message_task` (Coding Agent G4): a follow-up to one of the caller's own sub-agents. A finished
 * one runs again with its whole conversation and its new result is the answer (in the background,
 * it comes as a message); a background one still working reads it on its next step.
 */
export async function delegateMessageTask(
  this: SessionManager,
  parentId: string,
  input: { taskId: string; message: string },
): Promise<DelegationToolResult> {
  const parent = this.sessions.get(parentId)
  if (!parent) return { ok: false, error: 'Session not found.' }
  const childId = input.taskId
  const childSession = this.sessions.get(childId)
  const record = childRecords.get(childId)
  const childParent = record?.parentId ?? childSession?.parentSessionId
  const ownChildren = [...this.sessions.values()]
    .filter(session => (childRecords.get(session.id)?.parentId ?? session.parentSessionId) === parentId)
    .map(session => {
      const own = childRecords.get(session.id)
      return { id: session.id, mode: own?.modeSlug ?? session.modeSlug, status: own?.status ?? (session.isProcessing ? 'running' : 'completed'), task: own?.task ?? session.name }
    })
  const background = record?.background === true
  const live = !!childSession?.isProcessing || [...(pendingByParent.get(parentId) ?? [])].some(pending => pending.childId === childId)
  const refusal = messageTaskRefusal({
    callerId: parentId,
    childId,
    child: childSession ? { id: childId, parentId: childParent } : undefined,
    ownChildren,
    live,
    background,
  })
  if (refusal || !childSession) return { ok: false, error: refusal ?? `No task has the id "${childId}".` }

  // A background sub-agent still working: the message reaches it at its next step
  if (background && record?.status === 'running') {
    const text = backgroundDeliveryTexts([{ kind: 'message', fromId: parentId, text: input.message }])[0]!
    await this.sendMessage(childId, text, undefined, undefined, { sender: 'app' })
    return { ok: true, text: messageDeliveredToBackground(childId) }
  }

  const customModes = loadSessionModesFor({ workspaceRootPath: parent.workspace.rootPath, workingDirectory: parent.workingDirectory })
  const modeSlug = record?.modeSlug ?? childSession.modeSlug ?? 'code'
  const resolved = resolveDelegationMode(modeSlug, customModes)
  if (!resolved.ok) return { ok: false, error: `Sub-agent ${childId}'s mode "${modeSlug}" is no longer available, so nothing was sent.` }
  const mode = resolved.mode
  if (!record) childRecords.set(childId, { parentId, modeSlug: mode.slug, task: childSession.name ?? '', background: false, status: 'completed' })
  sessionLog.info(`Session ${parentId}: message_task to ${childId}${background ? ' (background)' : ''}`)

  if (background) {
    runInBackground(this, parentId, childId, mode, followUpText(input.message))
    return { ok: true, text: messageResumedBackground(childId) }
  }
  const outcome = await runOnce(this, parentId, childId, mode, followUpText(input.message))
  if (outcome.status === 'stopped') {
    const error = stoppedSubtaskToolResult(childId)
    answerStoppedCall(this, parent, 'message_task', callInput => callInput.task_id === childId, error)
    return { ok: false, error }
  }
  return { ok: true, text: formatSubtaskResult(childId, mode.slug, outcome) }
}
