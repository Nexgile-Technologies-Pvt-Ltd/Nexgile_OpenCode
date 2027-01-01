/** Long numbers that a spreadsheet has changed: what is one, and how each reader of tables says so. */
import { describe, expect, test } from 'bun:test'
import { csvRows } from '../csv.ts'
import { asPowerOfTen, hasLostDigits, isPowerOfTen } from '../long-numbers.ts'
import { tableAsText } from '../table-as-text.ts'
import { readTableSheets } from '../table-file.ts'
import { excelFile } from '../testing/excel-file.ts'

/** What is left of 400000012345678901 in a number cell. */
const LONG = 400000012345679000

test('a power of ten as spreadsheets write one; one of up to eleven digits is somebody\'s own', () => {
  for (const text of ['4,00000012345679E+017', '4.00000012345679E+17', '4E+17', '1.23457E+11', '-4.5e+15']) expect([text, isPowerOfTen(text)]).toEqual([text, true])
  for (const text of ['', '400000012345679000', '1E+05', '10E5', '1.5E12', '1.5E-12', '4,00,0E+17', '4E+17 EUR', 'E+17', '12E+17']) expect([text, isPowerOfTen(text)]).toEqual([text, false])
})

test('a number cell has lost digits when it has sixteen or more and ends in zero, and not when it is a round one', () => {
  for (const number of ['400000012345679000', '-400000012345679000', '1234567890123450', '4111111111111110']) expect([number, hasLostDigits(number)]).toEqual([number, true])
  for (const number of ['123456789012345', '1500000000000000', '5000000000000000000', '4111111111111111', '0', '4.5', '0000000000000000001', '400000012345679000.5']) expect([number, hasLostDigits(number)]).toEqual([number, false])
  expect([asPowerOfTen(String(LONG)), isPowerOfTen(asPowerOfTen(String(LONG)))]).toEqual(['4.00000012345679E+17', true])
})

describe('a workbook', () => {
  const book = excelFile({ sheets: [{ name: 'S', rows: [['Name', 'Value', 'Note'], ['a', LONG, String(LONG)], ['b', 42, 'x'], ['c', 1_500_000_000_000_000, 'y']] }] })

  test('as a table: the columns of a row in which digits are gone; a text has all of its own', () => {
    expect(readTableSheets(book, { cells: 1_000, csvRows: 100, partBytes: 1_000_000 })[0]!.rows).toEqual([
      { number: 1, cells: ['Name', 'Value', 'Note'] },
      { number: 2, cells: ['a', String(LONG), String(LONG)], rounded: [1] },
      { number: 3, cells: ['b', '42', 'x'] },
      { number: 4, cells: ['c', '1500000000000000', 'y'] },
    ])
  })

  test('as a text: a power of ten where the reader asks for it, and the digits it has where it does not', () => {
    const values = (marksRounded: boolean) => [...csvRows(tableAsText(book, { columns: [['name', 'value']], rows: 100, partBytes: 1_000_000, marksRounded }))!].slice(1, 4).map((row) => row[1])
    expect(values(true)).toEqual(['4.00000012345679E+17', '42', '1500000000000000'])
    expect(values(false)).toEqual([String(LONG), '42', '1500000000000000'])
  })
})
