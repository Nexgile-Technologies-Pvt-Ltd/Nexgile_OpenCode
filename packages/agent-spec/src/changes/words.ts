/** Which words of a long text are different, so that a page does not show 20,000 characters twice. */
import { replacedParts } from '../merge/sequence.ts'

export interface TextPiece {
  kind: 'same' | 'removed' | 'added'
  text: string
}

/** Words, spaces and signs. A number with its points and commas is one word: "89.90" became "79.90", not "8979.90". Scripts that write without spaces go by their signs. */
const TOKENS = /\s+|(?<![\p{L}\p{N}_])\p{Nd}+(?:[.,:]\p{Nd}+)+(?![\p{L}\p{N}_])|[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}]|(?:(?![\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}])[\p{L}\p{N}\p{M}_])+|[^\s]/gu

/**
 * The two texts as one row of pieces: `same` and `removed` make the older one, `same` and `added` the newer one. Two texts with little in
 * common come as one piece each.
 */
export function changedWords(before: string, after: string): TextPiece[] {
  const [was, is] = [before.match(TOKENS) ?? [], after.match(TOKENS) ?? []]
  const parts = replacedParts(was, is) ?? [{ from: 0, to: was.length, start: 0, end: is.length }]
  // two changes with only a space between them read as one
  const joined: typeof parts = []
  for (const part of parts) {
    const last = joined.at(-1)
    if (last && was.slice(last.to, part.from).join('').trim() === '') Object.assign(last, { to: part.to, end: part.end })
    else joined.push({ ...part })
  }
  const pieces: TextPiece[] = []
  const add = (kind: TextPiece['kind'], words: string[]) => {
    if (words.length > 0) pieces.push({ kind, text: words.join('') })
  }
  let at = 0
  for (const { from, to, start, end } of joined) {
    add('same', was.slice(at, from))
    add('removed', was.slice(from, to))
    add('added', is.slice(start, end))
    at = to
  }
  add('same', was.slice(at))
  return pieces
}
