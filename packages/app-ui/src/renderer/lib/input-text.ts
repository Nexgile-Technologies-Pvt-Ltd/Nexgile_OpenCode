/**
 * Coerce untrusted composer/draft values into plain text.
 *
 * The renderer normally stores draft text as a string, but installed builds can
 * encounter stale or malformed persisted values (for example an entire draft
 * object, or an object in the `text` field). Keep input call sites defensive so
 * `.trim()` and rich-text rendering never receive a non-string value.
 */
export function coerceInputText(value: unknown): string {
  if (typeof value === 'string') return value
  if (value == null) return ''
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return String(value)
  }
  if (value instanceof String) return value.toString()

  if (typeof value === 'object') {
    const text = (value as { text?: unknown }).text
    if (typeof text === 'string') return text
  }

  return ''
}

/**
 * Combine an existing input draft with text being restored (e.g. the last
 * user message put back on Stop). Appends with a blank line so a half-typed
 * draft isn't clobbered; returns the non-empty side when the other is empty.
 */
export function appendRestoredInput(existing: string | undefined, restored: string | undefined): string {
  const existingText = coerceInputText(existing)
  const restoredText = coerceInputText(restored)
  if (!restoredText) return existingText
  return existingText ? `${existingText}\n\n${restoredText}` : restoredText
}

/**
 * Whether a message box still holds a restored prompt as the restore left it: only then does
 * undoing the restore empty it. A box the person wrote in keeps what it has.
 */
export function holdsOnlyRestored(draft: unknown, restored: string): boolean {
  const text = coerceInputText(draft).trim()
  return text !== '' && text === restored.trim()
}

/**
 * Whether text that comes back (a Stop, a restored checkpoint) goes into this person's message box:
 * always where one person uses the app, else only where they are the `member` it belongs to.
 */
export function restoresIntoThisBox(member: string | undefined, me: string | undefined): boolean {
  return member === undefined || member === me
}
