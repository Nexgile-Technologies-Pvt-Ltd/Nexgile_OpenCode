/** Files without a template: a text as a document, and rows as a table. */
import { describe, expect, test } from 'bun:test'
import { sheetName, wordFile } from '../blank.ts'
import { lookProblems, writeRows, writeText, type Written } from '../index.ts'
import { blankPowerPoint } from '../slides.ts'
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

  const word = (body: string) => wordFile(body).bytes()
  const line = (words: string) => `<w:p><w:r><w:t>${words}</w:t></w:r></w:p>`
  const LETTER_HEAD = word(`${line('Acme Pumps, Pump Street 1')}${line('{{free text}}')}${line('Acme Pumps, all rights reserved')}`)

  test('stands on the letter head of the company, where its place is', () => {
    expect(lookProblems('docx', LETTER_HEAD)).toEqual([])
    const bytes = bytesOf(writeText('docx', '# Report\n\n{{x}}', WRITING, { look: LETTER_HEAD }))
    expectWhole(bytes)
    expect(linesOf(bytes)).toEqual(['Acme Pumps, Pump Street 1', 'Report', '{{x}}', 'Acme Pumps, all rights reserved'])
  })

  test('cannot stand on a file without one place for it, so nothing of it is lost', () => {
    const says = (body: string) => lookProblems('docx', word(body))
    expect(says(line('Acme'))).toEqual(['A letter head has one place, {{free text}}, alone in a line where the text begins, and no other one. This file has none.'])
    for (const body of [line('{{free other}}'), line('{{text}}'), `${line('{{free text}}')}${line('{{day}}')}`, `${line('{{free text}}')}${line('{{free text}}')}`]) expect(says(body)).toEqual([expect.stringContaining('This file has others.')])
    expect(says(line('Dear {{free text}}'))).toEqual([expect.stringMatching(/^“.+”: ./)])
    for (const kind of ['docx', 'pptx'] as const) expect(lookProblems(kind, new TextEncoder().encode('no such file'))).toHaveLength(1)
    // Word for PowerPoint, and the other way round
    expect([lookProblems('pptx', LETTER_HEAD), lookProblems('docx', blankPowerPoint().bytes())]).toEqual([[expect.stringContaining('no presentation')], [expect.any(String)]])
  })

  test('stands on the slides of the company, whose own ones only show what they look like', () => {
    const look = bytesOf(writeText('pptx', '# How our slides look\n\nAn example', WRITING))
    expect(lookProblems('pptx', look)).toEqual([])
    const bytes = bytesOf(writeText('pptx', '# Report', WRITING, { look }))
    expectWhole(bytes)
    expect(Object.keys(partsOf(bytes)).filter((name) => /slides\/slide\d/.test(name))).toEqual(['ppt/slides/slide1.xml'])
    expect(partsOf(bytes)['ppt/slides/slide1.xml']).toContain('Report')
    expect(JSON.stringify(partsOf(bytes))).not.toContain('How our slides look')
    const outside = blankPowerPoint()
    outside.write('ppt/_rels/presentation.xml.rels', outside.text('ppt/_rels/presentation.xml.rels').replace('</Relationships>', '<Relationship Id="rId99" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="https://pictures.example.test/a.png" TargetMode="External"/></Relationships>'))
    expect(lookProblems('pptx', outside.bytes())).toEqual([expect.stringContaining('loads something from another place')])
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
