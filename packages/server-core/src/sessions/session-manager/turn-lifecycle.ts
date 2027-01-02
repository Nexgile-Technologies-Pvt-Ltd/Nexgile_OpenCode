/**
 * Turn lifecycle: processing state, cancellation, completion/activity listeners, steer recovery and the message queue.
 *
 * Part of SessionManager, split out of SessionManager.ts (issue #90). Functions that take
 * `this: SessionManager` are the bodies of SessionManager methods; the class delegates to them.
 */

import { AbortReason } from '@nexgile/shared/agent'
import { isAutoModel } from '@nexgile/shared/agent/model-router'
import { getManagedSettings, modelNotAllowedMessage } from '@nexgile/shared/managed-settings'
import { saidBySets } from '@nexgile/shared/rule-sets/in-force'
import { noteRefusedWork } from '@nexgile/shared/rule-sets/refused-work'
import { appendToSessionDraft } from '@nexgile/shared/config'
import { RESPONSE_INTERRUPTED } from '@nexgile/shared/sessions/turn-stopped'
import { messageRulesOf } from '@nexgile/shared/message-rules'
import { generateMessageId } from '@nexgile/shared/protocol'
import type { Message } from '@nexgile/core/types'
import type { SessionActivityEvent } from '@nexgile/server-core/handlers'
import { finishLargeResultExcerpts } from '../../decisions/large-results'
import { sessionLog, sessionRuntimeHooks, turnTimeLimitMs } from './runtime'
import { endTurnInEditor } from './editor'
import { endBudgetWait } from './budget-end'
import { goOnWithOwnTurn } from './own-turns'
import { sessionModelNow } from './mini-completion'
import { translated } from './project-usage'
import type { ManagedSession } from './managed-session'
import { thisProcess } from './process-mark'
import { noteTurnEnded } from './unfinished-turn'
import { lastError, lastErrorText, type SessionCompletionEvent } from './turn-helpers'
import type { SessionManager } from '../SessionManager'
import { stopChainAbove, stopDelegationsOf } from './delegation'
import { closeTextAsks } from './message-rules'
import { stopComputerCalls } from './computers'
import { stopDatabaseQuestions } from './databases'
import { findUnprintedOutput } from './output-check'
import { countOpenTurn } from './turn-usage-count'
import { sealTurnCheckpoint } from './checkpoints'
import { endTurnGit } from './person-git'
import { turnOfTaskEnded } from './task-limits'
import { beginTurnSignIns, endTurnSignIns, waitsForSignIn } from './own-sign-ins'

/**
 * Centralized setter for session processing state.
 * Automatically notifies the power manager on transitions (true→false, false→true)
 * so callers don't need to remember to call onSessionStarted/onSessionStopped. The session's file
 * says it too, so that a stop in the middle of a turn is known at the next start (unfinished-turn.ts).
 */
export function setProcessing(this: SessionManager, managed: ManagedSession, processing: boolean): void {
  const was = managed.isProcessing
  managed.isProcessing = processing
  if (!was && processing) {
    sessionRuntimeHooks.onSessionStarted()
    startTurnLimit.call(this, managed)
    managed.turnInFlight = { startedAt: Date.now(), ...thisProcess() }
    endBudgetWait(this, managed)
    beginTurnSignIns.call(this, managed)
    this.persistSession(managed)
  } else if (was && !processing) {
    clearTurnLimit(managed)
    sessionRuntimeHooks.onSessionStopped()
    // While Nexgile stops, a turn that ends otherwise than with its answer was cut off (onProcessingStopped)
    if (!this.quitting) {
      managed.turnInFlight = undefined
      noteTurnEnded(managed)
    }
    this.persistSession(managed)
    endTurnGit.call(this, managed)
    this.cloudSignInHost?.turnEnded(managed.id)
    this.ownSecretsHost?.turnEnded(managed.id)
    messageRulesOf(managed.id)?.rests(managed.id)
    turnOfTaskEnded.call(this, managed)
    endTurnSignIns.call(this, managed)
  }
}

/** The notice of a turn stopped at the time limit, in English (also the fallback before translations load). */
export function turnTimeLimitNotice(minutes: number): string {
  return `This task was stopped at the ${minutes}-minute limit for one task in Nexgile Cloud. Send a message to continue from here.`
}

/** OPS-13 step 4: arm the turn time limit when a turn starts (no limit set: nothing). */
function startTurnLimit(this: SessionManager, managed: ManagedSession): void {
  clearTurnLimit(managed)
  managed.turnLimitNotice = undefined
  const limit = turnTimeLimitMs
  if (limit === null) return
  const timer = setTimeout(() => {
    if (managed.turnLimitTimer !== timer) return
    managed.turnLimitTimer = undefined
    void stopTurnAtTimeLimit.call(this, managed, limit)
  }, limit)
  ;(timer as { unref?: () => void }).unref?.()
  managed.turnLimitTimer = timer
}

