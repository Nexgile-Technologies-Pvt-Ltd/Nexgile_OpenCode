import { describe, expect, test } from 'bun:test'
import { csvFile, csvNumber } from '../csv.ts'

const text = (rows: unknown[][], separator?: 'comma' | 'semicolon' | 'semicolon_point') => csvFile(rows, separator)

describe('a table for a spreadsheet', () => {
  test('a byte order mark, a separator between the cells and CRLF after each line', () => {
    expect(text([['Größe', 'عربة'], ['a', 1]])).toBe('\uFEFFGröße,عربة\r\na,1\r\n')
    expect(text([['Größe', 'عربة'], ['a', 1]], 'semicolon')).toBe('\uFEFFGröße;عربة\r\na;1\r\n')
    expect(text([['a', 'b']], 'semicolon_point')).toBe('\uFEFFa;b\r\n')
    expect(text([])).toBe('\uFEFF')
  })

  test('a cell with the separator, a quote or a line break is quoted, its quotes doubled', () => {
    const cells = ['a,b', 'a;b', 'say "x"', 'two\r\nlines', '„Kasse“', null, undefined, '']
    expect(text([cells])).toBe('\uFEFF"a,b",a;b,"say ""x""","two\r\nlines",„Kasse“,,,\r\n')
    // with semicolons a comma stays quoted too: no program that guesses the separator can go wrong on it
    expect(text([cells], 'semicolon')).toBe('\uFEFF"a,b";"a;b";"say ""x""";"two\r\nlines";„Kasse“;;;\r\n')
  })

  test('what a spreadsheet would run as a formula is text, whatever stands between the cells', () => {
    for (const separator of ['comma', 'semicolon', 'semicolon_point'] as const) {
      const line = text([['=1+1', '+49', '-5', '@SUM(A1)', '\tx']], separator)
      expect(line).toBe(`\uFEFF'=1+1${separator === 'comma' ? ',' : ';'}'+49${separator === 'comma' ? ',' : ';'}'-5${separator === 'comma' ? ',' : ';'}'@SUM(A1)${separator === 'comma' ? ',' : ';'}'\tx\r\n`)
    }
  })

  test('a number is written as the spreadsheet of that region reads it', () => {
    expect([csvNumber(4.5), csvNumber(4.5, 'comma'), csvNumber(4.5, 'semicolon'), csvNumber(4.5, 'semicolon_point')]).toEqual(['4.5', '4.5', '4,5', '4.5'])
    expect([csvNumber(1200, 'semicolon'), csvNumber(0, 'semicolon'), csvNumber(-0.25, 'semicolon')]).toEqual(['1200', '0', '-0,25'])
    // 4,5 beside semicolons keeps its quotes, and is a number all the same
    expect(text([['x', csvNumber(4.5, 'semicolon')]], 'semicolon')).toBe('\uFEFFx;"4,5"\r\n')
  })
})
