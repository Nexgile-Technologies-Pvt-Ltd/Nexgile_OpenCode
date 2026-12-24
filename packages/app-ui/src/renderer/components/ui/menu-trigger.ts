/**
 * What opens the chat box's `@`, `#` and `/` menus, and what is searched in them: the text from the sign to the caret.
 * Names are written in every script, so a letter is a letter of any of them.
 */

/** Letters, their accents, digits and the underscore, of any script. */
const NAME = '\\p{L}\\p{M}\\p{N}_'

const MENTION = new RegExp(`@([${NAME}\\-/.\\s]{0,100})$`, 'u')
const HASH = new RegExp(`(?:^|\\s)#([${NAME}\\-/]*)$`, 'u')
const SLASH = new RegExp(`(?:^|\\s)/([${NAME}:.-]*)$`, 'u')

/** Scripts that write no space between words, and the punctuation that goes with them: an `@` may follow directly. */
const NO_SPACES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}\u3000-\u303f\uff00-\uffef]$/u

/**
 * Check if the @ character at the given position is a valid mention trigger.
 * Valid triggers are:
 * - @ at the start of input (position 0)
 * - @ preceded by whitespace (space, tab, newline)
 * - @ preceded by opening brackets or quotes: ( " '
 * - @ preceded by a character of a script without spaces (请看@README.md)
 *
 * Invalid triggers (returns false):
 * - @ in the middle of a word (e.g., "test@example.com")
 * - @ preceded by alphanumeric or other characters
 *
 * @param textBeforeCursor - The text from start of input to cursor position
 * @param atPosition - The position of the @ character in textBeforeCursor
 * @returns true if this @ should trigger the mention menu
 */
export function isValidMentionTrigger(textBeforeCursor: string, atPosition: number): boolean {
  if (atPosition < 0) return false
  if (atPosition === 0) return true
  const before = textBeforeCursor.slice(0, atPosition)
  if (before.length < atPosition) return false
  return /[\s("']$/.test(before) || NO_SPACES.test(before)
}

/** The mention being typed: where its `@` stands and what follows it. Spaces belong to it (`@app availability.md`). */
export function mentionTrigger(textBeforeCursor: string): { start: number; query: string } | null {
  const query = MENTION.exec(textBeforeCursor)?.[1]
  if (query === undefined) return null
  const start = textBeforeCursor.length - query.length - 1
  return isValidMentionTrigger(textBeforeCursor, start) ? { start, query } : null
}

/** The label or context being typed after `#`. A number is an issue's (`fix #123`), not a label's. */
export function hashTrigger(textBeforeCursor: string): { start: number; query: string } | null {
  const query = HASH.exec(textBeforeCursor)?.[1]
  if (query === undefined || /^\p{N}+$/u.test(query)) return null
  return { start: textBeforeCursor.length - query.length - 1, query }
}

/** The command being typed: `/name`, `/plugin:command`, `/name.with.dots`. */
export function slashTrigger(textBeforeCursor: string): { start: number; query: string } | null {
  const query = SLASH.exec(textBeforeCursor)?.[1]
  return query === undefined ? null : { start: textBeforeCursor.length - query.length - 1, query }
}

/** A key that belongs to an input method (choosing Chinese characters, say), not to the menu under it. */
export function isInputMethodKey(event: Pick<KeyboardEvent, 'isComposing' | 'keyCode'>): boolean {
  return event.isComposing || event.keyCode === 229
}