function clearTurnLimit(managed: ManagedSession): void {
  if (managed.turnLimitTimer) clearTimeout(managed.turnLimitTimer)
  managed.turnLimitTimer = undefined
}

async function stopTurnAtTimeLimit(this: SessionManager, managed: ManagedSession, limitMs: number): Promise<void> {
  if (!managed.isProcessing || managed.stopRequested) return
  const minutes = Math.max(1, Math.round(limitMs / 60_000))
  sessionLog.warn(`Session ${managed.id}: the turn ran longer than the turn time limit (${minutes} min) and is stopped`)
  await stopTurnSaying.call(this, managed, translated('cloud.task.durationLimit', turnTimeLimitNotice(minutes), { minutes: String(minutes) }))
}

/** Say why, then stop the turn as the person's Stop does (what the agent wrote stays). */
async function stopTurnSaying(this: SessionManager, managed: ManagedSession, text: string): Promise<void> {
  const notice: Message = { id: generateMessageId(), role: 'info', content: text, timestamp: this.monotonic(), infoLevel: 'warning' }
  managed.messages.push(notice)
  managed.turnLimitNotice = text
  this.persistSession(managed)
  this.sendEvent({ type: 'info', sessionId: managed.id, message: text, level: 'warning', timestamp: notice.timestamp }, managed.workspace.id)
  await this.cancelProcessing(managed.id)
}

export interface ModelNotAllowed {
  model: string
  /** The sentence that the person reads. */
  why: string
  /** A set of rules says so, and not only the organisation. */
  isBySet: boolean
}

/** Why the chat may not work with the model that it has now, or null when it may (CTL-6). */
export function modelNotAllowedNow(this: SessionManager, sessionId: string): ModelNotAllowed | null {
  const managed = this.sessions.get(sessionId)
  const model = managed && sessionModelNow(managed)
  const notAllowed = model && !isAutoModel(model) ? modelNotAllowedMessage(getManagedSettings(sessionId), model) : null
  if (!model || !notAllowed) return null
  const sets = saidBySets(sessionId, 'models')
  return { model, why: `${notAllowed.replace(/\.$/, '')}${sets}.`, isBySet: sets !== '' }
}

/** The sets of rules say something else now (CTL-6): a turn whose model is not allowed any more stops and says why. */
export async function stopTurnsNotAllowed(this: SessionManager): Promise<void> {
  for (const managed of [...this.sessions.values()]) {
    if (!managed.isProcessing || managed.stopRequested) continue
    const notAllowed = modelNotAllowedNow.call(this, managed.id)
    if (!notAllowed) continue
    if (notAllowed.isBySet) noteRefusedWork({ by: 'rules', what: 'models', sessionId: managed.id })
    sessionLog.info(`Session ${managed.id}: its model is not allowed any more, and its turn is stopped`)
    await stopTurnSaying.call(this, managed, notAllowed.why)
  }
}

