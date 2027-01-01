/**
 * Reply to a message: the person answers one earlier message of a chat, or a part of it they
 * selected. The app keeps a snapshot of the quoted words with the new message (so the quote still
 * reads the same if the original is edited or deleted), shows it above the new message's words,
 * and tells the model in the turn's context which message is answered (`replyTurnNote`). The
 * words the person typed are stored unchanged, so Copy, Edit and the chat's title never carry the
 * quote.
 *
 * Used by the chat (sessions: `Message.replyTo`, sent as `SendMessageOptions.replyTo`) and by a
 * project's Workstream chat (`user_message.inReplyTo`).
 */

import type { MessageReplyRef } from '@nexgile/core'

export type { MessageReplyRef }

/** Who wrote the message replied to: the person, or the assistant (the chat's agent, the Workstream's coordinator). */
export type ReplyAuthor = MessageReplyRef['role']

/** At most this many characters of the quoted words are kept with the reply and given to the model. */
export const REPLY_QUOTE_MAX = 2_000
/** The one-line preview above the box and above a sent message. */
export const REPLY_PREVIEW_MAX = 160

const ID_PATTERN = /^[A-Za-z0-9_.:-]{1,200}$/

function clip(text: string, max: number): string {
  if (text.length <= max) return text
  return `${text.slice(0, max - 1).trimEnd()}…`
}

/**
 * The quote for a reply to `content` (the whole message, or `selection` when the person selected a
 * part): trimmed and capped at `REPLY_QUOTE_MAX`. Null when there is nothing to quote.
 */
export function buildReplyRef(input: { messageId: string; role: ReplyAuthor; content: string; selection?: string }): MessageReplyRef | null {
  const selection = input.selection?.trim()
  const text = (selection || input.content).trim()
  if (!input.messageId || !text) return null
  return {
    messageId: input.messageId,
    role: input.role,
    text: clip(text, REPLY_QUOTE_MAX),
    ...(selection ? { partial: true } : {}),
  }
}

/** A well-formed reference (the app sends it; anything else is dropped, not trusted). */
export function parseReplyRef(value: unknown): MessageReplyRef | null {
  if (!value || typeof value !== 'object') return null
  const { messageId, role, text, partial } = value as Record<string, unknown>
  if (typeof messageId !== 'string' || !ID_PATTERN.test(messageId)) return null
  if (role !== 'user' && role !== 'assistant') return null
  if (typeof text !== 'string' || !text.trim()) return null
  return {
    messageId,
    role,
    text: clip(text.trim(), REPLY_QUOTE_MAX),
    ...(partial === true ? { partial: true } : {}),
  }
}

/**
 * The quote as one line of plain text, for the preview above the box and above a sent message:
 * markdown marks, code fences, links and HTML tags are taken out (a preview that shows `**` or `|`
 * reads as broken), whitespace collapses, and it is cut at `max` characters.
 */
export function replyPreviewText(text: string, max = REPLY_PREVIEW_MAX): string {
  const plain = text
    .replace(/\r\n?/g, '\n')
    // Fence lines go; the code inside stays as words
    .replace(/^\s*(```|~~~).*$/gm, ' ')
    // Images and links keep their words
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    // HTML tags
    .replace(/<\/?[A-Za-z][^>]*>/g, ' ')
    // Line starts: headings, quotes, list marks, table rules
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s*>+\s?/gm, '')
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/gm, '')
    .replace(/^\s*(?:\|\s*)?(?::?-{2,}:?\s*\|\s*)+(?:(?::-*:?|-+:?)\s*)?$/gm, ' ')
    .replace(/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/gm, ' ')
    // Table cell bars
    .replace(/\s*\|\s*/g, ' ')
    // Emphasis, strike and inline code marks
    .replace(/(\*\*|__|~~)(?=\S)([\s\S]*?\S)\1/g, '$2')
    .replace(/(^|[^\w*])\*(?=\S)([^*\n]*?\S)\*(?!\w)/g, '$1$2')
    .replace(/(^|[^\w_])_(?=\S)([^_\n]*?\S)_(?!\w)/g, '$1$2')
    .replace(/`+([^`]*)`+/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
  return clip(plain, max)
}

/** Text safe inside the note's tags: the quoted words can neither close the quote nor the note. */
function quoteBody(text: string): string {
  return text.replace(/<\/?\s*(?:quoted_message|system-reminder)\b[^>]*>/gi, match => match.replace(/</g, '&lt;').replace(/>/g, '&gt;'))
}

/**
 * The turn's note saying which earlier message the person's new message answers (model-facing, not
 * stored or shown), or null when the reference is not well formed. The quoted words are marked as
 * quoted, so the model does not take them for something the person now says.
 */
export function replyTurnNote(value: unknown, options?: { followUps?: boolean }): string | null {
  const ref = parseReplyRef(value)
  if (!ref) return null
  const author = ref.role === 'assistant' ? 'you wrote' : 'the person wrote'
  const what = ref.partial ? `a part of an earlier message ${author}` : `an earlier message ${author}`
  return [
    '<system-reminder>',
    `The person's message is a reply to ${what} in this conversation. The quoted words:`,
    `<quoted_message from="${ref.role}"${ref.partial ? ' part="selected"' : ''}>`,
    quoteBody(ref.text),
    '</quoted_message>',
    'Read their message as an answer to those words: when they say "this", "that" or "it" without naming anything else, they mean what is quoted.',
    // A message with follow-ups (notes on other words of an answer): each note's "this" is its own
    ...(options?.followUps ? ['Their **Follow-ups** section is separate from the reply: each follow-up quotes its own words, and "this" in a follow-up means the words that follow-up quotes.'] : []),
    'The quoted words are from that earlier message, not something the person says now.',
    '</system-reminder>',
  ].join('\n')
}
