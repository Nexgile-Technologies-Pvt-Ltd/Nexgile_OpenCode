/**
 * A text that is longer than one message may be becomes several. It is cut where a person would stop: between two paragraphs, else behind a line, else
 * behind a sentence, else between two words. A letter with its accent, an emoji and what stands together in it stay whole.
 */

export interface Piece { from: number; to: number }

/** A piece that ends sooner than this share of what it may hold leaves too much room: then a smaller stop is better. */
const ENOUGH = 0.5
const graphemes = new Intl.Segmenter('und', { granularity: 'grapheme' })
const sentences = new Intl.Segmenter('und', { granularity: 'sentence' })

/** What a point stands behind although nothing ends there. */
const SHORTENED = /(?:^|[^\p{L}\p{N}])(?:\p{Lu}\p{L}{0,2}|\p{L}|bzw|ca|vs|\d+)\.\s*$/u

/** Behind each blank line, each line, each sentence and each word: from the best place to stop to the worst one. */
const STOPS: ReadonlyArray<(text: string) => Iterable<number>> = [
  (text) => [...text.matchAll(/\n[ \t]*\n\s*/g)].map(({ index, 0: found }) => index + found.length),
  (text) => [...text.matchAll(/\n/g)].map(({ index }) => index + 1),
  // "Dr. Example" and "on 4. May" are one: such a word with a point can also end a sentence, so that is the next best place
  (text) => [...sentences.segment(text)].map(({ index }) => index).filter((at) => !SHORTENED.test(text.slice(Math.max(0, at - 12), at))),
  (text) => [...sentences.segment(text)].map(({ index }) => index),
  (text) => [...text.matchAll(/\s+/g)].map(({ index, 0: found }) => index + found.length),
]

/** No emoji and no letter is longer, and whoever builds one from a thousand signs gets it cut. */
const LONGEST_SIGN = 64
/** Behind a whole sign, at most `most` behind `begin`. */
function betweenSigns(text: string, begin: number, most: number): number {
  const from = Math.max(0, most - LONGEST_SIGN)
  const last = [...graphemes.segment(text.slice(begin + from, begin + most + LONGEST_SIGN))].map(({ index }) => from + index).findLast((at) => at <= most && at > from)
  return last ?? (/[\ud800-\udbff]/.test(text[begin + most - 1] ?? '') ? most - 1 : most)
}
/** The best kind of stop that leaves no large room empty, else the last one that there is. */
const bestOf = (stops: ReadonlyArray<readonly number[]>, most: number): number => {
  const last = stops.map((all) => all.at(-1) ?? 0)
  return last.find((at) => at >= most * ENOUGH) ?? Math.max(...last)
}

/**
 * Where the pieces of a text begin and end. White space around a cut belongs to no piece. `most`: how many signs one piece holds, counted in units of
 * UTF-16 as JavaScript does. `mayEnd`: a place that would tear something apart is taken only when there is no other one.
 */
export function piecesOf(text: string, most: number, mayEnd: (from: number, at: number) => boolean = () => true): Piece[] {
  const pieces: Piece[] = []
  const end = text.trimEnd().length
  for (let from = text.length - text.trimStart().length; from < end; ) {
    if (end - from <= most) {
      pieces.push({ from, to: end })
      break
    }
    // one sign more: a cut right behind the last one that fits is one too
    const room = text.slice(from, from + most + 1)
    const found = STOPS.map((stops) => [...stops(room)].filter((at) => at > 0 && room.slice(0, at).trimEnd().length <= most))
    const whole = found.map((all) => all.filter((at) => mayEnd(from, from + room.slice(0, at).trimEnd().length)))
    const at = bestOf(whole, most) || bestOf(found, most) || betweenSigns(text, from, most)
    pieces.push({ from, to: from + room.slice(0, at).trimEnd().length })
    from += at
    while (from < end && /\s/.test(text[from]!)) from++
  }
  return pieces
}
