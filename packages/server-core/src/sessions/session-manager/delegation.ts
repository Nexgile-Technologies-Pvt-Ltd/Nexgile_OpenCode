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

import { clampPermissionMode, getPermissionMode, getThreadBranches, isThreadSession, lookAtThreadBranches, setDelegatedCompletionCallbacks, setDelegatedTurnCap, setSessionKeptApart, setSessionUnwatched, setSessionVerbatim, setTryOutCallbacks } from '@nexgile/shared/agent'
import { isOwnContainer } from '@nexgile/shared/sandbox/settings'
import type { ThreadOwnBranches } from '@nexgile/shared/threads/approvals'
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
  TEAM_NOT_FORMED_NOTES,
  type BackgroundDelivery,
  type DelegatedOutcome,
  getModeBySlug,
  type ModeConfig,
} from '@nexgile/shared/modes'
import { TRY_OUT_MODE_SLUG } from '@nexgile/shared/threads/try-out'
import { retryMessage } from '@nexgile/shared/threads/limits'
import { isModelFailure, nextRunModel } from '@nexgile/shared/threads/run-models'
import {
  blockersOf,
  formatEarlierResultKept,
  formatEndedLeadTeam,
  formatFinishedOnRequest,
  formatRerunResult,
  formatTeamWakeText,
  leadMailBeforeFinish,
  MAX_TEAM_MEMBERS,
  teamBatchTexts,
  teamRegistry,
  type TeamPlanItem,
  type TeamSnapshot,
  type TeamTask,
  type WokenMember,
} from '@nexgile/shared/modes/agent-teams'
import { hasTeamMail, hookDenied, installTeamMail, onTeamMail, holdTeamMail, runTeamTaskHooks, setTeamRunHost, takeTeamMailBlock } from './agent-teams'
import { loadSessionModesFor } from '@nexgile/shared/modes/session-prompt'
import type { DelegationTaskInput, DelegationToolResult, TeamPlanInput } from '@nexgile/session-tools-core'
import { spawnedSessionOptions } from '../spawn-options'
import { subtaskModelsOf } from '../subtask-models'
import type { SessionModelUsed, SessionSubtask, TryOutChildInput, TryOutChildResult } from '../../handlers/session-manager-interface'
import { keepBrowserStorageToSession } from '../../browser/own-storage'
import { isAttendedSession, type ManagedSession } from './managed-session'
import { applyDelegatedModeSettings } from './mode-profiles'
import { sessionModelNow } from './mini-completion'
import { sessionLog } from './runtime'
import { tokenUsageNow } from './turn-usage-count'
import type { SessionManager } from '../SessionManager'
import type { SessionCompletionEvent } from './turn-helpers'
import { budgetEndText } from './budget-end'
import { actsForOf, comesFrom, setWorksFor, spendingOf, worksForOf, type SessionWork } from './turn-persons'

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
  /** CWK-7: another model goes on in place of the one that did not answer. */
  nextModel?: boolean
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
 * The sub-tasks a session waits for, and the ones they wait for in turn (a sub-task that delegated
 * again), nearest first, each with the mode it runs in: the sessions whose prompts hold up its
 * own turn. A project thread shows their prompts as its own asks (THR-22).
 */
export function waitedSubtasksOf(parentId: string): Array<{ sessionId: string; modeSlug: string; modeName?: string }> {
  const out: Array<{ sessionId: string; modeSlug: string; modeName?: string }> = []
  const seen = new Set<string>([parentId])
  const queue = [parentId]
  while (queue.length > 0) {
    const id = queue.shift()!
    for (const pending of pendingByParent.get(id) ?? []) {
      if (seen.has(pending.childId)) continue
      seen.add(pending.childId)
      const name = childRecords.get(pending.childId)?.mode?.name
      out.push({ sessionId: pending.childId, modeSlug: pending.modeSlug, ...(name ? { modeName: name } : {}) })
      queue.push(pending.childId)
    }
  }
  return out
}

/**
 * The sessions waiting for this one's result, up the chain (its delegating chat, that chat's
 * delegating chat, …): those whose turn its prompts hold up.
 */
export function delegatorsOf(childId: string): string[] {
  const out: string[] = []
  const seen = new Set<string>([childId])
  let wave = [childId]
  while (wave.length > 0) {
    const next: string[] = []
    for (const [parentId, set] of pendingByParent) {
      if (seen.has(parentId)) continue
      for (const pending of set) {
        if (!wave.includes(pending.childId)) continue
        seen.add(parentId)
        out.push(parentId)
        next.push(parentId)
        break
      }
    }
    wave = next
  }
  return out
}

