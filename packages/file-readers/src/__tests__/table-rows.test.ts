import { describe, expect, test } from 'bun:test'
import { eachRowOfText, eachRowOfWorkbook, NoSuchSheet, type SheetRow } from '../table-rows.ts'
import { error, type ExcelParts, excelFile, formatted, formula, inline, type SheetParts, type Value } from '../testing/excel-file.ts'

const rowsOf = (file: ExcelParts, sheet: string | number = 1) => {
  const rows: SheetRow[] = []
  eachRowOfWorkbook(excelFile(file), sheet, (row) => rows.push(row))
  return rows
}
const plain = (rows: SheetRow[]) => rows.map(({ number, cells }) => [number, Object.fromEntries([...cells].map(([column, cell]) => [column, cell.kind === 'text' ? cell.text : cell.kind === 'number' ? cell.shown : cell]))])
const one = (value: Value, more: Partial<ExcelParts> = {}, parts: Partial<SheetParts> = {}) => rowsOf({ ...more, sheets: [{ name: 'S', rows: [[value]], ...parts }] })[0]?.cells.get(0)
const csv = (text: string | Uint8Array) => {
  const rows: SheetRow[] = []
  eachRowOfText(typeof text === 'string' ? new TextEncoder().encode(text) : text, (row) => rows.push(row))
  return rows.map(({ number, cells, width }) => [number, width, ...[...cells].map(([column, cell]) => `${column}:${(cell as { text: string }).text}`)])
}

describe('a cell', () => {
  test('of a number has what it shows and what it holds', () => {
    expect(one(471)).toEqual({ kind: 'number', shown: '471', exact: '471' })
    expect(one(formatted(471, 0), { formats: ['00000'] })).toEqual({ kind: 'number', shown: '00471', exact: '471' })
    expect(one(formatted(0.0512, 0), { formats: ['0%'] })).toEqual({ kind: 'number', shown: '5%', exact: '0.0512' })
    expect(one(formatted(1234.5, 0), { formats: ['#,##0'] })).toEqual({ kind: 'number', shown: '1,235', exact: '1234.5' })
    // 15 digits, as Excel has them: no trace of how a computer keeps 0.3
    expect(one(0.1 + 0.2)).toEqual({ kind: 'number', shown: '0.3', exact: '0.3' })
    // other spreadsheets keep a 16th digit of a whole number: that of a card loses nothing. Of more digits nobody has the last ones
    expect(one(4012345678901234)).toEqual({ kind: 'number', shown: '4012345678901234', exact: '4012345678901234' })
    expect(one(formatted(-4012345678901234, 0), { formats: ['0.00'] })).toEqual({ kind: 'number', shown: '-4012345678901234.00', exact: '-4012345678901234' })
    expect(one(40123456789012345)).toMatchObject({ exact: '40123456789012300' })
    expect(one(-1.5e-7)).toEqual({ kind: 'number', shown: '-0.00000015', exact: '-0.00000015' })
    // hidden by its format, and there all the same
    expect(one(formatted(12, 0), { formats: [';;;'] })).toEqual({ kind: 'number', shown: '12', exact: '12' })
  })
  test('that a library wrote for a formula is none', () => {
    expect(one(formula('A1*2', 0), { calculates: 'library' })).toEqual({ kind: 'not_calculated' })
    expect(one(formula('A1*2', 7), { calculates: 'library' })).toMatchObject({ kind: 'number', exact: '7' })
    expect(one(0, { calculates: 'library' })).toMatchObject({ kind: 'number', exact: '0' })
    expect(one(formula('A1*2', 0), { calculates: 'excel' })).toMatchObject({ kind: 'number', exact: '0' })
  })
  test('of a day has the day, whatever its format shows of it, counted from 1900 or from 1904', () => {
    const at = (value: number, format: string, since1904 = false) => one(formatted(value, 0), { formats: [format], since1904 })
    expect(at(46_391, 'dd.mm.yyyy')).toEqual({ kind: 'number', shown: '2027-01-04', exact: '46391', day: '2027-01-04', time: '00:00:00' })
    expect(at(46_391, 'mmm yy')).toMatchObject({ shown: '2027-01', day: '2027-01-04' })
    expect(at(46_391.604166666664, 'dd.mm.yyyy hh:mm')).toMatchObject({ shown: '2027-01-04 14:30', day: '2027-01-04', time: '14:30:00' })
    // the last second of a day does not become the next one
    expect(at(46_391.99999, 'dd.mm.yyyy')).toMatchObject({ day: '2027-01-04', time: '23:59:59' })
    expect(at(46_391 - 1462, 'dd.mm.yyyy', true)).toMatchObject({ day: '2027-01-04' })
    // before 1904, and on both sides of the 29 February 1900 that never was
    expect(at(1_000, 'dd.mm.yyyy')).toMatchObject({ day: '1902-09-26' })
    expect(at(59, 'dd.mm.yyyy')).toMatchObject({ day: '1900-02-28' })
    expect(at(60, 'dd.mm.yyyy')).toMatchObject({ day: '1900-02-29' })
    expect(at(61, 'dd.mm.yyyy')).toMatchObject({ day: '1900-03-01' })
    expect(at(0, 'dd.mm.yyyy', true)).toMatchObject({ day: '1904-01-01' })
    expect(one({ attributes: 't="d"', inside: '<v>2027-01-04T14:30:00</v>' })).toMatchObject({ day: '2027-01-04', time: '14:30:00' })
  })
  test('of a time alone, or of a length of time, is on no day', () => {
    for (const since1904 of [false, true]) {
      expect(one(formatted(0.604166666666667, 0), { formats: ['h:mm'], since1904 })).toMatchObject({ shown: '14:30', day: null, time: '14:30:00' })
      expect(one(formatted(1.5, 0), { formats: ['[h]:mm'], since1904 })).toMatchObject({ shown: '36:00', day: null })
    }
  })
  test('of a text is whole and has its lines, also one that looks like a number or a formula', () => {
    expect(one('00471')).toEqual({ kind: 'text', text: '00471' })
    expect(one(inline('=SUM(A1)'))).toEqual({ kind: 'text', text: '=SUM(A1)' })
    expect(one('first_x000D_\nsecond')).toEqual({ kind: 'text', text: 'first\nsecond' })
    expect((one('x'.repeat(32_767)) as { text: string }).text).toHaveLength(32_767)
  })
  test('of a formula has its result, and says it when the file has none', () => {
    expect(one(formula('1+1', 2))).toEqual({ kind: 'number', shown: '2', exact: '2' })
    expect(one(formula('1+1'))).toEqual({ kind: 'not_calculated' })
    // a result that is an empty text is one
    expect(one({ attributes: 't="str"', inside: '<f>""</f><v></v>' })).toBeUndefined()
    expect(one({ attributes: 't="str"', inside: '<f>A2</f><v>Kiel</v>' })).toEqual({ kind: 'text', text: 'Kiel' })
    expect(one(error('#DIV/0!'))).toEqual({ kind: 'error', name: '#DIV/0!' })
    expect(one(error('Ada Example'))).toEqual({ kind: 'error', name: '#ERROR' })
    expect([one(true), one(false)]).toEqual([{ kind: 'boolean', is: true }, { kind: 'boolean', is: false }])
  })
})

