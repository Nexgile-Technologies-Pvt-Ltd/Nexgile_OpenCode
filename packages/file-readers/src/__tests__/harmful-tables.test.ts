/**
 * Workbooks made to harm whoever reads them. Each is small, and before the limits each filled several gigabytes of memory or kept its reader
 * busy for minutes: the one of 1 KB that names row 999,999,999,999 ended a server within six seconds.
 */
import { describe, expect, test } from 'bun:test'
import { readPart, xmlSize } from '../office-package.ts'
import { tableAsText } from '../table-as-text.ts'
import { MOST_PLACES, readTableSheets, sheetTable, TableFileFault } from '../table-file.ts'
import { eachRowOfWorkbook } from '../table-rows.ts'
import { harmfulWorkbook as workbook, TITLES, words } from '../testing/harmful-zip.ts'

const MB = 1024 * 1024
const sheetsOf = (file: Uint8Array) => readTableSheets(file, { cells: 1_000_000, csvRows: 100_000, partBytes: 64 * MB })
const textOf = (file: Uint8Array) => tableAsText(file, { columns: [['case', 'result']], rows: 50_000, partBytes: 64 * MB })
/** Why the file is refused, by each of the two readers. */
const faults = (file: Uint8Array) =>
  [sheetsOf, textOf].map((read) => {
    try {
      read(file)
      return 'read'
    } catch (err) {
      return err instanceof TableFileFault ? err.fault : String(err)
    }
  })

describe('a workbook that is made to fill the memory', () => {
  test('is read as any other when nothing is wrong with it', () => {
    const file = workbook({ before: `${TITLES}<row r="2">${words('TC-1', 'pass')}</row>` })
    expect(faults(file)).toEqual(['read', 'read'])
    expect(textOf(file)).toBe('sep=\t\ncase\tresult\nTC-1\tpass\n')
  })

  test('a row behind the last one that a sheet has', () => {
    for (const row of ['1048577', '999999999999', '1e300']) expect(faults(workbook({ before: `${TITLES}<row r="${row}">${words('TC-1')}</row>` }))).toEqual(['unreadable', 'unreadable'])
    expect(faults(workbook({ before: `${TITLES}<row r="1048576">${words('TC-1', 'pass')}</row>` }))).toEqual(['read', 'read'])
  })

  test('a part that unpacks to more than the file says', () => {
    const lies = [
      workbook({ before: TITLES, piece: ' ', times: 1_000 * MB, says: 1_000 }),
      workbook({ before: `${TITLES}<row r="2"><c><v>`, piece: '1', times: 1_000 * MB, after: '</v></c></row>', says: 1_000 }),
      workbook({ before: TITLES }, { others: [{ name: 'xl/styles.xml', piece: '<a/>', times: 250 * MB, says: 10 }] }),
      workbook({ before: `<row><c t="s"><v>0</v></c><c t="s"><v>1</v></c></row>` }, { strings: { before: '<si><t>', piece: 'x', times: 1_000 * MB, after: '</t></si>', says: 1_000 } }),
    ]
    for (const file of lies) expect(faults(file)).toEqual(['unreadable', 'unreadable'])
    expect(() => readPart(lies[0]!, 'xl/sheet.xml', 2_000)).toThrow('more than it says')
  })

  test('parts that say so are not unpacked at all', () => {
    expect(faults(workbook({ before: TITLES, piece: ' ', times: 70 * MB }))).toEqual(['too_large', 'too_large'])
    // one part that is read for each of many sheets
    expect(faults(workbook({ piece: '<row></row>', times: 2 * MB }, { sheets: 100 }))).toEqual(['too_large', 'too_large'])
    expect(faults(workbook({ before: TITLES }, { sheets: 5_001 }))).toEqual(['too_large', 'too_large'])
    const other = workbook({ before: TITLES }, { others: [{ name: 'xl/other.xml', piece: '<a/>', times: 20 * MB }] })
    expect(xmlSize(other)).toBeGreaterThan(80 * MB)
    expect(faults(other)).toEqual(['too_large', 'too_large'])
  })

  test('a value in the last column of many rows, with nothing before it', () => {
    expect(faults(workbook({ before: TITLES, piece: '<row><c r="XFD1"><v>1</v></c></row>', times: 40_000 }))).toEqual(['too_large', 'too_large'])
    // a few of them do no harm
    expect(faults(workbook({ before: TITLES, piece: '<row><c r="XFD1"><v>1</v></c></row>', times: 1, after: `<row>${words('a', 'b')}</row>` }))[0]).toBe('too_large')
    expect(faults(workbook({ before: `${TITLES}<row><c r="XFD1"><v>1</v></c></row>` }))).toEqual(['read', 'read'])
  })

  test('one long text that many cells show', () => {
    const file = workbook({ before: TITLES, piece: '<row><c t="s"><v>0</v></c><c t="s"><v>0</v></c></row>', times: 40_000 }, { strings: { before: '<si><t>', piece: 'x y ', times: 2 * MB, after: '</t></si>' } })
    expect(faults(file)).toEqual(['read', 'too_large'])
    // with a sign in it, which is a tick in one font and something else in another
    const signs = workbook({ before: TITLES, piece: '<row><c t="s"><v>0</v></c><c t="s"><v>0</v></c></row>', times: 40_000 }, { strings: { before: '<si><t>&#xF0FC;', piece: 'x y ', times: 2 * MB, after: '</t></si>' } })
    expect(faults(signs)).toEqual(['read', 'too_large'])
  })
})

