/**
 * What truly stands on a page that somebody sends to a made-up service, in the form in which the service is told it: the programs of this machine read the
 * page. So whoever tries it by hand gets their own page back, and not the same made-up one each time.
 */
import type { KeptPage, KeptPieces } from '../../../packages/agent-runtime/src/recognition/index.ts'
import type { MadeUpPage, MadeUpWord, PartOfPage } from '../../../packages/agent-runtime/src/testing/index.ts'

interface Placed { x: number; y: number; w: number; h: number }
/** `x` and `y` are the middle of a place in dots, and here is its corner as a part of the page. */
const partOf = ({ x, y, w, h }: Placed, { width, height }: { width: number; height: number }): PartOfPage => {
  const [left, top] = [Math.max(0, (x - w / 2) / width), Math.max(0, (y - h / 2) / height)]
  return [left, top, Math.min(w / width, 1 - left), Math.min(h / height, 1 - top)]
}
const isOn = ([left, top, wide, high]: PartOfPage, [l, t, w, h]: PartOfPage): boolean => Math.abs(left + wide / 2 - l - w / 2) <= w / 2 && Math.abs(top + high / 2 - t - h / 2) <= h / 2

/** `found`: what the small models of this machine have seen. Null: they are not installed, and the service finds words alone. */
export function madeUpPageOf(read: Pick<KeptPage, 'width' | 'height' | 'lines'>, found: KeptPieces | null): MadeUpPage {
  const pieces = (found?.pieces ?? []).map(({ place, certainty, ...content }) => ({ content, at: partOf(place, found!), sure: certainty / 100 }))
  const hands = pieces.flatMap(({ content, at, sure }) => (content.kind === 'handwriting' ? [{ text: content.text, at, sure }] : []))
  // what was read as print there was a guess
  const print = read.lines.map((cells) => cells.flat().flatMap(({ text, certainty, ...place }): MadeUpWord[] => {
    const at = partOf(place, read)
    return text === '' || hands.some((hand) => isOn(at, hand.at)) ? [] : [{ text, at, sure: certainty / 100 }]
  }))
  return {
    lines: [...print, ...hands.map((hand) => wordsAlong(hand))].filter((line) => line.length > 0),
    tables: pieces.flatMap(({ content, at }) => (content.kind === 'table' ? [{ at, rows: content.rows.map((cells) => cells.map((text) => ({ text }))) }] : [])),
    formulas: pieces.flatMap(({ content, at, sure }) => (content.kind === 'formula' ? [{ latex: content.latex, at, sure }] : [])),
    ticks: pieces.flatMap(({ content, at, sure }) => (content.kind === 'tick' ? [{ isOn: content.isOn, at, sure }] : [])),
    signatures: pieces.flatMap(({ content, at, sure }) => (content.kind === 'signature' && content.isThere ? [{ at, sure }] : [])),
  }
}

/** A note as the words of a line: each as wide as its letters. */
function wordsAlong({ text, at: [left, top, wide, high], sure }: { text: string; at: PartOfPage; sure: number }): MadeUpWord[] {
  const words = text.split(/\s+/).filter((word) => word !== '')
  const signs = words.reduce((sum, word) => sum + word.length, words.length - 1)
  let from = 0
  return words.map((word) => {
    const at: PartOfPage = [left + (wide * from) / signs, top, (wide * word.length) / signs, high]
    from += word.length + 1
    return { text: word, at, sure, isHand: true }
  })
}
