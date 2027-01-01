import { describe, expect, test } from 'bun:test'
import { sheetCell } from '../sheet-cell'

/** `text`, `as before`, or the number with its form. */
const said = (words: string, groups = ','): string => {
  const { attributes, style } = sheetCell(words, groups)
  if ('x:str' in attributes) {
    expect(attributes.sdnum).toBe('1033;0;@')
    expect(style).toBe(";mso-number-format:'\\@'")
    return 'text'
  }
  if (!('x:num' in attributes)) return 'as before'
  const format = /^;mso-number-format:'(.*)'$/.exec(style)![1]!.replaceAll('\\', '')
  // LibreOffice writes a number anew in the English way, also in a letter: what is written in the other way is a text there
  if (attributes.sdval === undefined) {
    expect(attributes.sdnum).toBe('1033;0;@')
    return `${attributes['x:num']} ${format}, only in Excel`
  }
  expect([attributes.sdval, attributes.sdnum]).toEqual([attributes['x:num']!, `1033;0;${format}`])
  return `${attributes['x:num']} ${format}`
}

describe('what a copied cell says to a spreadsheet', () => {
  test('what a spreadsheet would change, or run, is a text', () => {
    for (const words of [
      '00123', '007.5', '1E5', '5e3', '4012345678901234', '12345678901234567890', // digits lost
      '1-2', '3/4', '10/2026', '1.2.3', '01.02.2027', '1/2/2027', '1:2', '10:30', 'Mar 5', 'SEP2', // a day, an hour
      '=1+1', '=HYPERLINK("https://example.com","x")', '+1+1', '-1+1', '-abc', '@sum', '- item', '+49 30 1234', ' =1+1', // a formula
      '12,5', '1,2', '1,23,456', '1.23.456', '1 200', '−3', 'TRUE', 'true', '45.5 %', 'more than 0', '$1,200',
    ]) expect(`${words}: ${said(words)}`).toBe(`${words}: text`)
  })

  test('words that can only be a number are that number, and look as they did', () => {
    expect(['0', '7', '-3', '2026', '999999999999999', '4.5', '4.50', '1.10', '0.125', '-0.5'].map((words) => said(words))).toEqual([
      '0 0', '7 0', '-3 0', '2026 0', '999999999999999 0', '4.5 0.0', '4.50 0.00', '1.10 0.00', '0.125 0.000', '-0.5 0.0',
    ])
    expect(sheetCell(' 4.50 ', ',')).toEqual({ attributes: { 'x:num': '4.50', sdval: '4.50', sdnum: '1033;0;0.00' }, style: ";mso-number-format:'0\\.00'" })
  })

  test('digits in groups: both ways of writing where only one is meant, else that of the reader', () => {
    for (const groups of [',', '.', '\u202f']) {
      expect([said('1,234.50', groups), said('1.234,50', groups), said('1,234,567', groups), said('-1.234.567', groups)]).toEqual(['1234.50 #,##0.00', '1234.50 #,##0.00, only in Excel', '1234567 #,##0', '-1234567 #,##0, only in Excel'])
    }
    expect(sheetCell('1,234.50', ',').style).toBe(";mso-number-format:'\\#\\,\\#\\#0\\.00'")
    expect([',', '.', '\u202f'].map((groups) => [said('1,200', groups), said('1.200', groups)])).toEqual([['1200 #,##0', 'text'], ['text', '1200 #,##0, only in Excel'], ['text', 'text']])
    expect(said('1,234,567,890,123,456')).toBe('text')
  })

  test('a whole percentage, an amount and a day of ISO 8601 are left to the spreadsheet, as an empty cell is', () => {
    for (const words of ['45%', '45 %', '€ 12', '12 €', '$12', '2027-01-31', '', '  ']) expect(`${words}: ${said(words)}`).toBe(`${words}: as before`)
  })
})
