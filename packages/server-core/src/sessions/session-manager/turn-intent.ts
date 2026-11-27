/**
 * Smart intent detection for a turn (issue #93, Kiro KR-33): before the agent acts, tell a
 * question apart from a request to act.
 *
 * A message read as a question (`detectMessageIntent`, confident):
 *   - the agent gets a reminder to answer rather than act (turn context, not stored);
 *   - the user message is marked `intent: 'question'` so the transcript shows why.
 * The permission mode stays as the person set it, as in Claude Code. It used to drop to Manual
 * for the turn, and a keyword rule cannot tell every request from a question: "list the node
 * processes … tell me what you found" read as one, so Auto and Bypass permissions asked before
 * each command and browser step (found in the app).
 * An action, or a message the check cannot read, changes nothing.
 *
 * Only for turns someone can answer a prompt in (`isAttendedSession`), user-authored, not slash
 * commands, not in a project's thread or coordinator (they judge the person's words themselves),
 * and only while the setting is on (Settings > AI > Smart intent detection).
 */

import { detectMessageIntent, isConfidentQuestion, QUESTION_TURN_REMINDER, type IntentDetection } from '@nexgile/shared/agent/intent'
import { getIntentDetectionEnabled } from '@nexgile/shared/config/storage'
import type { SendMessageOptions } from '@nexgile/shared/protocol'
import type { Message } from '@nexgile/core/types'
import { sessionLog } from './runtime'
import { isAttendedSession, type ManagedSession } from './managed-session'
import type { SessionManager } from '../SessionManager'

type IntentHost = Pick<SessionManager, 'sendEvent' | 'persistSession'>

export interface TurnIntentOptions {
  /** Server auto-retry after a source activation, or an auth retry: same request, same intent. */
  retry?: boolean
  /** Seam for tests; defaults to the stored setting. */
  enabled?: () => boolean
}

/**
 * How the turn reads, or `null` when the check does not apply. A retry reuses the request's
 * earlier answer.
 */
export function detectTurnIntent(
  managed: ManagedSession,
  message: string,
  options: SendMessageOptions | undefined,
  turn: TurnIntentOptions = {},
): IntentDetection | null {
  if (turn.retry) return managed.turnIntent ?? null
  managed.turnIntent = null
  const enabled = turn.enabled ?? getIntentDetectionEnabled
  // A message the app sends on someone else's behalf (`sender`) is not the person's question
  if (!isAttendedSession(managed) || options?.hidden || options?.sender || message.trim().startsWith('/')) return null
  // A project's thread or coordinator reads the person's words itself (its prompt says how to tell a
  // question from a request), so no keyword check decides for it: one would read "Show the total"
  // as a question and keep the thread from making the change.
  if (managed.modeLocked) return null
  try {
    if (!enabled()) return null
    // The app said how the message reads (Markdown Review sends edit requests as actions).
    const detection: IntentDetection = options?.intent === 'action' || options?.intent === 'question'
      ? { intent: options.intent, confidence: 1, signal: 'app_hint' }
      : detectMessageIntent(message)
    managed.turnIntent = detection
    return detection
  } catch (e) {
    sessionLog.warn(`[intent] Check failed for session ${managed.id}:`, e)
    return null
  }
}

/**
 * Apply the answer to the turn that is about to start. Returns the reminder to add to the turn
 * context for a question, otherwise `null`. Never throws.
 */
export function applyTurnIntent(
  host: IntentHost,
  managed: ManagedSession,
  userMessage: Message | undefined,
  detection: IntentDetection | null,
  optimisticMessageId?: string,
): string | null {
  try {
    if (!detection || !isConfidentQuestion(detection)) return null
    sessionLog.info(`[intent] Session ${managed.id}: question (${detection.signal}, ${detection.confidence.toFixed(2)}): told to answer rather than act`)
    if (userMessage && userMessage.role === 'user' && !userMessage.hidden && userMessage.intent !== 'question') {
      userMessage.intent = 'question'
      host.persistSession(managed)
      host.sendEvent({
        type: 'user_message_intent',
        sessionId: managed.id,
        messageId: userMessage.id,
        ...(optimisticMessageId ? { optimisticMessageId } : {}),
        intent: 'question',
      }, managed.workspace.id)
    }
    return QUESTION_TURN_REMINDER
  } catch (e) {
    sessionLog.warn(`[intent] Applying the check failed for session ${managed.id}:`, e)
    return null
  }
}
