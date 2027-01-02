/** The rows of a table in a file (FIL-3): the kinds of files that have one, what is said about one that has none, and the texts of a test. */
import { describe, expect, test } from 'bun:test'
import { type Readable, TYPES } from '@nexgile/agent-spec/file-kinds'
import type { RowsRead } from '@nexgile/agent-spec/data-step'
import { writeRows } from '@nexgile/agent-spec/file-templates'
import type { FileTable } from '@nexgile/agent-spec/schema'
import { OFFICE_COMMAND } from '@nexgile/file-readers/file-types'
import { excelFile, formula, inline } from '@nexgile/file-readers/testing/excel-file'
import { fixture } from '@nexgile/file-readers/testing/fixtures'
import { createDocumentReader } from '../reader.ts'
import { isTable, sheetOfText } from '../whole/table.ts'

const reader = createDocumentReader()
const rowsOf = (type: string, bytes: Uint8Array, table: FileTable) => reader.rows(type, bytes, { table, timeZone: 'Europe/Berlin' })
const COLUMNS = { part: { heading: 'Part' }, pieces: { heading: 'Pieces', type: 'whole' } } as const
const order = excelFile({ sheets: [{ name: 'Order', rows: [['Order 7'], ['Pieces', 'Part'], [4, 'P-10'], [6, '=1+1']] }, { name: 'Kept', state: 'hidden', rows: [['Part', 'Pieces'], ['P-1', 1]] }, { name: 'Prices', rows: [['Part', 'Pieces'], ['P-2', 2]] }] })
const text = (words: string) => new TextEncoder().encode(words)

describe('the rows of a file', () => {
  test('only those with a value, from every kind of file and also from one that is asked for its parts', async () => {
    const table = { columns: COLUMNS }
    const only = { part: ['=1+1', 'ü'.repeat(3_000)] }
    const wanted: RowsRead = { ok: true, rows: [{ part: '=1+1', pieces: 6 }] }
    const rows = (type: string, bytes: Uint8Array | Readable) => reader.rows(type, bytes, { table, timeZone: 'UTC', only })
    expect(await rows(TYPES.xlsx, order)).toEqual(wanted)
    expect(await rows(TYPES.xlsx, { size: order.length, read: async (from, to) => order.subarray(from, to) })).toEqual(wanted)
    expect(await rows(TYPES.csv, new TextEncoder().encode('Part;Pieces\nP-1;1\n=1+1;6\n'))).toEqual(wanted)
  })
  test('of a workbook: the first sheet, one by its number among those that are shown, and one by its name, also a hidden one', async () => {
    const read = (sheet?: string | number) => rowsOf(TYPES.xlsx, order, { columns: COLUMNS, ...(sheet !== undefined && { sheet }) })
    expect(await Promise.all([read(), read(2), read('prices '), read('Kept')])).toEqual([
      // a text that looks like a formula stays a text
      { ok: true, rows: [{ part: 'P-10', pieces: 4 }, { part: '=1+1', pieces: 6 }] },
      { ok: true, rows: [{ part: 'P-2', pieces: 2 }] }, { ok: true, rows: [{ part: 'P-2', pieces: 2 }] }, { ok: true, rows: [{ part: 'P-1', pieces: 1 }] },
    ])
    expect(await read(3)).toEqual({ ok: false, code: 'wrong_value', message: 'The file has no sheet number 3. It shows 2 sheets.' })
    expect(await read('Ada Example')).toEqual({ ok: false, code: 'wrong_value', message: 'The file has no sheet "Ada Example". It shows 2 sheets.' })
  }, 30_000)

  test('of a table that is written as text, in the signs of its program', async () => {
    const latin = Uint8Array.from('Stück;Größe\r\n7;groß\r\n', (letter) => letter.charCodeAt(0))
    const table: FileTable = { columns: { size: { heading: 'Größe' }, pieces: { heading: 'Stück', type: 'whole' } } }
    expect(await rowsOf(TYPES.csv, latin, table)).toEqual({ ok: true, rows: [{ size: 'groß', pieces: 7 }] })
    expect(await rowsOf(TYPES.text, text('Part\tPieces\nP-1\t3\n'), { columns: COLUMNS })).toEqual({ ok: true, rows: [{ part: 'P-1', pieces: 3 }] })
    expect(await rowsOf(TYPES.csv, latin, { ...table, sheet: 2 })).toMatchObject({ ok: false, message: 'The file has no sheet number 2. It shows 1 sheet.' })
  }, 30_000)

  test('that the Runtime wrote into a file are the same when somebody gives the file back', async () => {
    const texts = ['+49 30 1234', '- by hand', '=1+1', '@home', '004711', '1,250', '1.250', "'t Hof", "'-5 °C' is cold", 'two\nlines', 'a;b,c "d"', '50 %', '3-4', 'Zoë 🎉', 'true', '-', '1e5']
    const rows = texts.map((note, index) => ({ note, pieces: index * 1_000 - 2, price: index % 2 ? '-1.125' : '1234.5' }))
    const fields = (['note', 'pieces', 'price'] as const).map((field) => ({ field, heading: field === 'note' ? '- Note' : field, type: { kind: field === 'note' ? 'text' as const : field === 'pieces' ? 'whole' as const : 'decimal' as const } }))
    const columns: FileTable['columns'] = { note: { heading: '- Note' }, pieces: { type: 'whole' }, price: { type: 'decimal' } }
    for (const kind of ['csv', 'xlsx'] as const) for (const language of ['en', 'de', 'de-CH', 'fr']) {
      const file = writeRows(kind, { name: 'Notes', rows, fields }, { language, timeZone: 'Europe/Berlin' })
      if (!file.ok) throw new Error(file.message)
      expect({ kind, language, read: await rowsOf(TYPES[kind], file.bytes, { columns, language: language as 'de' }) }).toEqual({ kind, language, read: { ok: true, rows } })
    }
  }, 30_000)

  test('say with a sentence why there are none, and never with a word of the file', async () => {
    for (const [type, name] of [[TYPES.xlsx, 'locked/pricing.xlsx'], [TYPES.xls, 'locked/pricing.xls']] as const) {
      expect(await rowsOf(type, fixture(name), { columns: COLUMNS })).toMatchObject({ ok: false, code: 'wrong_value', message: expect.stringContaining('password') })
    }
    expect(await rowsOf(TYPES.xlsx, order.slice(0, order.length / 2), { columns: COLUMNS })).toMatchObject({ ok: false, message: expect.stringContaining('damaged') })
    const wrong = excelFile({ sheets: [{ name: 'A', rows: [['Part', 'Pieces'], ['Ada Example', inline('Ada Example')], ['b', formula('A1*2')]] }] })
    const said = await rowsOf(TYPES.xlsx, wrong, { columns: COLUMNS })
    expect(said).toMatchObject({ ok: false, message: expect.stringContaining('In row 2 the cell of "Pieces" (B2) is not a whole number.') })
    expect(JSON.stringify(said)).not.toContain('Ada')
  }, 30_000)

  test('of a workbook that is protected against changes are read: everybody who opens it sees them', async () => {
    expect(await rowsOf(TYPES.xlsx, fixture('locked/protected-against-changes.xlsx'), { columns: { first: { column: 'A' } } })).toMatchObject({ ok: true })
  }, 30_000)

  test.skipIf(Bun.which(OFFICE_COMMAND) === null)('of the files of other and older programs are the same', async () => {
    const table: FileTable = { columns: { first: { column: 'A' } } }
    const [xls, ods] = await Promise.all([rowsOf(TYPES.xls, fixture('old-office/rates.xls'), table), rowsOf(TYPES.ods, fixture('old-office/rates.ods'), table)])
    expect(xls).toMatchObject({ ok: true })
    expect(ods).toEqual(xls)
  }, 60_000)
})

