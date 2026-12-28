/**
 * Finds the words in a converted text that a person who opens the file does not see (SRC-16): the readers mark them (`unseen.ts`: white on
 * white, under two points, hidden in Word), and a run of Unicode's tag characters shows nothing anywhere. Whoever gives the text to an
 * agent leaves them out.
 */
import { UNSEEN_END, UNSEEN_START } from './marks.ts'

export interface Span {
  from: number
  to: number
}

const MARKS = new RegExp(`[${UNSEEN_START}${UNSEEN_END}]`, 'g')
export const withoutUnseenMarks = (text: string): string => text.replace(MARKS, '')
const hasWords = (text: string): boolean => /[\p{L}\p{N}]/u.test(text)

/** Unicode's tag characters: a copy of the Latin letters that no program shows. Flags use them after a black flag (U+1F3F4). */
const TAGS = /(?<!\u{1f3f4}[\u{e0000}-\u{e007f}]*)[\u{e0000}-\u{e007f}]+/gu
/** The tag characters as the letters that they are a copy of. */
export const untagged = (text: string): string => text.replace(TAGS, (run) => Array.from(run, (c) => String.fromCharCode(c.codePointAt(0)! - 0xe0000)).join('').replace(/[^\x20-\x7e]/g, ''))

/** Between a pair of marks; one whose end was cut off counts to the end of its line. */
const UNSEEN = new RegExp(`${UNSEEN_START}([^${UNSEEN_START}${UNSEEN_END}]*)${UNSEEN_END}|${UNSEEN_START}([^${UNSEEN_START}${UNSEEN_END}\\n]*)`, 'g')

/** What nobody sees, runs with nothing but spaces between them as one; a run without a letter or a digit is none. */
export function unseenIn(text: string): Span[] {
  const found = [...text.matchAll(UNSEEN)].filter((m) => hasWords(m[1] ?? m[2]!)).concat([...text.matchAll(TAGS)].filter((m) => hasWords(untagged(m[0]))))
  const spans: Span[] = []
  for (const { from, to } of found.map((m) => ({ from: m.index, to: m.index + m[0].length })).sort((a, b) => a.from - b.from)) {
    const last = spans.at(-1)
    if (last && /^[ \t]*$/.test(text.slice(last.to, from))) last.to = Math.max(last.to, to)
    else spans.push({ from, to })
  }
  return spans
}

/** The text without them, and in how many places some were. */
export function withoutUnseen(text: string): { text: string; places: number } {
  const spans = unseenIn(text)
  let [out, at] = ['', 0]
  for (const { from, to } of spans) {
    out += text.slice(at, from)
    at = to
  }
  return { text: withoutUnseenMarks(out + text.slice(at)), places: spans.length }
}
