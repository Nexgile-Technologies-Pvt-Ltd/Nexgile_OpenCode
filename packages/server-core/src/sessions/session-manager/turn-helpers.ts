/**
 * Pure helpers for turns: auto-retry claims, mid-stream steer/queue decisions, system notices and the session-completion event type.
 *
 * Split out of SessionManager.ts (issue #90); SessionManager.ts re-exports the public names.
 */

import type { MidStreamBehavior } from '@nexgile/shared/config'
import type { RedirectMetadata } from '@nexgile/shared/agent/backend'
import type { FileAttachment, SendMessageOptions } from '@nexgile/shared/protocol'
import { outsideMessageNote } from '@nexgile/shared/threads/outside'
import { isFromSharedChat } from '@nexgile/shared/threads/shared-chat'
import type { BudgetEndNotice, Message, StoredAttachment, TokenUsage } from '@nexgile/core/types'

export interface AutoRetryPendingHost {
  autoRetryPending?: {
    content: string
    deadlineMs: number
    committed: boolean
  }
}

export function claimAutoRetryPending(
  host: AutoRetryPendingHost,
  message: string,
  nowMs = Date.now(),
): 'send' | 'drop' {
  const pending = host.autoRetryPending
  if (pending && message === pending.content) {
    if (nowMs < pending.deadlineMs) {
      if (pending.committed) return 'drop'
      pending.committed = true
      return 'send'
    }
    host.autoRetryPending = undefined
    return 'send'
  }

  if (pending && nowMs >= pending.deadlineMs) {
    host.autoRetryPending = undefined
  }

  return 'send'
}

/**
 * Most-recent non-empty user message content, for the source-activation auto-retry
 * fallback (bugfix/session-continuation). The per-turn capture
 * (`getCurrentTurnUserMessage`) can come back empty — an empty/attachment-only turn,
 * or a capture that raced turn teardown — which used to strand the session: the
 * activation ended the turn but nothing was re-sent. Falling back to the last
 * persisted user message keeps the turn continuing, while preserving the "no bogus
 * empty resend" intent (returns '' only when there is genuinely nothing to resend).
 */
export function lastUserMessageContent(messages: Message[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]
    if (m.role === 'user' && typeof m.content === 'string' && m.content.trim()) {
      return m.content
    }
  }
  return ''
}

/** The error row under the last message of a person: why the turn that just ended failed. */
export function lastErrorText(messages: Message[]): string | undefined {
  return lastError(messages)?.content?.trim() || undefined
}

/** What the chat calls it (`ERROR_DEFINITIONS`). A program of ours that ended is no fault of the provider, as `service_error` would say. */
export function lastErrorCode(messages: Message[]): string | undefined {
  const row = lastError(messages)
  return row?.errorCode === 'service_error' && /\bexited with code\b|\bprocess exited\b/i.test(row.errorOriginal ?? '') ? 'unknown_error' : row?.errorCode
}

/** The error row of the turn that ended last. */
export function lastError(messages: Message[]): Message | undefined {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]
    if (m.role === 'user') return undefined
    if (m.role === 'error') return m
  }
  return undefined
}

/**
 * The source-activation auto-retry. `plain` is the original request plus the `[<slug> activated]`
 * suffix (also what a legacy renderer's own retry sends, so it is the dedupe key). `retry` is what
 * the server sends: corrections steered into the turn follow the original request, so the latest
 * instruction the model reads is the corrected one, not the request it replaced.
 */
export function buildActivationRetryMessage(original: string, steers: readonly string[], sourceSlug: string): { plain: string; retry: string } {
  const suffix = `[${sourceSlug} activated]`
  const plain = `${original}\n\n${suffix}`
  const kept = steers.filter(text => text.trim())
  return { plain, retry: kept.length > 0 ? `${original}\n\n${kept.join('\n\n')}\n\n${suffix}` : plain }
}

export interface PendingDelta {
  delta: string
  turnId?: string
}

