/**
 * Another program opens the files: LibreOffice, where it is installed. What it reads out of them is what was put in. Word, Excel and PowerPoint are
 * stricter, so `expectWhole` looks at the order of their elements in every other test, and the schemas of the standard were asked by hand.
 */
import { expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { excelFile, textCell, wordFile } from '../blank.ts'
import { writeRows, writeText, type Written } from '../index.ts'
import type { Json } from '../../schema/values.ts'
import { date, fields, fill, GERMAN, list, money, text, whole } from './office.ts'

const isInstalled = spawnSync('soffice', ['--version'], { timeout: 60_000 }).status === 0

test.skipIf(!isInstalled)('LibreOffice opens each kind of file, and reads in it what was put in', () => {
  const folder = mkdtempSync(join(tmpdir(), 'written-files-'))
  try {
    const TYPE = fields({ number: text, lines: list(fields({ part: text, pieces: whole, price: money })), none: list(text), letter: text, day: date })
    const data: Json = { number: '=1+1 {{x}} <w:p>', lines: [{ part: 'P-1', pieces: 3, price: '10.50' }, { part: 'مضخة', pieces: 5, price: '2.00' }], none: [], letter: '# Head\n\n1. one\n2. two\n\n| a |\n|-|\n| 部品 |', day: '2026-12-28' }
    const line = (words: string) => `<w:p><w:r><w:t>${words}</w:t></w:r></w:p>`
    const row = (...cells: string[]) => `<w:tr>${cells.map((words) => `<w:tc><w:tcPr/>${line(words)}</w:tc>`).join('')}</w:tr>`
    const word = wordFile(`${line('Claim {{number}} of {{day}}')}<w:tbl><w:tblPr/><w:tblGrid/>${row('{{#lines}}{{part}}', '{{price}}{{/lines}}')}</w:tbl>${line('{{free letter}}')}<w:tbl><w:tblPr/><w:tblGrid/>${row('{{#none}}{{.}}', '{{/none}}')}</w:tbl>${line('End')}`)
    const excel = excelFile([{ name: 'Sheet', rows: `<row r="1">${textCell('A1', '{{number}}')}</row><row r="2">${textCell('A2', '{{#lines}}{{part}}')}${textCell('B2', '{{pieces}}')}${textCell('C2', '{{price}}{{/lines}}')}<c r="D2"><f>B2*C2</f></c></row><row r="3"><c r="B3"><f>SUM(B2)</f></c><c r="D3"><f>SUM(D2:D2)</f></c></row>` }])
    const bytesOf = (written: Written): Uint8Array => (written.ok ? written.bytes : new Uint8Array())
    const files: Record<string, Uint8Array> = {
      'letter.docx': fill('docx', word, data, TYPE, GERMAN), 'sums.xlsx': fill('xlsx', excel, data, TYPE, GERMAN), 'text.docx': bytesOf(writeText('docx', data.letter as string, GERMAN)), 'slides.pptx': bytesOf(writeText('pptx', data.letter as string, GERMAN)),
      'rows.xlsx': bytesOf(writeRows('xlsx', { name: 'Rows', rows: data.lines!, fields: [{ field: 'part', heading: 'Part', type: text }, { field: 'price', heading: 'Price', type: money }] }, GERMAN)),
    }
    for (const [name, bytes] of Object.entries(files)) writeFileSync(join(folder, name), bytes)
    const convert = (to: string, ...names: string[]) => {
      const { status } = spawnSync('soffice', ['--headless', `-env:UserInstallation=file://${folder}/profile`, '--convert-to', to, '--outdir', folder, ...names.map((name) => join(folder, name))], { timeout: 120_000 })
      expect(status).toBe(0)
    }
    const read = (name: string) => readFileSync(join(folder, name), 'utf8').replace(/^\uFEFF/, '').trim().split(/\r?\n/).map((one) => one.trim())
    convert('txt:Text (encoded):UTF8', 'letter.docx', 'text.docx')
    expect(read('letter.txt')).toEqual(['Claim =1+1 {{x}} <w:p> of 28.12.2026', 'P-1', '10,50', 'مضخة', '2,00', 'Head', '1. one', '2. two', 'a', '部品', '', 'End'])
    expect(read('text.txt')).toEqual(['Head', '1. one', '2. two', 'a', '部品'])
    convert('csv:Text - txt - csv (StarCalc):59,34,76', 'sums.xlsx', 'rows.xlsx')
    expect(read('sums.csv')).toEqual(['=1+1 {{x}} <w:p>;;;', 'P-1;3;10.5;31.5', 'مضخة;5;2;10', ';8;;41.5'])
    expect(read('rows.csv')).toEqual(['Part;Price', 'P-1;10.50', 'مضخة;2.00'])
    convert('pdf', 'slides.pptx', 'letter.docx')
    for (const name of ['slides.pdf', 'letter.pdf']) expect(readFileSync(join(folder, name)).subarray(0, 5).toString()).toBe('%PDF-')
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}, 300_000)
