/**
 * Reply to a message: the message each chat's box is replying to, until it is sent or cancelled.
 * Keyed by session id for the chat (and a thread's chat), and by `project:<id>` for a project's
 * Workstream chat. Only one reply at a time per box: a new Reply replaces the old one.
 */

import { atom } from 'jotai'
import type { MessageReplyRef } from '@nexgile/shared/sessions/reply-to'

export const replyDraftsAtom = atom<Record<string, MessageReplyRef>>({})

/** The key of a project's Workstream chat box. */
export function projectReplyKey(projectId: string): string {
  return `project:${projectId}`
}

/** The drafts with `key` replying to `ref`, or with its reply taken away when `ref` is null. */
export function withReplyDraft(drafts: Record<string, MessageReplyRef>, key: string, ref: MessageReplyRef | null): Record<string, MessageReplyRef> {
  if (ref) return { ...drafts, [key]: ref }
  if (!(key in drafts)) return drafts
  const { [key]: _removed, ...rest } = drafts
  return rest
}

/**
 * The reply a box hands to the send it starts: the box takes its draft away (the bar goes at once)
 * and the chat's send takes it from here before it does anything else, so a send that does not
 * come from the box (a Retry, a follow-up) never carries it.
 */
const outgoing = new Map<string, MessageReplyRef>()

export function handOffReply(key: string, ref: MessageReplyRef): void {
  outgoing.set(key, ref)
}

export function takeOutgoingReply(key: string): MessageReplyRef | undefined {
  const ref = outgoing.get(key)
  outgoing.delete(key)
  return ref
}
