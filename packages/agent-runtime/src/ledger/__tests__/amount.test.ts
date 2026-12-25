import { describe, expect, test } from 'bun:test'
import { compareAmounts, isAmount, isCurrency, timesAmount } from '../amount.ts'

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

  test('a currency has three capital letters', () => {
    expect(['EUR', 'JPY'].every(isCurrency)).toBe(true)
    expect(['eur', 'EURO', '€', '', null].some(isCurrency)).toBe(false)
  })
})
