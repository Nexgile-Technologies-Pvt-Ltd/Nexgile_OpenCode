/**
 * Suggest next message (Settings → Input), as Claude Code does: after a reply the empty message
 * box shows a grey guess at what the person will type next; Tab puts it in the box, Enter sends it.
 *
 * Part of SessionManager. Two sources, one way out (`offerPromptSuggestion`):
 * - Claude chats: the engine guesses itself (`promptSuggestions` on the query) and the guess
 *   arrives as a `prompt_suggestion` agent event after the turn (process-event.ts). Each one is a request
 *   with the whole chat in it, so a chat that never shows one does not ask (`showsPromptSuggestions`).
 * - Other connections (Pi: GPT and the rest): `suggestNextPromptAfterTurn` asks the chat's
 *   utility model once after a completed reply, in the background.
 *
 * A guess is only offered while the chat is idle on the reply it follows; the renderer also drops
 * it once a later message of the person's is in the chat. After a turn in which the person refused
 * an action there is none: a guess there is another way to do what they just refused.
 */

import type { Message } from '@nexgile/core/types'
import { getPromptSuggestionsEnabled } from '@nexgile/shared/config/storage'
import { isThreadSession } from '@nexgile/shared/agent'
import { cleanPromptSuggestion, PROMPT_SUGGESTION_USER_MESSAGES } from '@nexgile/shared/utils'
import { isOnlyDelegated } from './delegation'
import { isAttendedSession, type ManagedSession } from './managed-session'
import { sessionLog } from './runtime'
import type { SessionManager } from '../SessionManager'

/** Whether a person is ever at the message box of this chat with a guess in it: not in a thread, a workstream's own chat or a run without a person. */
export const showsPromptSuggestions = (managed: ManagedSession): boolean => isAttendedSession(managed) && !isThreadSession(managed.id)

/** Whether this chat shows next-message guesses: the setting is on and a person is at its message box. */
export function wantsPromptSuggestions(managed: ManagedSession): boolean {
  return getPromptSuggestionsEnabled() && showsPromptSuggestions(managed) && !managed.turnReadByApp && !isOnlyDelegated(managed)
}

/** The person's own latest messages, oldest first (no hidden messages and no app-sent words). */
export function recentPersonMessages(messages: Message[], count = PROMPT_SUGGESTION_USER_MESSAGES): string[] {
  return messages
    .filter(m => m.role === 'user' && !m.hidden && !m.sender && m.content.trim().length > 0)
    .slice(-count)
    .map(m => m.content)
}

/** The person's message that the current turn answers. */
export function lastPersonMessageId(messages: Message[]): string | undefined {
  return messages.findLast(m => m.role === 'user')?.id
}

function refusedInThisTurn(managed: ManagedSession): boolean {
  return managed.refusedAfterMessageId !== undefined && managed.refusedAfterMessageId === lastPersonMessageId(managed.messages)
}

/**
 * Send a guess to the message box when the chat still waits on the reply `messageId`: not
 * working, no message queued and that reply still its last one.
 */
export function offerPromptSuggestion(this: SessionManager, managed: ManagedSession, suggestion: string, messageId: string): void {
  if (!wantsPromptSuggestions(managed)) return
  if (managed.isProcessing || managed.messageQueue.length > 0 || refusedInThisTurn(managed)) return
  if (this.getLastFinalAssistantMessageId(managed.messages) !== messageId) return
  const text = cleanPromptSuggestion(suggestion)
  if (!text) return
  this.sendEvent({ type: 'prompt_suggestion', sessionId: managed.id, suggestion: text, messageId }, managed.workspace.id)
}

/**
 * After a completed reply in a chat whose engine does not guess itself: ask the utility model for
 * the person's next message. Never awaited by the turn; a failure only means no guess.
 */
export async function suggestNextPromptAfterTurn(this: SessionManager, managed: ManagedSession, finalMessageId: string): Promise<void> {
  if (!wantsPromptSuggestions(managed) || refusedInThisTurn(managed)) return
  // Only the chat's live agent: a guess is not worth starting an engine for
  const agent = managed.agent
  if (!agent?.suggestNextPrompt || agent.reportsPromptSuggestions) return

  const reply = managed.messages.find(m => m.id === finalMessageId)?.content ?? ''
  const userMessages = recentPersonMessages(managed.messages)
  if (!reply.trim() || userMessages.length === 0) return

  try {
    const suggestion = await agent.suggestNextPrompt(userMessages, reply)
    if (suggestion) this.offerPromptSuggestion(managed, suggestion, finalMessageId)
  } catch (error) {
    sessionLog.warn(`[prompt-suggestion] No guess for session ${managed.id}:`, error)
  }
}
