/** Filters, cells that a person has changed, and what is different between two versions (TLK-1). */
import { describe, expect, test } from 'bun:test'
import { type Differences, differencesOf, isSame, keysOf, linesOf, type SheetContent, type SheetData, summaryOf, typedAmount, viewOf } from '../index.ts'
import { SheetContentSchema } from '../schema.ts'

const DATA: SheetData = {
  columns: [{ title: 'Shop', kind: 'text' }, { title: 'Day', kind: 'day' }, { title: 'Amount', kind: 'number', unit: 'EUR' }],
  rows: [['Köln', '2026-01-31', '10.50'], ['Bonn', '2026-02-01', '9'], ['Ulm', '2026-02-28', null], ['Köln', '2026-03-01', '100'], [null, null, '-1']],
  sources: [],
}
const names = (view: Parameters<typeof viewOf>[1]) => viewOf(DATA, view)

describe('the lines that fit', () => {
  test('letters anywhere, without a difference between large and small ones', () => {
    expect(names({ search: 'köln' })).toEqual([0, 3])
    expect(names({ search: ' ' })).toEqual([0, 1, 2, 3, 4])
    expect(names({ where: [{ column: 'Shop', has: 'N' }] })).toEqual([0, 1, 3])
  })
  test('what people read on the page is found: the name of a month in both languages, a day, and a number with its signs', () => {
    const data: SheetData = { ...DATA, columns: [...DATA.columns, { title: 'Month', kind: 'month' }], rows: [['a', '2026-03-05', '42100.05', '2026-03'], ['b', '2026-05-15', '1042100', '2026-05'], ['march', null, '-1000', '2026-12']] }
    const found = (search: string) => viewOf(data, { search })
    expect([found('mar 2026'), found('März'), found('mai'), found('Dez 2026'), found('05.03.2026'), found('03/2026'), found('2026-05')]).toEqual([[0], [0], [1], [2], [0], [0], [1]])
    expect([found('42,100'), found('42.100,05'), found('42100.05'), found('1,042,100'), found('-1.000'), found('42,1000')]).toEqual([[0, 1], [0], [0], [1], [2], []])
    const from = (column: string, from: string) => viewOf(data, { where: [{ column, from }] })
    expect([from('Day', '15.5.2026'), from('Day', '5.3.2026'), from('Month', '5/2026'), from('Month', '05.2026')]).toEqual([[1], [0, 1], [1, 2], [1, 2]])
  })
  test('from and to, for numbers as people write them and for days', () => {
    expect(names({ where: [{ column: 'Amount', from: '9', to: '10,50' }] })).toEqual([0, 1])
    expect(names({ where: [{ column: 'Day', from: '2026-02' }] })).toEqual([1, 2, 3])
    // a month as an end takes all its days
    expect(names({ where: [{ column: 'Day', to: '2026-02' }] })).toEqual([0, 1, 2])
  })
  test('one of some values, and the empty one', () => {
    expect(names({ where: [{ column: 'Shop', is: ['Ulm', ''] }] })).toEqual([2, 4])
    expect(names({ where: [{ column: 'Gone', has: 'x' }] })).toEqual([0, 1, 2, 3, 4])
  })
  test('sorted by the value and not by its letters; a missing one is the last in both directions', () => {
    expect(names({ sort: { column: 'Amount' } })).toEqual([4, 1, 0, 3, 2])
    expect(names({ sort: { column: 'Amount', down: true } })).toEqual([3, 0, 1, 4, 2])
  })
  test('sums of what is filtered are exact', () => {
    expect(summaryOf(DATA, names({ search: 'köln' }))).toEqual([{ title: 'Amount', unit: 'EUR', count: 2, sum: '110.50', least: '10.50', most: '100' }])
    expect(summaryOf(DATA, [2])).toEqual([])
  })
  test('what a person types as a number', () => {
    expect(['1.200,50', '1200.5', '1,234', 'x', ''].map(typedAmount)).toEqual(['1200.50', '1200.5', '1234', null, null])
  })
  test('5,000 lines are filtered and sorted in less than a tenth of a second', () => {
    const many: SheetData = { ...DATA, rows: Array.from({ length: 5000 }, (_, at) => [`Shop ${at % 97}`, '2026-01-01', String((at * 7919) % 10007)]) }
    viewOf(many, { search: 'shop' })
    const begun = performance.now()
    expect(viewOf(many, { search: 'shop 1', where: [{ column: 'Amount', from: '100' }], sort: { column: 'Amount' } }).length).toBeGreaterThan(300)
    expect(performance.now() - begun).toBeLessThan(100)
  })
})

