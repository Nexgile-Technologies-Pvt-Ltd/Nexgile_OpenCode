/** What a page proposes for a table in an example file: the row with the headings, and the kind of each column. What it proposes has to work. */
import { describe, expect, test } from 'bun:test'
import { rowsOfFile, type FileCell, type FileRow } from '../../data-step/index.ts'
import { proposeTable, tableAsWritten, type EachRow, type ProposedTable } from '../index.ts'

const number = (shown: string, exact = shown): FileCell => ({ kind: 'number', shown, exact })
const day = (text: string, time = '00:00:00'): FileCell => ({ kind: 'number', shown: text, exact: '46000', day: text, time })
type Made = string | FileCell | null
const sheet = (...rows: Made[][]): EachRow => (take) => rows.forEach((cells, index) => take({ number: index + 1, cells: new Map(cells.flatMap((cell, column): [number, FileCell][] => (cell === null || cell === '' ? [] : [[column, typeof cell === 'string' ? { kind: 'text', text: cell } : cell]]))) } satisfies FileRow))
const csv = (text: string): EachRow => sheet(...text.split('\n').map((line) => line.split(';')))
const kinds = ({ columns }: ProposedTable) => Object.fromEntries(columns.map(({ field, type, optional }) => [field, `${type}${optional ? '?' : ''}`]))
/** The rows that a run gives with the proposal as it is. */
const run = (each: EachRow, proposed: ProposedTable) => rowsOfFile(tableAsWritten(proposed), 'Europe/Berlin', each)

describe('the headings', () => {
  test('stand below a title and an address, and a run finds them without a number', () => {
    const each = sheet(['Order 7'], ['Delivery', 'Dock 4'], [], ['Part number', 'Pieces', 'Needed by'], ['P-1', number('3'), day('2027-03-31')], ['P-2', number('5'), null])
    const proposed = proposeTable(each, { isText: false })
    expect(proposed).toEqual({
      head: 4, saysHead: false, rows: 2, columns: [
        { field: 'partNumber', heading: 'Part number', column: 'A', type: 'text', optional: false }, { field: 'pieces', heading: 'Pieces', column: 'B', type: 'whole', optional: false },
        { field: 'neededBy', heading: 'Needed by', column: 'C', type: 'date', optional: true },
      ],
    })
    expect(run(each, proposed)).toEqual({ ok: true, rows: [{ partNumber: 'P-1', pieces: 3, neededBy: '2027-03-31' }, { partNumber: 'P-2', pieces: 5 }] })
  })

  test('of two rows are those that name most columns, and a column without one is named by its letter', () => {
    const each = sheet(['', 'Agreed', 'Agreed'], ['', 'Price, net', 'Price, gross'], ['00471', number('0.05'), number('0.06')])
    const proposed = proposeTable(each, { isText: false })
    expect([proposed.head, proposed.columns.map(({ field, heading, column }) => [field, heading, column])]).toEqual([2, [['columnA', null, 'A'], ['priceNet', 'Price, net', 'B'], ['priceGross', 'Price, gross', 'C']]])
    expect(run(each, proposed)).toMatchObject({ ok: true, rows: [{ columnA: '00471', priceNet: '0.05' }] })
  })

  test('that are there twice are no names, so the letters are taken and the row is said', () => {
    const each = sheet(['Amount', 'amount'], [number('1'), number('2')])
    const proposed = proposeTable(each, { isText: false })
    expect(proposed).toMatchObject({ head: 1, saysHead: true, columns: [{ field: 'amount', heading: null, column: 'A' }, { field: 'amount2', heading: null, column: 'B' }] })
    expect(run(each, proposed)).toEqual({ ok: true, rows: [{ amount: 1, amount2: 2 }] })
  })

  test('are not made up: a table of numbers with a title above it has none', () => {
    const each = sheet(['Report'], [number('1'), number('2'), number('3')], [number('4'), number('5'), number('6')])
    expect(proposeTable(each, { isText: false })).toMatchObject({ head: null, saysHead: false, columns: [{ column: 'A' }, { column: 'B' }, { column: 'C' }] })
  })

  test('are the first of two rows that name as many, and names of any length that a field can have', () => {
    const each = sheet(['Part', 'Pieces'], ['P-one', 'three'], ['x'.repeat(255), 'y'.repeat(256)])
    expect(proposeTable(each, { isText: false })).toMatchObject({ head: 1, rows: 2 })
    expect(proposeTable(each, { isText: false, header: 3 }).columns.map(({ heading }) => heading?.length ?? null)).toEqual([255])
  })

  test('are written with the sheet that somebody chose', () => {
    const proposed = proposeTable(sheet(['Part'], ['P-1']), { isText: false })
    expect([tableAsWritten(proposed, 'Prices'), tableAsWritten(proposed)]).toEqual([{ sheet: 'Prices', columns: { part: { heading: 'Part' } } }, { columns: { part: { heading: 'Part' } } }])
  })

  test('stand where the person says', () => {
    const each = sheet(['Part', 'Pieces', 'Colour'], ['a', 'b', ''], ['P-1', number('3'), 'red'])
    expect(proposeTable(each, { isText: false, header: 2 })).toMatchObject({ head: 2, rows: 1, columns: [{ heading: 'a' }, { heading: 'b' }, { heading: null, column: 'C' }] })
    expect(proposeTable(each, { isText: false, header: 9 })).toMatchObject({ head: null })
  })

  test('of an empty sheet are none', () => {
    expect(proposeTable(sheet(), { isText: false })).toEqual({ head: null, saysHead: false, columns: [], rows: 0 })
    expect(proposeTable(sheet(['Part', 'Pieces']), { isText: false })).toMatchObject({ head: 1, rows: 0, columns: [{ type: 'text' }, { type: 'text' }] })
  })
})

