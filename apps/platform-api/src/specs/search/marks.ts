/**
 * SPC-14 step 3: a snippet from `ts_headline` as plain text and the ranges of its matched words.
 *
 * The search function (migration 0076) asks `ts_headline` to put U+E000 before and U+E001 after each matched word;
 * the indexer removes both characters from chunk text (`cleanSearchText`), so any in the headline are those marks.
 * PostgreSQL warns that `ts_headline` output "is not guaranteed to be safe for direct inclusion in web pages", so the
 * answer never carries HTML: `text` is the words as written (an HTML tag in a document stays the characters it is), and
 * `marks` the `[start, end)` ranges in UTF-16 code units that a client draws `<mark>` from.
 *
 * PostgreSQL's parser reads `<b onmouseover="…">`, `<Button>` or `List<Order>` as HTML tags: it indexes no word of
 * them, and `ts_headline` leaves them out of a snippet. So the indexer writes U+001F (`TAG_BREAK`, an ASCII control
 * character: the parser takes it for a space in any locale, where a non-ASCII character would join the word after it)
 * after each `<` of a chunk's text (`chunking.ts`): the parser then finds no tag, the words after `<` are words, and
 * the snippet keeps every character. `snippetMarks` drops U+001F again, so a client never sees it.
 */
import type { SpecsSearchSnippet } from '@nexgile/platform-client'

export const MARK_START = ''
export const MARK_END = ''
/** Written by the indexer after each `<` of a chunk's text, so PostgreSQL reads no HTML tag in it (see above). */
export const TAG_BREAK = '\u001F'

/**
 * The headline as text and marks. White space runs become one space (the snippet is one line), the text is cut to
 * `maxChars` with an ellipsis (never inside a surrogate pair), and a mark is kept only when it closes inside the text;
 * an unpaired mark character is dropped.
 */
export function snippetMarks(headline: string, maxChars: number): SpecsSearchSnippet {
  let text = ''
  const marks: Array<[number, number]> = []
  let open: number | null = null
  let space = false
  for (const ch of headline) {
    if (ch === MARK_START) {
      open = text.length + (space && text.length > 0 ? 1 : 0)
      continue
    }
    if (ch === MARK_END) {
      if (open !== null && text.length > open) marks.push([open, text.length])
      open = null
      continue
    }
    if (ch === TAG_BREAK) continue
    if (/\s/u.test(ch)) {
      space = true
      continue
    }
    if (space && text.length > 0) text += ' '
    space = false
    text += ch
  }
  if (text.length <= maxChars) return { text, marks }
  let cut = Math.max(0, maxChars - 1)
  // never end on the high half of a surrogate pair
  if (cut > 0 && /[\uD800-\uDBFF]/.test(text[cut - 1]!)) cut -= 1
  return { text: `${text.slice(0, cut)}…`, marks: marks.filter(([, end]) => end <= cut) }
}
