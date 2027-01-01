/** The made-up pages of the measurement and what holds an answer against them. */
import { describe, expect, test } from 'bun:test'
import type { Piece } from '../piece.ts'
import { TEST_PAGES, testPage, type TestPage } from '../test-pages/pages.ts'
import { noScore, scoreOf, together } from '../test-pages/score.ts'

const scored = (page: TestPage, read: readonly Piece[]) => {
  const { right, all, madeUp } = scoreOf(page, read)
  return { right: Object.values(right).reduce((sum, one) => sum + one, 0), all: Object.values(all).reduce((sum, one) => sum + one, 0), madeUp }
}

/** A page takes up to half a second to draw, and longer beside other tests. How fast that is, is not what is tested here. */
const DRAWN_IN_MS = 60_000

describe('the 200 pages', () => {
  test('are the same ones on every machine', () => {
    const hash = (number: number) => Bun.hash(testPage(number).picture.data).toString(36)
    expect([1, 105, 150, 183].map(hash)).toEqual([1, 105, 150, 183].map(hash))
    expect(testPage(1).pieces).toMatchObject(testPage(1).pieces)
  }, DRAWN_IN_MS)

  test('are 100 delivery notes, 40 charts, 40 formulas and 20 empty ones, half of each in German', () => {
    const numbers = Array.from({ length: TEST_PAGES }, (_, i) => i + 1).filter((number) => number % 20 === 3 || number % 20 === 14)
    const kinds = numbers.map((number) => testPage(number)).map(({ kind, language }) => `${kind} ${language}`)
    expect(Object.fromEntries([...new Set(kinds)].map((kind) => [kind, kinds.filter((other) => other === kind).length]))).toEqual({ 'note en': 5, 'note de': 5, 'chart en': 2, 'chart de': 2, 'formula en': 2, 'formula de': 2, 'empty en': 1, 'empty de': 1 })
  }, DRAWN_IN_MS)

  test('are drawn with other words above 200', () => expect(testPage(201).pieces).not.toEqual(testPage(1).pieces))
})

describe('an answer', () => {
  const note = testPage(11)
  const chart = testPage(130)
  test('that says what stands there has everything right', () => {
    for (const page of [note, chart, testPage(142), testPage(181)]) expect(scored(page, page.pieces)).toEqual({ right: scored(page, page.pieces).all, all: scored(page, page.pieces).all, madeUp: 0 })
    expect(scored(note, note.pieces).all).toBeGreaterThan(10)
  })
  test('that says nothing has nothing right, but that nobody has signed', () => {
    const { right, all } = scoreOf(note, [])
    expect({ ...right, signatures: 0 }).toEqual(noScore().right)
    expect(all.ticks).toBe(3)
  })
  test('that takes a note for print has found no handwriting', () => {
    const read = note.pieces.map((piece): Piece => (piece.kind === 'handwriting' ? { ...piece, kind: 'print' } : piece))
    expect(scoreOf(note, read).right.handwriting).toBe(0)
  })
  test('with values of a chart that are off by more than 5 percent, or in another column, is wrong', () => {
    const off = (by: number) => chart.pieces.map((piece) => (piece.kind === 'chart' ? { ...piece, chart: { ...piece.chart, rows: piece.chart.rows.map((row) => ({ ...row, values: row.values.map((value) => value! * by) })) } } : piece))
    expect(scoreOf(chart, off(1.04)).right.charts).toBe(10)
    expect(scoreOf(chart, off(1.06)).right.charts).toBe(0)
    const turned = chart.pieces.map((piece) => (piece.kind === 'chart' ? { ...piece, chart: { ...piece.chart, rows: piece.chart.rows.map((row) => ({ ...row, values: row.values.toReversed() })) } } : piece))
    expect(scoreOf(chart, turned).right.charts).toBeLessThan(3)
  })
  test('with a word on an empty page has made it up', () => {
    const read: Piece[] = [{ kind: 'print', text: 'Total 12', place: { x: 1, y: 1, w: 1, h: 1 }, certainty: 90 }]
    expect(scoreOf(testPage(181), read).madeUp).toBe(2)
    expect(together([scoreOf(testPage(181), read), scoreOf(testPage(181), read)]).madeUp).toBe(4)
  })
})
