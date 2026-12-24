import type { AgentSessionEvent } from '@earendil-works/pi-coding-agent';

type MessageUpdate = Extract<AgentSessionEvent, { type: 'message_update' }>;
type WithoutPartial<T> = T extends unknown ? Omit<T, 'partial'> : never;

/** One piece of an answer, a thought or a tool call, without the message it belongs to. */
export type ForwardedMessageUpdate = { type: 'message_update'; assistantMessageEvent: WithoutPartial<MessageUpdate['assistantMessageEvent']> };

/**
 * What the host gets of a `message_update`: the piece alone. The SDK also hands on the whole message so far, twice, with
 * every piece. An answer of n pieces was n²/2 of them on the pipe that way: a turn that wrote a few long documents was
 * gigabytes, which this process kept in memory until the host had read and parsed them (#1121). The whole message goes to
 * the host once, with `message_end`.
 */
export function pieceOnly(event: MessageUpdate): ForwardedMessageUpdate {
  const piece = { ...event.assistantMessageEvent } as Partial<{ partial: unknown }> & WithoutPartial<MessageUpdate['assistantMessageEvent']>;
  delete piece.partial;
  return { type: 'message_update', assistantMessageEvent: piece };
}
