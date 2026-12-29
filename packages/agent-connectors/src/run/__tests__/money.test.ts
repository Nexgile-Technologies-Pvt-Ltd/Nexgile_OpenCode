/** Amounts as texts: the places of each currency, and nothing is ever rounded. */
import { describe, expect, test } from 'bun:test'
import { amountFrom, amountOf, compared, currencyOf, fromCoins, inCoins, placesOf, quantityFrom, quantityOf } from '../money.ts'

test('a currency has its places, and is written in three capitals', () => {
  expect(['EUR', 'JPY', 'KWD', 'CLF', 'krw', 'XXX'].map(placesOf)).toEqual([2, 0, 3, 4, 0, 2])
  expect([currencyOf(' eur '), currencyOf('Jpy')]).toEqual(['EUR', 'JPY'])
  for (const wrong of ['', 'EURO', 'E1R', '€', null, 5, undefined]) expect(() => currencyOf(wrong as never, 'in')).toThrow('"in" has to be a currency')
})

describe('an amount of an input', () => {
  test('gets the places of its currency', () => {
    expect([['1190', 'EUR'], ['1190.5', 'EUR'], ['1190.500', 'EUR'], ['007.10', 'USD'], ['1200', 'JPY'], ['1200.00', 'JPY'], ['45.1', 'KWD'], ['-3.2', 'EUR'], ['-0.00', 'EUR'], ['0', 'JPY']].map(([value, currency]) => amountOf(value, currency!, 'total')))
      .toEqual(['1190.00', '1190.50', '1190.50', '7.10', '1200', '1200', '45.100', '-3.20', '0.00', '0'])
    // more digits than a number of JavaScript has
    expect(amountOf('12345678901234567890.12', 'EUR', 'total')).toBe('12345678901234567890.12')
  })
  test('is refused when it has more places, and is no amount when it is written in another way', () => {
    expect(() => amountOf('1.005', 'EUR', 'total')).toThrow('"total" has 3 places behind the point, and EUR has only 2. Nothing is rounded here.')
    expect(() => amountOf('1.5', 'JPY', 'total')).toThrow('JPY has none')
    for (const wrong of ['', ' ', '1,50', '1e3', '.5', '5.', '+1', '--1', '0x10', 'NaN', 'Infinity', '1 000', null, undefined, true, {}]) expect(() => amountOf(wrong as never, 'EUR', 'total')).toThrow('"total" has to be an amount')
  })
})

test('an amount of a system has the places of its currency, a price keeps more of them, and a quantity is as short as it can be', () => {
  expect([amountFrom('89.000', 'EUR'), amountFrom('0.0125', 'EUR'), amountFrom('5000.00', 'JPY'), amountFrom(12.5, 'EUR'), amountFrom('12', undefined), amountFrom('', 'EUR'), amountFrom(null, 'EUR')]).toEqual(['89.00', '0.0125', '5000', '12.50', '12.00', null, null])
  expect([quantityFrom('10.000'), quantityFrom('2.500'), quantityFrom('0.000'), quantityFrom('x')]).toEqual(['10', '2.5', '0', null])
  expect(quantityOf('02.50', 'q')).toBe('2.5')
  for (const wrong of ['0', '0.000', '-1', 'x', '']) expect(() => quantityOf(wrong, 'q')).toThrow('"q" has to be a quantity above zero')
})

test('coins and amounts are the same money, for every number of places', () => {
  expect([inCoins('119.5', 2), inCoins('-0.05', 2), inCoins('1200', 0), inCoins('45.125', 3)]).toEqual([11950n, -5n, 1200n, 45125n])
  expect([fromCoins(11950, 2), fromCoins(-5, 2), fromCoins(1200, 0), fromCoins('45125', 3), fromCoins(0, 2), fromCoins(7, 3)]).toEqual(['119.50', '-0.05', '1200', '45.125', '0.00', '0.007'])
  for (const wrong of [1.5, 'x', null, undefined, '']) expect(fromCoins(wrong as never, 2)).toBeNull()
  for (const places of [0, 2, 3]) for (let coins = -1_050; coins <= 1_050; coins += 7) expect(inCoins(fromCoins(coins, places)!, places)).toBe(BigInt(coins))
})

test('two amounts are compared by what they are worth', () => {
  expect([compared('10', '10.00'), compared('9.99', '10'), compared('100', '99.999'), compared('-1', '1')].map(Math.sign)).toEqual([0, -1, 1, -1])
  // a number of JavaScript takes these two for one
  expect(compared('9007199254740993', '9007199254740992')).toBe(1)
})
