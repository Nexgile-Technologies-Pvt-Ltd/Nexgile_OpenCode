/**
 * Title sanitization utility.
 * Extracted to a separate file to allow unit testing without importing
 * Electron main process modules.
 */
import { WS_ID_CHARS } from '@nexgile/shared/mentions'
import { withoutSigns } from '@nexgile/shared/message-rules/signs'

/**
 * Sanitize message content for use as session title.
 * Strips XML blocks (e.g. <edit_request>), bracket mentions, and normalizes whitespace. What a rule for messages hid is `[…]`.
 */
export function sanitizeForTitle(content: string): string {
  return withoutSigns(content)
    .replace(/<edit_request>[\s\S]*?<\/edit_request>/g, '') // Strip entire edit_request blocks
    .replace(/<[^>]+>/g, '')     // Strip remaining XML/HTML tags
    .replace(new RegExp(`\\[skill:(?:${WS_ID_CHARS}+:)?[\\w-]+\\]`, 'g'), '')   // Strip [skill:...] mentions
    .replace(/\[source:[\w-]+\]/g, '')                // Strip [source:...] mentions
    .replace(/\[file:[^\]]+\]/g, '')                  // Strip [file:...] mentions
    .replace(/\[folder:[^\]]+\]/g, '')                // Strip [folder:...] mentions
    .replace(/\s+/g, ' ')        // Collapse whitespace
    .trim()
}

/** The first `max` characters of a chat's title, with `ellipsis` when more follows: an emoji at the cut is left out whole. */
export function startOfTitle(title: string, max = 50, ellipsis = '…'): string {
  return title.length <= max ? title : title.slice(0, max).replace(/[\uD800-\uDBFF]$/, '').trimEnd() + ellipsis
}

/**
 * The message with each badge as the words the person saw in its place (`[skill:ws:commit]` as "Commit"). A label that
 * would run into the next word gets a space: the request block of an "Add Source" chat has none after it.
 */
export function withBadgeLabels(message: string, badges: readonly { rawText?: string; label?: string }[] = []): string {
  let text = message
  for (const { rawText, label } of badges) {
    if (!rawText || !label) continue
    text = text.replace(rawText, (raw: string, at: number, whole: string) => `${label}${/^[\p{L}\p{N}]/u.test(whole.slice(at + raw.length)) ? ' ' : ''}`)
  }
  return text
}
