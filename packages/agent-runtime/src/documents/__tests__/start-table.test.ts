/** The sheets of a file for a person who wants a run for each of its lines (#2215; docs/agents/start-lists.md). */
import { describe, expect, test } from 'bun:test'
import { TYPES } from '@nexgile/agent-spec/file-kinds'
import { error, excelFile, formatted, formula } from '@nexgile/file-readers/testing/excel-file'
import { fixture } from '@nexgile/file-readers/testing/fixtures'
import { createDocumentReader, type StartTableOrder } from '../index.ts'

const reader = createDocumentReader()
const starts = (type: string, bytes: Uint8Array | string, order: Partial<StartTableOrder> = {}) => reader.starts(type, typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes, { most: 100, hasHead: true, ...order })
const sheetOf = async (bytes: Uint8Array | string, order?: Partial<StartTableOrder>) => {
  const read = await starts(typeof bytes === 'string' ? TYPES.csv : TYPES.xlsx, bytes, order)
  if (!read.ok) throw new Error(read.why)
  return read.sheets[0]!
}

describe('a table in a text', () => {
  test('has its headings, and each line its number in the file', async () => {
    expect(await starts(TYPES.csv, 'Order;Amount\nA-1;12,50\n\nA-2;"1.000,00"\n')).toEqual({ ok: true, sheets: [{ name: null, more: 0, columns: ['Order', 'Amount'], lines: [{ line: 2, cells: ['A-1', '12,50'] }, { line: 4, cells: ['A-2', '1.000,00'] }] }] })
  })
  test('can begin with its title, and a line can have fewer cells', async () => {
    expect(await sheetOf('Refunds of May\n\nOrder,Amount\nA-1\nA-2,5\nA-3,6\n')).toEqual({ name: null, more: 0, columns: ['Order', 'Amount'], lines: [{ line: 4, cells: ['A-1', ''] }, { line: 5, cells: ['A-2', '5'] }, { line: 6, cells: ['A-3', '6'] }] })
  })
  test('says of a line with more cells than headings that its cells can stand in the wrong columns', async () => {
    expect(await sheetOf('Order,Name,Town\nA-1,Miller, Jr.,Ulm\nA-2,Smith,Bonn,,\n')).toEqual({ name: null, more: 0, columns: ['Order', 'Name', 'Town', 'D'], lines: [{ line: 2, cells: ['A-1', 'Miller', ' Jr.', 'Ulm'], isTooLong: true }, { line: 3, cells: ['A-2', 'Smith', 'Bonn', ''] }] })
  })
  test('can have one column, whose first line is its heading', async () => {
    expect(await sheetOf('Order\nA-1\nA-2\n')).toMatchObject({ columns: ['Order'], lines: [{ line: 2, cells: ['A-1'] }, { line: 3, cells: ['A-2'] }] })
  })
  test('can have no headings: then its columns are called as in a spreadsheet', async () => {
    expect(await sheetOf('A-1;5\nA-2;6\n', { hasHead: false })).toMatchObject({ columns: ['A', 'B'], lines: [{ line: 1, cells: ['A-1', '5'] }, { line: 2, cells: ['A-2', '6'] }] })
  })
  test('can have two columns with one name, and one with none', async () => {
    expect((await sheetOf('Name,name,,Name\na,b,c,d\n')).columns).toEqual(['Name', 'name (2)', 'C', 'Name (3)'])
  })
  test('keeps what a cell holds, also lines within it, and takes away what protects it from a spreadsheet', async () => {
    expect((await sheetOf('Note,Phone\n"two\nlines",\'+49 30 1234\n')).lines).toEqual([{ line: 2, cells: ['two\nlines', '+49 30 1234'] }])
  })
  test('with more lines than are asked for says how many more there are', async () => {
    const { lines, more } = await sheetOf(`Order,Amount\n${Array.from({ length: 250 }, (_, n) => `A-${n},1`).join('\n')}`)
    expect([lines.length, more]).toEqual([100, 150])
  })
})