/**
 * Whether a project's thread waits on this session: it is the thread, or a sub-task the thread
 * waits for, at any depth. Its prompts then show on the thread (THR-22), so an install it runs
 * can ask the person there (`GuardedModeCheck.asksBeforeInstalls`).
 */
export function threadWaitsOn(sessionId: string): boolean {
  return isThreadSession(sessionId) || delegatorsOf(sessionId).some(id => isThreadSession(id))
}

/**
 * Whether an install of a runtime or of a system package in this session is the person's to allow. On a person's computer, and on a company's own Windows or
 * Mac, in every thread. Not in a workspace's own container: nobody's computer changes there, and the reviewer decides it as in a chat of the same workspace.
 */
export const installWaitsForPerson = (sessionId: string): boolean => !isOwnContainer() && threadWaitsOn(sessionId)

/**
 * HND-07: the branches of the project thread this session works for (it is the thread, or a
 * sub-task the thread waits for), or undefined when it works for none: auto mode leaves every
 * push but the landing push of one of these with the person (`GuardedModeCheck.threadBranches`).
 */
export function threadBranchesOf(sessionId: string): ThreadOwnBranches | undefined {
  const thread = [sessionId, ...delegatorsOf(sessionId)].find(id => isThreadSession(id))
  return thread ? getThreadBranches(thread) ?? { branches: [], worktrees: [] } : undefined
}

/** #2305: looks whether a branch of that thread has another name now (`GuardedModeCheck.lookAtThreadBranches`). */
export async function lookAtThreadBranchesOf(sessionId: string): Promise<void> {
  const thread = [sessionId, ...delegatorsOf(sessionId)].find(id => isThreadSession(id))
  if (thread) await lookAtThreadBranches(thread)
}

/**
 * The parent was stopped: its waiting children are stopped too, and the delegation answers that
 * they were stopped. Called from `cancelProcessing`.
 */
