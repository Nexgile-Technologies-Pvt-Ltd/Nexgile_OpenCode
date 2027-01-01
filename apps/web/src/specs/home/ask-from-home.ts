/**
 * ACC-3: what the home's question box does with the project's agent chat (the drawer's store, shared with the Agent page), without React.
 * Enter starts a new chat with the question and opens the drawer on it. When the drawer holds something the person did not see go with it
 * (words they began there, chips added from a page, a skill chosen) or the question is longer than a message may be, it is not sent: the
 * drawer opens with it in its box, where the person sees what goes, or why not. While the agent has no AI connection the drawer has no box
 * but the card that sets it up, so the question stays where it was typed.
 */
import { AGENT_CHAT_LIMITS, type AgentChatMessageContext } from '@nexgile/platform-client'
import { writtenSince } from '@nexgile/ui/after-sending'
import { lastFilled } from '../agent/chat/last-filled'
import { draftToAskAgain } from '../agent/chat/model'
import type { ChatState } from '../agent/chat/store'
import { NOT_READY_PROBLEMS } from '../agent/model'

/** What the home's box uses of the project's chat store (the drawer's). */
export interface HomeChat {
  snapshot(): Pick<ChatState, 'busy' | 'references' | 'skill' | 'draft' | 'problem'>
  open(chatId: string | null): Promise<void>
  setDraft(text: string): void
  send(opts?: { context?: AgentChatMessageContext | null }): Promise<boolean>
}

export interface HomeAgent {
  chat: HomeChat
  /** The key of the drawer's box in `lastFilled`. */
  box: string
  /** Whether the drawer has a question box: not while the agent has no AI connection, when the card that sets it up stands there. */
  mayBeAsked(): Promise<boolean>
  /** Opens the drawer (its question box takes the focus; Escape gives it back to `from`). */
  openDrawer(from?: Element | null): void
  /** What a question sent from the drawer now carries (the drawer's chip: the Specs page). */
  context(): AgentChatMessageContext | null
}

/** Whether a question from the home can go at once, or opens in the drawer's box for the person to look at first. */
export function sendsAtOnce(text: string, chat: Pick<ChatState, 'busy' | 'references' | 'skill'>): boolean {
  if (!text.trim() || [...text].length > AGENT_CHAT_LIMITS.messageChars) return false
  // the chips and the skill stay in the box for the next question (a new chat keeps them); files belong to their chat
  return !chat.busy && chat.references.length === 0 && chat.skill === null
}

/** What the home's question came to (`askFromHome`). */
export type HomeAskOutcome = 'sent' | 'filled' | 'kept' | 'empty'

/**
 * The box's Enter: a new chat with the question, the drawer open on it. Answers `sent`, `filled` (in the drawer's box,
 * not sent: see `sendsAtOnce`, or the send was refused and the drawer says why), `kept` (the drawer has no box to put it in: the
 * agent has no AI connection, so the question stays in the home's box) or `empty` (nothing typed).
 */
export async function askFromHome(agent: HomeAgent, text: string, from?: Element | null): Promise<HomeAskOutcome> {
  if (!text.trim()) return 'empty'
  const { chat } = agent
  const atOnce = sendsAtOnce(text, chat.snapshot())
  const [hasBox] = await Promise.all([agent.mayBeAsked(), chat.open(null)])
  if (!hasBox) {
    agent.openDrawer(from)
    return 'kept'
  }
  // what the person began in the drawer stays below it; only what a button put there, and nobody changed, gives way
  const { draft } = chat.snapshot()
  const begun = draft === lastFilled.get(agent.box)?.request ? '' : draft
  const words = draftToAskAgain(text, begun)
  chat.setDraft(words)
  agent.openDrawer(from)
  if (!atOnce || begun.trim() !== '') return 'filled'
  if (await chat.send({ context: agent.context() })) return 'sent'
  // the connection went away at this moment: the card takes the place of the box, with the question in it
  const now = chat.snapshot()
  if (!now.problem || !NOT_READY_PROBLEMS.has(now.problem.key)) return 'filled'
  chat.setDraft(writtenSince(words, now.draft))
  return 'kept'
}