export async function cancelProcessing(this: SessionManager, sessionId: string, silent = false, options: { ownEnd?: boolean } = {}): Promise<void> {
  const managed = this.sessions.get(sessionId)
  // The person's Stop right after Enter: their message is being taken in, and its turn has not claimed the session yet.
  // It begins in a moment, and is what they want to stop. What sent nothing itself (`silent`) means a turn that it knows.
  if (managed && !managed.isProcessing && !silent) await this.admissionTails.get(sessionId)
  if (!managed?.isProcessing) {
    return // Not processing, nothing to cancel
  }

  sessionLog.info('Cancelling processing for session:', sessionId, silent ? '(silent)' : '')

  // The user's Stop on a sub-task stops the chat that delegated it too, and so on up
  if (!silent) stopChainAbove(this, managed.id)

  // A hard Stop visibly cancels undelivered accepted steers just like queued
  // sends. Transfer first so the existing input-restoration path includes them.
  this.recoverPendingSteers(managed)

  // Collect queued message text for input restoration before clearing
  const queuedTexts = managed.messageQueue.map(q => q.message)
  // Where several people share the workspace, each text goes back to the one who wrote it
  const queuedAuthors = managed.messageQueue.map(q =>
    (q.options?.author ?? managed.messages.find(m => m.id === q.messageId)?.author)?.id ?? null)

  // Collect queued message IDs so we can remove them from the messages array
  // (they were added when sendMessage was called during processing)
  const queuedMessageIds = new Set(
    managed.messageQueue.map(q => q.messageId).filter((id): id is string => !!id)
  )
  // The bubbles the renderer drops with them: the stored ids and the renderer's optimistic ones.
  // A steered message's bubble was marked received ('accepted'), so the renderer would not
  // otherwise know that a Stop took it back.
  const droppedBubbleIds = [...new Set(managed.messageQueue.flatMap(q => [q.messageId, q.optimisticMessageId])
    .filter((id): id is string => !!id))]

  // Clear queue - user explicitly stopped, don't process queued messages
  managed.messageQueue = []

  // Remove queued user messages from the persisted messages array
  if (queuedMessageIds.size > 0) {
    managed.messages = managed.messages.filter(m => !queuedMessageIds.has(m.id))
    for (const id of queuedMessageIds) managed.heldMessages?.delete(id)
  }

  // Signal intent to stop - let the event loop drain remaining events before clearing isProcessing
  // This prevents losing in-flight messages after soft interrupt
  managed.stopRequested = true
  // Prompts of the stopped turn can no longer be answered, and a turn still being prepared must
  // not start (see the risk-badge path and sendMessage).
  managed.stopEpoch = (managed.stopEpoch ?? 0) + 1
  this.denyPendingComputerUsePrompts(managed.id)
  closeTextAsks.call(this, managed.id)
  this.cancelPendingMcpElicitations(managed.id)
  this.cancelPendingUserQuestions(managed.id)
  // Sub-tasks this session waits for (new_task, MSH-07) stop with it
  stopDelegationsOf(this, managed.id)
  // and what it asks a database (WIS-4)
  stopDatabaseQuestions(managed.id)
  // and what it does on the person's computer (CLI-7)
  stopComputerCalls(managed.id)

  // Track interruption so the next user message gets a context note
  // telling the LLM the previous response was cut short. Not when the host ended the turn by itself:
  // after a Questions card the reply is whole, and "do not continue it" is wrong for its answers.
  if (!options.ownEnd) managed.wasInterrupted = true

  // Stop the turn, keeping background agents alive where the backend can (Claude keep-alive);
  // otherwise hard-abort.
  const keptAlive = managed.agent?.stopTurn?.() === true
  if (!keptAlive) {
    managed.agent?.forceAbort(AbortReason.UserStop)
    // A hard stop settles the agent's waits. Drop their host-side snapshots as well,
    // so a reload cannot offer approvals for tools that no longer exist.
    // Keep-alive backends can still have live background-agent requests.
    this.clearPendingPermissionRequestsForSession(sessionId)
  }

  // Only show "Response interrupted" message when user explicitly clicked Stop
  // Silent mode is used when redirecting (sending new message while processing)
  if (!silent) {
    // ...also when they are not connected now
    queuedAuthors.forEach((author, i) => { if (author) appendToSessionDraft(sessionId, queuedTexts[i]!, author) })
    // What the agent wrote before the Stop stays in the chat, also after a restart
    keepInterruptedText.call(this, managed)
    const interruptedMessage: Message = {
      id: generateMessageId(),
      role: 'info',
      content: RESPONSE_INTERRUPTED,
      timestamp: this.monotonic(),
    }
    managed.messages.push(interruptedMessage)
    this.sendEvent({
      type: 'interrupted',
      sessionId,
      message: interruptedMessage,
      // Include queued texts so the UI can restore them to the input field
      ...(queuedTexts.length > 0 ? { queuedMessages: queuedTexts } : {}),
      ...(queuedAuthors.some(Boolean) ? { queuedMessageAuthors: queuedAuthors } : {}),
      ...(droppedBubbleIds.length > 0 ? { queuedMessageIds: droppedBubbleIds } : {}),
    }, managed.workspace.id)
  } else {
    // Still send interrupted event but without the message (for UI state update)
    this.sendEvent({
      type: 'interrupted',
      sessionId,
      // Include queued texts so the UI can restore them to the input field
      ...(queuedTexts.length > 0 ? { queuedMessages: queuedTexts } : {}),
    }, managed.workspace.id)
  }

  // Safety timeout: if event loop doesn't complete within 5 seconds, force cleanup
  // This handles cases where the generator gets stuck
  setTimeout(() => {
    if (managed.stopRequested && managed.isProcessing) {
      sessionLog.warn('Generator did not complete after stop request, forcing cleanup')
      this.onProcessingStopped(sessionId, 'timeout')
    }
  }, 5000)

  // NOTE: We don't clear isProcessing or send complete event here anymore.
  // The event loop will drain remaining events and call onProcessingStopped when done.
}

/**
 * A Stop while the agent was writing: the text it wrote so far becomes an assistant message, so it
 * stays in the chat after a reload or restart (before, it lived only in the renderer and in
 * `streamingText`, and no backend sends a `text_complete` for a stopped reply). The renderer turns
 * its streaming bubble into this message by its turnId. Late output of the stopped turn is then
 * ignored or folded into it (process-event), and it is not the turn's final answer for completion
 * listeners (onProcessingStopped), as before.
 */
