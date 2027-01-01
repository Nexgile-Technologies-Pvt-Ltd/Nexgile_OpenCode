/**
 * The words of the first reading and the pieces of the second one as one text, in the order in which a person reads the page. What stands on it twice is
 * said once: a word that lies under a stamp or a formula and was read as something else goes, and a printed word that crosses it stays.
 */
import { sayFormula } from '@nexgile/text-recognition/pieces/latex'
import { type Piece, textOfPiece } from '@nexgile/text-recognition/pieces/piece'
import { certaintyOf, countOf, isUnclear, type KeptPage, type KeptWord } from '../words.ts'
import { isSurePiece, type KeptPiece, type KeptPieces, piecesOn } from './kept.ts'

/** A line for an agent and for the search. `words`: those of the first reading that stand in it, with the cells of a table. */
export type JoinedLine = { cells: KeptWord[][] } | { piece: KeptPiece; lines: string[] }

/** What nobody may take for a number that somebody has written: it was read from the picture of a chart. */
export const FROM_A_PICTURE = 'read from a picture'

/** How a piece stands in the text of a page. What it is stands before it, so that nobody takes a note by hand for a printed line. */
export function saidOf(piece: KeptPiece): string[] {
  const unsure = isSurePiece(piece) ? '' : ' [not sure]'
  switch (piece.kind) {
    case 'print':
      return [`${piece.text}${unsure}`]
    case 'handwriting':
      return [`[written by hand${piece.isCrossedOut ? ', and crossed out' : ''}] ${piece.text}${unsure}`]
    case 'table':
      return piece.rows.map((cells) => cells.join(' | ')).map((line, i) => (i === 0 ? `${line}${unsure}` : line))
    case 'formula':
      return [`[formula] ${piece.latex}${unsure}`, `[the formula in words] ${sayFormula(piece.latex, 'en')}`]
    case 'chart': {
      const { title, series, rows, scale } = piece.chart
      const names = series.some((name) => name !== '')
      const unit = scale === 'percent' ? ' percent' : ''
      return [
        `[chart, ${FROM_A_PICTURE}: ${scale === 'none' ? 'it has no numbers, and these say only how its parts compare, the largest is 100' : 'its values are not exact'}]${title === '' ? '' : ` ${title}`}${unsure}`,
        ...rows.map(({ name, values }) => `${name} | ${values.map((value, i) => `${names ? `${series[i] ?? ''}: ` : ''}${value === null ? 'not readable' : `about ${value}${unit}`}`).join(' | ')} [${FROM_A_PICTURE}]`),
      ]
    }
    case 'stamp':
      return [`[stamp${piece.day === null ? '' : `, day ${piece.day}`}] ${piece.text}${unsure}`]
    case 'signature':
      return [piece.isThere ? `[signature: there is one, and nobody has looked whose it is]${unsure}` : `[signature: there is none]${unsure}`]
    case 'picture':
      return [`[picture]${piece.text === '' ? '' : ` ${piece.text}`}`]
    case 'tick':
      return [`[${piece.isOn ? 'x' : ' '}] ${piece.text}${unsure}`]
  }
}

/** All words of the first reading in the place of these are what it took for letters there. Those in the others may be print that crosses them. */
const WHOLE: ReadonlyArray<Piece['kind']> = ['formula', 'chart']

