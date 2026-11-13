/**
 * Pending plan execution state and plan acceptance.
 *
 * Part of SessionManager, split out of SessionManager.ts (issue #90). Functions that take
 * `this: SessionManager` are the bodies of SessionManager methods; the class delegates to them.
 */

import { planExecutionMode } from '@nexgile/shared/agent'
import {
  setPendingPlanExecution as setStoredPendingPlanExecution,
  markCompactionComplete as markStoredCompactionComplete,
  markPendingPlanExecutionDispatched as markStoredPendingPlanExecutionDispatched,
  clearPendingPlanExecution as clearStoredPendingPlanExecution,
  getPendingPlanExecution as getStoredPendingPlanExecution,
} from '@nexgile/shared/sessions'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve as resolvePath } from 'node:path'
import {
  cleanPlanReview,
  planFreeTextGuidance,
  planImplementText,
  planKeepPlanningText,
} from '@nexgile/shared/modes/plan-review'
import type { SendMessageOptions } from '@nexgile/shared/protocol'
import type { Message } from '@nexgile/core/types'
import { sessionLog } from './runtime'
import type { ManagedSession } from './managed-session'
import { PLAN_APPROVAL_MESSAGE } from './constants'
import type { SessionManager } from '../SessionManager'

// ============================================
// Pending Plan Execution (Accept & Compact)
// ============================================

/**
 * Set pending plan execution state.
 * Called when user clicks "Accept & Compact" to persist the plan path
 * so execution can resume after compaction (even if page reloads).
 */
export async function setPendingPlanExecution(this: SessionManager, sessionId: string, planPath: string, draftInputSnapshot?: string): Promise<void> {
  const managed = this.sessions.get(sessionId)
  if (managed) {
    managed.pendingPlanExecution = {
      planPath,
      draftInputSnapshot,
      awaitingCompaction: true,
      executionDispatched: false,
    }
    await setStoredPendingPlanExecution(managed.workspace.rootPath, sessionId, planPath, draftInputSnapshot)
    sessionLog.info(`Session ${sessionId}: set pending plan execution for ${planPath}`)
  }
}

/**
 * Mark compaction as complete for pending plan execution.
 * Called when compaction_complete event fires - allows reload recovery
 * to know that compaction finished and plan can be executed.
 */
export async function markCompactionComplete(this: SessionManager, sessionId: string): Promise<void> {
  const managed = this.sessions.get(sessionId)
  if (managed) {
    if (managed.pendingPlanExecution) managed.pendingPlanExecution.awaitingCompaction = false
    await markStoredCompactionComplete(managed.workspace.rootPath, sessionId)
    sessionLog.info(`Session ${sessionId}: compaction marked complete for pending plan`)
  }
}

/**
 * Mark pending plan execution as already dispatched from the UI.
 * This prevents reload recovery from double-submitting the same plan if
 * sending succeeded but cleanup failed due a reconnect/disconnect.
 */
export async function markPendingPlanExecutionDispatched(this: SessionManager, sessionId: string): Promise<boolean> {
  const managed = this.sessions.get(sessionId)
  if (!managed || managed.isProcessing) {
    sessionLog.info(`Session ${sessionId}: pending plan dispatch claim rejected (missing or busy)`)
    return false
  }
  const claimed = await markStoredPendingPlanExecutionDispatched(managed.workspace.rootPath, sessionId)
  if (claimed && managed.pendingPlanExecution) managed.pendingPlanExecution.executionDispatched = true
  sessionLog.info(`Session ${sessionId}: pending plan execution dispatch claim ${claimed ? 'accepted' : 'rejected'}`)
  return claimed
}

/**
 * Clear pending plan execution state.
 * Called after plan execution is triggered, on new user message,
 * or when the pending execution is no longer relevant.
 */
export async function clearPendingPlanExecution(this: SessionManager, sessionId: string): Promise<void> {
  const managed = this.sessions.get(sessionId)
  if (managed) {
    delete managed.pendingPlanExecution
    await clearStoredPendingPlanExecution(managed.workspace.rootPath, sessionId)
    sessionLog.info(`Session ${sessionId}: cleared pending plan execution`)
  }
}

/**
 * Get pending plan execution state for a session.
 * Used on reload/init to check if we need to resume plan execution.
 */
export function getPendingPlanExecution(this: SessionManager, sessionId: string): { planPath: string; draftInputSnapshot?: string; awaitingCompaction: boolean; executionDispatched: boolean } | null {
  const managed = this.sessions.get(sessionId)
  if (!managed) return null
  if (managed.pendingPlanExecution) {
    return {
      ...managed.pendingPlanExecution,
      executionDispatched: managed.pendingPlanExecution.executionDispatched === true,
    }
  }
  return getStoredPendingPlanExecution(managed.workspace.rootPath, sessionId)
}

/**
 * Dispatch a plan approval for a session, equivalent to the desktop
 * "Accept plan" button. Switches the session out of Explore mode (safe)
 * into allow-all (or back to Guarded, see `planExecutionMode`) if needed so the plan can execute without per-tool
 * prompts, then sends the approval message through the normal sendMessage
 * path.
 */
export async function acceptPlan(this: SessionManager, sessionId: string, _planPath?: string): Promise<void> {
  const managed = this.sessions.get(sessionId)
  if (!managed) {
    sessionLog.warn(`acceptPlan: session ${sessionId} not found`)
    return
  }

  if (managed.permissionMode === 'safe') {
    this.setSessionPermissionMode(sessionId, planExecutionMode(managed.previousPermissionMode))
  }

  await this.sendMessage(sessionId, PLAN_APPROVAL_MESSAGE)
}