describe('the kind of a column', () => {
  test('in a workbook is what its cells hold', () => {
    const [yes, wrong]: FileCell[] = [{ kind: 'boolean', is: true }, { kind: 'error', name: '#N/A' }]
    const each = sheet(
      ['Name', 'Key', 'Amount', 'Seen', 'Sent', 'Mixed', 'Typed', 'Broken', 'Hours'],
      ['Ada', number('00471', '471'), number('€ 1,200.50', '1200.5'), day('2027-01-04', '14:30:00'), yes!, number('1'), '12', wrong!, { kind: 'number', shown: '14:30', exact: '0.6', day: null, time: '14:30:00' }],
      ['Bo', number('00472', '472'), number('€ 3.00', '3'), day('2027-01-05'), yes!, 'some', '13', number('7'), null],
    )
    expect(kinds(proposeTable(each, { isText: false }))).toEqual({ name: 'text', key: 'text', amount: 'decimal', seen: 'time', sent: 'boolean', mixed: 'text', typed: 'text', broken: 'whole?', hours: 'text?' })
  })

  test('in a text is what the text says, and the numbers say their language', () => {
    const german = csv('Part;Pieces;Price;Day;Sent\n00471;1.200;12,50;2027-01-04;true\n00472;3;1.000,00;2027-01-05;false')
    const proposed = proposeTable(german, { isText: true })
    expect([proposed.language, kinds(proposed)]).toEqual(['de', { part: 'text', pieces: 'decimal', price: 'decimal', day: 'date', sent: 'boolean' }])
    expect(run(german, proposed)).toMatchObject({ ok: true, rows: [{ part: '00471', pieces: '1200', price: '12.50', sent: true }, { price: '1000.00' }] })
    const plain = csv('Part;Pieces;Price\nP-1;12;0.05\nP-2;3;12.50')
    expect(proposeTable(plain, { isText: true })).toEqual(expect.not.objectContaining({ language: expect.anything() }))
    expect(kinds(proposeTable(plain, { isText: true }))).toEqual({ part: 'text', pieces: 'whole', price: 'decimal' })
  })

  test('is a text when a day has other words behind it, or when there is no such day', () => {
    expect(kinds(proposeTable(csv('A;B;C\n2027-01-04 about noon;2027-02-30 10:00;2027-01-04 10:00'), { isText: true }))).toEqual({ a: 'text', b: 'text', c: 'time' })
  })

  test('is a decimal number for one with more digits than a whole number can keep', () => {
    expect(kinds(proposeTable(sheet(['A', 'B'], [number('9007199254740993'), number('9007199254740991')]), { isText: false }))).toEqual({ a: 'decimal', b: 'whole' })
  })

  test('is a text for a column that the language of the others cannot read', () => {
    const each = csv('Part;Price;Rate\nP-1;1.000,00;0.055\nP-2;12,50;0.07')
    const proposed = proposeTable(each, { isText: true })
    expect([proposed.language, kinds(proposed)]).toEqual(['de', { part: 'text', price: 'decimal', rate: 'text' }])
    expect(run(each, proposed)).toMatchObject({ ok: true })
  })
})

test('what is proposed works for the rows of any table: nothing is refused, and no row is lost', () => {
  const values: (() => Made)[] = [() => 'word', () => '007', () => '1.234,50', () => '12.5', () => '12', () => '2027-01-04', () => '2027-02-30', () => '2027-01-04 10:00', () => 'TRUE', () => '', () => null, () => number('5'), () => number('€ 5.10', '5.1'), () => day('2027-01-04'), () => day('2027-01-04', '01:00:00'), () => ({ kind: 'boolean', is: false })]
  let seed = 7
  const next = (most: number) => (seed = (seed * 48_271) % 2_147_483_647) % most
  for (let round = 0; round < 400; round++) {
    const isText = round % 2 === 0
    const usable = values.filter((make) => { const made = make(); return !isText || made === null || typeof made === 'string' })
    const columns = Array.from({ length: 2 + next(5) }, () => [usable[next(usable.length)]!, usable[next(usable.length)]!])
    const rows = Array.from({ length: 1 + next(6) }, () => columns.map((pair) => pair[next(2)]!()))
    const each = sheet(['a title'], columns.map((_, index) => `Heading ${String.fromCharCode(97 + index)}`), ...rows)
    const proposed = proposeTable(each, { isText })
    const got = run(each, proposed)
    expect({ round, rows: got.ok ? got.rows.length : got.message }).toEqual({ round, rows: rows.filter((row) => row.some((cell) => cell !== null && cell !== '')).length })
  }
})
