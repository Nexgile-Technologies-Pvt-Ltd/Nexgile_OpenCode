/**
 * AGT-6 without React: sharing a chat on a work item (its dialog, `ShareChatDialog.tsx`) and the chats shared on an
 * item (`items/ItemSharedChats.tsx`).
 *
 * - The key the person types is read as the item's key in capitals (`nex-12` is NEX-12); anything that is not a key
 *   says so before a request is sent.
 * - A chat can be shared once one of its turns is finished: the copy leaves out a turn the agent is still answering.
 * - Every refusal has its sentence under `specs.agent.chat.share.errors.*`; the session's own (401, a suspended
 *   organisation) show nothing here.
 */
import { WORK_ITEM_KEY_PATTERN, type AgentChatMessage } from '@nexgile/platform-client'
import { codeOf, detailString, invalidFields, isHandledBySession, statusOf } from '../../../shell/errors'

/**
 * Said on `window` when this page shared or unshared a chat (`detail`: the item's key and id), so the item's own Agent
 * chats section, open beside the drawer, reads its list again.
 */
export const SHARED_CHATS_CHANGED = 'nexgile:shared-chats-changed'

export function announceSharedChats(item: { key: string; id: string }): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent(SHARED_CHATS_CHANGED, { detail: item }))
}

/** The key typed, as the item's key (`NEX-12`), or null when it is not one. */
export function itemKeyOf(text: string): string | null {
  const key = text.trim().toUpperCase()
  return WORK_ITEM_KEY_PATTERN.test(key) ? key : null
}

/** Whether the chat has a finished turn to share (an answer that is not still being written). */
export function canShareChat(messages: readonly AgentChatMessage[]): boolean {
  return messages.some((m) => m.role === 'agent' && m.status !== 'streaming')
}

/** The key of a work item in an agent drawer chip's words (`NEX-12 Lock the account`), or null. */
export function itemKeyOfLabel(label: string): string | null {
  return itemKeyOf(label.split(/\s/, 1)[0] ?? '')
}

export interface ShareProblem {
  key: string
  values?: Record<string, string | number>
  /** The session already says it (a sign-in again): nothing to show here. */
  silent?: boolean
}

/** The sentence of a refused share (`item`: the key it was for). */
export function shareProblem(error: unknown, item: string): ShareProblem {
  if (isHandledBySession(error)) return { key: 'specs.agent.chat.share.errors.unexpected', silent: true }
  const code = codeOf(error)
  if (code === 'feature_disabled') return { key: 'specs.agent.chat.share.errors.off' }
  if (code === 'validation_failed') {
    const fields = invalidFields(error)
    if (fields.includes('chatId')) return { key: 'specs.agent.chat.share.errors.nothingYet' }
    return { key: 'specs.agent.chat.share.errors.noItem', values: { key: item } }
  }
  if (code === 'forbidden') return { key: 'specs.agent.chat.share.errors.forbidden' }
  if (code === 'not_found') return { key: 'specs.agent.chat.share.errors.chatGone' }
  if (code === 'limit_reached') {
    return detailString(error, 'limit') === 'shared_chat_chars' ? { key: 'specs.agent.chat.share.errors.tooLong' } : { key: 'specs.agent.chat.share.errors.itemFull', values: { key: item } }
  }
  if (code === 'rate_limited' || statusOf(error) === 429) return { key: 'specs.agent.chat.share.errors.rateLimited' }
  return { key: 'specs.agent.chat.share.errors.unexpected' }
}

/** The sentence of a refused unshare or read of the chats shared on an item. */
export function sharedChatsProblem(error: unknown): ShareProblem {
  if (isHandledBySession(error)) return { key: 'specs.agent.chat.share.errors.unexpected', silent: true }
  const code = codeOf(error)
  if (code === 'forbidden') return { key: 'specs.workItems.sharedChats.errors.forbidden' }
  if (code === 'not_found') return { key: 'specs.workItems.sharedChats.errors.gone' }
  if (code === 'rate_limited' || statusOf(error) === 429) return { key: 'specs.agent.chat.share.errors.rateLimited' }
  return { key: 'specs.workItems.sharedChats.errors.unexpected' }
}
