/** How a cell of Excel is read: https://support.microsoft.com/en-us/office/number-format-codes-5026bbd6-04bc-48cd-bf33-80f18b4eae68 */
import { describe, expect, test } from 'bun:test'
import { areaOf, shownAs, textOf } from '../excel.ts'
import { fieldsOf, formatFor, heldIn } from '../workbook.ts'

describe('what a number shows', () => {
  test.each([
    ['General', 'number'], ['0.00', 'number'], ['#,##0.00 €', 'number'], ['_-* #,##0.00\\ "€"_-;-* #,##0.00\\ "€"_-', 'number'], ['0.00E+00', 'number'], ['0 "days"', 'number'], ['[Red]-0.00', 'number'], ['0%', 'number'], ['@', 'number'], ['# ?/?', 'number'], ['[$$-409]#,##0', 'number'], ['', 'number'],
    ['yyyy-mm-dd', 'date'], ['m/d/yyyy', 'date'], ['dd.mm.yyyy;@', 'date'], ['[$-407]d. mmmm yyyy;@', 'date'], ['[$-F800]dddd, mmmm dd, yyyy', 'date'], ['mmm', 'date'], ['mmm yy', 'date'], ['"KW "ww yyyy', 'date'], ['DD/MM/YYYY', 'date'],
    ['m/d/yy h:mm', 'moment'], ['yyyy-mm-dd\\Thh:mm:ss', 'moment'], ['dd.mm.yyyy hh:mm;@', 'moment'],
    ['h:mm', 'time'], ['h:mm:ss AM/PM', 'time'], ['mm:ss.0', 'time'], ['[h]:mm:ss', 'time'], ['[$-F400]h:mm:ss AM/PM', 'time'],
  ] as const)('"%s" is a %s', (format, as) => expect(shownAs(format)).toBe(as))
  test('is written the same in every language', () => {
    expect([
      textOf(1234.5), textOf(0.1 + 0.2), textOf(1e21), textOf(-7), textOf(true), textOf(''), textOf(null), textOf(undefined), textOf('0042', '0'), textOf('#N/A', 'yyyy'),
      textOf(46_476, 'dd.mm.yyyy'), textOf(46_476.5, 'm/d/yy h:mm'), textOf(46_476.999999, 'yyyy-mm-dd hh:mm'), textOf(46_476.5, 'h:mm'), textOf(1.5, '[h]:mm'), textOf(-1, 'yyyy-mm-dd'),
    ]).toEqual(['1234.5', '0.3', '1000000000000000000000', '-7', 'true', '', '', '', '0042', '#N/A', '2027-03-30', '2027-03-30T12:00:00', '2027-03-31T00:00:00', '12:00:00', '36:00:00', '-1'])
  })
  test('a clock shows only the hours of its day, and what is below zero is no day and no time', () => {
    expect([textOf(46_476.5, 'hh:mm'), textOf(2.25, 'h:mm:ss'), textOf(2.25, '[h]:mm'), textOf(-0.5, 'hh:mm'), textOf(-46_476, 'dd.mm.yyyy'), textOf(-0.5, '[h]:mm')]).toEqual(['12:00:00', '06:00:00', '54:00:00', '-0.5', '-46476', '-0.5'])
  })
  test('a number with letters in its format that also stand for a day stays a number', () => {
    expect(['0.00E+00', '#,##0.00 "yen"', '#,##0 \\d', '?/? "h"', 'General "s"', '[$EUR-407] #,##0'].map((format) => shownAs(format))).toEqual(Array.from({ length: 6 }, () => 'number'))
  })
  test('an empty cell has no field, and a formula in a cell for texts needs another format', () => {
    expect([fieldsOf(heldIn(''), 'UTC'), fieldsOf(heldIn(null), 'UTC'), fieldsOf(heldIn(0), 'UTC')]).toEqual([{}, {}, { number: '0' }])
    expect([formatFor({ kind: 'formula', text: '=A1' }, '@'), formatFor({ kind: 'formula', text: '=A1' }, '0.00'), formatFor({ kind: 'text', text: '007' }, '@')]).toEqual(['General', null, null])
  })
  test('counts from the first day of Excel, which knows a day that never was', () => {
    expect([1, 59, 61, 367].map((day) => textOf(day, 'yyyy-mm-dd'))).toEqual(['1900-01-01', '1900-02-28', '1900-03-01', '1901-01-01'])
  })
})

test('the place in a sheet, whatever the name of the sheet has in it', () => {
  expect(areaOf('Sheet1!A1:D10')).toEqual({ sheet: 'Sheet1', top: 0, left: 0, bottom: 9, right: 3 })
  expect(areaOf("'Mia''s [1] !A1'!$AA$100")).toEqual({ sheet: "Mia's [1] !A1", top: 99, left: 26, bottom: 99, right: 26 })
  for (const address of ['A1:B2', 'Sheet1!A:D', 'Sheet1!1:2', '', 'Sheet1!A1:B2,C3:D4']) expect(() => areaOf(address)).toThrow(TypeError)
})
