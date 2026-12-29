import { describe, expect, test } from 'bun:test'
import { asExcelKeeps, exactWith, isCode, numberIn, type Point } from '../numbers.ts'

/** What it is with a decimal point and with a decimal comma. The way that the value itself says stands first. */
const read = (text: string): string | null => {
  const number = numberIn(text)
  if (!number) return null
  const by = (point: Point) => exactWith(number, point)
  return number.unsure ? `${by('.')} or ${by(',')}` : by(number.point ?? '.')
}

describe('a number', () => {
  test.each([
    ['0', '0'], ['7', '7'], ['1234', '1234'], ['1234.5', '1234.5'], ['1234,5', '1234.5'], ['0,125', '0.125'], ['0.125', '0.125'], ['.5', '0.5'], ['12.', '12'],
    ['1.234,56', '1234.56'], ['1,234.56', '1234.56'], ['1.234.567', '1234567'], ['1,234,567', '1234567'], ['1.234.567,89', '1234567.89'], ['1,234,567.8', '1234567.8'],
    ['1 234,56', '1234.56'], ['1\u00a0234\u00a0567', '1234567'], ['1\u202f234,5', '1234.5'], ["1'234.50", '1234.50'], ['1’234’567.5', '1234567.5'], ['1234,567', '1234.567'], ['1234.567', '1234.567'],
    ['-5', '-5'], ['+5', '5'], ['\u22125,5', '-5.5'], ['(1,234.50)', '-1234.50'], ['1.234,50-', '-1234.50'], ['- 5', '-5'], ['-0', '0'], ['-0,00', '0.00'],
    ['€ 5', '5'], ['5 €', '5'], ['EUR 1.234,50', '1234.50'], ['1.234,50 EUR', '1234.50'], ['$1,234.50', '1234.50'], ['-$5', '-5'], ['$-5', '-5'], ['5%', '5'], ['12,5 %', '12.5'], ['($5)', '-5'],
  ])('is read out of %s', (text, value) => expect(read(text)).toBe(value))

  test.each(['', 'abc', '1.2.3', '12.34.56', '1,23,456', '1.23,456.7', '1234 56', '1 23', '12 3456', '5 EUR EUR', '--5', '-5-', '(5', '5)', '-(5)', '1e5', '0x10', '٣', 'EU5', '5 euros', '1..5', '1,,5', '1.234.56', '20.000.00', ' ', '%', '€'])('is not %s', (text) => expect(read(text)).toBeNull())

  test('says what it is not sure of: one sign with three digits behind it', () => {
    expect(read('1.234')).toBe('1.234 or 1234')
    expect(read('1,234')).toBe('1234 or 1.234')
    expect(read('-12.500 €')).toBe('-12.500 or -12500')
    // before the point stand at most three digits, and a thousand does not begin with 0
    for (const sure of ['0.234', '1234.567', '1.2345', '1.23']) expect(numberIn(sure)?.unsure).toBeNull()
  })

  test('says what stands beside it', () => {
    expect(['5 €', 'EUR 5', '5%', '5', '$5'].map((text) => numberIn(text)?.unit)).toEqual(['€', 'EUR', '%', null, '$'])
  })
})

test('a part number keeps its first zero', () => {
  expect(['007', '01067', '-05', '030 123 456', '030.123.456', '0', '0.5', '00,5', '10', '1007'].map(isCode)).toEqual([true, true, true, true, true, false, false, false, false, false])
})

test('a number of Excel has 15 digits, and what a sum leaves behind them is gone', () => {
  const of = (value: number) => asExcelKeeps(String(value))
  expect([of(0.1 + 0.2), of(1234.5600000000001), of(1.005 * 1000), of(-0.07 * 100), of(1 / 3), of(12), of(123456789012345)]).toEqual(['0.3', '1234.56', '1005', '-7', '0.333333333333333', '12', '123456789012345'])
  expect(asExcelKeeps('12345678901234567890')).toBe('12345678901234600000')
  expect(asExcelKeeps('0.00000012345678901234567')).toBe('0.000000123456789012346')
})

test('a cell of spaces and signs that is no number is passed over at once', () => {
  const started = performance.now()
  // three thousand spaces before a word took twelve seconds
  for (const cell of [`-${' '.repeat(20_000)}x`, `€${' '.repeat(20_000)}x`, `1${' '.repeat(20_000)}x`, `${'1 '.repeat(20_000)}x`]) expect(numberIn(cell)).toBeNull()
  expect(performance.now() - started).toBeLessThan(2000)
})