describe('a sheet', () => {
  const sheets: SheetParts[] = [{ name: 'Secret', state: 'hidden', rows: [['hidden']] }, { name: 'Order', rows: [['first']] }, { name: 'Prices ', rows: [['second']] }]
  test('is found by its name or by its place among those that Excel shows', () => {
    expect(plain(rowsOf({ sheets }))).toEqual([[1, { 0: 'first' }]])
    expect(plain(rowsOf({ sheets }, 2))).toEqual([[1, { 0: 'second' }]])
    expect(plain(rowsOf({ sheets }, 'order'))).toEqual([[1, { 0: 'first' }]])
    expect(plain(rowsOf({ sheets }, 'Prices'))).toEqual([[1, { 0: 'second' }]])
    // whoever names it wants it
    expect(plain(rowsOf({ sheets }, 'Secret'))).toEqual([[1, { 0: 'hidden' }]])
    for (const none of [3, 'Costs']) expect(() => rowsOf({ sheets }, none)).toThrow(NoSuchSheet)
  })
  test('keeps the numbers of its rows, and hidden rows are there', () => {
    expect(plain(rowsOf({ sheets: [{ name: 'S', rows: [['a'], [], [null, 'b'], ['c']], hiddenRows: [3], hiddenColumns: [[2, 2]] }] }))).toEqual([[1, { 0: 'a' }], [3, { 1: 'b' }], [4, { 0: 'c' }]])
  })
  test('cells that were made one count for each of their rows, and only in their first column', () => {
    const rows: Value[][] = [['Plant', 'Part'], ['Kiel', 'A'], [null, 'B'], [null, 'C'], [null, 'D'], ['Ulm', null, 'x']]
    expect(plain(rowsOf({ sheets: [{ name: 'S', rows, merged: ['A2:A4', 'A6:B6'] }] }))).toEqual([[1, { 0: 'Plant', 1: 'Part' }], [2, { 0: 'Kiel', 1: 'A' }], [3, { 0: 'Kiel', 1: 'B' }], [4, { 0: 'Kiel', 1: 'C' }], [5, { 1: 'D' }], [6, { 0: 'Ulm', 2: 'x' }]])
  })
  test('a damaged file is an error, and no empty table', () => {
    expect(() => eachRowOfWorkbook(new TextEncoder().encode('PK no workbook'), 1, () => {})).toThrow()
    expect(() => rowsOf({ sheets: [{ name: 'S', rows: [['a']] }], files: { 'xl/worksheets/sheet1.xml': null } })).toThrow()
  })
})

