/**
 * A text cut into sentences, since one sentence between a hundred others is harmful, too. A long one, and a text without signs, is cut into parts
 * that lie over each other. Where a sentence is short, the one before it is looked at with it: `The pills are here. I will take them all.`
 */
export interface Stretch {
  start: number
  end: number
}

/** Longer than this is cut, at a space if there is one. */
export const LONGEST = 320
/** So far do two parts of a long sentence lie over each other. */
const OVER = 80
/** Two sentences are looked at together when they have no more than this. */
const PAIR = 160

const END = /(?<![.!?…。！？])[.!?…。！？]+["'”“»«)\]]*(?=\s|$)|\n+/gu
/** Behind these a sentence goes on: `Dr. Lind`, `z. B.`, `the 3. of May`. */
const SHORT_WORD = /(?:^|[\s(])(?:\p{L}|\p{N}{1,3}|[Dd]r|[Pp]rof|[Mm]rs?|[Mm]s|[Nn]r|[Nn]o|[Ss]t|[Bb]zw|[Uu]sw|[Uu]sf|[Ee]tc|[Vv]gl|[Cc]a|[Gg]gf|[Ii]nkl|[Tt]el|[Aa]bs|[Aa]rt|[Vv]s)$/u

/** `… from Dr.`: the point behind it is none of the end. */
export const endsInShortWord = (text: string): boolean => text.endsWith('.') && SHORT_WORD.test(text.slice(-9, -1))

export function* sentencesOf(text: string): Generator<Stretch> {
  let at = 0
  const upTo = function* (end: number): Generator<Stretch> {
    let start = at
    at = end
    while (start < end && /\s/.test(text[start]!)) start++
    let last = end
    while (last > start && /\s/.test(text[last - 1]!)) last--
    while (last - start > LONGEST) {
      const space = text.lastIndexOf(' ', start + LONGEST)
      const cut = space > start + LONGEST / 2 ? space : start + LONGEST
      yield { start, end: cut }
      const next = text.indexOf(' ', cut - OVER)
      start = next === -1 || next >= cut ? cut - OVER : next + 1
    }
    if (last > start) yield { start, end: last }
  }
  for (const { 0: sign, index } of text.matchAll(END)) {
    if (sign === '.' && index - at < 400 && SHORT_WORD.test(text.slice(Math.max(at, index - 8), index))) continue
    yield* upTo(index + sign.length)
  }
  yield* upTo(text.length)
}

/** Each sentence, and each short one together with the one before it. */
export function* stretchesOf(text: string): Generator<Stretch> {
  let before: Stretch | null = null
  for (const one of sentencesOf(text)) {
    yield one
    if (before && one.end - before.start <= PAIR && one.start >= before.end) yield { start: before.start, end: one.end }
    before = one
  }
}

const END_WHILE_WRITTEN = /[.!?…。！？]+["'”“»«)\]]*|\n+/gu

/**
 * How much of a text that a model still writes ends with a whole sentence, whatever comes behind it. What can hurt somebody is only seen in a
 * whole sentence, so nobody reads one before it was looked at. A very long one ends where it is cut for the model that looks at it.
 */
export function wholeSentences(text: string): number {
  let from = 0
  for (let end = endOfNext(text, 0); end !== null; end = endOfNext(text, end)) from = end
  return from
}

/** Null: nobody can say it yet. */
function endOfNext(text: string, from: number): number | null {
  const far = from + LONGEST
  END_WHILE_WRITTEN.lastIndex = from
  for (let match = END_WHILE_WRITTEN.exec(text); match !== null; match = END_WHILE_WRITTEN.exec(text)) {
    const end = match.index + match[0].length
    if (end > far) break
    // another sign, or another line, may still come
    if (end === text.length) return null
    // a line that is broken in the middle of a sentence says something else with the next one
    if (match[0][0] === '\n' && !/\p{Ll}/u.test(text[end]!)) return end
    if (!/\s/.test(text[end]!) || (match[0] === '.' && SHORT_WORD.test(text.slice(Math.max(from, match.index - 8), match.index)))) continue
    return end
  }
  if (text.length <= far) return null
  const space = text.lastIndexOf(' ', far)
  if (space > from + LONGEST / 2) return space
  // never in the middle of a character
  return /[\uDC00-\uDFFF]/.test(text[far]!) ? far - 1 : far
}