describe('a workbook', () => {
  test('has one table for each sheet that somebody sees and that holds something under its headings', async () => {
    const read = await starts(TYPES.xlsx, excelFile({ sheets: [{ name: 'May', rows: [['Order', 'Amount'], ['A-1', 5]] }, { name: 'Notes', rows: [] }, { name: 'Head alone', rows: [['Order', 'Amount']] }, { name: 'Secret', state: 'hidden', rows: [['a', 'b'], ['c', 'd']] }, { name: 'June', rows: [[], [null, 'Order', 'Amount'], [null, 'B-1', 7]] }] }))
    expect(read).toEqual({
      ok: true, sheets: [
        { name: 'May', more: 0, columns: ['Order', 'Amount'], lines: [{ line: 2, cells: ['A-1', '5'] }] },
        { name: 'June', more: 0, columns: ['Order', 'Amount'], lines: [{ line: 3, cells: ['B-1', '7'] }] },
      ],
    })
  })
  test('gives a number and a day as they are shown, and as they are', async () => {
    const book = excelFile({ formats: ['#,##0.00 "€"', 'dd.mm.yyyy', 'dd.mm.yyyy hh:mm', 'hh:mm', '00000'], sheets: [{ name: 'A', rows: [['Sum', 'Day', 'Moment', 'Time', 'Code'], [formatted(1234.5, 0), formatted(46387, 1), formatted(46387.604166666664, 2), formatted(0.5, 3), formatted(815, 4)]] }] })
    expect((await sheetOf(book)).lines[0]!.cells).toEqual([{ shown: '1,234.50 €', is: '1234.5' }, { shown: '2026-12-31', is: '2026-12-31' }, { shown: '2026-12-31 14:30', is: '2026-12-31T14:30:00' }, { shown: '12:00', is: '12:00:00' }, { shown: '00815', is: '815' }])
  })
  test('says of a formula what comes of it, and shows one that nobody has worked out, and an error', async () => {
    const book = excelFile({ sheets: [{ name: 'A', rows: [['Sum', 'Later', 'Wrong', 'Paid'], [formula('2+3', 5), formula('2+3'), error('#N/A'), true]] }] })
    expect((await sheetOf(book)).lines[0]!.cells).toEqual(['5', '=…', '#N/A', 'TRUE'])
  })
  test('says which lines nobody sees there, because of a filter for example', async () => {
    const { lines } = await sheetOf(excelFile({ sheets: [{ name: 'A', rows: [['Order', 'Amount'], ['A-1', 5], ['A-2', 6], ['A-3', 7]], hiddenRows: [3] }] }))
    expect(lines).toEqual([{ line: 2, cells: ['A-1', '5'] }, { line: 3, cells: ['A-2', '6'], isHidden: true }, { line: 4, cells: ['A-3', '7'] }])
  })
  test('gives the value of cells that somebody has joined to each of their lines', async () => {
    const { lines } = await sheetOf(excelFile({ sheets: [{ name: 'A', rows: [['Customer', 'Order'], ['K-1', 'A-1'], [null, 'A-2']], merged: ['A2:A3'] }] }))
    expect(lines.map(({ cells }) => cells)).toEqual([['K-1', 'A-1'], ['K-1', 'A-2']])
  })
})

test('a file that nobody can read says why', async () => {
  expect(await starts(TYPES.csv, '')).toEqual({ ok: false, why: 'no_table' })
  expect(await starts(TYPES.csv, 'Order,Amount\n')).toEqual({ ok: false, why: 'no_table' })
  expect(await starts(TYPES.xlsx, fixture('locked/pricing.xlsx'))).toEqual({ ok: false, why: 'password' })
  expect(await starts(TYPES.xlsx, 'PK no book')).toEqual({ ok: false, why: 'damaged' })
  expect(await starts(TYPES.csv, `${Array.from({ length: 201 }, (_, n) => `c${n}`).join(',')}\n1,2\n`)).toEqual({ ok: false, why: 'too_much' })
  expect(await starts(TYPES.csv, `a,b\n${`${'x'.repeat(50_000)},y\n`.repeat(41)}`)).toEqual({ ok: false, why: 'too_much' })
}, 30_000)
