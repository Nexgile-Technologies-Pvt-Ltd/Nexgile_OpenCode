import { describe, expect, test } from 'bun:test'
import { compareAmounts, isAmount, isCurrency, leftOf, timesAmount } from '../amount.ts'

describe('amounts', () => {
  test('decimal text only: no sign, exponent, separator or space', () => {
    for (const good of ['0', '0.00', '0.1', '100', '5000.00', '999999999999999.999999']) expect(isAmount(good)).toBe(true)
    for (const bad of ['-1', '+1', '1e3', '1,000', '1.000,00', ' 1', '1 ', '1\n', '.5', '5.', '01', '', 'NaN', 'Infinity', '0x10', '1.0000001', '1000000000000000', '١٠٠', 100, 0.1, null, undefined, 1n]) {
      expect(isAmount(bad)).toBe(false)
    }
  })

  test('are compared exactly', () => {
    expect(compareAmounts('5', '5.00')).toBe(0)
    expect(compareAmounts('0.1', '0.10')).toBe(0)
    expect(compareAmounts('5000.01', '5000')).toBe(1)
    expect(compareAmounts('9', '10')).toBe(-1)
    expect(compareAmounts('999999999999999.999999', '999999999999999.999998')).toBe(1)
    expect(() => compareAmounts('-1', '1')).toThrow('not an amount')
  })

  test('are multiplied exactly', () => {
    expect(timesAmount('0.1', 3)).toBe('0.3')
    expect(timesAmount('100.00', 2)).toBe('200')
    expect(timesAmount('0.000001', 1)).toBe('0.000001')
    expect(timesAmount('12.5', 0)).toBe('0')
    expect(() => timesAmount('1', -1)).toThrow('not a number of times')
  })

  test('what is left of a limit is exact, and never less than nothing', () => {
    expect(leftOf('5000.00', [])).toBe('5000')
    expect(leftOf('0.3', ['0.1', '0.1'])).toBe('0.1')
    expect(leftOf('5000.00', ['3800.5', '0.000001'])).toBe('1199.499999')
    expect(leftOf('100', ['60', '60'])).toBe('0')
    expect(leftOf('999999999999999', ['1999999999999998'])).toBe('0')
    expect(() => leftOf('much', [])).toThrow('not an amount')
  })

  test('a currency has three capital letters', () => {
    expect(['EUR', 'JPY'].every(isCurrency)).toBe(true)
    expect(['eur', 'EURO', '€', '', null].some(isCurrency)).toBe(false)
  })
})
