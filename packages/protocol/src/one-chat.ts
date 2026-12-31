/**
 * The level "one chat" of the channel rules (SHW-4, docs/cloud/share-a-chat.md): what somebody may call with whom one chat of a workspace was shared.
 *
 * Such a person has no place in the workspace and never a connection to it. What they write goes to platform-api, whose call to the runner
 * names the one chat in its signed token (`act.chat`). The list below is all that such a call may do, and only when its arguments name that same
 * chat. platform-api asks `oneChatRefusal` before it calls, and the runner again before the handler runs
 * (`modules/gateway/channel-policy.ts` and `apps/cloud-runner/src/channel-guard.ts`).
 *
 * Closed by default: a channel that is not here is refused, whatever the channel table says of it, and so is a new one. A channel that is here
 * can be called in no other way: without the chat in the token it is refused too.
 *
 * Browser-safe: no Node imports.
 */

/** Channel → the chat that a call with these arguments is about. */
const ONE_CHAT: Readonly<Record<string, (args: readonly unknown[]) => unknown>> = {
  // a message to the chat, in the name of whom the token acts for
  'sharedChats:say': ([said]) => (said as { chatId?: unknown } | null | undefined)?.chatId,
  // an answer to a question that the agent of the chat asks
  'sharedChats:answer': ([said]) => (said as { chatId?: unknown } | null | undefined)?.chatId,
}

export const ONE_CHAT_CHANNELS: readonly string[] = Object.keys(ONE_CHAT)

export type OneChatRefusal = 'channel' | 'chat'

const chatOf = (channel: string, args: readonly unknown[]): { chat: unknown } | null => (Object.prototype.hasOwnProperty.call(ONE_CHAT, channel) ? { chat: ONE_CHAT[channel]!(args) } : null)

/**
 * Why a call may not be made. `chatId`: the one chat of the caller; undefined for a caller that is not held to one, for whom only the channels of the
 * list are closed.
 */
export function oneChatRefusal(channel: string, args: readonly unknown[], chatId: string | undefined): OneChatRefusal | null {
  const listed = chatOf(channel, args)
  if (chatId === undefined) return listed ? 'chat' : null
  if (!listed) return 'channel'
  return typeof listed.chat === 'string' && listed.chat !== '' && listed.chat === chatId ? null : 'chat'
}
