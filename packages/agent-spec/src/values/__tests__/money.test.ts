import { expect, test } from 'bun:test'
import { calculate, decimalIn, moneyIn } from '../money.ts'

const plain = (text: string): string => text.replace(/\s/g, ' ')

test('an amount has its currency by its code, every digit that is there, and the signs of the language', () => {
  expect(plain(moneyIn('en', { value: '5000', currency: 'EUR' }))).toBe('EUR 5,000.00')
  expect(plain(moneyIn('de', { value: '5000.5', currency: 'EUR' }))).toBe('5.000,50 EUR')
  // no "$", which many countries have, and no digits that a currency does not have
  expect(plain(moneyIn('en', { value: '12', currency: 'AUD' }))).toBe('AUD 12.00')
  expect(plain(moneyIn('en', { value: '1200', currency: 'JPY' }))).toBe('JPY 1,200')
  expect(plain(moneyIn('en', { value: '1.234', currency: 'KWD' }))).toBe('KWD 1.234')
  // a part of a cent is not rounded away
  expect(plain(moneyIn('en', { value: '0.005', currency: 'EUR' }))).toBe('EUR 0.005')
})

test('the minus stands right at the digits, where no line breaks', () => {
  expect(moneyIn('en', { value: '-3.1', currency: 'EUR' })).toBe('EUR\u00a0-3.10')
  expect(moneyIn('en', { value: '-1234567.125', currency: 'USD' })).toBe('USD\u00a0-1,234,567.125')
  expect(moneyIn('de', { value: '-4000', currency: 'EUR' })).toBe('-4.000,00\u00a0EUR')
  expect(moneyIn('en', { value: '-5', currency: 'points' })).toBe('-5 points')
  // below the smallest part of a cent, and zero with a minus
  expect(plain(moneyIn('en', { value: '-0.004', currency: 'EUR' }))).toBe('EUR -0.004')
  expect(plain(moneyIn('en', { value: '-0.00', currency: 'EUR' }))).toBe('EUR -0.00')
})

test('a number with more digits than a computer counts with keeps each of them', () => {
  expect(plain(moneyIn('en', { value: '123456789012345678.123456', currency: 'EUR' }))).toBe('EUR 123,456,789,012,345,678.123456')
})

test('what is no currency or no number is shown as it came', () => {
  expect(moneyIn('en', { value: '5', currency: 'points' })).toBe('5 points')
  expect(moneyIn('en', { value: '5', currency: '' })).toBe('5')
})

test('sums and differences are exact', () => {
  expect(calculate('0.1', '+', '0.2')).toBe('0.3')
  expect(calculate('5000', '-', '800.00')).toBe('4200.00')
  expect(calculate('1', '-', '1.05')).toBe('-0.05')
  expect(calculate('-0.5', '-', '0.5')).toBe('-1.0')
  expect(calculate('999999999999999999.999999', '+', '0.000001')).toBe('1000000000000000000.000000')
  expect(calculate('0', '+', '0')).toBe('0')
  for (const bad of ['', '1,5', '1e3', 'x', '.5']) expect([bad, calculate(bad, '+', '1')]).toEqual([bad, null])
})

test('a decimal without a currency has the comma of the language, each of its zeros, and nothing between the thousands', () => {
  expect(['1.250', '1250', '-0.50', '1234567.8'].map((value) => decimalIn('de', value))).toEqual(['1,250', '1250', '-0,50', '1234567,8'])
  expect(['1.250', '1250', '-0.50', '1234567.8'].map((value) => decimalIn('en', value))).toEqual(['1.250', '1250', '-0.50', '1234567.8'])
  for (const text of ['', '1.2.3', 'v1.5', '1,5', '1e5']) expect(decimalIn('de', text)).toBe(text)
})
