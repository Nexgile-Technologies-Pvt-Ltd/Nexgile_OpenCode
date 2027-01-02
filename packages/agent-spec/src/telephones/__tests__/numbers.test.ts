import { describe, expect, test } from 'bun:test'
import { aboutPhone, atHomeIn, callingCodeOf, COUNTRIES_WITH_PHONES, type PhoneKind } from '../index.ts'

const about = (digits: string): string => ((is) => (is === null ? 'none' : `${is.country} ${is.kind}`))(aboutPhone(digits))

describe('what a number says about itself', () => {
  test.each<[string, string, string | null, PhoneKind | null]>([
    ['a mobile telephone in Germany', '491712345678', 'DE', 'mobile'],
    ['a landline in Berlin', '49301234567', 'DE', 'landline'],
    ['0900, 0180 and 0137 in Germany', '499001234567', 'DE', 'costly'],
    ['0180', '491805123456', 'DE', 'costly'],
    ['0137', '491371234567', 'DE', 'costly'],
    ['a mobile telephone in Austria', '436641234567', 'AT', 'mobile'],
    ['0930 in Austria', '43930123456', 'AT', 'costly'],
    ['a mobile telephone in Switzerland', '41791234567', 'CH', 'mobile'],
    ['0900 in Switzerland', '41900123456', 'CH', 'costly'],
    ['a mobile telephone in the United Kingdom', '447712345678', 'GB', 'mobile'],
    ['09 in the United Kingdom', '449012345678', 'GB', 'costly'],
    ['a number in the United States, where both look the same', '14155550134', 'US', null],
    ['900 in the United States', '19005550134', 'US', 'costly'],
    ['a number in Canada, which has the same first digit', '14165550134', 'CA', null],
    ['one in Rome, with the zero that stays', '390612345678', 'IT', 'landline'],
    ['a mobile telephone in Italy', '393331234567', 'IT', 'mobile'],
    ['a country without a plan of ours', '2693212345', 'KM', null],
  ])('%s', (_, digits, country, kind) => expect(about(digits)).toBe(`${country} ${kind}`))

  test('numbers of no country: satellites, services that bill at the end, and a number that is free everywhere', () => {
    for (const [digits, kind] of [['870773123456', 'satellite'], ['881631234567', 'satellite'], ['882161234567', 'costly'], ['979123456789', 'costly'], ['80012345678', null]] as const) expect([digits, aboutPhone(digits)]).toEqual([digits, { country: null, kind }])
  })

  test('what begins with no country is no number of one', () => {
    for (const digits of ['', '0', '999123456']) expect([digits, about(digits)]).toEqual([digits, 'none'])
  })
})

test('every country has its digits, and a number that begins with them is there', () => {
  expect(COUNTRIES_WITH_PHONES.size).toBeGreaterThan(200)
  for (const country of COUNTRIES_WITH_PHONES) {
    const code = callingCodeOf(country)!
    expect([country, code]).toEqual([country, expect.stringMatching(/^[1-9]\d{0,3}$/)])
    expect(new Intl.DisplayNames('en', { type: 'region' }).of(country)).not.toBe(country)
  }
  expect([callingCodeOf('DE'), callingCodeOf('US'), callingCodeOf('CA'), callingCodeOf('XX'), callingCodeOf('de')]).toEqual(['49', '1', '1', null, null])
})

test('a number as one dials it at home becomes the one with its country', () => {
  for (const [written, country, is] of [
    ['0171 2345678', 'DE', '491712345678'],
    ['0664/1234567', 'AT', '436641234567'],
    ['06 1234 5678', 'IT', '390612345678'],
    ['(415) 555-0134', 'US', '14155550134'],
    ['1 415 555 0134', 'US', '14155550134'],
    ['8 912 345-67-89', 'RU', '79123456789'],
  ] as const)
    expect([written, atHomeIn(written, country)]).toEqual([written, is])
})
