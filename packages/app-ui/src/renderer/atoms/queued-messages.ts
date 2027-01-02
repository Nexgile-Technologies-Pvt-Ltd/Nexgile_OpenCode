/**
 * Messages queued for after the running turn (Ctrl+Enter while the agent works), as in Claude
 * Code: they wait in a chip above the message box, not in the chat, each with Send now, Edit and
 * Remove; the next one is sent when the turn completes, and a Stop puts them back in the box.
 *
 * Kept here (not in the message box) because the box of a chat that is not on screen is not
 * mounted: the turn's `complete` event (App) sends the next one wherever the person is.
 * Enter still steers a message into the running turn.
 *
 * They live in this page only. So that a reload or a closed tab does not lose them, the kept draft
 * of their chat holds them too (`draftWithQueued`): the next page finds them in the box.
 */
import type { SessionDraft } from '@nexgile/shared/config'
import { atom } from 'jotai'
import type { FileAttachment } from '../../shared/types'
import { toDraftRef } from '../lib/drafts'
import { withItemBack } from '../lib/undo-toast'

export interface QueuedMessage {
  id: string
  text: string
  attachments?: FileAttachment[]
  /** Skills the text mentions (`@skill`), as the send passes them */
  skills?: string[]
  /** The message it replies to, taken from the box when it was queued */
  replyTo?: import('@nexgile/shared/sessions/reply-to').MessageReplyRef
}

/** Queued messages per session, oldest first */
export const queuedMessagesAtom = atom<Record<string, QueuedMessage[]>>({})

/** The state with `message` added to the end of the session's queue */
export function enqueueMessage(state: Record<string, QueuedMessage[]>, sessionId: string, message: QueuedMessage): Record<string, QueuedMessage[]> {
  return { ...state, [sessionId]: [...(state[sessionId] ?? []), message] }
}

/** The state without the queued message `id` (unchanged when it is not there) */
export function withoutQueuedMessage(state: Record<string, QueuedMessage[]>, sessionId: string, id: string): Record<string, QueuedMessage[]> {
  const queue = state[sessionId]
  if (!queue?.some(m => m.id === id)) return state
  const rest = queue.filter(m => m.id !== id)
  const next = { ...state }
  if (rest.length === 0) delete next[sessionId]
  else next[sessionId] = rest
  return next
}

/** The state with a removed message at its place again (**Undo**); unchanged when it is there */
export function withQueuedMessageBack(state: Record<string, QueuedMessage[]>, sessionId: string, message: QueuedMessage, index: number): Record<string, QueuedMessage[]> {
  return { ...state, [sessionId]: withItemBack(state[sessionId] ?? [], message, index) }
}

/** The session's oldest queued message and the state without it (to send it now) */
export function takeQueuedMessage(state: Record<string, QueuedMessage[]>, sessionId: string): { message?: QueuedMessage; state: Record<string, QueuedMessage[]> } {
  const message = state[sessionId]?.[0]
  return message ? { message, state: withoutQueuedMessage(state, sessionId, message.id) } : { state }
}

/** All of the session's queued messages as one text (a Stop puts them back in the box) and the state without them */
export function takeAllQueuedText(state: Record<string, QueuedMessage[]>, sessionId: string): { text: string; attachments: FileAttachment[]; replyTo?: QueuedMessage['replyTo']; state: Record<string, QueuedMessage[]> } {
  const queue = state[sessionId] ?? []
  if (queue.length === 0) return { text: '', attachments: [], state }
  // The box holds one reply: the first queued message's
  const replyTo = queue.find(m => m.replyTo)?.replyTo
  const next = { ...state }
  delete next[sessionId]
  return {
    text: queue.map(m => m.text).filter(Boolean).join('\n\n'),
    attachments: queue.flatMap(m => m.attachments ?? []),
    ...(replyTo ? { replyTo } : {}),
    state: next,
  }
}

/** What is kept of a chat's box: what it holds, and after it what waits above it for the turn's end, as a Stop puts it back */
export function draftWithQueued(draft: SessionDraft | undefined, queue: QueuedMessage[] | undefined): SessionDraft {
  if (!queue?.length) return draft ?? { text: '' }
  const attachments = [
    ...(draft?.attachments ?? []),
    ...queue.flatMap(m => m.attachments ?? []).map(toDraftRef).filter(ref => ref !== null),
  ]
  return {
    text: [draft?.text?.trimEnd(), ...queue.map(m => m.text)].filter(Boolean).join('\n\n'),
    ...(attachments.length > 0 ? { attachments } : {}),
  }
}

/** The chats whose queue is not the same in the two states */
export function changedQueues(before: Record<string, QueuedMessage[]>, after: Record<string, QueuedMessage[]>): string[] {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(sessionId => before[sessionId] !== after[sessionId])
}
