/** The chat's tables as CSV: quoting, and no cell that a spreadsheet runs as a formula. */
import { describe, expect, test } from 'bun:test'
import { tableToCsv } from '../table-export'

const columns = [{ key: 'name', label: 'Name' }, { key: 'change', label: '=Change' }]

describe('tableToCsv', () => {
  test('quotes a comma, a quote and a line break; an empty value is an empty field', () => {
    expect(tableToCsv(columns, [{ name: 'a, "b"', change: 'x\ny' }, { name: null }])).toBe('Name,\'=Change\r\n"a, ""b""","x\ny"\r\n,')
  })
  test('a text that would run as a formula stays a text, a number stays a number', () => {
    expect(tableToCsv(columns, [{ name: '=HYPERLINK("http://x.test")', change: -5 }, { name: '@SUM(A1)', change: '-12.5%' }]).split('\r\n').slice(1)).toEqual([`"'=HYPERLINK(""http://x.test"")",-5`, "'@SUM(A1),-12.5%"])
  })
})
