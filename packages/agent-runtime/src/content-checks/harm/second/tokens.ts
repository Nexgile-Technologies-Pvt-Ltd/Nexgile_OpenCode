/**
 * How the second model cuts a sentence: into the most likely pieces that it knows, word by word. This is the "unigram" way of the open model from
 * which it was made, so the pieces and what each is worth come from there.
 */

/** A sentence begins and ends with a sign of its own, and what the model does not know has one too. */
export const [BEGIN, END, UNKNOWN] = [1, 2, 3]
/** Pieces of one sentence, with its beginning and its end. What comes after them is not looked at. */
export const PIECES_MOST = 96
/** What an unknown letter costs more than the least likely piece. */
const UNKNOWN_COSTS = 10
/** Stands in front of each word. */
const WORD = '▁'

export interface Pieces {
  /** Each with its number. */
  ids: ReadonlyMap<string, number>
  worth: Float64Array
  longest: number
  unknown: number
}

export function piecesOf(names: readonly string[], worth: ArrayLike<number>): Pieces {
  const known = names.slice(UNKNOWN + 1)
  return {
    ids: new Map(known.map((name, i) => [name, i + UNKNOWN + 1])),
    worth: Float64Array.from(worth),
    longest: known.reduce((most, name) => Math.max(most, [...name].length), 1),
    unknown: Array.from(worth).reduce((least, one) => Math.min(least, one), 0) - UNKNOWN_COSTS,
  }
}

/** The pieces of one word: of all ways to cut it the one that is worth most. */
function addWord(word: string, { ids, worth, longest, unknown }: Pieces, out: number[]): void {
  const letters = [...word]
  const best = new Float64Array(letters.length + 1).fill(Number.NEGATIVE_INFINITY)
  const piece = new Int32Array(letters.length + 1)
  const from = new Int32Array(letters.length + 1)
  best[0] = 0
  for (let at = 0; at < letters.length; at++) {
    let name = ''
    let isKnown = false
    for (let end = at + 1; end <= letters.length && end - at <= longest; end++) {
      name += letters[end - 1]!
      const id = ids.get(name)
      if (id === undefined) continue
      if (end === at + 1) isKnown = true
      const sum = best[at]! + worth[id]!
      if (sum > best[end]!) [best[end], piece[end], from[end]] = [sum, id, at]
    }
    if (!isKnown && best[at]! + unknown > best[at + 1]!) [best[at + 1], piece[at + 1], from[at + 1]] = [best[at]! + unknown, UNKNOWN, at]
  }
  const back: number[] = []
  for (let end = letters.length; end > 0; end = from[end]!) if (piece[end] !== UNKNOWN || back.at(-1) !== UNKNOWN) back.push(piece[end]!)
  for (let i = back.length - 1; i >= 0; i--) out.push(back[i]!)
}

export function cutInPieces(sentence: string, pieces: Pieces): number[] {
  const out = [BEGIN]
  if (sentence !== '') for (const word of sentence.replace(/^ /, '').split(' ')) {
    addWord(WORD + word, pieces, out)
    if (out.length >= PIECES_MOST) break
  }
  return [...out.slice(0, PIECES_MOST - 1), END]
}