// ============================================
// plan_exit choices (MSH-02), as the Coding Agent's plan review answers them
// ============================================

export type PlanExitChoice = 'implement' | 'refine' | 'fresh'

/** The plan_exit plan still waiting for an answer: the session's last plan, from plan_exit, unanswered. */
function openPlanExitPlan(managed: ManagedSession): Message | undefined {
  const plan = managed.messages.findLast(m => m.role === 'plan')
  return plan?.planExit && !plan.planDecision ? plan : undefined
}

/** The plan file's contents as a hash, to tell an edited plan from the same one; undefined if unreadable. */
function planFingerprint(file: string): string | undefined {
  try {
    return createHash('sha256').update(readFileSync(file)).digest('hex')
  } catch {
    return undefined
  }
}

/** Keep planning on this plan: plan_exit refuses it again until the file changes. */
function keepPlanning(managed: ManagedSession, planPath: string | undefined): void {
  const fingerprint = planPath ? planFingerprint(planPath) : undefined
  managed.planKeptAt = planPath && fingerprint ? { path: planPath, fingerprint } : undefined
}

/**
 * The user's answer to a plan `plan_exit` showed (the Coding Agent's plan review):
 *
 * - `implement` (Proceed): the session switches to Code (out of Explore, as Accept does) and the
 *   agent is told to implement the plan file, with the comments waiting on the plan;
 * - `refine` (Review: overall feedback and comments on plan text): the agent revises the plan and
 *   calls plan_exit again, which refuses the same file unchanged;
 * - `fresh` (Start a new session): recorded here; the renderer opens a new Code session that reads
 *   the plan file (`planNewSessionMessage`).
 *
 * The answer and the words are stamped on the plan message, so the card shows them after a reload.
 * The agent reads the Coding Agent's texts in a hidden message (the turn ended when the plan was
 * shown).
 */
export function choosePlanExit(this: SessionManager, sessionId: string, messageId: string, choice: PlanExitChoice, rawReview?: unknown): void {
  const managed = this.sessions.get(sessionId)
  if (!managed) throw new Error(`Session ${sessionId} not found`)
  const message = managed.messages.find(m => m.id === messageId)
  if (!message || message.role !== 'plan' || !message.planExit) throw new Error('That message is not a plan waiting for a choice')
  if (message.planDecision) throw new Error('This plan already has an answer')
  const review = cleanPlanReview(rawReview)
  const told = !!review.feedback || review.comments.length > 0

  message.planDecision = choice
  if (told) message.planReview = review
  const displayPath = message.planPath ?? 'the plan file'
  let text: string | undefined
  let modeSwitched: Promise<unknown> = Promise.resolve()
  if (choice === 'implement') {
    managed.planKeptAt = undefined
    // A Plan thread of a project moves on to Code with its approved plan, as any chat does
    modeSwitched = this.setSessionMode(sessionId, 'code', { allowLocked: true })
    if (managed.permissionMode === 'safe') this.setSessionPermissionMode(sessionId, planExecutionMode(managed.previousPermissionMode))
    text = planImplementText(displayPath, review)
  } else if (choice === 'refine') {
    keepPlanning(managed, message.planPath)
    text = planKeepPlanningText(displayPath, review)
  } else {
    managed.planKeptAt = undefined
  }
  sessionLog.info(`Session ${sessionId}: plan ${messageId} answered ${choice}${told ? ` (feedback: ${review.feedback ? 'yes' : 'no'}, ${review.comments.length} comments)` : ''}`)
  this.persistSession(managed)
  this.sendEvent({ type: 'plan_submitted', sessionId, message }, managed.workspace.id)
  if (text) {
    const answer = text
    // After the switch to Code (its profile may change the connection), so the turn runs in Code
    modeSwitched
      .catch(error => sessionLog.warn(`Plan answer for ${sessionId}: switching to Code failed:`, error))
      .then(() => this.sendMessage(sessionId, answer, undefined, undefined, { hidden: true, intent: 'action' }))
      .catch(error => sessionLog.error(`Plan answer for ${sessionId} could not be sent:`, error))
  }
}

/**
 * A message the user typed while a plan_exit plan waited answers it (Coding Agent free text):
 * keep planning, stamped on the plan, and the agent is told how to act on the words. Returns the
 * turn context for that, or null. Hidden and app messages do not answer a plan.
 */
export function answerPlanWithReply(this: SessionManager, managed: ManagedSession, options: SendMessageOptions | undefined): string | null {
  if (options?.hidden || options?.sender) return null
  const plan = openPlanExitPlan(managed)
  if (!plan) return null
  plan.planDecision = 'refine'
  keepPlanning(managed, plan.planPath)
  sessionLog.info(`Session ${managed.id}: plan ${plan.id} answered in the user's own words (keep planning)`)
  this.sendEvent({ type: 'plan_submitted', sessionId: managed.id, message: plan }, managed.workspace.id)
  return `<system-reminder>${planFreeTextGuidance(plan.planPath ?? 'the plan file')}</system-reminder>`
}

/** Whether plan_exit names the plan the user chose to keep planning on, unchanged since. */
export function isPlanUnchangedSinceKept(managed: ManagedSession, planPath: string): boolean {
  const kept = managed.planKeptAt
  if (!kept) return false
  const base = managed.workingDirectory ?? managed.workspace.rootPath
  if (resolvePath(base, planPath) !== resolvePath(base, kept.path)) return false
  return planFingerprint(kept.path) === kept.fingerprint
}