/** Frame an app-generated message the agent receives as a user turn, so it is not mistaken for the user. */
export function labelSystemNotice(text: string): string {
  return [
    '<system-notification>',
    'Sent by Nexgile Code automatically, not typed by the user. It is not a reply to, or approval of, anything you asked.',
    text,
    '</system-notification>',
  ].join('\n')
}

/**
 * Why a turn ended whose events stopped without a `complete`: the person stopped it, or the agent's process ended in the
 * middle of it (killed for want of memory, say) and the chat's last row says so. That is a failure: a thread then reports
 * it, or tries again, instead of saying that a person stopped it.
 */
export function endWithoutComplete(messages: readonly Pick<Message, 'role'>[], stoppedDuringTurn: boolean): 'error' | 'interrupted' {
  return !stoppedDuringTurn && messages.at(-1)?.role === 'error' ? 'error' : 'interrupted'
}

/**
 * The agent paused on purpose: for a sign-in, or for a yes to its plan. No result comes any more for the tool that asked, nor for
 * those beside it. The pages show them as done when they hear that the turn is over (`handleComplete` in app-ui), and the saved
 * chat has to say the same: opened anew it showed the tool at work for good. What runs on behind the chat stays as it is.
 */
export function finishToolsOfPause(messages: Message[]): void {
  for (const message of messages) {
    if (message.role !== 'tool' || message.toolStatus === 'completed' || message.toolStatus === 'error' || (message.isBackground && message.taskId)) continue
    message.toolStatus = 'completed'
    message.toolResult ??= ''
  }
}

/**
 * In-process session-completion signal for the Tasks Conductor.
 *
 * Emitted once per turn from `onProcessingStopped` when the session's message
 * queue is empty (i.e. true completion, not a hand-off between queued turns),
 * carrying the stop `reason`. This is an internal, side-effect-free seam — it is
 * NOT a renderer event and NOT exposed to agents. A turn the user stopped is
 * `interrupted` (or `timeout` when it did not drain), never `complete`.
 */
export interface SessionCompletionEvent {
  sessionId: string
  workspaceId: string
  reason: 'complete' | 'interrupted' | 'error' | 'timeout'
  /** The final (non-intermediate) assistant message this turn produced, if any. */
  finalMessageId?: string
  /** That message's text. Absent when the turn produced none: never an earlier turn's reply. */
  finalText?: string
  /**
   * The turn was refused before it reached the model (a project at its cost limit, a command that cannot run in this
   * chat): `reason` is `error` and `finalText` says why, in the words of the chat's error row. Trying again does not help.
   */
  refused?: boolean
  /**
   * Why a turn with `reason` `error` failed, in the words of the chat's error row; or why the app itself stopped one
   * (the time limit of one turn). A turn that a person stopped has none.
   */
  errorText?: string
  /** A budget in money was used up (CTL-1): the turn did not begin (`refused`) or was stopped. The work can go on at `resetsAt`. */
  budgetEnd?: BudgetEndNotice
  /** With `budgetEnd`: it goes on by itself then, with another turn. Its work is not over. */
  goesOn?: boolean
  /** The error limit stopped it (PRV-04): so many tool calls had failed one after another. */
  mistakes?: number
  /** It waits for somebody to sign in at a source (CTL-7), in one sentence. It goes on by itself then. */
  waitsFor?: string
  /** With `reason` `error`: what kind of error it was, as its row names it. */
  errorCode?: string
  /**
   * Background agents and Workflows the session launched that are still running after the turn.
   * Their completion wakes the session for another turn, so the work is not finished yet. One more when the next turn begins by itself at
   * once, because somebody is signed in at a source now (CTL-7).
   * Background shells and other tasks (Monitor...) are not counted: they may never end.
   */
  backgroundWorkRunning?: number
  /** The turn answered a message the user sent; false for an app-generated one (a background-task wake-up). */
  fromUser?: boolean
  /** The session's cumulative token usage, so the Conductor can meter token_budget without re-fetching. */
  tokenUsage?: TokenUsage
}