export function keepInterruptedText(this: SessionManager, managed: ManagedSession): void {
  const text = managed.streamingText
  if (!text || !text.trim()) return
  const workspaceId = managed.workspace.id
  // Deltas still batched reach the renderer before the message that ends them
  this.flushDelta(managed.id, workspaceId)
  const turnId = managed.streamingTurnId
  const message: Message = {
    id: generateMessageId(),
    role: 'assistant',
    content: text,
    timestamp: this.monotonic(),
    ...(turnId ? { turnId } : {}),
  }
  managed.messages.push(message)
  managed.streamingText = ''
  managed.streamingTurnId = undefined
  managed.interruptedText = { messageId: message.id, ...(turnId ? { turnId } : {}) }
  this.sendEvent({ type: 'text_complete', sessionId: managed.id, text, isIntermediate: false, ...(turnId ? { turnId } : {}), timestamp: message.timestamp, messageId: message.id }, workspaceId)
  this.persistSession(managed)
}

/**
 * Subscribe to in-process session completion (Tasks Conductor seam).
 * Returns an unsubscribe function. Not a renderer event; not agent-facing.
 */
export function onSessionComplete(this: SessionManager, listener: (evt: SessionCompletionEvent) => void): () => void {
  this.sessionCompletionListeners.add(listener)
  return () => {
    this.sessionCompletionListeners.delete(listener)
  }
}

/**
 * Subscribe to a session's activity: called for every event its agent emits (text, thinking,
 * tool calls, status). Lets a caller time out only a turn that has stalled, not one that is
 * slow but working. In-process only. Returns an unsubscribe function.
 */
export function onSessionActivity(this: SessionManager, sessionId: string, listener: (event?: SessionActivityEvent) => void): () => void {
  let listeners = this.sessionActivityListeners.get(sessionId)
  if (!listeners) {
    listeners = new Set()
    this.sessionActivityListeners.set(sessionId, listeners)
  }
  listeners.add(listener)
  return () => {
    const current = this.sessionActivityListeners.get(sessionId)
    current?.delete(listener)
    if (current?.size === 0) this.sessionActivityListeners.delete(sessionId)
  }
}

export function notifySessionActivity(this: SessionManager, sessionId: string, event?: SessionActivityEvent): void {
  const listeners = this.sessionActivityListeners.get(sessionId)
  if (!listeners) return
  for (const listener of [...listeners]) {
    try {
      listener(event)
    } catch (err) {
      sessionLog.error(`onSessionActivity listener threw for session ${sessionId}:`, err)
    }
  }
}

export function emitSessionComplete(this: SessionManager, evt: SessionCompletionEvent): void {
  if (this.sessionCompletionListeners.size === 0) return
  // Iterate a snapshot: a listener that re-subscribes synchronously while handling this event
  // (the Conductor re-attaches its one-shot verdict listener before re-asking the orchestrator)
  // must see the NEXT completion, not be re-entered by this one. Live-Set iteration visits
  // entries added mid-loop, which re-asked the same reply up to MAX_UNPARSED_REASKS+1 times and
  // failed runs before the orchestrator could answer.
  for (const listener of [...this.sessionCompletionListeners]) {
    try {
      listener(evt)
    } catch (err) {
      sessionLog.error(`onSessionComplete listener threw for session ${evt.sessionId}:`, err)
    }
  }
}

/** Reconcile an accepted steer with its original bubble and full host payload. */
export function recoverUndeliveredSteer(this: SessionManager, managed: ManagedSession, steer: { message: string; messageId?: string }): void {
  const payload = steer.messageId ? managed.acceptedSteers?.get(steer.messageId) : { message: steer.message }
  // Identity-bearing events are idempotent, including trailing events after Stop.
  if (!payload) return
  if (steer.messageId) managed.acceptedSteers?.delete(steer.messageId)
  const existing = payload.messageId ? managed.messages.find(m => m.id === payload.messageId) : undefined
  if (existing) {
    existing.isQueued = true
    this.sendEvent({ type: 'user_message', sessionId: managed.id, message: existing,
      status: 'queued', optimisticMessageId: payload.optimisticMessageId }, managed.workspace.id)
  }
  // Recover into original arrival order, including attachment sends that were
  // already queued while this text steer was pending inside the backend.
  const index = existing ? managed.messages.indexOf(existing) : -1
  const before = index < 0 ? -1 : managed.messageQueue.findIndex(item => {
    const queuedIndex = managed.messages.findIndex(m => m.id === item.messageId)
    return queuedIndex > index
  })
  if (before < 0) managed.messageQueue.push(payload)
  else managed.messageQueue.splice(before, 0, payload)
  this.persistSession(managed)
}

