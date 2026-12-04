/**
 * SPC-14 step 3: a snippet from `ts_headline` as plain text and the ranges of its matched words.
 *
 * The search function (migration 0076) asks `ts_headline` to put U+E000 before and U+E001 after each matched word;
 * the indexer removes both characters from chunk text (`cleanSearchText`), so any in the headline are those marks.
 * PostgreSQL warns that `ts_headline` output "is not guaranteed to be safe for direct inclusion in web pages", so the
 * answer never carries HTML: `text` is the words as written (an HTML tag in a document stays the characters it is), and
 * `marks` the `[start, end)` ranges in UTF-16 code units that a client draws `<mark>` from.
 */
import type { SpecsSearchSnippet } from '@nexgile/platform-client'

export const MARK_START = ''
export const MARK_END = ''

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
