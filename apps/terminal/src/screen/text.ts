/**
 * Text on a screen of cells: lines of styled pieces, cut and wrapped by what a person sees as one sign (an emoji of five characters, a
 * letter with its accents), never through the middle of one.
 *
 * Whatever a model, a file or a program wrote goes through `clean` first: a sign that steers the terminal must not come from there. Where
 * lines are drawn or written, `harmless` looks at each piece once more, so that a place that forgot it opens nothing.
 */
import { writtenOut } from '@nexgile/shared/utils/written-out'
import type { Style } from './colors'

export interface Piece {
  text: string
  style?: Style
}
export type Line = Piece[]

export const TAB = 4

const segmenter = new Intl.Segmenter('en', { granularity: 'grapheme' })
const PLAIN = /^[\x20-\x7e]*$/

/** The signs of a text, as a person counts them. */
export function signs(text: string): string[] {
  if (PLAIN.test(text)) return text.split('')
  return Array.from(segmenter.segment(text), (part) => part.segment)
}

/** How many cells a text takes. */
export function width(text: string): number {
  return PLAIN.test(text) ? text.length : Bun.stringWidth(text)
}

export const lineWidth = (line: Line): number => line.reduce((sum, piece) => sum + width(piece.text), 0)
export const plain = (line: Line): string => line.map((piece) => piece.text).join('')

 
/**
 * Sequences that a terminal obeys: CSI, OSC, DCS and their like, with either form of their beginning and end. One that never ends loses
 * its beginning only: a terminal would swallow all that follows, and so would hide it from the person while the agent reads it.
 */
const SEQUENCES = /(?:\x1b\[|\x9b)[\x30-\x3f]*[\x20-\x2f]*[\x40-\x7e]|(?:\x1b[\]PX^_]|[\x9d\x90\x98\x9e\x9f])[^\x07\x1b\x9c]*(?:\x07|\x1b\\|\x9c)|\x1b[\x20-\x2f]*[\x30-\x7e]/g
const CONTROLS = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/g
/** Signs that turn the order of a line around: what a person reads would not be what runs */
const TURNS = /[\u202a-\u202e\u2066-\u2069]/g
 

/** Text from outside, without anything that steers the terminal. Keeps line ends; tabs become spaces. */
export function clean(text: string): string {
  if (PLAIN.test(text)) return text
  return text.replace(SEQUENCES, '').replace(/\r\n?/g, '\n').replace(CONTROLS, '').replace(TURNS, '').replaceAll('\t', ' '.repeat(TAB))
}

/** One piece of a line, or a text of several: the same when it is clean already, which it nearly always is. */
export function harmless(text: string): string {
  return /[\x00-\x09\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/.test(text) ? clean(text) : text
}

/** For the clipboard: what was marked, with its tabs, and without what steers the terminal into which it is pasted. */
export function forClipboard(text: string): string {
  return text.replace(SEQUENCES, '').replace(/\r\n?/g, '\n').replace(CONTROLS, '').replace(TURNS, '')
}

/** For what a person approves: signs that they could not see are written out instead of left out. */
export function cleanVisibly(text: string): string {
  return writtenOut(text).replaceAll('\t', ' '.repeat(TAB))
}

/** The beginning of a text that fits into `cells`, with `…` when something is missing. */
export function fit(text: string, cells: number): string {
  if (cells <= 0) return ''
  if (width(text) <= cells) return text
  let used = 0
  let out = ''
  for (const sign of signs(text)) {
    const next = width(sign)
    if (used + next > cells - 1) break
    out += sign
    used += next
  }
  return `${out}…`
}

export function fitLine(line: Line, cells: number): Line {
  if (lineWidth(line) <= cells) return line
  const out: Line = []
  let left = cells
  for (const piece of line) {
    const size = width(piece.text)
    if (size < left) {
      out.push(piece)
      left -= size
      continue
    }
    // Something follows, or this piece alone is too long: either way the cut shows
    out.push({ ...piece, text: size === left ? `${fit(`${piece.text}  `, left)}` : fit(piece.text, left) })
    break
  }
  return out
}

/** `line` with spaces up to `cells`. */
export function pad(line: Line, cells: number): Line {
  const missing = cells - lineWidth(line)
  return missing > 0 ? [...line, { text: ' '.repeat(missing) }] : line
}

const styled = (text: string, style?: Style): Piece => (style ? { text, style } : { text })

/** Puts signs of the same style together again. */
function join(cells: Array<{ sign: string; style?: Style }>): Line {
  const line: Line = []
  for (const { sign, style } of cells) {
    const last = line.at(-1)
    if (last && last.style === style) last.text += sign
    else line.push(styled(sign, style))
  }
  return line
}

/**
 * Wraps styled text at `cells`. Words stay whole where they fit; a longer one (an address, a line without spaces) is cut between two
 * signs. `first` and `rest` stand before the first and the other lines and count for the width.
 */
export function wrap(line: Line, cells: number, first: Line = [], rest: Line = first): Line[] {
  const out: Line[] = []
  let room = Math.max(1, cells - lineWidth(first))
  let row: Array<{ sign: string; style?: Style }> = []
  let used = 0
  /** Where the last space of the row stands, and how much of the row is before it */
  let spaceAt = -1
  const flush = (upTo: number) => {
    let end = upTo
    while (end > 0 && row[end - 1]!.sign === ' ') end--
    out.push([...(out.length === 0 ? first : rest), ...join(row.slice(0, end))])
    row = row.slice(upTo)
    used = row.reduce((sum, cell) => sum + width(cell.sign), 0)
    spaceAt = -1
    row.forEach((cell, i) => { if (cell.sign === ' ') spaceAt = i })
    room = Math.max(1, cells - lineWidth(rest))
  }
  for (const piece of line) {
    for (const sign of signs(piece.text)) {
      if (sign === '\n') {
        flush(row.length)
        continue
      }
      const size = width(sign)
      if (used + size > room && row.length > 0) {
        // A space that no longer fits ends the line and is not carried over
        if (sign === ' ') {
          flush(row.length)
          continue
        }
        flush(spaceAt >= 0 && row.slice(0, spaceAt).some((cell) => cell.sign !== ' ') ? spaceAt + 1 : row.length)
      }
      if (sign === ' ') spaceAt = row.length
      row.push({ sign, style: piece.style })
      used += size
    }
  }
  if (row.length > 0 || out.length === 0) flush(row.length)
  return out
}

/** Lines of code or of a program's answer: kept as they are, cut into pieces where they are too long. */
export function hardWrap(text: string, cells: number, style?: Style): Line[] {
  if (width(text) <= cells) return [[styled(text, style)]]
  const out: Line[] = []
  let row = ''
  let used = 0
  for (const sign of signs(text)) {
    const size = width(sign)
    if (used + size > cells && row) {
      out.push([styled(row, style)])
      row = ''
      used = 0
    }
    row += sign
    used += size
  }
  if (row) out.push([styled(row, style)])
  return out
}
