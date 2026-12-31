/** All tables of a file whose columns nobody has described (DAT-6): what is found, what is said about the rest, and that nothing is taken in part. */
import { describe, expect, test } from 'bun:test'
import { TYPES } from '@nexgile/agent-spec/file-kinds'
import { excelFile, formula } from '@nexgile/file-readers/testing/excel-file'
import { fixture } from '@nexgile/file-readers/testing/fixtures'
import { createDocumentReader } from '../reader.ts'
import type { SheetRead, TablesOfFile } from '../whole/tables.ts'

const reader = createDocumentReader()
const text = (words: string) => new TextEncoder().encode(words)
const tablesOf = (type: string, bytes: Uint8Array, more: { isMadeUp?: true; json?: string } = {}): Promise<TablesOfFile> => reader.tables(type, bytes, { timeZone: 'Europe/Berlin', ...more })
const sheetsOf = async (...of: Parameters<typeof tablesOf>): Promise<SheetRead[]> => {
  const read = await tablesOf(...of)
  if (!read.ok) throw new Error(read.why)
  return read.sheets
}
const kindsOf = (sheet: SheetRead): unknown => (sheet.ok ? sheet.columns.map(({ name, type }) => `${name}: ${type}`) : sheet.why)

describe('the tables of a file', () => {
  test('a text with semicolons, decimal commas, days in two forms, an empty heading and two columns with one name', async () => {
    const [table] = await sheetsOf(TYPES.csv, text('Datum;Betrag;;Betrag;Kunde\r\n14.03.2026;1.234,50;a;7;Müller\r\n2026-03-15;-3,20;b;;Weiß\r\n'))
    expect(kindsOf(table!)).toEqual(['datum: date', 'betrag: decimal', 'column_c: text', 'betrag_2: whole', 'kunde: text'])
    expect(table).toMatchObject({ ok: true, sheet: null, count: 2, unique: ['datum', 'betrag', 'column_c', 'kunde'], csv: 'datum,betrag,column_c,betrag_2,kunde\n2026-03-14,1234.50,a,7,Müller\n2026-03-15,-3.20,b,,Weiß\n' })
  }, 30_000)

  test('a workbook with 12 sheets, joined cells and formulas: each sheet that is shown is a table of its own', async () => {
    const months = Array.from({ length: 11 }, (_, at) => ({ name: `Month ${at + 1}`, rows: [['Region', 'Sales'], ['North', at * 100], ['South', at + 0.5]] }))
    const read = await tablesOf(TYPES.xlsx, excelFile({ sheets: [...months, { name: 'Total', rows: [['Region', 'Sales'], ['North', formula('SUM(1,2)', 3)]] }, { name: 'Hidden', state: 'hidden', rows: [['a', 'b'], [1, 2]] }] }))
    const joined = await sheetsOf(TYPES.xlsx, excelFile({ sheets: [{ name: 'A', rows: [['Region', '2026', null], [null, 'Q1', 'Q2'], ['North', 1, 2]], merged: ['B1:C1'] }] }))
    expect(joined.map(kindsOf)).toEqual([['region: text', 'c_2026_q1: whole', 'c_2026_q2: whole']])
    expect(read).toMatchObject({ ok: true, more: 0 })
    const { sheets } = read as Extract<TablesOfFile, { ok: true }>
    expect(sheets.map(({ sheet }) => sheet)).toEqual([...months.map(({ name }) => name), 'Total'])
    expect(sheets.map(kindsOf)).toEqual(Array.from({ length: 12 }, (_, at) => (at === 11 ? ['region: text', 'sales: whole'] : ['region: text', 'sales: decimal'])))
    expect(sheets[11]).toMatchObject({ csv: 'region,sales\nNorth,3\n' })
  }, 30_000)

  test('a formula without a result, a broken line far below and a text without an end name their line, and nothing of the table is there', async () => {
    const open = await sheetsOf(TYPES.xlsx, excelFile({ sheets: [{ name: 'A', rows: [['Part', 'Pieces'], ['P-1', formula('A1*2')]] }, { name: 'B', rows: [['Part', 'Pieces'], ['P-1', 4]] }] }))
    // the other sheet is as good as alone
    expect(open.map(({ ok }) => ok)).toEqual([false, true])
    expect(kindsOf(open[0]!)).toBe('The formula in line 2, column B has no result in the file. Open it in Excel, save it, and add it again. Nothing of the file was taken.')
    const lines = Array.from({ length: 90_000 }, (_, at) => (at === 88_019 ? '7,Smith, John,3' : `${at},Name ${at},3`))
    const broken = await sheetsOf(TYPES.csv, text(`id,name,pieces\n${lines.join('\n')}\n`))
    expect(broken).toEqual([{ ok: false, sheet: null, why: 'Line 88,021 has 4 values, and there are 3 columns. Mostly a value has the sign in it that stands between the columns, and no quotation marks around it. Nothing of the file was taken.' }])
  }, 30_000)

  test('what cannot be opened says why, and never with a word of the file', async () => {
    const good = excelFile({ sheets: [{ name: 'Ada Example', rows: [['Part', 'Pieces'], ['Ada Example', 1]] }] })
    for (const [type, bytes, why] of [[TYPES.xlsx, good.slice(0, good.length / 2), 'damaged'], [TYPES.xlsx, fixture('locked/pricing.xlsx'), 'password'], [TYPES.xlsx, text('no workbook'), 'damaged']] as const) {
      const read = await tablesOf(type, bytes)
      expect([read.ok, 'why' in read && read.why.includes(why)]).toEqual([false, true])
      expect(JSON.stringify(read)).not.toContain('Ada')
    }
  }, 30_000)

  test('a letter is no table, and a list with tabs in a text file is one', async () => {
    expect(await tablesOf(TYPES.text, text('Dear Ada,\n\nthe lamp was broken.\n'))).toEqual({ ok: true, sheets: [], more: 0 })
    expect((await sheetsOf(TYPES.text, text('Part\tPieces\nP-1\t3\n'))).map(kindsOf)).toEqual([['part: text', 'pieces: whole']])
    expect((await sheetsOf(TYPES.csv, text('Part\nP-1\nP-2\n'))).map(kindsOf)).toEqual([['part: text']])
  }, 30_000)

  test('of a made-up file for a try, each line with "##" begins a sheet', async () => {
    const sheets = await sheetsOf(TYPES.csv, text('## Prices\nPart,Price\nP-1,"3.50"\n## Stock\nPart,Pieces\nP-1,4\n'), { isMadeUp: true })
    expect(sheets.map((sheet) => [sheet.sheet, kindsOf(sheet)])).toEqual([['Prices', ['part: text', 'price: decimal']], ['Stock', ['part: text', 'pieces: whole']]])
  }, 30_000)

  test('of JSON each list is a table, and says to which rows of another one its own belong', async () => {
    const orders = [{ no: 'R-1', customer: { name: 'Müller' }, total: 12.5, lines: [{ sku: 'a', pieces: 2 }, { sku: 'b', pieces: 1 }] }, { no: 'R-2', total: 8, lines: [{ sku: 'a', pieces: 5 }] }]
    const whole = await sheetsOf(TYPES.text, text(JSON.stringify(orders)), { json: 'returns.json' })
    expect(whole.map((sheet) => [sheet.sheet, kindsOf(sheet), sheet.ok && sheet.within, sheet.ok && sheet.csv])).toEqual([
      [null, ['no: text', 'customer_name: text', 'total: decimal'], undefined, 'no,customer_name,total\nR-1,Müller,12.5\nR-2,,8\n'],
      ['lines', ['no: text', 'sku: text', 'pieces: whole'], { sheet: 1, column: 'no', of: 'no' }, 'no,sku,pieces\nR-1,a,2\nR-1,b,1\nR-2,a,5\n'],
    ])
    const lines = orders.map((order) => JSON.stringify(order)).join('\n')
    // whatever its bytes were taken for, and also when its name says nothing
    expect(await sheetsOf(TYPES.csv, text(lines), { json: 'returns.jsonl' })).toEqual(whole)
    expect(await sheetsOf(TYPES.text, text(lines))).toEqual(whole)
    // what a person has made up for a try is read in the same way
    expect(await sheetsOf(TYPES.text, text(lines), { json: 'returns.jsonl', isMadeUp: true })).toEqual(whole)
  }, 30_000)

  test('of JSON with a broken line there is nothing, and a letter that begins like it stays one', async () => {
    expect(await tablesOf(TYPES.text, text('{"a":1}\n{"a":}\n'), { json: 'a.json' })).toEqual({ ok: false, why: 'Line 2 is no complete JSON: character 6 of it does not fit. Nothing of the file was taken.' })
    expect(await tablesOf(TYPES.text, text('[Note] The lamp was broken.\n'))).toEqual({ ok: true, sheets: [], more: 0 })
    expect(await tablesOf(TYPES.text, text('{}'), { json: 'a.json' })).toMatchObject({ ok: false, why: 'There is no table in it: it needs a list of objects, or one object on each line.' })
  }, 30_000)

  test('100,000 orders with their lines as JSON are read in a few seconds', async () => {
    const bytes = text(JSON.stringify(Array.from({ length: 100_000 }, (_, at) => ({ no: `R-${at}`, customer: { name: `Customer ${at % 977}` }, total: at / 4, lines: [{ sku: `S-${at % 40}`, pieces: at % 7 }] }))))
    const started = performance.now()
    const sheets = await sheetsOf(TYPES.text, bytes, { json: 'orders.json' })
    expect(sheets.map((sheet) => sheet.ok && [sheet.count, sheet.within])).toEqual([[100_000, undefined], [100_000, { sheet: 1, column: 'no', of: 'no' }]])
    expect(performance.now() - started).toBeLessThan(20_000)
  }, 60_000)

  test('a formula in a text is a text, and stays one', async () => {
    const [table] = await sheetsOf(TYPES.csv, text(`name,note\nA,"=cmd|' /C calc'!A0"\nB,+1+1\n`))
    expect(table).toMatchObject({ ok: true, csv: `name,note\nA,=cmd|' /C calc'!A0\nB,+1+1\n` })
  }, 30_000)

  test('200,000 rows are read in a few seconds', async () => {
    const rows = Array.from({ length: 200_000 }, (_, at) => `${at},Customer ${at % 977},2026-0${(at % 9) + 1}-1${at % 10},${at % 1000}.${String(at % 100).padStart(2, '0')}`)
    const started = performance.now()
    const [table] = await sheetsOf(TYPES.csv, text(`id,customer,day,amount\n${rows.join('\n')}\n`))
    expect(table).toMatchObject({ ok: true, count: 200_000, unique: ['id'] })
    expect(performance.now() - started).toBeLessThan(20_000)
  }, 60_000)
})
