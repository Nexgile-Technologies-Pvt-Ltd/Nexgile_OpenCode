/** Card numbers in a text (the numbers here are the ones that card companies publish for tests). */
import { describe, expect, test } from 'bun:test'
import { cardNumbers } from '../card.ts'

const found = (text: string) => cardNumbers(text).map(([from, to]) => text.slice(from, to))

describe('card numbers', () => {
  test('of every length and in every way they are written', () => {
    for (const number of ['4111111111111111', '4111 1111 1111 1111', '4111-1111-1111-1111', '4111\u00a01111\u00a01111\u00a01111', '5555555555554444', '2223003122003222', '3782 822463 10005', '378282246310005', '6011111111111117', '3056 930902 5904', '3530111333300000', '4222222222222', '4000000000000000006']) {
      expect(found(`Card: ${number}, until 12/29`)).toEqual([number])
    }
  })
  test('two in one text', () => {
    expect(found('4111 1111 1111 1111 and 5555 5555 5555 4444')).toEqual(['4111 1111 1111 1111', '5555 5555 5555 4444'])
  })
  test('a longer number that only begins or ends like one is none', () => {
    expect(found('4111111111111111110')).toEqual(['4111111111111111110'])
    expect(found('41111111111111111102')).toEqual([])
    expect(found('94111 1111 1111 1111')).toEqual([])
  })
  test('other numbers are left alone', () => {
    for (const text of ['Order 4111111111111112', 'IBAN DE89 3704 0044 0532 0130 00', 'Call 0800 123 456 789', '2026-12-28 10:15:00', '12.90 17.90 24.90 31.00', 'ISBN 9783161484100', '1234567812345670', '1766916000000', '4111 1111 1111', '94111111111111111119']) {
      expect(found(text)).toEqual([])
    }
  })
})
