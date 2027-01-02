/**
 * Emoji reactions on a chat's messages (see `@nexgile/shared/reactions`).
 *
 * Part of SessionManager. Functions that take `this: SessionManager` are the bodies of
 * SessionManager methods; the class delegates to them.
 *
 * - `toggleMessageReaction`: the person adds an emoji to a message, or takes back one they gave.
 * - `reactToPersonMessage`: once the person's message has passed the hooks that may refuse it
 *   (sendMessage calls it from the turn's `onPromptAccepted`; a steered message at once), the
 *   utility model picks one emoji for the agent to react with, or none. Never awaited by the turn;
 *   a failure only means no reaction.
 * - `personReactionsTurnNote`: the person's reactions since their previous message, as turn
 *   context for the agent.
 */

import type { Message, MessageAuthor } from '@nexgile/core/types'
import { getAgentReactionsEnabled } from '@nexgile/shared/config/storage'
import {
  buildAgentReactionPrompt,
  parseAgentReaction,
  reactionRefusalText,
  reactionsTurnNote,
  setAgentReaction,
  togglePersonReaction,
  wantsAgentReaction,
} from '@nexgile/shared/reactions'
import { isOnlyDelegated } from './delegation'
import { isAttendedSession, type ManagedSession } from './managed-session'
import { acquireSessionMiniAgent } from './mini-completion'
import { sessionLog } from './runtime'
import type { SessionManager } from '../SessionManager'

/** How long the agent's reaction waits for the chat's agent to start before it starts its own. */
const AGENT_WAIT_MS = 3000
const AGENT_POLL_MS = 100

function sendReactionsUpdated(this: SessionManager, managed: ManagedSession, message: Message, optimisticMessageId?: string): void {
  this.sendEvent({
    type: 'message_reactions_updated',
    sessionId: managed.id,
    messageId: message.id,
    ...(optimisticMessageId ? { optimisticMessageId } : {}),
    reactions: message.reactions ?? [],
  }, managed.workspace.id)
}

/**
 * The person adds `emoji` to a message, or takes it back when they already gave it (`person`: who
 * it is, where several share the workspace; another's stays). Throws (the
 * window shows it) when the chat or message is gone, `emoji` is not one emoji, or the message
 * already carries the most different emoji it can.
 */
export async function toggleMessageReaction(this: SessionManager, sessionId: string, messageId: string, emoji: string, person?: MessageAuthor): Promise<void> {
  const managed = this.sessions.get(sessionId)
  if (!managed) {
    throw new Error('This chat no longer exists.')
  }
  await this.ensureMessagesLoaded(managed)
  // Deleted while its messages loaded: saving now would write it back to disk
  if (this.sessions.get(sessionId) !== managed) {
    throw new Error('This chat no longer exists.')
  }
  const message = managed.messages.find(m => m.id === messageId)
  if (!message) {
    throw new Error('This message is no longer in the chat.')
  }
  const result = togglePersonReaction(message.reactions, emoji, person, Date.now())
  if (!result) throw new Error(reactionRefusalText(message.reactions, emoji))
  message.reactions = result.reactions
  if (message.reactions.length === 0) delete message.reactions
  this.persistSession(managed)
  sendReactionsUpdated.call(this, managed, message)
}

/** Whether the agent reacts to this message: the setting is on, a person is at the chat, and they wrote it. */
export function wantsAgentReactionTo(managed: ManagedSession, message: Message): boolean {
  if (message.role !== 'user' || message.hidden || message.sender) return false
  if (!wantsAgentReaction(message.content)) return false
  return getAgentReactionsEnabled() && isAttendedSession(managed) && !isOnlyDelegated(managed)
}

/** The agent's latest final reply before `message` (the situation it answers), if any. */
function replyBefore(messages: readonly Message[], message: Message): string | undefined {
  const index = messages.indexOf(message)
  for (let i = (index < 0 ? messages.length : index) - 1; i >= 0; i--) {
    const m = messages[i]!
    if (m.role === 'assistant' && !m.isIntermediate && m.content.trim()) return m.content
  }
  return undefined
}

/**
 * Once the person's message has passed the hooks that may refuse it (a refused prompt reaches no
 * model, #561): ask the utility model for the agent's reaction and put it under the message. Uses
 * the chat's agent (waiting briefly while it starts), else a temporary one on the chat's connection.
 */
export async function reactToPersonMessage(this: SessionManager, managed: ManagedSession, message: Message, optimisticMessageId?: string): Promise<void> {
  if (!wantsAgentReactionTo(managed, message)) return
  const prompt = buildAgentReactionPrompt(message.content, replyBefore(managed.messages, message))

  let waited = 0
  while (!managed.agent && waited < AGENT_WAIT_MS) {
    await new Promise(resolve => setTimeout(resolve, AGENT_POLL_MS))
    waited += AGENT_POLL_MS
  }

  let answer: string | null = null
  try {
    const mini = await acquireSessionMiniAgent(managed, 'reaction')
    if (!mini) return
    try {
      answer = await mini.agent.runMiniCompletion(prompt)
    } finally {
      mini.release()
    }
  } catch (error) {
    sessionLog.warn(`[reaction] No reaction for session ${managed.id}:`, error)
    return
  }

  const emoji = parseAgentReaction(answer)
  if (!emoji) return
  // The chat may have been deleted meanwhile: deleting cancels its pending save, and saving now
  // would write it back to disk (a temporary agent's answer still comes after the delete)
  if (this.sessions.get(managed.id) !== managed) return
  // The message may have gone meanwhile (rewind, delete), or the setting turned off
  const current = managed.messages.find(m => m.id === message.id)
  if (!current || !getAgentReactionsEnabled()) return
  current.reactions = setAgentReaction(current.reactions, emoji, Date.now())
  this.persistSession(managed)
  sendReactionsUpdated.call(this, managed, current, optimisticMessageId)
  sessionLog.info(`[reaction] Agent reacted to message ${current.id} in session ${managed.id}`)
}

/**
 * Turn context for the turn `message` starts: the person's reactions since their previous
 * message that started a turn. Null when they gave none.
 */
export function personReactionsTurnNote(managed: ManagedSession, message: Message): string | null {
  if (message.role !== 'user' || message.hidden || message.sender) return null
  const index = managed.messages.indexOf(message)
  const before = index < 0 ? managed.messages : managed.messages.slice(0, index)
  let since = 0
  for (let i = before.length - 1; i >= 0; i--) {
    const m = before[i]!
    if (m.role === 'user' && !m.hidden && !m.sender && !m.steered) {
      since = m.timestamp
      break
    }
  }
  const reacted = managed.messages
    .filter(m => m !== message && (m.role === 'assistant' || m.role === 'user') && m.reactions?.length)
    // A message drawn with other words (a thread's brief shows the person's words) is quoted as drawn
    .map(m => ({ content: m.shownAs?.trim() || m.content, author: m.role === 'assistant' ? 'agent' as const : 'person' as const, reactions: m.reactions }))
  return reactionsTurnNote(reacted, since)
}
