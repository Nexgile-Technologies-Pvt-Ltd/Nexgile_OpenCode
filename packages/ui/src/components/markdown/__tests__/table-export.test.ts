/** The chat's tables as CSV (quoting, and no cell that a spreadsheet runs as a formula) and as a workbook. */
import { describe, expect, test } from 'bun:test'
import { xlsxToSheetContent } from '@nexgile/shared/artifact-types/sheet'
import { tableToCsv, tableXlsxBytes } from '../table-export'

const columns = [{ key: 'name', label: 'Name' }, { key: 'change', label: '=Change' }]

describe('tableToCsv', () => {
  test('quotes a comma, a quote and a line break; an empty value is an empty field', () => {
    expect(tableToCsv(columns, [{ name: 'a, "b"', change: 'x\ny' }, { name: null }])).toBe('Name,\'=Change\r\n"a, ""b""","x\ny"\r\n,')
  })
  test('a text that would run as a formula stays a text, a number stays a number', () => {
    expect(tableToCsv(columns, [{ name: '=HYPERLINK("http://x.test")', change: -5 }, { name: '@SUM(A1)', change: '-12.5%' }]).split('\r\n').slice(1)).toEqual([`"'=HYPERLINK(""http://x.test"")",-5`, "'@SUM(A1),-12.5%"])
  })
})

describe('a file for the spreadsheet of a person', () => {
  const amounts = [{ key: 'name', label: 'Name' }, { key: 'amount', label: 'Amount', type: 'number' }]
  test('semicolons and a decimal comma where people write 4,5, so that the amounts can be added up', () => {
    const rows = [{ name: 'Nord; Süd', amount: 12.5 }, { name: 'a, b', amount: -1200 }, { name: '5.1', amount: null }]
    expect(tableToCsv(amounts, rows, 'semicolon')).toBe('Name;Amount\r\n"Nord; Süd";"12,5"\r\n"a, b";-1200\r\n\'5.1;')
    expect(tableToCsv(amounts, rows, 'semicolon_point')).toBe('Name;Amount\r\n"Nord; Süd";12.5\r\n"a, b";-1200\r\n5.1;')
    expect(tableToCsv(amounts, rows)).toBe('Name,Amount\r\nNord; Süd,12.5\r\n"a, b",-1200\r\n5.1,')
  })
})

describe('tableXlsxBytes', () => {
  // Excel opens no workbook in which one of these signs stands
  test('signs that no XML may have are left out, a line break of Access is one, and spaces stay', () => {
    const name = ` Main st.\u000b2nd floor\u0000\u001f \ud83d\ude00\ud83d `
    const [cell, long] = xlsxToSheetContent(tableXlsxBytes([{ key: 'name', label: 'Name\u0007' }], [{ name }, { name: 'x'.repeat(40_000) }])).content.sheets.flatMap(({ cells }) => [cells.A2, cells.A3])
    expect(cell!.v).toBe(' Main st.\n2nd floor \ud83d\ude00 ')
    expect(String(long!.v)).toHaveLength(32_767)
  })

  test('each column of money keeps its currency in the file', () => {
    const { content } = xlsxToSheetContent(tableXlsxBytes(
      [
        { key: 'train', label: 'Train' },
        { key: 'price', label: 'Price', type: 'currency', currency: 'EUR' },
        { key: 'fee', label: 'Fee', type: 'currency' },
        { key: 'late', label: 'Late', type: 'percent' },
        { key: 'abroad', label: 'Abroad', type: 'currency', currency: 'CHF' },
      ],
      [{ train: 'ICE 501', price: 146.75, fee: 2, late: 0.5, abroad: 140 }],
    ))
    expect(content.sheets[0]!.cells).toMatchObject({
      A2: { v: 'ICE 501' },
      B2: { v: 146.75, fmt: 'currency', cur: 'EUR' },
      C2: { v: 2, fmt: 'currency' },
      D2: { v: 0.5, fmt: 'percent' },
      E2: { v: 140, fmt: 'currency', cur: 'CHF' },
    })
    expect(content.sheets[0]!.cells.C2).not.toHaveProperty('cur')
  })
})
