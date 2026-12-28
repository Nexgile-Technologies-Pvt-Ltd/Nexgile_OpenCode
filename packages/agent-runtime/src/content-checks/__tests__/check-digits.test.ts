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

/** The examples that the authorities print, or that everybody uses for tests: none of them belongs to anybody. */
describe('numbers of countries', () => {
  const RIGHT: ReadonlyArray<readonly [name: keyof typeof c, ...numbers: string[]]> = [
    ['germanTaxIdValid', '86095742719', '47036892816', '65929970489'],
    ['germanPensionNumberValid', '15070649C103'],
    ['germanHealthNumberValid', 'A123456780'],
    ['austrianInsuranceNumberValid', '1237010180'],
    ['swissAhvNumberValid', '7569217076985'],
    ['frenchSocialSecurityValid', '255081416802538'],
    ['frenchTaxNumberValid', '3023217600053'],
    ['italianTaxCodeValid', 'RSSMRA85T10A562S', 'RCCMNL83S18D969H'],
    ['spanishIdValid', '12345678Z', '54362315K', 'X1234567L', 'X2482300W'],
    ['dutchBsnValid', '111222333', '123456782'],
    ['polishPeselValid', '44051401359'],
    ['polishNipValid', '8567346215'],
    ['polishIdentityCardValid', 'ABA300000'],
    ['nhsNumberValid', '9434765919'],
    ['indianAadhaarValid', '234123412346'],
    ['routingNumberValid', '111000025', '021000021'],
    ['belgianRegisterNumberValid', '85073003328', '17073003384'],
    ['swedishPersonalNumberValid', '8803200016'],
    ['chineseIdValid', '360426199101010071'],
    ['brazilianCpfValid', '39053344705'],
  ]
  for (const [name, ...numbers] of RIGHT) {
    it(name, () => {
      const valid = c[name] as (id: string) => boolean
      for (const number of numbers) {
        expect({ number, valid: valid(number) }).toEqual({ number, valid: true })
        // any other last character is wrong, and so is a number that lacks one
        const others = Array.from(/\d$/.test(number) ? '0123456789' : 'ABCDEFGHIJKLMNOPQRSTUVWXYZ').filter((x) => x !== number.at(-1)).map((x) => number.slice(0, -1) + x)
        expect(others.filter(valid)).toEqual([])
        expect(valid(number.slice(0, -1))).toBe(false)
        expect(valid('')).toBe(false)
      }
    })
  }

  it('the Spanish number of the social security has two check digits: the rest by 97', () => {
    expect(c.spanishSocialSecurityValid('280012345626')).toBe(280012345626 % 100 === 2800123456 % 97)
    const right = `2812345678${String(2812345678 % 97).padStart(2, '0')}`
    expect(c.spanishSocialSecurityValid(right)).toBe(true)
    expect(c.spanishSocialSecurityValid(`${right.slice(0, -1)}${(Number(right.at(-1)) + 1) % 10}`)).toBe(false)
  })

  it('an Irish number has one letter or two, and each counts', () => {
    for (const id of ['1234567T', '1234567FA', '6433435F']) expect({ id, valid: c.irishPpsNumberValid(id) }).toEqual({ id, valid: true })
    for (const id of ['1234567A', '6433435E', '1234567FB', '1234567']) expect({ id, valid: c.irishPpsNumberValid(id) }).toEqual({ id, valid: false })
  })

  it('a British national insurance number has no check digit, but letters that nobody gets', () => {
    expect(c.nationalInsuranceNumberValid('AB123456C')).toBe(true)
    for (const id of ['QQ123456C', 'BG123456A', 'AO123456A', 'AB123456E', 'AB12345C']) expect({ id, valid: c.nationalInsuranceNumberValid(id) }).toEqual({ id, valid: false })
  })

  it('a British taxpayer reference is checked by its first digit', () => {
    expect(c.britishTaxReferenceValid('1955839661')).toBe(true)
    expect(Array.from('023456789').filter((x) => c.britishTaxReferenceValid(`${x}955839661`))).toEqual([])
    expect(c.britishTaxReferenceValid('195583966')).toBe(false)
  })

  it('an American taxpayer number begins with a 9 and has a group that is given out', () => {
    expect(c.taxpayerNumberValid('912903456')).toBe(true)
    for (const id of ['912934567', '812903456', '912660000'.slice(0, 8)]) expect({ id, valid: c.taxpayerNumberValid(id) }).toEqual({ id, valid: false })
  })

  it('a second pension number of one day, and a day that does not exist', () => {
    expect(c.germanPensionNumberValid('15320649C103')).toBe(false)
    expect(c.germanPensionNumberValid('15990649C103')).toBe(false)
  })

  it('a card for health insurance begins with 80 and passes the check of a bank card', () => {
    const first = '8027600000000000001'
    const last = Array.from('0123456789').filter((x) => c.luhnValid(first + x))
    expect(last).toHaveLength(1)
    expect(c.healthCardValid(first + last[0]!)).toBe(true)
    expect(c.healthCardValid(`81${(first + last[0]!).slice(2)}`)).toBe(false)
  })

  it('travel documents: the example of the ICAO', () => {
    expect(c.documentCheckDigit('L898902C3')).toBe(6)
    expect(c.documentCheckDigit('740812')).toBe(2)
    expect(c.documentCheckDigit('120415')).toBe(9)
  })

  it('days and addresses of computers', () => {
    expect([c.dayExists(29, 2), c.dayExists(30, 2), c.dayExists(31, 4), c.dayExists(0, 1), c.dayExists(1, 13)]).toEqual([true, false, false, false, false])
    expect(c.ipv4Parts('192.168.0.1')).toEqual([192, 168, 0, 1])
    for (const text of ['192.168.0', '192.168.0.256', '192.168.00.1', '192.168.0.1.1', 'a.b.c.d']) expect({ text, parts: c.ipv4Parts(text) }).toEqual({ text, parts: null })
  })
})
