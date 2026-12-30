import { describe, expect, test } from 'bun:test'
import { type ColumnKind, linesOf, SHEET_LIMITS, type SheetData, typedCell, withByHand } from '../index.ts'

const typed = (kind: ColumnKind, text: string) => { const read = typedCell(text, { kind }); return read.ok ? read.cell : read.why }
const TURNOVER: SheetData = {
  columns: [{ title: 'Month', kind: 'month' }, { title: 'Lamps', kind: 'number', unit: 'EUR' }, { title: 'Said by', kind: 'text' }],
  rows: [['2026-05', '1200.50', 'Shop'], ['2026-06', '1300', null], ['2026-06', '7', null]],
  sources: [],
}
const changed = (data: SheetData, ...changes: Array<[number, number, string]>) => withByHand(data, changes.map(([line, column, is]) => ({ line, column, is })))
const good = (data: SheetData, ...changes: Array<[number, number, string]>): SheetData => { const next = changed(data, ...changes); if (!next.ok) throw new Error(next.why); return next.data }

test('what somebody types goes into a cell in the form of its column, and what cannot stand there says why', () => {
  expect(['1.200,50', '1200.5', '1,200.50', '-3', '0'].map((text) => typed('number', text))).toEqual(['1200.50', '1200.5', '1200.50', '-3', '0'])
  expect(['about 5', '1.2.3', 'x', '--1', '5 EUR extra'].map((text) => typed('number', text))).toEqual(Array(5).fill('number'))
  expect(['2026-02-28', '28.2.2026', '2026-02-31', '31.2.2026', '02/28/2026', '2026-2-8'].map((text) => typed('day', text))).toEqual(['2026-02-28', '2026-02-28', 'day', 'day', 'day', 'day'])
  expect([typed('month', '2026-13'), typed('month', '2026-12'), typed('quarter', '2026-Q5'), typed('quarter', '2026-Q4'), typed('week', '2026-W54'), typed('week', '2026-W53'), typed('year', '26'), typed('year', '2026')]).toEqual(['month', '2026-12', 'quarter', '2026-Q4', 'week', '2026-W53', 'year', '2026'])
  expect([typed('flag', 'yes'), typed('flag', 'true'), typed('time', '2026-01-01 10:00'), typed('time', '2026-01-01T10:00Z')]).toEqual(['flag', 'true', 'time', '2026-01-01T10:00Z'])
  expect([typed('text', ' a b '), typed('text', '   '), typed('number', ''), typed('text', 'x'.repeat(SHEET_LIMITS.cell + 1))]).toEqual(['a b', null, null, 'too_long'])
})

describe('a table with changes by hand', () => {
  test('keeps what was read under them, also for one of two lines with the same names', () => {
    const next = good(TURNOVER, [0, 1, '1.250,00'], [2, 1, '8'], [1, 2, 'Ada'])
    expect(next.rows).toEqual(TURNOVER.rows)
    expect(linesOf(next).rows).toEqual([['2026-05', '1250.00', 'Shop'], ['2026-06', '1300', 'Ada'], ['2026-06', '7', null]].map((row, at) => (at === 2 ? ['2026-06', '8', null] : row)))
    expect(next.byHand).toHaveLength(3)
    expect(next.byHand![0]).toMatchObject({ column: 'Lamps', was: '1200.50', is: '1250.00' })
  })

  test('a cell that says again what was read is not changed any more, however it is written', () => {
    const next = good(good(TURNOVER, [0, 1, '1']), [0, 1, '1.200,5'])
    expect(next.byHand).toBeUndefined()
    expect(next).toEqual(TURNOVER)
  })

  test('the last word counts, and the first value stays the one that was read', () => {
    const next = good(good(TURNOVER, [0, 1, '1']), [0, 1, '2'], [0, 1, '3'])
    expect(next.byHand).toEqual([{ row: '["2026-05","Shop"]', column: 'Lamps', was: '1200.50', is: '3' }])
  })

  test('no cell that is not there, no word in a column of numbers, and not more changes than fit', () => {
    expect([changed(TURNOVER, [9, 0, 'x']), changed(TURNOVER, [0, 9, 'x']), changed(TURNOVER, [-1, 0, 'x']), changed(TURNOVER, [0, 1, '5'], [1, 1, 'many'])]).toEqual([
      { ok: false, why: 'no_such_cell', line: 9, column: 0 }, { ok: false, why: 'no_such_cell', line: 0, column: 9 }, { ok: false, why: 'no_such_cell', line: -1, column: 0 }, { ok: false, why: 'number', line: 1, column: 1 },
    ])
    const long: SheetData = { columns: [{ title: 'No.', kind: 'text' }, { title: 'Pieces', kind: 'number' }], rows: Array.from({ length: SHEET_LIMITS.byHand + 1 }, (_, at) => [String(at), '1']), sources: [] }
    const all = long.rows.map((_, line) => ({ line, column: 1, is: '2' }))
    expect(withByHand(long, all.slice(1))).toMatchObject({ ok: true })
    expect(withByHand(long, all)).toMatchObject({ ok: false, why: 'too_many' })
  })
})