/** Synchronous ownership transfer before a backend is paused or disposed. */
export function recoverPendingSteers(this: SessionManager, managed: ManagedSession): void {
  for (const steer of managed.agent?.takePendingSteers?.() ?? []) {
    this.recoverUndeliveredSteer(managed, steer)
  }
  managed.acceptedSteers?.clear()
}

/**
 * Central handler for when processing stops (any reason).
 * Single source of truth for cleanup and queue processing.
 *
 * @param sessionId - The session that stopped processing
 * @param reason - Why processing stopped ('complete' | 'interrupted' | 'error')
 */
export async function onProcessingStopped(
  this: SessionManager,
  sessionId: string,
  reason: 'complete' | 'interrupted' | 'error' | 'timeout',
): Promise<void> {
  const managed = this.sessions.get(sessionId)
  if (!managed) return

  sessionLog.info(`Processing stopped for session ${sessionId}: ${reason}`)
  sealTurnCheckpoint(managed)
  endTurnInEditor(managed)

  // Backend recovery events precede complete; discard payloads already delivered.
  managed.acceptedSteers?.clear()
  // A turn that was ended from here has no `complete` that says what it used
  void countOpenTurn(this, managed).catch(e => sessionLog.warn('[TurnUsage] Failed to count a turn that was ended:', e))

  // 1. Cleanup state
  // Queued messages replay before anything sent from here on: their replay is due before the
  // session reads as idle, so a message sent while the steps below run is queued behind them.
  // The replay starts in step 5.
  let releaseReplay = managed.messageQueue.length > 0 ? this.reserveQueueReplay(managed) : undefined
  try {
    if (reason === 'complete') managed.turnInFlight = undefined
    this.setProcessing(managed, false)
    managed.stopRequested = false  // Reset for next turn
    // The request is over unless a source activation is about to re-send it.
    if (!managed.autoRetryTimer && managed.pendingActivationResend === undefined) {
      this.finishSuggestionTrace(managed)
      finishLargeResultExcerpts(managed.id)
    }

    // 1b. Orphan backstop: with the default per-turn subprocess model, any
    // background sub-agent still marked `running` dies when this turn's
    // subprocess is torn down. Flip those registry entries to `orphaned` so a
    // later "status?" query never reports a dead task as running. Suppressed
    // when WS2 keep-alive keeps the query alive across turns.
    this.markOrphanedBackgroundTasks(sessionId)

    // 1c. A turn that failed (its process was killed, for example) leaves nothing that takes an answer.
    // Its requests go, or a reload offers a dead tool call for approval and a cloud run "needs you".
    // A background agent that lives on may still wait for one.
    const livesOn = this.keepBackgroundTasksAlive && [...managed.backgroundTaskRegistry.values()].some(task => task.status === 'running')
    if ((reason === 'error' || reason === 'timeout') && !livesOn) {
      this.clearPendingPermissionRequestsForSession(sessionId)
      this.cancelPendingMcpElicitations(sessionId)
      this.cancelPendingUserQuestions(sessionId)
    }

    const turnStartFinalMessageId = managed.turnStartFinalMessageId
    managed.turnStartFinalMessageId = undefined

    // The next chat that waits for the workspace's screen gets it (MCH-7); the film of a try is ended first
    if (!this.screenTries.has(sessionId)) this.computerUseHost?.release?.(sessionId)
    this.phoneToolHost?.release(sessionId)

    // Clear agent control overlay between turns. The session keeps browser
    // ownership (boundSessionId) — only the visual overlay is removed.
    // Full unbind happens below when the queue is empty (session truly done).
    const turnBpm = this.getBrowserPaneManagerForSession(sessionId)
    if (turnBpm) {
      // Same guard as the queue-empty teardown below: a remote BPM throw on a
      // headless server must not abort processing-stop handling.
      try {
        // Stopped or failed: the agent no longer waits for its requests to take over (BRW03-021)
        if (reason !== 'complete') turnBpm.endTakeoverRequestsForSession?.(sessionId)
        await turnBpm.clearVisualsForSession(sessionId)
      } catch (err) {
        sessionLog.warn(`Browser-pane visual clear failed for ${sessionId} (continuing):`, err)
      }
    }

    // 2. Handle unread state based on whether user is viewing this session
    //    This is the explicit state machine for NEW badge:
    //    - If user is viewing: mark as read (they saw it complete)
    //    - If user is NOT viewing: mark as unread (they have new content)
    //    IMPORTANT: only apply this when the turn produced a NEW final assistant message.
    const isViewing = this.isSessionBeingViewed(sessionId)
    // The text a Stop kept is in the chat but is no answer of the turn: completion listeners
    // (threads, tasks, sub-tasks) and the unread state see a stopped turn as before
    const keptOnStop = managed.interruptedText?.messageId
    managed.interruptedText = undefined
    const currentFinalMessageId = this.getLastFinalAssistantMessageId(
      keptOnStop ? managed.messages.filter(m => m.id !== keptOnStop) : managed.messages,
    )
    const didReceiveNewFinalMessage = !!currentFinalMessageId && currentFinalMessageId !== turnStartFinalMessageId

    if (reason === 'complete' && didReceiveNewFinalMessage) {
      if (isViewing) {
        // User is watching - mark as read immediately
        await this.markSessionRead(sessionId)
      } else {
        // User is not watching - mark as unread for NEW badge
        if (!managed.hasUnread) {
          managed.hasUnread = true
          // The whole chat, not only this field in the file as it is: the turn's last answer may still wait to be written
          this.persistSession(managed)
          await this.flushSession(sessionId)
          this.emitUnreadSummaryChanged()
        }
      }
    }

    // 3. Auto-complete mini agent sessions to avoid session list clutter
    //    Mini agents are spawned from EditPopovers for quick config edits
    //    and should automatically move to 'done' when finished
    if (reason === 'complete' && managed.systemPromptPreset === 'mini' && managed.sessionStatus !== 'done') {
      sessionLog.info(`Auto-completing mini agent session ${sessionId}`)
      await this.setSessionStatus(sessionId, 'done')
    }

    // 4. Apply deferred external metadata updates captured while processing.
    if (managed.pendingExternalMetadata) {
      const pendingHeader = managed.pendingExternalMetadata
      managed.pendingExternalMetadata = undefined
      sessionLog.info(`Applying deferred external metadata for session ${sessionId} after processing stop`)
      this.applyExternalSessionMetadata(managed, pendingHeader)
    }

    // 5. Check queue and process or complete
    try {
      await this.recoverMissingSessionConnection(sessionId)
    } catch (error) {
      sessionLog.warn(`Could not recover the connection after session ${sessionId} stopped:`, error)
    }
    if (managed.messageQueue.length > 0) {
      // Has queued messages - process next
      this.processNextQueuedMessage(sessionId, releaseReplay)
      releaseReplay = undefined
    } else if (managed.isProcessing) {
      // A turn started while the steps above ran (a message sent when none was queued, or this
      // turn's end reported twice): the session isn't done, and that turn's own end completes it.
      sessionLog.info(`Session ${sessionId} is running another turn; not reporting completion`)
    } else {
      // Session is truly done — release browser ownership.
      // The window stays alive (hidden) and becomes reusable by future sessions.
      // On the next turn, getOrCreateForSession() will re-bind it.
      const doneBpm = this.getBrowserPaneManagerForSession(sessionId)
      if (doneBpm) {
        // Teardown must never block completion. On a headless/WebUI server the BPM is
        // remote and these calls throw (BROWSER_NO_CAPABLE_CLIENT) when no desktop
        // browser client is connected — which previously aborted onProcessingStopped
        // before emitSessionComplete, hanging the Tasks Conductor completion seam.
        try {
          await doneBpm.clearVisualsForSession(sessionId)
          doneBpm.unbindAllForSession(sessionId)
        } catch (err) {
          sessionLog.warn(`Browser-pane teardown failed for ${sessionId} (continuing to completion):`, err)
        }
      }

      // No queue - emit complete to UI (include tokenUsage and hasUnread for state updates)
      this.sendEvent({
        type: 'complete',
        sessionId,
        tokenUsage: managed.tokenUsage,
        hasUnread: managed.hasUnread,  // Propagate unread state to renderer
        // WS2: when keep-alive keeps the persistent query open across turns, the
        // turn ending does NOT kill background sub-agents. Tell the renderer so its
        // chip orphan-backstop does not falsely flip live tasks to `orphaned`; a
        // real `task_completed` will arrive when the agent actually finishes.
        backgroundTasksAlive: this.keepBackgroundTasksAlive,
      }, managed.workspace.id)

      // Tasks Conductor seam: signal true completion (queue empty) with the stop
      // reason + this turn's final assistant message, so the Conductor can advance
      // the corresponding node. In-process only; never sent to the renderer/agents.
      // attempt_completion's result is the turn's answer (the Coding Agent's completion row); taken once
      const completionResult = managed.turnCompletionResult
      managed.turnCompletionResult = undefined
      const limitNotice = managed.turnLimitNotice
      managed.turnLimitNotice = undefined
      const budgetEnd = managed.turnBudgetEnd
      managed.turnBudgetEnd = undefined
      const mistakes = managed.turnMistakes
      managed.turnMistakes = undefined
      const waitsFor = waitsForSignIn(managed)
      const turnFinalMessageId = didReceiveNewFinalMessage ? currentFinalMessageId : undefined
      this.emitSessionComplete({
        sessionId,
        workspaceId: managed.workspace.id,
        reason,
        finalMessageId: turnFinalMessageId,
        // attempt_completion's result is the turn's answer (the Coding Agent's completion row)
        finalText: completionResult ?? (turnFinalMessageId
          ? managed.messages.find(m => m.id === turnFinalMessageId)?.content
          : undefined),
        ...(reason === 'error' ? { errorText: lastErrorText(managed.messages), errorCode: lastError(managed.messages)?.errorCode } : reason !== 'complete' && limitNotice ? { errorText: limitNotice } : {}),
        ...(reason !== 'complete' && budgetEnd ? { budgetEnd, ...(managed.budgetWait ? { goesOn: true } : {}) } : {}),
        ...(reason !== 'complete' && mistakes ? { mistakes } : {}),
        ...(waitsFor && !managed.signInNotice ? { waitsFor } : {}),
        // CTL-7: the turn after a sign-in begins at once, so the work is no more over than with an agent in the background
        backgroundWorkRunning: this.countRunningBackgroundWork(managed) + (managed.signInFollows ? 1 : 0),
        fromUser: managed.turnFromUser !== false,
        tokenUsage: managed.tokenUsage,
      })

      // Hidden/mini sessions have no status worth changing; task sessions are the Conductor's.
      if (reason === 'complete' && didReceiveNewFinalMessage && currentFinalMessageId
          && !managed.hidden && managed.systemPromptPreset !== 'mini' && !managed.taskRunId && !managed.taskSlug) {
        void this.applyTurnOutcome(managed, currentFinalMessageId)
        if (!managed.triggeredBy) void this.refreshTitleIfDrifted(managed)
        // Suggest skills from my work (SKL-08): after the task, never awaited by it
        void this.proposeSkillAfterTurn(managed)
        // Suggest next message: the grey guess in the empty message box (Claude's engine sends its own)
        void this.suggestNextPromptAfterTurn(managed, currentFinalMessageId)
      }
    }

    // 6. Always persist
    this.persistSession(managed)
  } finally {
    // Not handed to a replay: the queue emptied meanwhile, or a step above threw.
    releaseReplay?.()
  }

  // One that the program began while this turn ended (own-turns.ts)
  if (managed.agent?.hasOwnTurn?.() && managed.messageQueue.length === 0) goOnWithOwnTurn.call(this, managed)

  // 7. The agent switched mode with switch_mode (MSH-02): continue the task in the new mode,
  // whose tools reach the model only with a new message. A stopped or failed turn does not.
  const continuation = managed.pendingModeContinuation
  managed.pendingModeContinuation = undefined
  if (continuation && reason === 'complete' && managed.messageQueue.length === 0 && managed.modeSlug === continuation.slug) {
    const messageCountAtSchedule = managed.messages.length
    setTimeout(() => {
      const current = this.sessions.get(sessionId)
      // A message the user sent meanwhile goes first, and carries the switch notice itself
      if (!current || current.isProcessing || current.messages.length > messageCountAtSchedule) return
      this.sendMessage(sessionId, `Continue the task in ${continuation.name} mode.`, undefined, undefined, { hidden: true }).catch(err => {
        sessionLog.error(`Mode continuation failed for ${sessionId}:`, err)
      })
    }, 100)
    return
  }

  // 8. Doc Gen's output rule: the documents the request wrote may show output only a command of
  // the request printed. Once per request, the agent gets a note listing the blocks none printed.
  if (reason === 'complete' && managed.messageQueue.length === 0 && !managed.hidden) {
    const check = await findUnprintedOutput(managed).catch(err => {
      sessionLog.warn(`Output check failed for ${sessionId}:`, err)
      return null
    })
    if (check) {
      managed.outputCheckPromptId = check.promptId
      if (check.note) {
        const note = check.note
        const messageCountAtSchedule = managed.messages.length
        sessionLog.info(`Output check for ${sessionId}: sending the agent its unprinted output blocks`)
        setTimeout(() => {
          const current = this.sessions.get(sessionId)
          // A message the user sent meanwhile goes first
          if (!current || current.isProcessing || current.messages.length > messageCountAtSchedule) return
          this.sendMessage(sessionId, note, undefined, undefined, { hidden: true }).catch(err => {
            sessionLog.error(`Output check note failed for ${sessionId}:`, err)
          })
        }, 100)
      }
    }
  }
}