export function stopDelegationsOf(manager: SessionManager, parentId: string): void {
  // A team it leads (G9) ends with it, cancelled, before its members are stopped: they are not
  // the team's last members finishing (Coding Agent Task.dispose)
  if (teamRegistry.leadsActiveTeam(parentId)) teamRegistry.markMemberStopped(parentId)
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
  /** Its mode, to run it again (a team message bringing a finished member back, G-37). */
  mode?: ModeConfig
  task: string
  background: boolean
  status: 'running' | 'completed' | 'stopped' | 'failed'
  /** `completed` without an answer of its own: it was stopped at its turn limit, or ended with no word. */
  isUnanswered?: boolean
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

/**
 * Whether a session is a sub-task in which only the agent that gave it has written so far. What the app asks a model for a person's eyes alone (an emoji
 * on their message, a guess of what they type next) has nobody to read it there. It counts again once a person writes into the sub-task.
 */
export function isOnlyDelegated(managed: ManagedSession): boolean {
  return childRecords.has(managed.id) && managed.messages.filter((m) => m.role === 'user' && !m.hidden && !m.sender).length <= 1
}

/** Why a background member was stopped, when its lead's stop request went unanswered (G-36). */
const stopReasons = new Map<string, string>()

/**
 * A team member's result as its reader gets it: after a message brought it back (G-37) it says it
 * replaces the earlier one, and a background member finishing on its lead's stop request (G-36)
 * says it finished on request (Coding Agent AttemptCompletionTool `delegateToParent`).
 */
function teamMarkedResult(childId: string, result: string): string {
  const stopRequest = childRecords.get(childId)?.background ? teamRegistry.stopRequestFor(childId) : undefined
  const rerun = teamRegistry.rerunOf(childId)
  const marked = rerun ? formatRerunResult(rerun.by, rerun.messageId, result) : result
  return stopRequest ? formatFinishedOnRequest(stopRequest.reason, marked) : marked
}

/** A foreground team batch: its members' latest outcomes, and the runs a team message started again. */
interface TeamBatch {
  results: Map<string, DelegatedOutcome>
  reruns: Set<Promise<void>>
}

const batchOfChild = new Map<string, TeamBatch>()

const teamHosts = new WeakSet<SessionManager>()

/**
 * Make `manager` the owner that brings a finished member back when a message reaches it (G-37,
 * Coding Agent `teamWaker`), and the host the team tools tell about stop requests. This app has no
 * cap on live sub-agents (`subagents.maxLive`), so nothing is refused.
 */
function installTeamHost(manager: SessionManager): void {
  installTeamMail(manager)
  if (teamHosts.has(manager)) return
  teamHosts.add(manager)
  teamRegistry.setWaker(manager, {
    refuse: () => undefined,
    wake: (member) => wakeTeamMember(manager, member),
  })
  setTeamRunHost({
    stopUnanswered(host, request, why) {
      stopReasons.set(request.taskId, why)
      void host.cancelProcessing(request.taskId, true).catch(error =>
        sessionLog.warn(`Agent team: could not stop ${request.name} after an unanswered stop request:`, error))
    },
    hasPendingRun: (sessionId) => [...pendingByParent.values()].some(set => [...set].some(pending => pending.childId === sessionId)),
  })
}

/**
 * Run a finished member again (G-37), with the message that woke it waiting in its mailbox (its
 * turn carries it): a background member as a background run, a batch member back among the
 * children its batch waits for. One that cannot run stays finished (`wakeFailed`).
 */
function wakeTeamMember(manager: SessionManager, member: WokenMember): void {
  try {
    const record = childRecords.get(member.taskId)
    const mode = record?.mode
    if (!record || !mode || !manager.sessions.has(member.taskId)) throw new Error('its session is gone')
    sessionLog.info(`Agent team: a message from ${member.by} brings ${member.name} (${member.taskId}) back to work`)
    if (record.background) {
      runInBackground(manager, record.parentId, member.taskId, mode, formatTeamWakeText())
      return
    }
    const batch = batchOfChild.get(member.taskId)
    if (!batch) throw new Error('its batch is no longer waiting for it')
    const earlier = batch.results.get(member.taskId)
    const run = runOnce(manager, record.parentId, member.taskId, mode, formatTeamWakeText()).then((outcome) => {
      // Stopped before it reported again: its earlier result still stands (Coding Agent `formatEarlierResultKept`)
      const final: DelegatedOutcome = outcome.status !== 'completed' && earlier?.status === 'completed'
        ? { status: 'completed', result: formatEarlierResultKept(delegatedResultBody(mode.slug, outcome), delegatedResultBody(mode.slug, earlier)), viaAttemptCompletion: true }
        : outcome
      batch.results.set(member.taskId, final)
    })
    batch.reruns.add(run)
    void run.finally(() => batch.reruns.delete(run))
  } catch (error) {
    sessionLog.warn(`Agent team: ${member.taskId} could not run again: ${error instanceof Error ? error.message : String(error)}`)
    teamRegistry.wakeFailed(member.taskId)
  }
}

/** Create the child session in its mode, on its mode's profile and effort. */
/** A sub-task does its parent's work, and its parent waits for its answer: at the end of a budget it is told, and asks again when there is money (CTL-1). */
const subtaskWork = (manager: SessionManager, parent: ManagedSession): SessionWork => ({ kind: spendingOf(parent, id => manager.sessions.get(id)).work, goesOnBy: 'sender', from: comesFrom(parent) })

async function startChild(
  manager: SessionManager,
  parent: ManagedSession,
  task: DelegationTaskInput,
  mode: ModeConfig,
  background: boolean,
): Promise<string> {
  // CWK-7: a cloud run names the model of the agents that read for it
  const named = subtaskModelsOf(parent.id)?.of(mode.slug)
  const session = await manager.createSession(parent.workspace.id, {
    ...spawnedSessionOptions({ name: delegatedSessionName(mode, task.message, task.name), modeSlug: mode.slug, ...(named ? { llmConnection: named.connection, model: named.model } : {}) }, parent),
    // The parent's level: an Ask chat's sub-task asks for its own edits too
    permissionMode: clampPermissionMode(undefined, getPermissionMode(parent.id)),
    unattended: !isAttendedSession(parent) || undefined,
  }, { worksFor: worksForOf(parent), work: subtaskWork(manager, parent) })
  const childId = session.id
  childRecords.set(childId, { parentId: parent.id, modeSlug: mode.slug, mode, task: task.message, background, status: 'running' })
  // The mode's model:, the profile it remembers and its effort: (Coding Agent G6, #363)
  const childSession = manager.sessions.get(childId)
  if (childSession) {
    await applyDelegatedModeSettings.call(manager, childSession, mode, { keepsModel: !!named }).catch(error =>
      sessionLog.warn(`Delegation: could not apply mode ${mode.slug}'s profile or effort to sub-task ${childId}:`, error))
  }
  return childId
}

/**
 * CWK-7: the model of a sub-task did not answer. Where the run names another one for its kind, that one goes on, once. True when it does.
 */
async function goesOnWithNextModel(manager: SessionManager, pending: PendingChild, evt: SessionCompletionEvent): Promise<boolean> {
  const { childId, parentId, modeSlug } = pending
  const models = subtaskModelsOf(parentId)
  const given = models?.of(modeSlug)
  const child = manager.sessions.get(childId)
  if (pending.nextModel || !given || !child || evt.reason !== 'error' || evt.refused || !isModelFailure({ code: evt.errorCode, text: evt.errorText || evt.finalText })) return false
  // Another sub-task may have moved to it meanwhile: then this one takes what the run names now
  const next = child.model === given.model ? nextRunModel(given) : given
  if (!next) return false
  pending.nextModel = true
  const silent = child.model
  // Said first: what the one before it used is counted as its own
  if (next !== given) models!.switched(modeSlug, next)
  try {
    await manager.updateSessionModel(childId, child.workspace.id, next.model, next.connection, { remember: false })
    // Stopped meanwhile
    if (!pendingByParent.get(parentId)?.has(pending)) return true
    sessionLog.info(`Delegation: ${silent} did not answer sub-task ${childId}; ${next.model} goes on`)
    await manager.sendMessage(childId, retryMessage({ kind: 'failed', attempt: 1 }), undefined, undefined, { hidden: true })
    return true
  } catch (error) {
    sessionLog.warn(`Delegation: sub-task ${childId} could not go on with ${next.model}:`, error)
    if (next !== given) models!.switched(modeSlug, { ...given, next: undefined })
    return false
  }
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
  if (record) Object.assign(record, { status: 'running', isUnanswered: false })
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
        if (now) {
          now.status = result.status
          now.isUnanswered = (pending.partial !== undefined && pending.result === undefined) || (result.status === 'completed' && !result.result.trim())
        }
        // A member of an Agent Team: its teammates are told it finished (or stopped)
        if (result.status === 'completed') teamRegistry.markMemberFinished(childId, result.result)
        else teamRegistry.markMemberStopped(childId)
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
        pending.result = teamMarkedResult(childId, result)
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
        if (evt.budgetEnd) return pending.settle({ status: 'failed', error: budgetEndText(evt.budgetEnd) })
        if (evt.reason === 'interrupted') return pending.settle({ status: 'stopped' })
        if (evt.reason === 'error' || evt.reason === 'timeout') {
          return void goesOnWithNextModel(manager, pending, evt).then(goesOn => goesOn || pending.settle({ status: 'failed', error: evt.errorText?.trim() || evt.finalText?.trim() || `the turn ended with ${evt.reason}` }))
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
    // Stopped because it did not answer its lead's stop request (G-36): the lead is told so
    const stopReason = stopReasons.get(childId)
    stopReasons.delete(childId)
    const delivery: BackgroundDelivery = outcome.status === 'completed'
      ? { kind: 'result', fromId: childId, mode: mode.slug, text: delegatedResultBody(mode.slug, outcome) }
      : { kind: 'stopped', fromId: childId, mode: mode.slug, text: stopReason ?? backgroundStoppedReason(outcome) }
    // The team the parent led ended with this member (G9): the lead reads its record after the result
    const ended = teamRegistry.takeEndedLeadTeam(parentId)
    const texts = [backgroundDeliveryTexts([delivery])[0]!, ...(ended ? [formatEndedLeadTeam(ended)] : [])]
    deliverToParent(manager, parentId, texts.join('\n\n'), outcome.status === 'stopped')
  }).finally(() => {
    const now = backgroundRuns.get(parentId)
    now?.delete(childId)
    if (now?.size === 0) backgroundRuns.delete(parentId)
  })
  runs.set(childId, run)
}

