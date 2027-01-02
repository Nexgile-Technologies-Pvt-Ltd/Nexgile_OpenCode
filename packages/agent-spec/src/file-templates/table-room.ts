/** How wide the columns of a table are, and how large its letters, so that whoever looks at it can read it. */
import { type Block, plainWords, type Words } from './markdown.ts'

/** How wide the letters of Arial are, as a part of their size. Most other letters that people write with are a little narrower. */
const NARROW = /[\s.,:;'’|!ijlIftr()[\]/\\·-]/
const WIDE = /[mwMWÄÖÜ@%—…&A-Z]/
const FULL = /[\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60]|\p{Extended_Pictographic}/u
const EVEN = 0.56
export function widthOfText(text: string, isBold = false): number {
  let width = 0
  for (const sign of text) width += NARROW.test(sign) ? 0.31 : sign < '\u0100' ? (WIDE.test(sign) ? 0.76 : EVEN) : FULL.test(sign) ? 1 : /\p{M}/u.test(sign) ? 0 : 0.6
  return isBold ? width * 1.06 : width
}

/** How wide the letters of a font are beside those of Arial, with a little left over: not each computer has the same ones. */
export function lettersOfFont(name: string): number {
  if (/calibri|carlito|garamond|arial narrow/i.test(name)) return 0.95
  if (/times|cambria|aptos|gill|tahoma/i.test(name)) return 1
  return /verdana|courier|consolas|lucida|century gothic/i.test(name) ? 1.2 : 1.04
}

/** A number is read as one, with its spaces and with the sign behind it. */
const isNumber = (line: string): boolean => /\d/.test(line) && /^[\s\d+−–().,'’%-]*$/.test(line.replace(/^(\W*)[A-Z]{3}\b|\b[A-Z]{3}(?=\W*$)|\p{Sc}/u, '$1'))
/** So much of a long word or an address has room in each case. What is longer goes over several lines. */
const LONGEST_WORD = 11
/** A text of more than this width gets less of the room for each letter. */
const ONE_LINE = 22
const MOST_LOOKED = 400

export interface ColumnRoom {
  widths: number[]
  /** The size of the letters. */
  size: number
  /** False: also with the smallest letters, some words go over several lines. */
  hasRoom: boolean
  /** So many go over several lines that nobody can read it. */
  isTorn: boolean
}

interface Needs { least: number; most: number }

function needsOf(rows: ReadonlyArray<ReadonlyArray<readonly Words[]>>, columns: number): Needs[] {
  // the first rows say enough, and a table can have thousands
  const some = rows.slice(0, MOST_LOOKED)
  return Array.from({ length: columns }, (_, column) => {
    let [least, most] = [1, 1]
    for (const [row, cells] of some.entries()) {
      const words = cells[column] ?? []
      const isBold = row === 0 || words.some(({ bold }) => bold)
      for (const line of plainWords(words).split('\n')) {
        const whole = widthOfText(line, isBold)
        most = Math.max(most, whole <= ONE_LINE ? whole : Math.min(ONE_LINE + (whole - ONE_LINE) / 6, 3 * ONE_LINE))
        // a word can go on in the next line behind a stroke
        const pieces = isNumber(line) ? [line.trim()] : line.split(/\s+|(?<=\p{L}[-–/])(?=\p{L})/u)
        for (const piece of pieces) least = Math.max(least, Math.min(LONGEST_WORD, widthOfText(piece, isBold)))
      }
    }
    return { least, most: Math.max(least, most) }
  })
}

/**
 * `width`: what the table has. `beside`: what each cell has on both sides of its words, for a size. `sizes`: of the letters, from the one that somebody
 * wants to the smallest one that can still be read. The first one is taken with which no word is torn apart. `letters`: see `lettersOfFont`.
 */
export function roomOfColumns(rows: ReadonlyArray<ReadonlyArray<readonly Words[]>>, columns: number, width: number, sizes: readonly number[], beside: (size: number) => number, letters = 1.04): ColumnRoom {
  const needs = needsOf(rows, columns)
  const sum = (of: (one: Needs) => number) => needs.reduce((all, one) => all + of(one), 0)
  const [least, most] = [sum((one) => one.least), sum((one) => one.most)]
  const roomFor = (size: number) => (width - columns * beside(size)) / (size * letters)
  const size = sizes.find((one) => roomFor(one) >= least) ?? sizes.at(-1)!
  const room = roomFor(size)
  const share = (one: Needs): number => (room >= most ? (one.most / most) * room : room >= least ? one.least + ((room - least) * (one.most - one.least)) / Math.max(1e-9, most - least) : (one.least / least) * room)
  const widths = needs.map((one) => Math.floor(share(one) * size * letters + beside(size)))
  widths[widths.length - 1]! += Math.floor(width) - widths.reduce((all, one) => all + one, 0)
  return { widths, size, hasRoom: room >= least, isTorn: room * 1.4 < least }
}

/** How many lines a text takes in a room that is so wide, both for letters of the size one. */
export function linesIn(words: readonly Words[], width: number, isBold = false): number {
  let lines = 0
  for (const line of plainWords(words).split('\n')) {
    let left = 0
    lines++
    for (const word of line.split(/\s+/)) {
      const own = widthOfText(word, isBold)
      if (left > 0 && left + 0.28 + own > width) [lines, left] = [lines + 1, 0]
      left += (left > 0 ? 0.28 : 0) + own
      // a word that is longer than a line goes over several
      if (left > width) [lines, left] = [lines + Math.ceil(left / width) - 1, left % width]
    }
  }
  return lines
}

/** A table for which no room is wide enough: each row as a paragraph, with the names of its columns. */
export const rowsAsText = ({ head, rows, depth }: Extract<Block, { kind: 'table' }>): Block[] =>
  rows.map((cells) => ({
    kind: 'paragraph', quoted: 0, depth,
    words: cells.flatMap((words, column): Words[] => {
      if (plainWords(words).trim() === '') return []
      const name = plainWords(head[column] ?? []).replace(/\s+/g, ' ').trim()
      return [...(name === '' ? [] : [{ text: `${name}: `, bold: true as const }]), ...words, { text: '; ' }]
    }).slice(0, -1),
  }))