/**
 * Replay the queue's next message, with the continuations merged into it, as a new turn.
 * Called when the turn before it ends (onProcessingStopped) or queued messages are recovered from
 * disk, with the replay reserved there (reserveQueueReplay). Nothing leaves the queue until the
 * replay holds the session's admission slot and finds the session idle: when another turn holds
 * the session instead, that turn's end replays the queue, which still has every entry.
 */
export function processNextQueuedMessage(this: SessionManager, sessionId: string, reservedReplay?: () => void): void {
  const managed = this.sessions.get(sessionId)
  if (!managed) {
    reservedReplay?.()
    return
  }
  const releaseReplay = reservedReplay ?? this.reserveQueueReplay(managed)
  let next: ManagedSession['messageQueue'][number] | undefined
  let claimed = false

  // Process message (use setImmediate to allow current stack to clear)
  setImmediate(() => {
    this.sendInSlot(this.reserveAdmission(sessionId), async endAdmission => {
      if (this.sessions.get(sessionId) !== managed || managed.isProcessing || managed.messageQueue.length === 0) {
        sessionLog.info('replay not started', { sessionId, busy: managed.isProcessing, queueLength: managed.messageQueue.length })
        releaseReplay()
        return
      }
      next = this.takeQueuedTurn(managed)
      await this.sendAdmittedMessage(
        () => {
          claimed = true
          releaseReplay()
          endAdmission()
        },
        sessionId,
        next.message,
        next.attachments,
        next.storedAttachments,
        next.options,
        next.messageId,
      )
    }).catch(err => {
      sessionLog.error('replay failed', {
        sessionId,
        messageId: next?.messageId,
        error: err instanceof Error ? err.message : String(err),
      })
      // Report queued message failures via runtime hooks
      sessionRuntimeHooks.captureException(err, { errorSource: 'chat-queue', sessionId })
      // Surface a typed error so the UI can show a clear, actionable banner
      // instead of a generic "Unknown error" (#616).
      this.sendEvent({
        type: 'typed_error',
        sessionId,
        error: {
          code: 'queued_message_replay_failed',
          title: 'Queued message could not be sent',
          message: 'A message you sent while the agent was running could not be re-sent automatically. Tap retry to send it now.',
          actions: [{ key: 'r', label: 'Retry', action: 'retry' }],
          canRetry: true,
          originalError: err instanceof Error ? err.message : String(err),
        },
      }, managed.workspace.id)
      // Ends the replay's own turn, or finishes what the turn before it left (the next queued
      // message, or the session's completion); never another turn that holds the session.
      if (claimed || !managed.isProcessing) this.onProcessingStopped(sessionId, 'error')
    }).finally(releaseReplay)
  })
}

