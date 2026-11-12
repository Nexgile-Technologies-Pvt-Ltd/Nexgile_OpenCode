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
import { sessionLog } from './runtime'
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
// plan_exit choices (MSH-02)
// ============================================

export type PlanExitChoice = 'implement' | 'refine' | 'fresh'

/**
 * The user's answer to a plan `plan_exit` showed: Implement here switches the session to
 * Code (the renderer then sends the approval, as Accept does), Keep refining keeps Plan,
 * Start fresh is recorded here and the renderer opens a new Code session with the plan.
 * The answer is stamped on the plan message, so the card shows it after a reload.
 */
export function choosePlanExit(this: SessionManager, sessionId: string, messageId: string, choice: PlanExitChoice): void {
  const managed = this.sessions.get(sessionId)
  if (!managed) throw new Error(`Session ${sessionId} not found`)
  const message = managed.messages.find(m => m.id === messageId)
  if (!message || message.role !== 'plan' || !message.planExit) throw new Error('That message is not a plan waiting for a choice')
  if (message.planDecision) throw new Error('This plan already has an answer')

  message.planDecision = choice
  if (choice === 'implement') {
    // A Plan thread of a project moves on to Code with its approved plan, as any chat does
    void this.setSessionMode(sessionId, 'code', { allowLocked: true })
  }
  sessionLog.info(`Session ${sessionId}: plan ${messageId} answered ${choice}`)
  this.persistSession(managed)
  this.sendEvent({ type: 'plan_submitted', sessionId, message }, managed.workspace.id)
}