/**
 * A background delivery reaches the chat that started the sub-task (or, for `/batch`, the chat whose
 * worker finished: batch.ts): at once while it works, as a new turn while it is idle, or with its
 * next message when the person stopped it.
 */
export function deliverToParent(manager: Pick<SessionManager, 'sessions' | 'sendMessage'>, parentId: string, text: string, stopped: boolean): void {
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
  // A team's lead (G9) waits for its members here, and a member's message to it ends the wait:
  // the member may be waiting for its answer (Coding Agent `handOverBackgroundResults`)
  const releaseMail = holdTeamMail(parentId)
  let wake: (() => void) | undefined
  const stopListening = onTeamMail(parentId, () => wake?.())
  try {
    while (backgroundRuns.get(parentId)?.size && !hasTeamMail(parentId)) {
      await new Promise<void>((resolve) => {
        wake = resolve
        void Promise.all([...backgroundRuns.get(parentId)!.values()]).then(() => resolve())
      })
    }
  } finally {
    wake = undefined
    stopListening()
    releaseMail()
    waitingForBackground.delete(parentId)
  }
  const mail = takeTeamMailBlock(parentId)
  if (mail) {
    // What reached it from finished members meanwhile follows the mail
    return [`${leadMailBeforeFinish(arrived.length > 0)}`, mail, ...arrived].join('\n\n')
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

/** A planned item as the registry takes it (Coding Agent `planItemOf`). */
function planItemOf(arg: TeamPlanInput): TeamPlanItem {
  return {
    title: typeof arg.title === 'string' ? arg.title : '',
    note: typeof arg.note === 'string' ? arg.note : null,
    blockedBy: blockersOf(typeof arg.blocked_by === 'string' ? arg.blocked_by : null) ?? null,
  }
}

/** The team this call formed, if it formed one (Coding Agent `formedTeamFor`). */
function formedTeamFor(parentId: string, childId: string | undefined): TeamSnapshot | undefined {
  const snapshot = teamRegistry.snapshotForParent(parentId)
  return childId && snapshot?.members.some(member => member.taskId === childId) ? snapshot : undefined
}

/**
 * Form the Agent Team of a batch whose children are made (Coding Agent `createTeam` in
 * `delegateParentAndOpenParallelChildren` / `startBackgroundBatch`). A team that cannot be formed
 * leaves an independent batch.
 */
function formTeam(
  manager: SessionManager,
  parent: ManagedSession,
  childIds: string[],
  tasks: DelegationTaskInput[],
  modes: ModeConfig[],
  plan: TeamPlanItem[] | undefined,
  lead: boolean,
): void {
  installTeamHost(manager)
  try {
    teamRegistry.createTeam({
      parentTaskId: parent.id,
      members: childIds.map((taskId, i) => ({ taskId, name: tasks[i]!.name, mode: modes[i]!.slug, message: tasks[i]!.message })),
      ...(plan && plan.length > 0 ? { tasks: plan } : {}),
      owner: manager,
      ...(lead ? { lead: { mode: parent.modeSlug ?? 'code' } } : {}),
    })
  } catch (error) {
    sessionLog.warn(`Delegation: could not form an agent team for ${parent.id}; the children run as an independent batch: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/** `new_parallel_tasks`: every child at once; the answer has one section per child. */
export async function delegateNewParallelTasks(
  this: SessionManager,
  parentId: string,
  input: { tasks: DelegationTaskInput[]; team?: boolean; background?: boolean; teamPlan?: TeamPlanInput[] },
): Promise<DelegationToolResult> {
  const parent = this.sessions.get(parentId)
  if (!parent) return { ok: false, error: 'Session not found.' }
  const background = input.background === true
  const teamRequested = input.team === true
  // A chat leads one team at a time, and the team it leads goes on while it works (G9)
  if (teamRequested && teamRegistry.leadsActiveTeam(parentId)) return { ok: false, error: teamBatchTexts.alreadyLeads }
  // A member answers to its own team's lead (or orchestrator): it does not lead a team beside it
  if (teamRequested && background && teamRegistry.isTeamMember(parentId)) return { ok: false, error: teamBatchTexts.memberCannotLead }
  if (teamRequested && input.tasks.length > MAX_TEAM_MEMBERS) return { ok: false, error: teamBatchTexts.tooMany(input.tasks.length) }
  // The list a team starts with (G9), judged in full before anything starts
  let plan: TeamPlanItem[] | undefined
  let plannedTasks: TeamTask[] | undefined
  if (input.teamPlan && input.teamPlan.length > 0) {
    if (!teamRequested) return { ok: false, error: teamBatchTexts.planNeedsTeam }
    plan = input.teamPlan.map(planItemOf)
    const judged = teamRegistry.planTasks(plan)
    if (!judged.ok) return { ok: false, error: teamBatchTexts.planRefused(judged.error) }
    plannedTasks = judged.tasks
  }
  const checked = prepare(this, parent, input.tasks)
  if (!checked.ok) return checked
  // A team of one has nobody to talk to: the child runs on its own
  const formsTeam = teamRequested && input.tasks.length >= 2
  const teamPlan = formsTeam ? plan : undefined
  // TeamTaskCreated judges every planned item, as it judges an item a member adds (G9); one
  // refusal refuses the batch, since other items may wait for it, and nothing has started
  for (const item of formsTeam ? plannedTasks ?? [] : []) {
    const verdict = await runTeamTaskHooks(this, parentId, 'TeamTaskCreated', {
      id: item.id,
      title: item.title,
      status: item.status,
      createdBy: item.createdBy,
      ...(item.note ? { note: item.note } : {}),
      ...(item.blockedBy ? { blockedBy: [...item.blockedBy] } : {}),
    })
    if (verdict.blocked) {
      sessionLog.info(`Session ${parentId}: hook "${verdict.hookId ?? 'unknown'}" refused the planned team item ${item.id} "${item.title}", so the team was not started: ${verdict.reason ?? 'no reason given'}`)
      return { ok: false, error: hookDenied(verdict.hookId, `${verdict.reason ?? 'no reason given'} (team_plan item ${item.id} "${item.title}"; no child was started)`) }
    }
  }

  // G9: beside this chat, which keeps working; each child's result comes as a message. With a
  // team, this chat leads it as its member "lead".
  if (background) {
    const isolated = checked.modes.flatMap((mode, index) => (mode.isolation === 'worktree' ? [input.tasks[index]!.mode] : []))
    if (isolated.length > 0) return { ok: false, error: backgroundBatchIsolationRefusal(isolated) }
    sessionLog.info(`Session ${parentId}: new_parallel_tasks in ${checked.modes.map(mode => mode.slug).join(', ')}, in the background${formsTeam ? ', as an agent team it leads' : ''}`)
    const started: Array<{ taskId: string; mode: string }> = []
    for (const [index, task] of input.tasks.entries()) {
      const mode = checked.modes[index]!
      started.push({ taskId: await startChild(this, parent, task, mode, true), mode: mode.slug })
    }
    if (formsTeam) formTeam(this, parent, started.map(child => child.taskId), input.tasks, checked.modes, teamPlan, true)
    for (const [index, child] of started.entries()) {
      const task = input.tasks[index]!
      runInBackground(this, parentId, child.taskId, checked.modes[index]!, delegatedFirstMessage(task.message, task.todos))
    }
    const team = formsTeam ? formedTeamFor(parentId, started[0]?.taskId) : undefined
    return { ok: true, text: backgroundBatchResult(started, { team, teamRequested, formsTeam, planned: plan !== undefined }) }
  }

  sessionLog.info(`Session ${parentId}: new_parallel_tasks in ${checked.modes.map(mode => mode.slug).join(', ')}${formsTeam ? ', as an agent team' : ''}`)
  // Every child is made first, so a team can form before any of them starts
  const made = await Promise.all(input.tasks.map((task, index) =>
    startChild(this, parent, task, checked.modes[index]!, false).catch((error: unknown) => error instanceof Error ? error : new Error(String(error)))))
  const madeIds = made.filter((id): id is string => typeof id === 'string')
  if (formsTeam && madeIds.length === made.length) formTeam(this, parent, madeIds, input.tasks, checked.modes, teamPlan, false)
  const team = formsTeam ? formedTeamFor(parentId, madeIds[0]) : undefined
  const batch: TeamBatch | undefined = team ? { results: new Map(), reruns: new Set() } : undefined
  if (batch) for (const id of madeIds) batchOfChild.set(id, batch)
  let children: Array<{ id: string; modeSlug: string; outcome: DelegatedOutcome }>
  try {
    children = await Promise.all(input.tasks.map(async (task, index) => {
      const mode = checked.modes[index]!
      const id = made[index]!
      if (typeof id !== 'string') return { id: '(not started)', modeSlug: mode.slug, outcome: { status: 'failed', error: id.message } as DelegatedOutcome }
      const outcome = await runOnce(this, parentId, id, mode, delegatedFirstMessage(task.message, task.todos))
      batch?.results.set(id, outcome)
      return { id, modeSlug: mode.slug, outcome }
    }))
    // Members a team message brought back after they reported (G-37): the batch waits for them too
    while (batch && batch.reruns.size > 0) await Promise.all([...batch.reruns])
  } finally {
    for (const id of madeIds) batchOfChild.delete(id)
  }
  if (batch) children = children.map(child => ({ ...child, outcome: batch.results.get(child.id) ?? child.outcome }))
  // Stopped by the user: every child the stop ended is named, the others hand back their reports
  if (children.some(child => child.outcome.status === 'stopped')) {
    if (team) teamRegistry.dissolveByParent(parentId, 'cancelled')
    const error = describeCancelledBatch(children.map(child => ({
      id: child.id,
      mode: child.modeSlug,
      result: child.outcome.status === 'stopped' ? undefined : delegatedResultBody(child.modeSlug, child.outcome),
    })))
    answerStoppedCall(this, parent, 'new_parallel_tasks', callInput => Array.isArray(callInput.tasks) && callInput.tasks.length === input.tasks.length, error)
    return { ok: false, error }
  }
  // The team's record goes before the children's sections (Coding Agent `formatParallelBatchAggregate`)
  const record = team ? teamRegistry.dissolveByParent(parentId, 'completed') : undefined
  const teamNote = teamRequested && !formsTeam
    ? (plan ? TEAM_NOT_FORMED_NOTES.needsTwoPlan : TEAM_NOT_FORMED_NOTES.needsTwo)
    : formsTeam && !team ? TEAM_NOT_FORMED_NOTES.notFormed : undefined
  return { ok: true, text: formatParallelBatchAggregate(children, { ...(record ? { team: record } : {}), ...(teamNote ? { teamNote } : {}) }) }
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
    await this.sendMessage(childId, text, undefined, undefined, { sender: 'app', actsFor: actsForOf(parent) })
    return { ok: true, text: messageDeliveredToBackground(childId) }
  }

  const customModes = loadSessionModesFor({ workspaceRootPath: parent.workspace.rootPath, workingDirectory: parent.workingDirectory })
  const modeSlug = record?.modeSlug ?? childSession.modeSlug ?? 'code'
  const resolved = resolveDelegationMode(modeSlug, customModes)
  if (!resolved.ok) return { ok: false, error: `Sub-agent ${childId}'s mode "${modeSlug}" is no longer available, so nothing was sent.` }
  const mode = resolved.mode
  if (!record) childRecords.set(childId, { parentId, modeSlug: mode.slug, task: childSession.name ?? '', background: false, status: 'completed' })
  // What it is asked now is asked for the person whose request its parent works on
  setWorksFor(childSession, worksForOf(parent), { ...(childSession.work ?? subtaskWork(this, parent)), from: [...new Set([...childSession.work?.from ?? [], ...comesFrom(parent)])] })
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

/**
 * CWK-4: the agent that tries a change out (`threads/try-out.ts`), as a sub-task of the thread's chat: it counts for what the thread
 * costs, a person can open it, and Stop stops it. It knows nothing of its parent's work: no memory, no source, no file (its folder is
 * its own), no other chat of the workspace. Nobody watches it, and no message to it is anybody's words.
 */
export async function tryOutInChild(this: SessionManager, parentId: string, input: TryOutChildInput): Promise<TryOutChildResult> {
  const parent = this.sessions.get(parentId)
  const mode = getModeBySlug(TRY_OUT_MODE_SLUG)
  if (!parent || !mode) throw new Error('Session not found.')
  // A try can begin after the parent's turn too, when a Stop of an earlier turn may still be written down
  const working = parent.isProcessing
  const named = subtaskModelsOf(parentId)?.of(mode.slug)
  const { id: childId } = await this.createSession(parent.workspace.id, {
    ...spawnedSessionOptions({
      name: input.name, modeSlug: mode.slug, enabledSourceSlugs: [], workingDirectory: 'none', codingMode: false, ...(named ? { llmConnection: named.connection, model: named.model } : {}),
    }, parent),
    memoryEnabled: false,
    permissionMode: 'safe',
    unattended: true,
  }, { worksFor: worksForOf(parent), work: subtaskWork(this, parent) })
  childRecords.set(childId, { parentId, modeSlug: mode.slug, mode, task: input.name, background: false, status: 'running' })
  setTryOutCallbacks(childId, input.tools)
  setSessionUnwatched(childId, true)
  setSessionKeptApart(childId, true)
  setSessionVerbatim(childId, true)
  // Nobody is signed in when it begins, and no basket of the last try is there
  keepBrowserStorageToSession(childId, true)
  let cut: 'timeout' | 'stopped' | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  const end = (why: 'timeout' | 'stopped') => {
    cut ??= why
    for (const pending of pendingByParent.get(parentId) ?? []) if (pending.childId === childId) pending.settle({ status: 'stopped' })
    void this.cancelProcessing(childId, true).catch(error => sessionLog.warn(`Delegation: could not stop ${childId}, which tries a change out:`, error))
  }
  const stop = () => end('stopped')
  try {
    const message = await input.opened(childId)
    sessionLog.info(`Session ${parentId}: its change is tried out in ${childId}`)
    // Asked for before the wait, so that a Stop that came while the browser opened ends it too
    if (input.signal?.aborted || (working && parent.stopRequested)) return { sessionId: childId, ended: 'stopped', text: '' }
    const run = runOnce(this, parentId, childId, mode, message)
    timer = setTimeout(() => end('timeout'), input.timeoutMs)
    input.signal?.addEventListener('abort', stop, { once: true })
    const outcome = await run
    return {
      sessionId: childId,
      ended: cut ?? outcome.status,
      text: outcome.status === 'completed' ? outcome.result : outcome.status === 'failed' ? outcome.error : '',
    }
  } finally {
    if (timer) clearTimeout(timer)
    input.signal?.removeEventListener('abort', stop)
    const record = childRecords.get(childId)
    if (record?.status === 'running') record.status = 'stopped'
    setTryOutCallbacks(childId, undefined)
    await input.closed(childId).catch(error => sessionLog.warn(`Delegation: what ${childId} used was not put away:`, error))
    keepBrowserStorageToSession(childId, false)
  }
}

/** The sessions that `parentId`'s chat started as its sub-tasks, oldest first. */
function subtaskSessions(manager: Pick<SessionManager, 'sessions'>, parentId: string): ManagedSession[] {
  return [...manager.sessions.values()].filter(session => (childRecords.get(session.id)?.parentId ?? session.parentSessionId) === parentId)
}

/**
 * CWK-2: a chat's sub-tasks and what each read, for the steps of a cloud run. How one ended is known only to the process that
 * ran it: one from before a restart that no longer works counts as stopped, and so does one that never answered.
 */
export function subtasksOf(this: SessionManager, sessionId: string): SessionSubtask[] {
  return subtaskSessions(this, sessionId).map(session => {
    const record = childRecords.get(session.id)
    const read = session.messages.flatMap(message => {
      if (message.role !== 'tool' || message.isError || message.toolStatus !== 'completed' || message.toolName?.toLowerCase() !== 'read') return []
      const input = (message.toolInput ?? {}) as Record<string, unknown>
      const path = input.file_path ?? input.path
      return typeof path === 'string' && path.trim() ? [path.trim()] : []
    })
    return { id: session.id, mode: record?.modeSlug ?? session.modeSlug ?? '', status: record?.isUnanswered ? 'stopped' : record?.status ?? (session.isProcessing ? 'running' : 'stopped'), read: [...new Set(read)] }
  })
}

/** CWK-7: which model a chat and each of its sub-tasks, and theirs, work with, and what each has used. One that has done nothing yet is left out. */
export function modelsUsedBy(this: SessionManager, sessionId: string): SessionModelUsed[] {
  const own = this.sessions.get(sessionId)
  if (!own) return []
  const used: SessionModelUsed[] = []
  const seen = new Set<string>()
  const add = (session: ManagedSession, mode: string | undefined) => {
    if (seen.has(session.id)) return
    seen.add(session.id)
    const usage = tokenUsageNow(session)
    const model = sessionModelNow(session)
    if (usage && model && (usage.outputTokens > 0 || usage.costUsd > 0)) {
      used.push({ id: session.id, ...(mode ? { mode } : {}), model, usd: usage.costUsd, tokens: usage.outputTokens, ...(session.createdAt ? { since: new Date(session.createdAt).toISOString() } : {}) })
    }
    // What a sub-task hands on is part of what it was sent for
    for (const child of subtaskSessions(this, session.id)) add(child, mode ?? childRecords.get(child.id)?.modeSlug ?? child.modeSlug)
  }
  add(own, undefined)
  return used
}

/** CWK-2: what a chat and its sub-tasks, and theirs, have cost; undefined when the chat is not known or nothing was counted yet. */
export function costWithSubtasks(this: SessionManager, sessionId: string): number | undefined {
  const own = this.sessions.get(sessionId)
  if (!own) return undefined
  const costs: number[] = []
  const seen = new Set<string>()
  const add = (session: ManagedSession) => {
    if (seen.has(session.id)) return
    seen.add(session.id)
    const cost = tokenUsageNow(session)?.costUsd
    if (cost !== undefined) costs.push(cost)
    for (const child of subtaskSessions(this, session.id)) add(child)
  }
  add(own)
  return costs.length ? costs.reduce((sum, cost) => sum + cost, 0) : undefined
}