export interface MidStreamDeliveryOutcome {
  shouldQueue: boolean
  wasInterrupted: boolean
}

/**
 * Translate backend delivery into queue/interruption semantics. Queue mode never
 * aborts the active turn; a failed steer does, and must annotate the replay.
 */
export function resolveMidStreamDeliveryOutcome(
  behavior: MidStreamBehavior,
  steered: boolean,
): MidStreamDeliveryOutcome {
  return {
    shouldQueue: !steered,
    wasInterrupted: behavior === 'steer' && !steered,
  }
}

/**
 * Whether a mid-stream text message should be steered into the live turn.
 * A manual compaction owns the turn without an agent loop to consume steers,
 * so the message is queued for replay after `complete` instead (OSS #1058).
 * So is a message that arrives while the agent isn't streaming the turn (its setup, or its end):
 * redirect() would abort an agent with nothing to abort, and the replay would be told the turn
 * was interrupted.
 */
export function shouldAttemptMidStreamSteer(
  behavior: MidStreamBehavior,
  textOnly: boolean,
  agent: { isCompactionInFlight?: () => boolean; canSteerNow?: () => boolean } | null | undefined,
): boolean {
  if (behavior !== 'steer' || !textOnly || !agent) return false
  return agent.isCompactionInFlight?.() !== true && agent.canSteerNow?.() !== false
}

/** A place in a session's admission order (see `SessionManager.sendMessage`). */
export interface AdmissionSlot {
  /** Resolves once every earlier send to the session is admitted. */
  ready: Promise<void>
  /** Lets the next send in (idempotent); it still waits for the earlier sends. */
  release: () => void
}

/**
 * Mid-turn messages: whether a queued entry is one half of a continued message, i.e. it continues
 * an entry still waiting in the queue or a waiting entry continues it. Such pairs replay together.
 */
export function isInQueuedContinuation(queue: ReadonlyArray<{ message: string; mergeWith?: object }>, entry: { message: string; mergeWith?: object }): boolean {
  return (entry.mergeWith !== undefined && queue.some(other => other === entry.mergeWith))
    || queue.some(other => other.mergeWith === entry)
}

/** What goes with words that are steered into the running turn: who sent them, when not the person in the app. */
export function steerMetadata(messageId: string | undefined, options: SendMessageOptions | undefined): RedirectMetadata {
  const note = outsideNoteOf(options)
  return {
    ...(messageId ? { messageId } : {}),
    ...(options?.sender ? { sender: options.sender } : {}),
    ...(note ? { note } : {}),
  }
}

/** DOR-1: what the model is told beside words that came from outside the app. */
export function outsideNoteOf(options: Pick<SendMessageOptions, 'outside' | 'author' | 'hidden'> | undefined): string | undefined {
  // The brief of a thread, which is hidden, says it itself
  if (!options?.outside || options.hidden) return undefined
  return outsideMessageNote({ ...options.outside, person: options.author ?? { id: '', name: '' } })
}

/** Text redirects cannot carry attachments or options that affect model input. */
export function canSteerTextPayload(
  attachments?: FileAttachment[],
  storedAttachments?: StoredAttachment[],
  options?: SendMessageOptions,
): boolean {
  if (attachments?.length || storedAttachments?.length) return false
  return !Object.entries(options ?? {}).some(([key, value]) => {
    if (value === undefined || key === 'optimisticMessageId' || key === 'sentAs') return false
    if ((key === 'skillSlugs' || key === 'badges') && Array.isArray(value) && !value.length) return false
    if (key === 'hidden' && value === false) return false
    // Only how the chat shows the message: the model reads the same words
    if (key === 'sender' || key === 'shownAs' || key === 'author' || key === 'actsFor') return false
    // The model is told in the note that goes with the words (steerMetadata). SHW-4: a turn that answers a reader of the shared chat may do less, so it is a turn of its own
    if (key === 'outside') return isFromSharedChat({ outside: value as SendMessageOptions['outside'] })
    // Unknown future options conservatively use the full-payload path.
    return true
  })
}
