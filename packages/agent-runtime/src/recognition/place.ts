/**
 * Where a text that was cut out of a page stands on the picture of that page (BLD-4): the way back from a source of an answer to the paper. The page can
 * say something else by now, because a person has put a word right or it was read again, so what does not fit any more is left out.
 */
import type { Paper } from '../documents/whole/papers.ts'
import { joined, levelOf, saidOf } from './pieces/join.ts'
import type { PageOfFile } from './text.ts'
import type { KeptWord } from './words.ts'

/** The middle of a place and its size, in the dots of the page, turned around its middle by the `angle` of the page, as a word is. */
export interface PlaceOnPage {
  x: number
  y: number
  w: number
  h: number
}
/** From a sign of the text up to the one before another. */
export interface Span {
  from: number
  to: number
}

/** The page of a file on which a part of its text stands, by the name of that place. Null: it stands on none, such as in a chapter of a text. */
export function pageOfPlace(papers: readonly Pick<Paper, 'name' | 'first' | 'count' | 'form'>[], place: string): number | null {
  for (const { name, first, count, form } of papers) {
    if (place === name && form === 'picture') return first
    const [, page] = /^Page (\d{1,6})$/.exec(name === '' ? place : place.startsWith(`${name}, `) ? place.slice(name.length + 2) : '') ?? []
    if (page !== undefined && Number(page) <= count) return first + Number(page) - 1
  }
  return null
}

interface SaidLine {
  text: string
  /** The words of the line with where each of them begins in it. Empty for a thing that was found, which has one place for all of its lines. */
  words: ReadonlyArray<{ word: KeptWord; from: number }>
  thing: PlaceOnPage | null
}

/** The lines of a page as `linesOf` and `saidOf` write them, each with what stands there. */
function saidOn({ content, pieces }: Pick<PageOfFile, 'content' | 'pieces'>): SaidLine[] {
  const found = pieces?.found ?? null
  const lines = found === null ? (content?.lines ?? []).map((cells) => ({ cells })) : joined(content, found)
  const scale = content && found && found.width > 0 ? content.width / found.width : 1
  return lines.flatMap((line): SaidLine[] => {
    if ('piece' in line) {
      const { x, y, w, h } = line.piece.place
      return saidOf(line.piece).flatMap((text) => text.split('\n')).map((text) => ({ text, words: [], thing: { x: x * scale, y: y * scale, w: w * scale, h: h * scale } }))
    }
    const words: Array<{ word: KeptWord; from: number }> = []
    let text = ''
    for (const [index, cell] of line.cells.entries()) {
      if (index > 0) text += ' | '
      let isFirst = true
      for (const word of cell) {
        if (word.text === '') continue
        if (!isFirst) text += ' '
        words.push({ word, from: text.length })
        text += word.text
        isFirst = false
      }
    }
    return words.length === 0 ? [] : [{ text, words, thing: null }]
  })
}

/** What is said about the words of a line behind it is none of its words. */
const NOT_SURE = /\s*\[not sure: [^\]]*\]$/
/** So many signs of a line that was cut in two are enough to know it again. */
const LEAST_SIGNS = 8
const isSame = (one: string, other: string): boolean => one === other || (Math.min(one.length, other.length) >= LEAST_SIGNS && (one.includes(other) || other.includes(one)))
/** Half of its words stand in the other one too: somebody has put a word of it right, or it was read a little better. */
function isLike(line: string, other: string): boolean {
  const [own, there] = [line, other].map((text) => new Set(text.split(/[\s|]+/).filter((word) => word !== '')))
  return own!.size > 0 && own!.intersection(there!).size * 2 >= own!.size
}

/**
 * The places of a text on its page: one for each line of what `spans` name in it, or without any one place for all of the text. None: nothing of it stands
 * on the page any more.
 */
export function placesOf(page: Pick<PageOfFile, 'content' | 'pieces'>, text: string, spans: readonly Span[]): PlaceOnPage[] {
  const sheet = page.content ?? page.pieces?.found
  if (!sheet) return []
  const said = saidOn(page)
  let from = 0
  const lines = text.split('\n').map((line) => {
    const one = { text: line.replace(NOT_SURE, '').trimEnd(), from }
    from += line.length + 1
    return one
  })
  const at = beginOf(said.map((line) => line.text.trimEnd()), lines.map((line) => line.text))
  if (at === null) return []
  const places = lines.flatMap(({ text: line, from: begin }, index): PlaceOnPage[] => {
    const there = said[at.offset + index]
    // between lines that are the same it is that line, whatever it says now. Before and behind them it has to be like it
    if (!there || ((index < at.first || index > at.last) && !isLike(line, there.text))) return []
    const wanted = spans.length === 0 ? [{ from: begin, to: begin + line.length }] : spans.filter((span) => span.from < begin + line.length && span.to > begin)
    if (wanted.length === 0) return []
    if (there.thing) return [there.thing]
    // the line can be the second half of a longer one. One that says something else now counts as a whole
    const skipped = there.text.indexOf(line)
    const words = there.words.filter(({ word, from: start }) => skipped < 0 || wanted.some((span) => start + word.text.length > span.from - begin + skipped && start < Math.min(span.to - begin, line.length) + skipped))
    return words.length === 0 ? [] : [around(words.map(({ word }) => word), sheet)]
  })
  const once = [...new Map(places.map((place) => [JSON.stringify(place), place])).values()]
  return spans.length === 0 && once.length > 1 ? [around(once, sheet)] : once
}

/** Where the lines of the text begin among those of the page: there where most of them are the same. `first`, `last`: those lines of the text that are the same first and last. */
function beginOf(said: readonly string[], lines: readonly string[]): { offset: number; first: number; last: number } | null {
  let best: { offset: number; first: number; last: number; count: number } | null = null
  for (let offset = 1 - lines.length; offset < said.length; offset++) {
    const same = lines.flatMap((line, index) => (line !== '' && said[offset + index] !== undefined && isSame(line, said[offset + index]!) ? [index] : []))
    if (same.length > (best?.count ?? 0)) best = { offset, first: same[0]!, last: same.at(-1)!, count: same.length }
  }
  return best
}

/** One place around all of these, as they lie when the lines of the page are level. */
function around(all: ReadonlyArray<Pick<PlaceOnPage, 'x' | 'y' | 'w' | 'h'>>, sheet: { width: number; height: number; angle: number }): PlaceOnPage {
  const level = levelOf(sheet)
  const sides = all.map((one) => ({ ...level(one), w: one.w, h: one.h }))
  const [left, right] = [Math.min(...sides.map(({ u, w }) => u - w / 2)), Math.max(...sides.map(({ u, w }) => u + w / 2))]
  const [top, bottom] = [Math.min(...sides.map(({ v, h }) => v - h / 2)), Math.max(...sides.map(({ v, h }) => v + h / 2))]
  const turn = (sheet.angle * Math.PI) / 180
  const [u, v] = [(left + right) / 2, (top + bottom) / 2]
  return { x: sheet.width / 2 + u * Math.cos(turn) - v * Math.sin(turn), y: sheet.height / 2 + u * Math.sin(turn) + v * Math.cos(turn), w: right - left, h: bottom - top }
}