describe('a table with a very wide heading', () => {
  test('names that repeat get their numbers at once', () => {
    const columns = 100_000
    const start = performance.now()
    const table = sheetTable({ name: null, hidden: false, merged: [], isStopped: false, rows: [{ number: 1, cells: Array.from({ length: columns }, (_, i) => (i === 2 ? 'a (3)' : 'a')) }] }, { columnChars: 100, cells: 1_000 })!
    expect(table.columns.slice(0, 5)).toEqual(['a', 'a (2)', 'a (3)', 'a (4)', 'a (5)'])
    expect(new Set(table.columns).size).toBe(columns)
    expect(performance.now() - start).toBeLessThan(2_000)
  })

  test('a text with many columns and many short rows is refused before it is filled up', () => {
    const file = new TextEncoder().encode(`${'a,'.repeat(100_000)}\n${'1,2\n'.repeat(MOST_PLACES / 100_000 + 1)}`)
    expect(faults(file)[0]).toBe('too_large')
  })
})

describe('one row that is longer than what is unpacked at a time', () => {
  test('is read whole, with the rows before and behind it, and in a moment', () => {
    // nothing repeats in it, so it comes in some hundred pieces
    let seed = 7
    const long = Array.from({ length: 600_000 }, () => (seed = (seed * 48_271) % 2_147_483_647).toString(36)).join('')
    const file = workbook({ before: `${TITLES}<row>${words('TC-1', long)}</row><row>${words('TC-2', 'pass')}</row><row r="9" spans="1:2">${words(long.slice(9), 'fail')}</row>` })
    const rows: Array<[number, string[]]> = []
    const start = performance.now()
    eachRowOfWorkbook(file, 1, ({ number, cells }) => rows.push([number, [...cells.values()].map((cell) => (cell.kind === 'text' ? cell.text : '?'))]))
    const took = performance.now() - start
    expect(rows.map(([number, cells]) => [number, cells.map((text) => text.length)])).toEqual([
      [1, [4, 6]],
      [2, [4, long.length]],
      [3, [4, 4]],
      [9, [long.length - 9, 4]],
    ])
    expect(rows[1]![1][1] === long && rows[3]![1][0] === long.slice(9)).toBe(true)
    expect(took).toBeLessThan(3_000)
  })
})
