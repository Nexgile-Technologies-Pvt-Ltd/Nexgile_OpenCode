import { describe, expect, test } from 'bun:test'
import { cellOf, isSameCell, LONGEST_CELL, typedIn, writingOf } from '../cells.ts'

describe('what a spreadsheet makes of a cell', () => {
  test.each([
    ['480.00', '480'], ['480.00', '480,00'], ['480.50', '480,5'], ['480.5', '480.50'], ['1234567.5', '1.234.567,50'], ['1234567.5', '1,234,567.5'], ['007', '7'], ['-12.50', '-12,5'], ['0.10', '0,1'], ['.5', '0.5'], ['+4915112345', '4915112345'],
    ['1234567890123456789', '1.23457E+18'], ['1234567890123456789', '1,23457E+18'], ['1234567890123456789', '1234567890123450000'], ['1e5', '1.00E+05'], ['999999999999', '1E+12'], ['12.5', '12.5 €'], ['0', '0.00'], ['120.00', '120,00 €'],
  ])('%s and %s are one number', (was, now) => expect(isSameCell(was, now)).toBe(true))
  test.each([
    ['480.00', '481'], ['480.00', '48'], ['480.00', '4800'], ['480.00', '-480'], ['1.2', '1.3'], ['1234567890123456789', '1.23458E+18'], ['1234567890123456789', '1.23457E+17'], ['1234567890123456789', '1234567890123460000'], ['12', ''], ['', '12'], ['5', '5%5'], ['1200', '1.2'],
  ])('%s and %s are two numbers', (was, now) => expect(isSameCell(was, now)).toBe(false))

  test.each([
    ['2026-12-31', '31.12.2026'], ['2026-12-31', '12/31/2026'], ['2026-12-31', '31.12.26'], ['2026-02-03', '3/2/2026'], ['2026-12-31', '31. Dez 26'], ['2026-03-05', '5-Mar-26'], ['1-2', '01. Feb'], ['1-2', '2-Jan'], ['3/4', '04. Mrz'], ['3/4', '3. Apr'], ['1.2', '01. Feb'], ['MAR1', '1-Mar'],
    ['MAR1', '01. Mrz'], ['3/4/26', '04.03.2026'], ['1-2', '01.02.2026'], ['12:30', '12:30:00'], ['09:05', '9:05'],
  ])('%s and %s are one day or time', (was, now) => expect(isSameCell(was, now)).toBe(true))
  test.each([
    ['2026-12-31', '30.12.2026'], ['2026-12-31', '31.12.2027'], ['1-2', '03. Apr'], ['3/4', '05. Mrz'], ['12:30', '12:31'], ['inv-7001', '7001'], ['Box 1-2', '01. Feb'], ['2026-12-31', ''],
  ])('%s and %s are two', (was, now) => expect(isSameCell(was, now)).toBe(false))

  test.each([
    ['true', 'WAHR'], ['false', 'FAUX'], ['true', 'TRUE'], ['one\r\ntwo', 'one\ntwo'], ['one\ntwo', 'one\rtwo'], ['a blank behind ', 'a blank behind'], ['Łukasz and 李雷', '?ukasz and ??'], ['Łukasz and 李雷', '_ukasz and __'], ['good 👍', 'good ??'], ['Zoë paid 5 €', 'Zoë paid 5 €'],
  ])('%j and %j say the same', (was, now) => expect(isSameCell(was, now)).toBe(true))
  test.each([['true', 'FALSCH'], ['Is it broken', 'Is it broken?'], ['Łukasz', '?ukas?'], ['Lukas', '?ukas'], ['李雷', '???'], ['one', 'two'], ['Ann', 'ann']])('%j and %j do not', (was, now) => expect(isSameCell(was, now)).toBe(false))
})

test('a cell never begins a formula, a number stays one, and what a person typed loses the sign again', () => {
  expect(['=1+1', '@SUM(A1)', '-5', '-5.20', '+49 151', '- a list', '\tx', "'quoted", 7, -7, true, null, undefined, { a: 1 }, ['=x']].map((value) => cellOf(value as never))).toEqual(
    ["'=1+1", "'@SUM(A1)", '-5', '-5.20', "'+49 151", "'- a list", "'\tx", "'quoted", '7', '-7', 'true', '', '', '{"a":1}', '["=x"]'])
  expect(["'=1+1", "'- a list", "'quoted", '=1'].map(typedIn)).toEqual(['=1+1', '- a list', "'quoted", '=1'])
})

test('a text that is too long for a cell is cut, and says so', () => {
  expect(cellOf('x'.repeat(LONGEST_CELL))).toHaveLength(LONGEST_CELL)
  expect(cellOf('x'.repeat(LONGEST_CELL + 1))).toBe(`${'x'.repeat(1_000)}…`)
  // no half of a sign is left at the end
  expect(cellOf(`${'x'.repeat(999)}${'👍'.repeat(20_000)}`)).toBe(`${'x'.repeat(999)}…`)
})

test('how the program writes numbers and days follows from what is known', () => {
  expect(writingOf([['480.50', '480,5'], ['2026-12-31', '31.12.2026']], ';')).toEqual({ decimal: ',', days: 'dmy' })
  expect(writingOf([['480.50', '480.5'], ['2026-12-31', '12/31/2026']], ',')).toEqual({ decimal: '.', days: 'mdy' })
  expect(writingOf([['2026-03-03', '03.03.2026'], ['2026-03-04', '04.03.2026']], ';')).toEqual({ decimal: ',', days: 'dmy' })
  expect(writingOf([], ';')).toEqual({ decimal: ',', days: 'dmy' })
  expect(writingOf([], ',')).toEqual({ decimal: '.', days: 'ymd' })
})
