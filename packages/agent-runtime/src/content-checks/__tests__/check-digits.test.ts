/** Copied with the functions from `packages/shared/src/personal-data/__tests__/checks.test.ts` (DSI-6). Every number is made up. */
import { describe, expect, it } from 'bun:test'
import * as c from '../check-digits.ts'

/** `valid(right)` holds, and with no other last digit. */
function onlyThisCheckDigit(valid: (id: string) => boolean, right: string) {
  expect({ right, valid: valid(right) }).toEqual({ right, valid: true })
  const others = Array.from('0123456789').filter((x) => x !== right.slice(-1)).map((x) => right.slice(0, -1) + x)
  expect(others.filter(valid)).toEqual([])
}

describe('check digits', () => {
  it('cards: Luhn, a network that exists, and its length', () => {
    onlyThisCheckDigit(c.cardValid, '4006734692523202')
    onlyThisCheckDigit(c.cardValid, '5346139067881696')
    onlyThisCheckDigit(c.cardValid, '371449635398431')
    // right check digit, but no network starts with 9 and a Visa has no 15 digits
    expect(c.luhnValid('9006734692523201')).toBe(true)
    expect(c.cardValid('9006734692523201')).toBe(false)
    expect(c.luhnValid('400673469252324')).toBe(true)
    expect(c.cardValid('400673469252324')).toBe(false)
    expect(c.cardValid('4000000000000000')).toBe(false)
    expect(c.luhnValid('')).toBe(false)
  })

  it('IBAN: the length of its country and mod 97', () => {
    for (const iban of ['DE59647436734820990788', 'GB78NEXG58087213663790', 'FR0930041320517658791844315', 'NL53NEXG9725687424']) {
      expect({ iban, valid: c.ibanValid(iban) }).toEqual({ iban, valid: true })
      expect(c.ibanValid(iban.slice(0, -1))).toBe(false)
      expect(c.ibanValid(iban.slice(0, 5) + (iban[5] === '1' ? '2' : '1') + iban.slice(6))).toBe(false)
    }
    expect(c.ibanValid('ZZ59647436734820990788')).toBe(false)
    expect(c.ibanValid('')).toBe(false)
  })

  it('US social security numbers: the ranges that are given out', () => {
    expect(c.socialSecurityNumberValid('125177153')).toBe(true)
    for (const id of ['000177153', '666177153', '912177153', '125007153', '125170000', '12517715']) expect({ id, valid: c.socialSecurityNumberValid(id) }).toEqual({ id, valid: false })
  })
})