describe('a cell that a person has changed', () => {
  const [first] = keysOf(DATA)
  test('is shown, and what was read stays', () => {
    const changed: SheetData = { ...DATA, byHand: [{ row: first!, column: 'Amount', was: '10.50', is: '11' }, { row: '["gone",null]', column: 'Amount', was: '1', is: '2' }] }
    const { rows, byHand } = linesOf(changed)
    expect([rows[0], DATA.rows[0], [...byHand.keys()]]).toEqual([['Köln', '2026-01-31', '11'], ['Köln', '2026-01-31', '10.50'], ['0:2']])
    expect(viewOf(changed, { where: [{ column: 'Amount', from: '11', to: '11' }] })).toEqual([0])
  })
  test('two lines with the same names are told apart', () => {
    expect(keysOf({ columns: DATA.columns, rows: [['a', null, '1'], ['a', null, '2']] })).toEqual(['["a",null]', '["a",null]#2'])
  })
})

describe('two versions', () => {
  const table = (data: SheetData): SheetContent => ({ kind: 'table', data })
  test('lines that came, went and changed', () => {
    const after: SheetData = { ...DATA, columns: [...DATA.columns, { title: 'Note', kind: 'text' }], rows: [['Köln', '2026-01-31', '12', null], ...DATA.rows.slice(1, 4).map((row) => [...row, null]), ['Trier', null, '1', null]] }
    const found = differencesOf(table(DATA), table({ ...after, columns: after.columns.slice(0, 3), rows: after.rows.map((row) => row.slice(0, 3)) }))
    expect(found.table!.lines).toEqual([{ kind: 'changed', row: ['Köln', '2026-01-31', '12'], before: [null, null, { was: '10.50' }] }, { kind: 'new', row: ['Trier', null, '1'] }, { kind: 'gone', row: [null, null, '-1'] }])
    expect(differencesOf(table(DATA), table(after)).table!.newColumns).toEqual(['Note'])
  })
  test('only the look of a chart', () => {
    const chart = (colour: 'blue' | 'red'): SheetContent => ({ kind: 'chart', data: DATA, chart: { form: 'columns', colours: { Amount: colour } } })
    expect(differencesOf(chart('blue'), chart('red'))).toMatchObject({ look: ['colours'], table: { lines: [] } })
    expect(isSame(differencesOf(chart('red'), chart('red')))).toBe(true)
    expect(differencesOf(table(DATA), chart('red')).look).toEqual(['form'])
    // what counts is what is to be seen: a colour that is only written down now is the same one
    const plain: SheetContent = { kind: 'chart', data: DATA, chart: { form: 'columns' } }
    expect(differencesOf(plain, { ...plain, chart: { form: 'columns', colours: { Amount: 'green' } } }).look).toEqual([])
    expect(differencesOf(plain, chart('red')).look).toEqual(['colours'])
  })
  test('the lines of a text', () => {
    const text = (...lines: string[]): SheetContent => ({ kind: 'document', text: lines.join('\n') })
    const long = Array.from({ length: 20 }, (_, at) => `line ${at}`)
    const found = differencesOf(text(...long), text(...long.with(10, 'other'))) as Differences
    expect(found.text!.parts.map(({ kind }) => kind)).toEqual(['left_out', 'same', 'changed', 'same', 'left_out'])
    expect(differencesOf(text('a'), table(DATA)).isOther).toBe(true)
  })
})

test('what is stored is read again as it was, and nothing else', () => {
  const content: SheetContent = { kind: 'chart', data: DATA, chart: { form: 'columns' } }
  expect(SheetContentSchema.parse(JSON.parse(JSON.stringify(content)))).toEqual(content)
  expect(SheetContentSchema.safeParse({ kind: 'page', html: '', refused: [], script: 1 }).success).toBe(false)
})
