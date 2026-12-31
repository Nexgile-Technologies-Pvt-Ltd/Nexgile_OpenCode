/**
 * A text that is longer than one message may be becomes several. It is cut where a person would stop: between two paragraphs, else behind a line, else
 * behind a sentence, else between two words. A letter with its accent, an emoji and what stands together in it stay whole.
 */

export interface Piece { from: number; to: number }

/** A piece that ends sooner than this share of what it may hold leaves too much room: then a smaller stop is better. */
const ENOUGH = 0.5
const graphemes = new Intl.Segmenter('und', { granularity: 'grapheme' })
const sentences = new Intl.Segmenter('und', { granularity: 'sentence' })

/** Behind each blank line, each line, each sentence and each word: from the best place to stop to the worst one. */
const STOPS: ReadonlyArray<(text: string) => Iterable<number>> = [
  (text) => [...text.matchAll(/\n[ \t]*\n\s*/g)].map(({ index, 0: found }) => index + found.length),
  (text) => [...text.matchAll(/\n/g)].map(({ index }) => index + 1),
  (text) => [...sentences.segment(text)].map(({ index }) => index),
  (text) => [...text.matchAll(/\s+/g)].map(({ index, 0: found }) => index + found.length),
]

/** No emoji and no letter is longer, and whoever builds one from a thousand signs gets it cut. */
const LONGEST_SIGN = 64
/** Behind a whole sign, at or before `most`. */
function betweenSigns(text: string, most: number): number {
  const from = Math.max(0, most - LONGEST_SIGN)
  const last = [...graphemes.segment(text.slice(from, most + LONGEST_SIGN))].map(({ index }) => from + index).findLast((at) => at <= most && at > from)
  return last ?? (/[\ud800-\udbff]/.test(text[most - 1] ?? '') ? most - 1 : most)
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
    const best = [...whole, ...found].map((all) => all.at(-1) ?? 0)
    const at = best.find((one) => one >= most * ENOUGH) ?? (Math.max(...best) || betweenSigns(room, most))
    pieces.push({ from, to: from + room.slice(0, at).trimEnd().length })
    from += at
    while (from < end && /\s/.test(text[from]!)) from++
  }
  return pieces
}