/**
 * Takes the queue's next message off the queue, with the continuations judged to belong to it
 * (`mergeWith`), and shows it as processing. Only for a replay that holds the admission slot of an
 * idle session (see processNextQueuedMessage), so the turn it starts is the session's next one.
 */
export function takeQueuedTurn(this: SessionManager, managed: ManagedSession): ManagedSession['messageQueue'][number] {
  const sessionId = managed.id
  const first = managed.messageQueue.shift()!
  // Mid-turn messages: entries judged to continue this one are replayed with it as one turn.
  const merged: typeof managed.messageQueue = []
  let last: object = first
  while (managed.messageQueue[0]?.mergeWith === last) {
    last = managed.messageQueue.shift()!
    merged.push(last as typeof first)
  }
  const next = merged.length > 0
    ? { ...first, message: [first, ...merged].map(entry => entry.message).join('\n\n') }
    : first
  if (merged.length > 0 && first.messageId) {
    const ids = [first, ...merged].map(entry => entry.messageId).filter((id): id is string => !!id)
    ;(managed.replayMergedIds ??= new Map()).set(first.messageId, ids)
  }
  sessionLog.info('replay queued', {
    sessionId,
    messageId: next.messageId,
    mergedMessageIds: merged.length > 0 ? merged.map(entry => entry.messageId) : undefined,
    queueLengthAfterShift: managed.messageQueue.length,
  })

  // Update UI: queued → processing (merged continuations are delivered in the same turn)
  for (const entry of [first, ...merged]) {
    if (!entry.messageId) continue
    const existingMessage = managed.messages.find(m => m.id === entry.messageId)
    if (existingMessage) {
      // Clear isQueued flag and persist - prevents re-queueing if crash during processing
      existingMessage.isQueued = false
      // Re-stamp so this replayed message sorts AFTER the previous turn's
      // finalized assistant reply. It was created mid-stream (an earlier
      // timestamp) while queued; groupMessagesByTurn sorts by timestamp, so
      // without this the prior turn's completed response would render BELOW it.
      existingMessage.timestamp = this.monotonic()
      this.persistSession(managed)

      this.sendEvent({
        type: 'user_message',
        sessionId,
        message: existingMessage,
        status: 'processing',
        optimisticMessageId: entry.optimisticMessageId
      }, managed.workspace.id)
    }
  }
  return next
}

export function onTurnComplete(this: SessionManager, listener: (sessionId: string) => void): () => void {
  this.turnCompleteListeners.add(listener)
  return () => this.turnCompleteListeners.delete(listener)
}
