/** How well a reader has read the made-up pages. What it says is held against what stands there; nobody sees the right answers but this file. */
import { isSameFormula } from '../latex.ts'
import { type Chart, type Piece, textOfPiece } from '../piece.ts'
import type { TestPage } from './pages.ts'

export const SCORED = ['handwriting', 'tables', 'formulas', 'charts', 'stamps', 'signatures', 'ticks'] as const
export type Scored = (typeof SCORED)[number]
export interface Score {
  /** Words of handwriting, cells of tables, formulas, values of charts, stamps with their day, signatures there or not, tick boxes. */
  right: Record<Scored, number>
  all: Record<Scored, number>
  /** Words that it has read on pages with nothing on them. */
  madeUp: number
}

const none = (): Record<Scored, number> => ({ handwriting: 0, tables: 0, formulas: 0, charts: 0, stamps: 0, signatures: 0, ticks: 0 })
export const noScore = (): Score => ({ right: none(), all: none(), madeUp: 0 })
export function together(scores: readonly Score[]): Score {
  const out = noScore()
  for (const { right, all, madeUp } of scores) {
    for (const what of SCORED) {
      out.right[what] += right[what]
      out.all[what] += all[what]
    }
    out.madeUp += madeUp
  }
  return out
}

export function scoreOf(page: Pick<TestPage, 'kind' | 'pieces'>, read: readonly Piece[]): Score {
  const out = noScore()
  const count = (what: Scored, right: number, all: number) => {
    out.right[what] += right
    out.all[what] += all
  }
  const of = <K extends Piece['kind']>(pieces: readonly Piece[], kind: K) => pieces.filter((piece): piece is Extract<Piece, { kind: K }> => piece.kind === kind)
  if (page.kind === 'empty') out.madeUp = read.flatMap((piece) => wordsOf(textOfPiece(piece))).length

  // words of a note that was read as print are not found as handwriting, so they do not count
  const written = of(read, 'handwriting').flatMap(({ text }) => wordsOf(text))
  for (const { text } of of(page.pieces, 'handwriting')) count('handwriting', foundIn(wordsOf(text), written), wordsOf(text).length)

  const cells = of(read, 'table').flatMap(({ rows }) => rows.map((row) => row.map(plain)))
  for (const { rows } of of(page.pieces, 'table')) {
    for (const row of rows) {
      const wanted = row.map(plain)
      // the row that fits best
      const best = Math.max(0, ...cells.map((other) => wanted.filter((cell, i) => cell === other[i]).length))
      count('tables', best, wanted.length)
    }
  }
  const formulas = of(read, 'formula').map(({ latex }) => latex)
  for (const { latex } of of(page.pieces, 'formula')) count('formulas', formulas.some((other) => isSameFormula(latex, other)) ? 1 : 0, 1)
  for (const { chart } of of(page.pieces, 'chart')) {
    const values = chart.rows.flatMap((row) => row.values).length
    count('charts', Math.max(0, ...of(read, 'chart').map((other) => rightValues(chart, other.chart))), values)
  }
  for (const stamp of of(page.pieces, 'stamp')) count('stamps', of(read, 'stamp').some((other) => other.day === stamp.day && plain(other.text).includes(plain(stamp.text.split(' ')[0]!))) ? 1 : 0, 1)
  for (const { isThere } of of(page.pieces, 'signature')) count('signatures', of(read, 'signature').some((other) => other.isThere) === isThere ? 1 : 0, 1)
  const ticks = of(read, 'tick')
  for (const { isOn, text } of of(page.pieces, 'tick')) count('ticks', ticks.some((other) => plain(other.text) === plain(text) && other.isOn === isOn) ? 1 : 0, 1)
  return out
}

/** Small and large letters, and marks between words, do not count. */
const plain = (text: string): string => text.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
export const wordsOf = (text: string): string[] => text.split(/[\s|]+/).map(plain).filter((word) => word !== '')

/** How many of the words are among the others. Each one counts once. */
function foundIn(words: readonly string[], others: readonly string[]): number {
  const left = [...others]
  return words.filter((word) => {
    const at = left.indexOf(word)
    if (at >= 0) left.splice(at, 1)
    return at >= 0
  }).length
}

/** The part of a value by which another one may differ and still be right. */
const CLOSE = 0.05
/** Values are right when their row has the right name, and they stand in the right place of it. */
function rightValues(chart: Chart, read: Chart): number {
  return chart.rows.reduce((sum, { name, values }) => {
    const row = read.rows.find((other) => plain(other.name) === plain(name))
    const places = chart.series.map((series, i) => (chart.series.length === 1 ? 0 : Math.max(-1, read.series.findIndex((other) => plain(other) === plain(series))) + (read.series.some((other) => other !== '') ? 0 : i + 1)))
    return sum + values.filter((value, i) => {
      const other = row?.values[places[i]!]
      return value !== null && typeof other === 'number' && Math.abs(other - value) <= Math.abs(value) * CLOSE
    }).length
  }, 0)
}
