/** Everything on a page, from what the small models say to the pieces. Their answers are recorded (`answers.ts`), the rest is the program itself. */
import { describe, expect, test } from 'bun:test'
import { isFormula, readHere } from '../here/read-here.ts'
import { type Piece, textOfPiece } from '../piece.ts'
import { SCORED, scoreOf } from '../test-pages/score.ts'
import { netsFrom, pageOf, recorded } from './answers.ts'

async function read(number: number) {
  const page = pageOf(number)
  const pieces = await readHere(netsFrom(recorded(number)), page.picture, recorded(number).first)
  const { right, all, madeUp } = scoreOf(page, pieces)
  return { page, pieces, madeUp, missed: Object.fromEntries(SCORED.filter((kind) => right[kind] < all[kind]).map((kind) => [kind, `${right[kind]}/${all[kind]}`])), asked: SCORED.filter((kind) => all[kind] > 0) }
}
const of = <K extends Piece['kind']>(pieces: readonly Piece[], kind: K) => pieces.filter((piece): piece is Extract<Piece, { kind: K }> => piece.kind === kind)
/** The middle of what was found lies on what was drawn. */
function isAt(found: Piece, drawn: Piece): boolean {
  return Math.abs(found.place.x - drawn.place.x) < drawn.place.w / 2 && Math.abs(found.place.y - drawn.place.y) < drawn.place.h / 2 + 12
}

describe('a delivery note', () => {
  test('lies askew, with a note by hand, a stamp over the sum, tick boxes and a signature', async () => {
    const { page, pieces, missed, asked } = await read(11)
    expect(asked).toEqual(['handwriting', 'tables', 'stamps', 'signatures', 'ticks'])
    expect(missed).toEqual({})
    expect(of(pieces, 'handwriting').map(({ text }) => text)).toEqual(['Box 16 was open on arrival'])
    expect(of(pieces, 'stamp').map(({ text, day }) => [text, day])).toEqual([['CHECKED 14 JUL 2026', '2026-07-14']])
    // the sum under the stamp is a line of its own
    expect(of(pieces, 'print').some(({ text }) => /^Total: \d/.test(text))).toBe(true)
    for (const kind of ['handwriting', 'stamp', 'signature'] as const) expect(isAt(of(pieces, kind)[0]!, of(page.pieces, kind)[0]!)).toBe(true)
  })

  test('was taken with a camera from the side', async () => {
    const { missed, pieces } = await read(15)
    expect(missed).toEqual({})
    expect(of(pieces, 'handwriting').map(({ text }) => text)).toEqual(['Repaired on site, 9 hours', 'Lamp has a crack, see photo'])
  })

  test('stands on its head', async () => {
    const { page, pieces, missed } = await read(19)
    expect(page.weather).toBe('turned')
    expect(missed).toEqual({})
    const [note] = of(pieces, 'handwriting')
    expect(note?.text).toBe('Taken under reserve, Lindqvist')
    expect(isAt(note!, of(page.pieces, 'handwriting')[0]!)).toBe(true)
  })

  test('has a word that somebody has crossed out, and it is named as such', async () => {
    const { pieces } = await read(91)
    expect(of(pieces, 'handwriting').map(({ text, isCrossedOut }) => [text, isCrossedOut === true])).toEqual([['Taken under reserve, Brandt', false], ['thecked', true]])
  })

  test('has a table by hand', async () => {
    const { pieces } = await read(40)
    const [table] = of(pieces, 'table')
    expect(table!.rows.length).toBeGreaterThanOrEqual(4)
    expect(table!.rows.every((row) => row.length === 2)).toBe(true)
  })

  test('has coffee on it', async () => {
    const { missed, pieces } = await read(47)
    expect(missed).toEqual({})
    expect(of(pieces, 'stamp')[0]).toMatchObject({ text: 'CHECKED 14 SEP 2025 Gate 2', day: '2025-09-14' })
  })

  test('has notes in Chinese signs', async () => {
    const { missed, pieces } = await read(0)
    expect(missed).toEqual({})
    expect(of(pieces, 'handwriting').map(({ text }) => text)).toEqual(['六个木箱破损请查看', '数量合格'])
  })
})

describe('a chart', () => {
  test.each([
    [102, 'bars', 'axis', 'Besuche pro Monat'],
    [107, 'lines', 'axis', 'Complaints per month'],
    [108, 'pie', 'percent', 'Lieferungen pro Monat'],
    [130, 'bars', 'axis', 'Besuche pro Monat'],
  ] as const)('page %i has %s', async (number, form, scale, title) => {
    const { page, pieces, missed } = await read(number)
    expect(missed).toEqual({})
    const [found, drawn] = [of(pieces, 'chart'), of(page.pieces, 'chart')[0]!]
    expect(found).toHaveLength(1)
    expect(found[0]!.chart).toMatchObject({ form, scale, title, series: drawn.chart.series })
    // its numbers and names are said once, in the chart
    expect(of(pieces, 'print').filter(({ text }) => drawn.chart.rows.some(({ name }) => name === text))).toEqual([])
    expect(of(pieces, 'print').some(({ text }) => /twice|zweimal/.test(text))).toBe(true)
    expect(of(pieces, 'tick')).toEqual([])
  })

  test('without numbers says only how its bars compare', async () => {
    const { pieces, missed } = await read(111)
    expect(missed).toEqual({})
    const { chart, certainty } = of(pieces, 'chart')[0]!
    expect(chart.scale).toBe('none')
    expect(Math.max(...chart.rows.map(({ values }) => values[0]!))).toBe(100)
    expect(certainty).toBeLessThan(80)
  })
})

test('a formula is LaTeX, and its letters are no text beside it', async () => {
  const { pieces, missed } = await read(142)
  expect(missed).toEqual({})
  expect(of(pieces, 'formula')).toHaveLength(1)
  expect(of(pieces, 'print').map(({ text }) => text)).not.toContain('dy')
})

test('a page with one thing of every kind: the formula too, which is as short as a line of text', async () => {
  const { pieces, missed, madeUp } = await read(-1)
  expect([missed, madeUp]).toEqual([{}, 0])
  expect(of(pieces, 'formula').map(textOfPiece)).toEqual([expect.stringContaining('P = U')])
  expect(of(pieces, 'print').map(({ text }) => text).filter((text) => text.includes('='))).toEqual([])
})

test.each([['P = U · I', true], ['log10 1000 = 3', true], ['F = m · a', true], ['a ≠ b', true], ['Total = 5', false], ['x = 5', false], ['Order = 4711', false], ['Delivery note', false], ['12 + 3 = 15', false], ['a = b = c', false], ['', false]])('"%s" is a formula: %p', (text, is) => expect(isFormula(text)).toBe(is))

test('coffee on an empty page is nothing', async () => {
  const { pieces, madeUp } = await read(181)
  expect(madeUp).toBe(0)
  expect(pieces.map(textOfPiece)).toEqual([])
})

test('an empty picture asks for nothing but its parts', async () => {
  const asked: string[] = []
  const never = async (what: string): Promise<never> => Promise.reject(new Error(what))
  const nets = { parts: async () => (asked.push('parts'), []), lines: () => never('lines'), read: () => never('read'), hand: () => never('hand'), formula: () => never('formula') }
  expect(await readHere(nets, { data: new Uint8Array(400 * 300 * 3).fill(255), width: 400, height: 300 }, { angle: 0, words: [] })).toEqual([])
  expect(asked).toEqual(['parts'])
})
