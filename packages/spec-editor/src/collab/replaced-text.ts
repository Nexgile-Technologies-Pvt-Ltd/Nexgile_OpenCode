/**
 * What stands today in the place of words that somebody changed (a comment asks "why 15 minutes?", and somebody writes 5). The relative positions
 * of the words end in one point then, and the words that a comment was written beside say how far the new ones reach.
 */

/** The words beside a quote that have to be left of it, so that they say where it ends (all of them where there are fewer). */
const BESIDE = 8

export const isWordChar = (char: string | undefined): boolean => char !== undefined && /[\p{L}\p{M}\p{N}_]/u.test(char)

export function startOfWord(text: string, at: number): number {
  while (at > 0 && isWordChar(text[at]) && isWordChar(text[at - 1])) at--
  return at
}

export function endOfWord(text: string, at: number): number {
  while (at < text.length && isWordChar(text[at - 1]) && isWordChar(text[at])) at++
  return at
}

export interface Beside {
  prefix: string
  suffix: string
}

/** What of `beside` stood in the line of the quote itself. */
const inItsLine = ({ prefix, suffix }: Beside): Beside => ({ prefix: prefix.slice(prefix.lastIndexOf('\n') + 1), suffix: suffix.split('\n', 1)[0]! })

/** Where `words`, or the most of their end that is left, end last at or before `at`. */
function endsBefore(line: string, words: string, at: number): number | null {
  for (let kept = words.length; kept >= Math.min(BESIDE, words.length); kept--) {
    if (kept > at) continue
    const found = line.lastIndexOf(words.slice(words.length - kept), at - kept)
    if (found !== -1) return kept === 0 ? 0 : found + kept
  }
  return null
}

/** Where `words`, or the most of their beginning that is left, begin first at or after `at`. */
function beginsAfter(line: string, words: string, at: number): number | null {
  for (let kept = words.length; kept >= Math.min(BESIDE, words.length); kept--) {
    const found = kept === 0 ? line.length : line.indexOf(words.slice(0, kept), at)
    if (found !== -1) return found
  }
  return null
}

/** Whether nothing was written at `at`: what stands on both sides of it stood beside the quote before, only nearer to it or farther away. */
function isOnlyCut(line: string, at: number, { prefix, suffix }: Beside): boolean {
  const [left, right] = [line.slice(0, at).trimEnd(), line.slice(at).trimStart()]
  const parts = (words: string, part: (kept: number) => string) => Array.from({ length: words.length - Math.min(BESIDE, words.length) + 1 }, (_, i) => part(words.length - i)).filter((one) => one !== '')
  return (left === '' || parts(prefix, (kept) => prefix.slice(0, kept).trimEnd()).some((one) => left.endsWith(one))) && (right === '' || parts(suffix, (kept) => suffix.slice(suffix.length - kept).trimStart()).some((one) => right.startsWith(one)))
}

export interface Replaced {
  from: number
  to: number
  /** The words beside them are left: what is between those is what the words became, and where nothing is, they were deleted. */
  isSure: boolean
}

/**
 * What stands in `line` for words of which `from`..`to` is left (nothing, when both are the same place). Where the words beside them were changed
 * as well, the whole words of what is left, or the line up to there.
 */
export function replacedIn(line: string, { from, to }: { from: number; to: number }, beside: Beside): Replaced {
  const { prefix, suffix } = inItsLine(beside)
  if (from === to && isOnlyCut(line, from, { prefix, suffix })) return { from, to, isSure: true }
  // the blank beside them often goes with them
  const before = endsBefore(line, prefix.trimEnd(), from)
  const behind = beginsAfter(line, suffix.trimStart(), to)
  const isLeft = from < to
  let [first, after] = [before ?? (isLeft ? startOfWord(line, from) : 0), behind ?? (isLeft ? endOfWord(line, to) : line.length)]
  while (first < after && /\s/.test(line[first]!)) first++
  while (after > first && /\s/.test(line[after - 1]!)) after--
  return { from: first, to: after, isSure: before !== null && behind !== null }
}

/** The end of a sentence, and the blank behind it. */
const SENTENCE_END = /[.!?](?=\s|$)/g

/** The sentence of a quote, before and after it, as far as it was quoted. */
export function sentenceAround(beside: Beside): { start: string; rest: string } {
  const { prefix, suffix } = inItsLine(beside)
  const ends = [...prefix.matchAll(SENTENCE_END)]
  const start = ends.length > 0 ? prefix.slice(ends.at(-1)!.index + 1).trimStart() : prefix
  const [end] = suffix.matchAll(SENTENCE_END)
  return { start, rest: end ? suffix.slice(0, end.index + 1) : suffix }
}

/**
 * Whether a quote stands at `at`..`after` with all of its sentence. Criteria are alike ("… 15 minutes THEN the system SHALL …"), so a few words
 * beside it are no proof that it is the same place.
 */
export function standsIn(text: string, at: number, after: number, { start, rest }: { start: string; rest: string }): boolean {
  return at >= start.length && text.startsWith(start, at - start.length) && text.startsWith(rest, after)
}