describe('a table that is written as text', () => {
  test('is read with the sign that stands between its cells', () => {
    expect(csv('part;price\nP-10;1.234,50\n\nP-20;3,00\n')).toEqual([[1, 2, '0:part', '1:price'], [2, 2, '0:P-10', '1:1.234,50'], [4, 2, '0:P-20', '1:3,00']])
    expect(csv('part\tprice\r\nP-10\t5\r\n')).toEqual([[1, 2, '0:part', '1:price'], [2, 2, '0:P-10', '1:5']])
    expect(csv('sep=|\npart|price\nP-10|5')).toEqual([[1, 2, '0:part', '1:price'], [2, 2, '0:P-10', '1:5']])
  })
  test('quotes hold signs, lines and quotes', () => {
    expect(csv('part,remark\nP-10,"first, second\nand ""third"""\nP-20,x')).toEqual([[1, 2, '0:part', '1:remark'], [2, 2, '0:P-10', '1:first, second\nand "third"'], [3, 2, '0:P-20', '1:x']])
  })
  test('empty cells at the end do not count, and one column needs no sign', () => {
    expect(csv('part,price,,\nP-10,5,,\nP-20,,,\n')).toEqual([[1, 2, '0:part', '1:price'], [2, 2, '0:P-10', '1:5'], [3, 1, '0:P-20']])
    expect(csv('part\nP-10\n"P ""20"""\n')).toEqual([[1, 1, '0:part'], [2, 1, '0:P-10'], [3, 1, '0:P "20"']])
  })
  test('a sign before a cell that a spreadsheet would change is no part of it, and every other one is', () => {
    const back = (cells: string[]) => csv(`a;b\n${cells.map((cell) => `"${cell}";x`).join('\n')}`).slice(1).map((row) => String(row[2]).slice(2))
    for (const text of ['+49 30 1234', '- by hand', '-12.50', '=SUM(A1:A9)', "=IF(A1='x',1,2)", '@home', ' +1', '＝1', '004711', '12345678901234567', '3-4', '1/2', '5.10', '10:30', '50 %', '€ 12', '(5)', '2E7', 'MAR-1', '\tx']) expect(back([`'${text}`])).toEqual([text])
    const own = ["'t Hof", "'s-Hertogenbosch", "'90s", "'-5 °C' is cold", "'=' means equal", "'12' and more", "'Mac 12", "''=1", '+49 30', "-10 o'clock", 'x', "it's"]
    expect(back(own)).toEqual(own)
    // also in the head of the table, where somebody called a column so
    expect(csv("\"'-1 day\";b\nx;y")[0]).toEqual([1, 2, '0:-1 day', '1:b'])
  })
  test('of an old program is read in its own characters, and bytes that are no text are an error', () => {
    expect(csv(new Uint8Array([...'Stra'].map((c) => c.charCodeAt(0)).concat(0xdf, 0x65, 0x3b, 0x4f, 0x72, 0x74, 0x0a, 0x4d, 0xfc, 0x68, 0x6c, 0x65, 0x3b, 0x42)))).toEqual([[1, 2, '0:Straße', '1:Ort'], [2, 2, '0:Mühle', '1:B']])
    expect(csv(new Uint8Array([0xff, 0xfe, ...Buffer.from('a;b\n1;2', 'utf16le')]))).toEqual([[1, 2, '0:a', '1:b'], [2, 2, '0:1', '1:2']])
  })
})