export function joined(page: Pick<KeptPage, 'lines' | 'width' | 'height' | 'angle'> | null, found: KeptPieces): JoinedLine[] {
  const pieces = piecesOn(found)
  // both have looked at the same page, but not always at pictures of the same size
  const scale = page && page.width > 0 ? found.width / page.width : 1
  const level = levelOf(found)
  const placed = pieces.map((piece) => ({ piece, ...level(piece.place) }))
  const used = new Set<KeptPiece>()
  // of a page of handwriting, what the first reading was not sure of is worth nothing, and the second one has read all of it
  const isWorthless = page !== null && isUnclear({ ...countOf(page), certainty: certaintyOf(page) })
  const words = (cell: KeptWord[]): KeptWord[] => (isWorthless ? cell.filter(({ isSure }) => isSure) : cell)
  const lines = (page?.lines ?? []).map((cells) => cells.map((cell) => words(cell).map((word) => {
    const at = level({ x: word.x * scale, y: word.y * scale })
    const on = placed.filter(({ piece, u, v }) => Math.abs(at.u - u) <= piece.place.w / 2 && Math.abs(at.v - v) <= piece.place.h / 2)
    return { word, on: on.map(({ piece }) => piece) }
  })))

  const under = new Map<KeptPiece, Array<{ word: KeptWord; on: KeptPiece[] }>>(pieces.map((piece) => [piece, []]))
  for (const one of lines.flat(2)) for (const piece of one.on) under.get(piece)!.push(one)

  // printed words are taken from the first reading, whose words a person can put right one by one. The second one helps where the first was not sure
  for (const { piece } of placed) {
    if (piece.kind !== 'print' && piece.kind !== 'table') continue
    const read = under.get(piece)!.filter(({ word }) => word.text !== '')
    const isKnown = read.length > 0 && read.every(({ word }) => word.isSure) && (piece.kind !== 'print' || lengthOf(read) >= 0.8 * plain(piece.text).length) && !piece.corrected
    if (!isKnown && (isSurePiece(piece) || piece.kind === 'table' || read.length === 0) && !read.some(({ word }) => word.corrected)) used.add(piece)
  }
  for (const { piece } of placed) if (piece.kind !== 'print' && piece.kind !== 'table') used.add(piece)

  const labels = new Set<KeptWord>(placed.filter(({ piece }) => used.has(piece)).flatMap((one) => labelOf(one, lines.map((cells) => cells.flat().map(({ word }) => ({ word, ...level({ x: word.x * scale, y: word.y * scale }), h: word.h * scale }))))))
  const ink = new Set<KeptWord>(pieces.flatMap((piece) => sameInkOf(piece, under.get(piece)!.map(({ word }) => word))))
  const isGone = ({ word, on }: { word: KeptWord; on: readonly KeptPiece[] }): boolean =>
    word.corrected === undefined && (labels.has(word) || ink.has(word) || on.some((piece) => used.has(piece) && (isSaidBy(piece, word) || isSaidBy(before(piece), word))))
  const kept = lines.map((cells) => cells.map((cell) => cell.filter((one) => !isGone(one)).map(({ word }) => word)))
  const out: Array<{ line: JoinedLine; u: number; v: number; from: number; to: number }> = kept.flatMap((cells) => {
    const words = cells.flat()
    if (words.length === 0) return []
    const places = words.map((word) => ({ ...level({ x: word.x * scale, y: word.y * scale }), w: word.w * scale }))
    return [{
      line: { cells: cells.filter((cell) => cell.length > 0) }, u: averageOf(places.map(({ u }) => u)), v: averageOf(places.map(({ v }) => v)), from: Math.min(...places.map(({ u, w }) => u - w / 2)), to: Math.max(...places.map(({ u, w }) => u + w / 2)),
    }]
  })
  // each piece behind the last line that stands above it, so that the columns of the first reading stay
  for (const { piece, u, v } of placed.filter(({ piece }) => used.has(piece)).sort((a, b) => a.v - a.piece.place.h / 2 - (b.v - b.piece.place.h / 2) || a.u - b.u)) {
    const top = v - piece.place.h / 2
    const [from, to] = [u - piece.place.w / 2, u + piece.place.w / 2]
    const isAbove = (line: (typeof out)[number]) => line.v < Math.max(top, v - piece.place.h * 0.4) || (Math.abs(line.v - v) < piece.place.h * 0.4 && line.to < from)
    let at = out.findLastIndex((line) => isAbove(line) && line.from < to && line.to > from)
    if (at < 0) at = out.findLastIndex(isAbove)
    out.splice(at + 1, 0, { line: { piece, lines: saidOf(piece) }, u, v, from, to })
  }
  return out.map(({ line }) => line)
}

/** What of the two readings an agent gets: the other words are said by a piece, and the other pieces by the words. */
export function usedOf(page: Pick<KeptPage, 'lines' | 'width' | 'height' | 'angle'> | null, found: KeptPieces): { words: ReadonlySet<KeptWord>; pieces: ReadonlySet<KeptPiece> } {
  const lines = joined(page, found)
  return { words: new Set(lines.flatMap((line) => ('cells' in line ? line.cells.flat() : []))), pieces: new Set(lines.flatMap((line) => ('piece' in line ? [line.piece] : []))) }
}

/** What people see as found on a page. Print that the first reading has read just as well stands among the words of the page, and is no thing of its own. */
export function shownOn(page: Pick<KeptPage, 'lines' | 'width' | 'height' | 'angle'> | null, found: KeptPieces): KeptPiece[] {
  const { pieces } = usedOf(page, found)
  return piecesOn(found).filter((piece) => piece.kind !== 'print' || piece.corrected !== undefined || pieces.has(piece))
}

/**
 * How many words a page has after both readings, how many of them are not sure, and how certain they are on the whole. Those of a piece are as sure as the
 * piece. A signature is one word, and a picture on which nothing is written none.
 */
