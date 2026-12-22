/**
 * DRD-3: Excel files to Markdown (`convert/xlsx.ts`), on workbooks `excel-file.ts` makes: blank cells, headings, several
 * tables on a sheet, merged headings, empty sheets, the limits, and other ways to write the same file.
 * `ingest-worker.test.ts` and `extract-service.test.ts` convert the fixtures in the child process and the service.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { chunkMarkdown } from '../chunker.ts'
import { convertXlsx } from '../convert/xlsx.ts'
import { INGEST_WORKER_PATH } from '../extractor.ts'
import { error, EXCEL_FIXTURES, excelFile, formula, inline, type ExcelParts, type SheetParts, type Value } from './excel-file.ts'

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const NO_LIMIT = { maxChars: 2_000_000 }
/** The text of a workbook with one sheet, without the sheet's name. */
const textOf = (rows: Value[][], more: Partial<SheetParts> & Pick<ExcelParts, 'files'> = {}) => {
  const { files, ...sheet } = more
  return convertXlsx(excelFile({ sheets: [{ name: 'S', rows, ...sheet }], ...(files ? { files } : {}) }), NO_LIMIT).markdown.replace(/^## S\n\n/, '')
}
/** A Markdown table, written with one space around each cell. */
const table = (...rows: string[]) => [rows[0]!, `|${' --- |'.repeat(rows[0]!.split(/(?<!\\)\|/).length - 2)}`, ...rows.slice(1)].join('\n')

test('the fixtures are what excel-file.ts writes', () => {
  for (const [name, make] of Object.entries(EXCEL_FIXTURES)) expect([name, Buffer.from(make()).equals(readFileSync(join(import.meta.dir, 'fixtures', name)))]).toEqual([name, true])
})

describe('each value under its heading', () => {
  test('a blank cell stays blank, in the first row of data, in the last column and in a heading', () => {
    expect(textOf([['Country', 'Limit', 'Days', 'Rate'], ['France', null, 14, 0.1], ['Germany', 500, 30], ['Spain', 700, null, 0.2]])).toBe(
      table('| Row | Country | Limit | Days | Rate |', '| 2 | France |  | 14 | 0.1 |', '| 3 | Germany | 500 | 30 |  |', '| 4 | Spain | 700 |  | 0.2 |'),
    )
    expect(textOf([[null, 'Name', null, 'Owner'], ['1', 'a', null, 'b'], [null, 'c', 'late', null]])).toBe(
      table('| Row | (column A) | Name | (column C) | Owner |', '| 2 | 1 | a |  | b |', '| 3 |  | c | late |  |'),
    )
  })

  test('columns without any value are left out, far ones too; the row numbers are the sheet\'s', () => {
    const file = { 'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row r="1048575"><c r="A1048575" t="str"><v>Name</v></c><c r="XFD1048575" t="str"><v>Last</v></c></row><row r="1048576"><c r="B1048576"><v>1</v></c><c r="XFD1048576"><v>2</v></c></row></sheetData></worksheet>' }
    expect(textOf([], { files: file })).toBe(table('| Row | Name | (column B) | Last |', '| 1048576 |  | 1 | 2 |'))
  })

  test('lines above the heading are text, and no Markdown of their own; a sheet with one column has its letter as heading', () => {
    expect(textOf([['# Prices of 2026'], ['- without tax'], ['Plan', 'Price'], ['Team', 19]])).toBe(`\\# Prices of 2026\n\n\\- without tax\n\n${table('| Row | Plan | Price |', '| 4 | Team | 19 |')}`)
    expect(textOf([[null, 'one'], [null, 'two']])).toBe(table('| Row | B |', '| 1 | one |', '| 2 | two |'))
    expect(textOf([['A note alone']])).toBe('A note alone')
  })

  test('a pipe, line breaks, spaces and characters Excel writes as codes', () => {
    expect(textOf([['a | b', 'c'], ['first\nsecond\r\n\n third', '  two   spaces '], [' ', 'x_x000D_\ny']])).toBe(table('| Row | a \\| b | c |', '| 2 | first / second / third | two spaces |', '| 3 |  | x / y |'))
  })

  test('truth values, errors, and formulas with and without a stored result', () => {
    expect(textOf([['A', 'B', 'C', 'D', 'E'], [true, false, error('#N/A'), formula('SUM(A1:A2)', 7), formula('A1&"x"')]])).toBe(table('| Row | A | B | C | D | E |', '| 2 | TRUE | FALSE | #N/A | 7 | (formula without a result) |'))
    expect(textOf([['Sum', 'Of'], [{ attributes: 't="str"', inside: '<f>A1</f><v>two &amp; three</v>' }, 0]])).toContain('| 2 | two & three | 0 |')
  })

  test('right-to-left text', () => {
    expect(textOf([['البلد', 'الحد'], ['فرنسا', 14]])).toBe(table('| Row | البلد | الحد |', '| 2 | فرنسا | 14 |'))
  })
})

describe('several tables on a sheet', () => {
  test('cells after an empty row are a table of their own', () => {
    expect(textOf([['Plan', 'Seats'], ['Team', 50], [], ['Port', 'Opens', 'Note'], ['Oslo', '08:00', 'Closed']])).toBe(
      `${table('| Row | Plan | Seats |', '| 2 | Team | 50 |')}\n\n${table('| Row | Port | Opens | Note |', '| 5 | Oslo | 08:00 | Closed |')}`,
    )
  })

  test('rows after an empty one that go on with the table have its headings; years, other columns and other kinds of values begin a new one', () => {
    const head = ['Country', 'Limit', 'Days']
    expect(textOf([head, ['France', 100, 14], [], ['Spain', 700, 10], [], ['Total', 800]])).toBe(
      [table('| Row | Country | Limit | Days |', '| 2 | France | 100 | 14 |'), table('| Row | Country | Limit | Days |', '| 4 | Spain | 700 | 10 |'), table('| Row | Country | Limit | Days |', '| 6 | Total | 800 |  |')].join('\n\n'),
    )
    expect(textOf([head, ['France', 100, 14], [], ['Growth', 2025, 2026], ['France', 1, 2]])).toContain('| Row | Growth | 2025 | 2026 |')
    expect(textOf([head, ['France', 100, 14], [], ['Port', 5, 'Note'], ['Oslo', 6, 'x']])).toContain('| Row | Port | 5 | Note |')
    expect(textOf([head, ['France', 100, 14], [], ['Port', 5, 7, 9], ['Oslo', 6, 8, 1]])).toContain('| Row | Port | 5 | 7 | 9 |')
  })
})

describe('merged cells', () => {
  test('a heading over several columns stands over each, with the headings below it', () => {
    const rows = [['Country', '2025', null, '2026', null], [null, 'Q1', 'Q2', 'Q1', 'Q2'], ['France', 1, 2, 3, 4]]
    expect(textOf(rows, { merged: ['A1:A2', 'B1:C1', 'D1:E1'] })).toBe(table('| Row | Country | 2025 / Q1 | 2025 / Q2 | 2026 / Q1 | 2026 / Q2 |', '| 3 | France | 1 | 2 | 3 | 4 |'))
    // a year as a number is a heading too
    expect(textOf([['Country', 'Revenue', null], [null, 2025, 2026], ['France', 1, 2]], { merged: ['B1:C1'] })).toBe(table('| Row | Country | Revenue / 2025 | Revenue / 2026 |', '| 3 | France | 1 | 2 |'))
  })

  test('a row of values under a merged heading is no heading', () => {
    expect(textOf([['Name', 'Address', null], ['Ann', 'Main Street 1', 'Oslo']], { merged: ['B1:C1'] })).toBe(table('| Row | Name | Address | Address |', '| 2 | Ann | Main Street 1 | Oslo |'))
    expect(textOf([['Name', 'Sizes', null], [null, 10, 20]], { merged: ['B1:C1'] })).toBe(table('| Row | Name | Sizes | Sizes |', '| 2 |  | 10 | 20 |'))
  })

  test('elsewhere the value stands in the first cell only', () => {
    expect(textOf([['Region', 'Country'], ['North', 'Norway'], [null, 'Sweden']], { merged: ['A2:A3'] })).toBe(table('| Row | Region | Country |', '| 2 | North | Norway |', '| 3 |  | Sweden |'))
    expect(textOf([['Prices of 2026', null], ['Plan', 'Price'], ['Team', 19]], { merged: ['A1:B1'] })).toBe(`Prices of 2026\n\n${table('| Row | Plan | Price |', '| 3 | Team | 19 |')}`)
  })
})

describe('sheets', () => {
  test('an empty sheet is named and fails nothing; one with a style and no value is empty too; a name may hold a pipe', () => {
    const { markdown, notes } = convertXlsx(excelFile({ sheets: [{ name: 'Draft | old', rows: [] }, { name: 'Styled', rows: [[{ attributes: 's="0"', inside: '' }, ' ']] }, { name: 'Fees', rows: [['Port', 'Fee'], ['Oslo', 1]] }] }), NO_LIMIT)
    expect(markdown).toBe(`## Draft | old\n\nThis sheet is empty.\n\n## Styled\n\nThis sheet is empty.\n\n## Fees\n\n${table('| Row | Port | Fee |', '| 2 | Oslo | 1 |')}`)
    expect(notes).toEqual([])
  })

  test('a sheet that holds only a chart is left out', () => {
    const file = excelFile({ sheets: [{ name: 'Fees', rows: [['Port', 'Fee']] }, { name: 'Chart', rows: [] }] })
    const parts = unzipSync(file)
    parts['xl/_rels/workbook.xml.rels'] = strToU8(strFromU8(parts['xl/_rels/workbook.xml.rels']!).replace('/worksheet" Target="worksheets/sheet2.xml"', '/chartsheet" Target="chartsheets/sheet1.xml"'))
    expect(convertXlsx(zipSync(parts), NO_LIMIT).markdown).not.toContain('Chart')
  })
})

describe('other ways to write the same workbook', () => {
  const rows = [['Port', 'Fee'], ['Oslo', 1]]
  const expected = table('| Row | Port | Fee |', '| 2 | Oslo | 1 |')

  test('texts in the cells instead of a shared list, in runs, or with a reading aid that is not part of them', () => {
    expect(textOf([[inline('Port'), inline('Fee')], [inline('Oslo'), 1]], { files: { 'xl/sharedStrings.xml': null } })).toBe(expected)
    expect(textOf(rows, { files: { 'xl/sharedStrings.xml': '<sst><si><r><t>Po</t></r><r><rPr><b/></rPr><t>rt</t></r></si><si><t>Fee</t><rPh sb="0" eb="1"><t>aid</t></rPh></si><si><t>Oslo</t></si></sst>' } })).toBe(expected)
  })

  test('rows and cells without their addresses, and names with a prefix', () => {
    const plain = '<worksheet><sheetData><row><c t="inlineStr"><is><t>Port</t></is></c><c t="inlineStr"><is><t>Fee</t></is></c></row><row><c t="inlineStr"><is><t>Oslo</t></is></c><c><v>1</v></c></row></sheetData></worksheet>'
    expect(textOf([], { files: { 'xl/worksheets/sheet1.xml': plain } })).toBe(expected)
    expect(textOf([], { files: { 'xl/worksheets/sheet1.xml': plain.replaceAll(/<(\/?)/g, '<$1x:').replace('<x:worksheet>', '<x:worksheet xmlns:x="m">') } })).toBe(expected)
  })

  test('a workbook in UTF-16, not packed, or written as a stream with sizes of 64 bits', () => {
    const parts = unzipSync(excelFile({ sheets: [{ name: 'S', rows }] }))
    const utf16 = { ...parts, 'xl/sharedStrings.xml': new Uint8Array(Buffer.from(`\ufeff${strFromU8(parts['xl/sharedStrings.xml']!)}`, 'utf16le')) }
    expect(convertXlsx(zipSync(utf16), NO_LIMIT).markdown).toBe(`## S\n\n${expected}`)
    expect(convertXlsx(zipSync(parts, { level: 0 }), NO_LIMIT).markdown).toBe(`## S\n\n${expected}`)
    // ZIP64 sizes in the directory's extra field, as writers do that do not know a size in advance
    expect(convertXlsx(withWideSizes(zipSync(parts), 'xl/worksheets/sheet1.xml'), NO_LIMIT).markdown).toBe(`## S\n\n${expected}`)
  })

  test('a long row that arrives in many pieces, and characters cut between two pieces', () => {
    const wide = Array.from({ length: 16_000 }, (_, i) => inline(`${i} é 漢 ${Math.sin(i)}`))
    const line = textOf([wide, wide]).split('\n').at(-1)!
    expect(line.split(' | ')).toHaveLength(16_001)
    expect(line).toContain(`| 15999 é 漢 ${Math.sin(15_999)} |`)
    expect(line).not.toContain('\ufffd')
  })
})

describe('the limits', () => {
  const rows = (count: number): Value[][] => [['Name', 'Number'], ...Array.from({ length: count }, (_, i) => [`n${i}`, i])]
  const sheets: SheetParts[] = [{ name: 'One', rows: rows(9) }, { name: 'Two', rows: rows(3) }, { name: 'None', rows: [] }]

  test('above the number of cells the text ends with the row where reading stopped, and the note names each sheet that is not whole', () => {
    const file = excelFile({ sheets })
    expect(convertXlsx(file, { ...NO_LIMIT, maxCells: 28 }).notes).toEqual([])
    const { markdown, notes } = convertXlsx(file, { ...NO_LIMIT, maxCells: 13 })
    expect(markdown).toContain('| 6 | n4 | 4 |')
    expect(markdown).not.toContain('n5')
    expect(markdown).toEndWith('Reading stopped at row 7 of the sheet "One": the workbook holds more than can be read. Nothing was read of these sheets: "Two".')
    expect(markdown).toContain('## None\n\nThis sheet is empty.')
    expect(notes).toEqual([{ code: 'cells_left_out', count: 2, places: ['Sheet "One" from row 7 (8 cells)', 'Sheet "Two" from row 1 (8 cells)'] }])
  })

  test('a text longer than the file may have is cut the same way', () => {
    const file = excelFile({ sheets: [{ name: 'Long', rows: [['Name', 'Text'], ...Array.from({ length: 100 }, (_, i) => [`n${i}`, 'x'.repeat(200)])] }, { name: 'Next', rows: rows(1) }] })
    const { markdown, notes } = convertXlsx(file, { maxChars: 15_000 })
    expect(markdown.length).toBeLessThanOrEqual(15_000)
    expect(markdown.length).toBeGreaterThan(9_000)
    const last = markdown.split('\n').findLast((line) => line.startsWith('| '))!.split(' ')[1]!
    expect(notes).toEqual([{ code: 'cells_left_out', count: 2, places: [`Sheet "Long" from row ${Number(last) + 1} (${(101 - Number(last)) * 2} cells)`, 'Sheet "Next" from row 1 (4 cells)'] }])
  })

  test('100,000 filled cells are read whole in time; a million rows are cut, not failed', () => {
    const many = (count: number) => {
      const cells = Array.from({ length: 10 }, (_, c) => `<c r="${String.fromCharCode(65 + c)}ROW"><v>${c}</v></c>`).join('')
      return excelFile({ sheets: [{ name: 'S', rows: [] }], files: { 'xl/worksheets/sheet1.xml': `<worksheet><sheetData>${Array.from({ length: count }, (_, r) => `<row r="${r + 1}">${cells.replaceAll('ROW', String(r + 1))}</row>`).join('')}</sheetData></worksheet>` } })
    }
    const whole = convertXlsx(many(10_000), NO_LIMIT)
    expect(whole.notes).toEqual([])
    expect(whole.markdown).toContain('| 10000 | 0 | 1 |')
    const started = performance.now()
    expect(convertXlsx(many(200_000), NO_LIMIT).notes).toEqual([{ code: 'cells_left_out', count: 1, places: ['Sheet "S" from row 10001 (1900000 cells)'] }])
    expect(performance.now() - started).toBeLessThan(60_000)
  }, 90_000)
})

test('in search a long table keeps its headings in every piece, and no row is cut', () => {
  const chunks = chunkMarkdown(textOf([['Country', 'Limit'], ...Array.from({ length: 300 }, (_, i) => [`Country ${i}`, i])]))
  expect(chunks.length).toBeGreaterThan(3)
  for (const chunk of chunks) expect(chunk.text).toContain('| Row | Country | Limit |')
})

test('files that are no workbook, or damaged', () => {
  const file = excelFile({ sheets: [{ name: 'S', rows: [['a', 'b']] }] })
  const without = (path: string) => zipSync(Object.fromEntries(Object.entries(unzipSync(file)).filter(([name]) => name !== path)))
  expect(() => convertXlsx(strToU8('no zip at all'), NO_LIMIT)).toThrow()
  expect(() => convertXlsx(file.slice(0, file.length - 200), NO_LIMIT)).toThrow()
  expect(() => convertXlsx(without('xl/workbook.xml'), NO_LIMIT)).toThrow('the file holds no workbook')
  expect(() => convertXlsx(excelFile({ sheets: [] }), NO_LIMIT)).toThrow('the workbook has no sheets')
  // a workbook that names a sheet it does not hold: the sheet cannot be read, so the file cannot
  expect(() => convertXlsx(without('xl/worksheets/sheet1.xml'), NO_LIMIT)).toThrow('a sheet is missing')
  // without styles or a list of strings the numbers are still there
  expect(convertXlsx(without('xl/styles.xml'), NO_LIMIT).markdown).toContain('| Row | a | b |')
})

test('the converter process no longer loads the xlsx package', () => {
  const script = `const { convertFile } = await import(${JSON.stringify(INGEST_WORKER_PATH)}); const { markdown } = await convertFile(await Bun.file(process.argv[1]).bytes(), ${JSON.stringify(XLSX)}, '/nowhere'); console.log(JSON.stringify([markdown.length > 0, Object.keys(require.cache).filter((path) => /node_modules.(xlsx|markitdown-js)/.test(path))]))`
  const run = (code: string) => Bun.spawnSync([process.execPath, '-e', code, join(import.meta.dir, 'fixtures/excel-blanks.xlsx')], { stderr: 'pipe' })
  expect(run(script).stdout.toString().trim()).toBe('[true,[]]')
  // the check itself sees the package when it is loaded
  expect(run(script.replace('console.log', "await import('markitdown-js'); console.log")).stdout.toString()).toContain('node_modules/xlsx')
})

/** Moves a part's packed and unpacked size in the zip's directory into a ZIP64 extra field. */
function withWideSizes(zip: Uint8Array, path: string): Uint8Array {
  const buffer = Buffer.from(zip)
  const name = Buffer.from(path)
  const at = buffer.lastIndexOf(name) - 46
  expect(buffer.readUInt32LE(at)).toBe(0x02014b50)
  const extra = Buffer.alloc(20)
  extra.writeUInt16LE(1, 0)
  extra.writeUInt16LE(16, 2)
  extra.writeBigUInt64LE(BigInt(buffer.readUInt32LE(at + 24)), 4)
  extra.writeBigUInt64LE(BigInt(buffer.readUInt32LE(at + 20)), 12)
  buffer.writeUInt32LE(0xffffffff, at + 20)
  buffer.writeUInt32LE(0xffffffff, at + 24)
  buffer.writeUInt16LE(20, at + 30)
  const end = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  buffer.writeUInt32LE(buffer.readUInt32LE(end + 12) + 20, end + 12)
  const after = at + 46 + name.length
  return new Uint8Array(Buffer.concat([buffer.subarray(0, after), extra, buffer.subarray(after)]))
}
