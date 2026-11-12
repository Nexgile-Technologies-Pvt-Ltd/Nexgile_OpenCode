import type { Message, StoredMessage } from './message.ts';

/**
 * Convert runtime Message to StoredMessage for persistence.
 *
 * Excludes transient runtime-only fields:
 * - isStreaming
 * - isPending
 */
export function messageToStored(msg: Message): StoredMessage {
  const { role, isStreaming, isPending, ...rest } = msg;
  return { ...rest, type: role } as StoredMessage;
}

/**
 * Convert StoredMessage to runtime Message.
 *
 * Adds a timestamp fallback for legacy messages where timestamp was omitted.
 */
export function storedToMessage(stored: StoredMessage): Message {
  const { type, ...rest } = stored;
  return { ...rest, role: type, timestamp: stored.timestamp ?? Date.now() } as Message;
}

/**
 * What a message from someone else (`Message.sender`) shows in place of the person's bubble:
 * its first paragraph, on one line.
 */
export function senderNoticeText(content: string): string {
  const first = content.trim().split(/\r?\n\s*\r?\n/)[0] ?? '';
  return first.replace(/\s+/g, ' ').trim();
}