export function countOfJoined(lines: readonly JoinedLine[]): { words: number; unsure: number; certainty: number } {
  let [words, unsure, letters, certain] = [0, 0, 0, 0]
  const add = (text: string, count: number, certainty: number, isSure: boolean): void => {
    words += count
    unsure += isSure ? 0 : count
    letters += text.length
    certain += text.length * certainty
  }
  for (const line of lines) {
    if ('cells' in line) for (const { text, certainty, isSure } of line.cells.flat()) add(text, text === '' ? 0 : 1, certainty, isSure)
    else {
      const { piece } = line
      const text = piece.kind === 'signature' ? 'signature' : textOfPiece(piece)
      add(text, text.split(/\s+/).filter((word) => /[^|]/.test(word)).length, piece.certainty, isSurePiece(piece))
    }
  }
  return { words, unsure, certainty: letters === 0 ? 0 : certain / letters }
}

/** What is printed beside a box to tick, or above a chart, is said by the box and by the chart: the words of the line that say exactly this. */
function labelOf({ piece, v }: { piece: KeptPiece; v: number }, lines: ReadonlyArray<ReadonlyArray<{ word: KeptWord; v: number; h: number }>>): KeptWord[] {
  const label = piece.kind === 'tick' ? plain(piece.text) : piece.kind === 'chart' ? plain(piece.chart.title) : ''
  if (label === '') return []
  const isBeside = (at: number, h: number): boolean => (piece.kind === 'tick' ? Math.abs(at - v) <= Math.max(piece.place.h, h) : at < v && v - at <= piece.place.h / 2 + 4 * h)
  for (const words of lines)
    for (const [first, { v: at, h }] of words.entries()) {
      if (!isBeside(at, h)) continue
      let said = ''
      for (let last = first; last < words.length && said.length < label.length; last++) {
        said += plain(words[last]!.word.text)
        if (said === label) return words.slice(first, last + 1).map(({ word }) => word)
      }
    }
  return []
}

/** The piece as it was read, before a person has put it right: what the first reading has made of it is as wrong. */
const before = (piece: KeptPiece): KeptPiece => (piece.corrected ? ({ ...piece, ...piece.corrected.was } as KeptPiece) : piece)

/**
 * A note by hand that the first reading has read word for word, with one word a little otherwise: "lose" for "loose". A short word alone says too little
 * for that (`isAlmost`), but here the others stand around it. A number with another digit is another number here too.
 */
function sameInkOf(piece: KeptPiece, under: readonly KeptWord[]): KeptWord[] {
  const own = before(piece)
  if (own.kind !== 'handwriting') return []
  const said = own.text.split(/\s+/).map(plain).filter(Boolean)
  const read = under.filter(({ text }) => plain(text) !== '')
  if (said.length < 3 || read.length !== said.length) return []
  const others = read.filter(({ text }, at) => plain(text) !== said[at])
  return others.length === 1 && !/\p{N}/u.test(plain(others[0]!.text) + said[read.indexOf(others[0]!)]!) ? others : []
}

/** Whether the piece says this word already, or the word is what the first reading made of the piece. */
function isSaidBy(piece: KeptPiece, word: KeptWord): boolean {
  // a box to tick is no letter either
  if (WHOLE.includes(piece.kind) || piece.kind === 'tick' || !word.isSure) return true
  if (piece.kind === 'signature') return false
  const own = plain(word.text)
  // what stands in brackets is said about it
  const said = saidOf(piece).join(' ').replace(/\[[^\]]*\]/g, ' ')
  return own === '' || plain(said).includes(own) || said.split(/\s+/).some((one) => isAlmost(own, plain(one)))
}
/** Letters and digits alone. The two readings do not see the same accents: one of them may not know the language. */
const plain = (text: string): string => text.normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
/** A longer word with one other letter is the same ink, read twice. A number with one other digit is another number. */
function isAlmost(one: string, other: string): boolean {
  const [long, short] = one.length >= other.length ? [one, other] : [other, one]
  if (short.length < 5 || long.length - short.length > 1 || /\p{N}/u.test(one + other)) return false
  let same = 0
  while (same < short.length && long[same] === short[same]) same++
  return long.slice(same + 1) === short.slice(long.length === short.length ? same + 1 : same)
}
const lengthOf = (words: ReadonlyArray<{ word: KeptWord }>): number => words.reduce((sum, { word }) => sum + plain(word.text).length, 0)
const averageOf = (values: readonly number[]): number => values.reduce((sum, value) => sum + value, 0) / values.length

/** Where a place lies on the page when its lines are level. */
export function levelOf({ width, height, angle }: Pick<KeptPieces, 'width' | 'height' | 'angle'>): (place: { x: number; y: number }) => { u: number; v: number } {
  const turn = (angle * Math.PI) / 180
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)]
  return ({ x, y }) => {
    const [dx, dy] = [x - width / 2, y - height / 2]
    return { u: dx * cos + dy * sin, v: dy * cos - dx * sin }
  }
}
