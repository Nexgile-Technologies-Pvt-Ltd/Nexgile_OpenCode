/**
 * Sending session events to clients, with batched text deltas.
 *
 * Part of SessionManager, split out of SessionManager.ts (issue #90). Functions that take
 * `this: SessionManager` are the bodies of SessionManager methods; the class delegates to them.
 */

import { type SessionEvent, RPC_CHANNELS } from '@nexgile/shared/protocol'
import { sessionLog } from './runtime'
import { DELTA_BATCH_INTERVAL_MS } from './constants'
import type { SessionManager } from '../SessionManager'
import { delegatorsOf } from './delegation'
import { noteWait } from '../../look-back/recorder'

/** `exclude`: a client id that doesn't get it. */
export function sendEvent(this: SessionManager, event: SessionEvent, workspaceId?: string, exclude?: string): void {
  if ('sessionId' in event && event.sessionId) noteWait(this.sessions.get(event.sessionId), event)
  if (event.type === 'complete') {
    for (const listener of this.turnCompleteListeners) {
      try {
        listener(event.sessionId)
      } catch (error) {
        sessionLog.warn('turn-complete listener failed:', error)
      }
    }
  }
  // A sub-task's prompt was shown or closed: the chats waiting for its result hear of it, so a
  // project thread reads its asks again and shows the sub-task's prompt as its own (THR-22).
  // Without this, a sub-task waiting on the person left its thread Working with nothing to answer.
  if (event.type === 'permission_request' || event.type === 'permission_answered') {
    // The session's own listeners hear of it too: a prompt can appear long after the session's
    // last event (an Auto-mode check that timed out after 15 s asks the person), and a project
    // thread waiting on it must show Needs you, not Working.
    this.notifySessionActivity(event.sessionId, { type: 'permission_ask' })
    for (const delegator of delegatorsOf(event.sessionId)) this.notifySessionActivity(delegator, { type: 'subtask_ask' })
  }
  if (event.type !== 'text_delta') for (const listener of this.chatEventListeners) listener()
  if (!this.eventSink) {
    sessionLog.warn('Cannot send event - no event sink')
    return
  }

  if (!workspaceId) {
    sessionLog.warn(`Cannot send ${event.type} event - no workspaceId`)
    return
  }

  this.eventSink(RPC_CHANNELS.sessions.EVENT, { to: 'workspace', workspaceId, ...(exclude && { exclude }) }, event)
}

/**
 * Queue a text delta for batched sending (performance optimization)
 * Instead of sending 50+ IPC events per second, batches deltas and flushes every 50ms
 */
export function queueDelta(this: SessionManager, sessionId: string, workspaceId: string, delta: string, turnId?: string): void {
  const existing = this.pendingDeltas.get(sessionId)
  if (existing) {
    // Append to existing batch
    existing.delta += delta
    // Keep the latest turnId (should be the same, but just in case)
    if (turnId) existing.turnId = turnId
  } else {
    // Start new batch
    this.pendingDeltas.set(sessionId, { delta, turnId })
  }

  // Schedule flush if not already scheduled
  if (!this.deltaFlushTimers.has(sessionId)) {
    const timer = setTimeout(() => {
      this.flushDelta(sessionId, workspaceId)
    }, DELTA_BATCH_INTERVAL_MS)
    this.deltaFlushTimers.set(sessionId, timer)
  }
}

/** Remove a failed assistant's unsent batch without affecting another stream. */
export function discardDelta(this: SessionManager, sessionId: string, turnId: string): void {
  if (this.pendingDeltas.get(sessionId)?.turnId !== turnId) return
  const timer = this.deltaFlushTimers.get(sessionId)
  if (timer) clearTimeout(timer)
  this.deltaFlushTimers.delete(sessionId)
  this.pendingDeltas.delete(sessionId)
}

/**
 * Flush any pending deltas for a session (sends batched IPC event)
 * Called on timer or when streaming ends (text_complete)
 */
export function flushDelta(this: SessionManager, sessionId: string, workspaceId: string): void {
  // Clear the timer
  const timer = this.deltaFlushTimers.get(sessionId)
  if (timer) {
    clearTimeout(timer)
    this.deltaFlushTimers.delete(sessionId)
  }

  // Send batched delta if any
  const pending = this.pendingDeltas.get(sessionId)
  if (pending && pending.delta) {
    this.sendEvent({
      type: 'text_delta',
      sessionId,
      delta: pending.delta,
      turnId: pending.turnId
    }, workspaceId)
    this.pendingDeltas.delete(sessionId)
  }
}
