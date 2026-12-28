/** Files without a template: a text as a document, and rows as a table. */
import { describe, expect, test } from 'bun:test'
import { sheetName } from '../blank.ts'
import { writeRows, writeText, type Written } from '../index.ts'
import type { Json } from '../../schema/values.ts'
import { cellsOf, date, expectWhole, GERMAN, linesOf, money, partsOf, text, whole, WRITING, yes } from './office.ts'

const bytesOf = (written: Written): Uint8Array => {
  if (!written.ok) throw new Error(written.message)
  return written.bytes
}
const FIELDS = [{ field: 'part', heading: 'Part', type: text }, { field: 'pieces', heading: 'Pieces', type: whole }, { field: 'price', heading: 'Price; net', type: money }, { field: 'day', heading: 'Day', type: date }, { field: 'late', heading: 'Late', type: yes }]
const ROWS: Json = [{ part: 'P-1', pieces: 3, price: '1234.50', day: '2026-12-28', late: true }, { part: '=1+1', price: '-2.00', late: false }]

describe('a text', () => {
  test('is a document of Word with its headings', () => {
    const bytes = bytesOf(writeText('docx', '# Report\n\n{{not a place}} and {{#lines}}', WRITING))
    expectWhole(bytes)
    expect(linesOf(bytes)).toEqual(['Report', '{{not a place}} and {{#lines}}'])
    expect(partsOf(bytes)['word/document.xml']).toContain('w:val="Heading1"')
  })

  test('stands on the letter head of the company, where its place is', () => {
    const look = bytesOf(writeText('docx', 'Acme\n\nEND', WRITING))
    // the letter head has no place for a text
    expect(writeText('docx', 'x', WRITING, look)).toMatchObject({ ok: true })
  })

  test('is a file of text too', () => {
    const read = (kind: 'md' | 'txt') => new TextDecoder().decode(bytesOf(writeText(kind, '# A\n\n- **b**', WRITING)))
    expect([read('md'), read('txt')]).toEqual(['# A\n\n- **b**\n', 'A\n\n• b\n'])
    expect(new TextDecoder().decode(bytesOf(writeText('md', 'x\n', WRITING)))).toBe('x\n')
  })
})

describe('rows', () => {
  const rows = { name: 'Lines', rows: ROWS, fields: FIELDS }
  test('are a sheet whose headings stay in view and can filter', () => {
    const bytes = bytesOf(writeRows('xlsx', rows, WRITING))
    expectWhole(bytes)
    expect(cellsOf(bytes)).toEqual({ A1: '"Part"', B1: '"Pieces"', C1: '"Price; net"', D1: '"Day"', E1: '"Late"', A2: '"P-1"', B2: '3', C2: '1234.50', D2: '46384', E2: 'yes/no 1', A3: '"=1+1"', C3: '-2.00', E3: 'yes/no 0' })
    const parts = partsOf(bytes)
    expect(parts['xl/worksheets/sheet1.xml']).toContain('<autoFilter ref="A1:E3"/>')
    expect(parts['xl/worksheets/sheet1.xml']).toContain('state="frozen"')
    expect(parts['xl/workbook.xml']).toContain("'Lines'!$A$1:$E$3</definedName>")
  })

  test('that are none leave the headings and one empty row', () => {
    const bytes = bytesOf(writeRows('xlsx', { ...rows, rows: [] }, WRITING))
    expect(Object.keys(cellsOf(bytes))).toEqual(['A1', 'B1', 'C1', 'D1', 'E1'])
  })

  test('are a CSV that Excel opens in the language, and no text in it is calculated', () => {
    const read = (writing = WRITING) => new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytesOf(writeRows('csv', rows, writing)))
    expect(read()).toBe("\uFEFFPart,Pieces,Price; net,Day,Late\r\nP-1,3,1234.50,2026-12-28,yes\r\n'=1+1,,-2.00,,no\r\n")
    expect(read(GERMAN)).toBe('\uFEFFPart;Pieces;"Price; net";Day;Late\r\nP-1;3;1.234,50;28.12.2026;ja\r\n\'=1+1;;-2,00;;nein\r\n')
    const hostile = ['=1', '+1', '-1', '@x', '\t=1', '\r=1', 'a"b', 'a,b', 'a\nb', '-1.5']
    const written = new TextDecoder().decode(bytesOf(writeRows('csv', { name: 'x', rows: hostile.map((part) => ({ part })), fields: FIELDS.slice(0, 1) }, WRITING)))
    expect(written).toBe(`Part\r\n'=1\r\n'+1\r\n-1\r\n'@x\r\n'\t=1\r\n"'\r=1"\r\n"a""b"\r\n"a,b"\r\n"a\nb"\r\n-1.5\r\n`)
  })

  test('give the same bytes for the same data', () => {
    expect(bytesOf(writeRows('xlsx', rows, GERMAN))).toEqual(bytesOf(writeRows('xlsx', rows, GERMAN)))
  })
})

test('the name of a sheet is one that Excel takes', () => {
  expect(['Differences: May/June [2027]', "'quoted'", '  ', 'x'.repeat(40), 'a\u0000b'].map(sheetName)).toEqual(['Differences May June 2027', 'quoted', 'Sheet1', 'x'.repeat(31), 'a b'])
})