test('files with tables are workbooks and texts, and no others', () => {
  expect([TYPES.xlsx, TYPES.xls, TYPES.ods, TYPES.csv, TYPES.text].filter((type) => !isTable(type))).toEqual([])
  expect([TYPES.pdf, TYPES.docx, TYPES.zip, TYPES.pptx, 'image/png', null].filter(isTable)).toEqual([])
})

test('a test writes the sheets of a workbook below lines with their names', () => {
  const both = '## Order\nPart;Pieces\nP-1;3\n\n##  Prices \r\nPart;Price\nP-1;0.05\n'
  expect([sheetOfText(both), sheetOfText(both, 1), sheetOfText(both, 2), sheetOfText(both, 'PRICES'), sheetOfText(both, 3), sheetOfText(both, 'Other')])
    .toEqual(['Part;Pieces\nP-1;3\n\n', 'Part;Pieces\nP-1;3\n\n', 'Part;Price\nP-1;0.05\n', 'Part;Price\nP-1;0.05\n', null, null])
  // without such a line it is one sheet, whatever its name
  expect([sheetOfText('Part\nP-1'), sheetOfText('Part\nP-1', 'Order'), sheetOfText('Part\nP-1', 2)]).toEqual(['Part\nP-1', 'Part\nP-1', null])
  // what stands above the first name is a sheet too, and a line with more signs is a line of the table
  expect([sheetOfText('Part\nP-1\n## Prices\nPrice', 1), sheetOfText('## A\n### b\n#c', 1), sheetOfText('## A\n## B', 'a'), sheetOfText('## A', 1)]).toEqual(['Part\nP-1\n', '### b\n#c', '', ''])
})
