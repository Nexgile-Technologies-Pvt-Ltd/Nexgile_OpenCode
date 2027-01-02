import { describe, expect, test } from 'bun:test'
import { aboutPhone, callingCodeOf, COUNTRIES_WITH_PHONES } from '@nexgile/agent-spec/telephones'
import { allPlaces } from '../../night-rest/places.ts'
import { Telephones, telephonesSchema, type TelephonesRule } from '../index.ts'

const phonesOf = (said: TelephonesRule, timeZone = 'Europe/Berlin', holidays?: string) => new Telephones({ of: () => ({ said, timeZone, holidays }) })

describe('where a number without a country is at home', () => {
  test('is what somebody has said, then the country of the public holidays, then that of the clock', () => {
    expect(phonesOf({ home: 'CH' }, 'Europe/Berlin', 'at-9').homeOf('a')).toEqual({ country: 'CH', isSaid: true })
    expect(phonesOf({}, 'Europe/Berlin', 'at-9').homeOf('a')).toEqual({ country: 'AT', isSaid: false })
    for (const [zone, country] of [['Europe/Berlin', 'DE'], ['Asia/Kolkata', 'IN'], ['Asia/Calcutta', 'IN'], ['Europe/Kyiv', 'UA'], ['America/Argentina/Buenos_Aires', 'AR'], ['America/Chicago', 'US'], ['America/Toronto', 'CA'], ['Australia/Melbourne', 'AU'], ['Europe/Zurich', 'CH'], ['America/Los_Angeles', 'US'], ['Asia/Tokyo', 'JP']] as const) expect([zone, phonesOf({}, zone).homeOf('a')]).toEqual([zone, { country, isSaid: false }])
  })
  test('nobody can tell it from a clock that belongs to no country', () => expect(phonesOf({}, 'UTC').homeOf('a')).toBeNull())
})

describe('what a telephone reaches', () => {
  const sms = { id: 'send-sms', title: 'Send a text message', connection: 'sms', operation: { operation: 'send-sms' } }
  const look = (said: TelephonesRule, to: string | string[], isOfAgent = false, action = sms) => phonesOf(said).look('a', action, { to, text: 'Hello' }, { shown: { to, text: 'Hello' }, isOfAgent, unread: [] })
  test('an action without a telephone is none of this', () => {
    expect(look({}, 'otto@northwind.test')).toBeNull()
    const saves = { id: 'create-customer', title: 'Save a customer', connection: 'shop', operation: { operation: 'create-customer' } }
    expect(phonesOf({ countries: ['DE'] }).look('a', saves, { name: 'Otto', phone: '+269 321 2345' }, { shown: {}, isOfAgent: false, unread: [] })).toBeNull()
  })
  test('each of a list stands at its place', () => {
    expect(look({}, ['+49 171 2345678', '0664 1234567', '+49 900 1234567'])!.reached).toEqual([
      { path: '/to/0', country: 'DE', kind: 'mobile' },
      { path: '/to/1', country: 'DE', kind: 'landline', isHome: true },
      { path: '/to/2', country: 'DE', kind: 'costly' },
    ])
  })
  test('one reason for each rule, whatever number of telephones it is about', () => {
    const { asks, refused } = look({ home: 'DE', countries: ['DE'] }, ['+49 900 1234567', '+269 321 2345', '+269 321 2346', '+43 664 1234567', '870 773 123 456', '+49 171 2345678'])!
    expect(asks.map(({ reason }) => reason)).toEqual([
      'It reaches a telephone that costs more than an ordinary call: Germany (DE), no country. A person decides.',
      'It reaches a telephone in a country that this area has not named: Comoros (KM), Austria (AT). A person decides.',
    ])
    expect(refused).toBeNull()
  })
  test('the country of a number without one is always reached, and a number that is named too, in any way of writing it', () => {
    expect(look({ home: 'DE', countries: ['AT'] }, '0171 2345678')!.asks).toEqual([])
    expect(look({ costly: 'refuse', numbers: ['0049 900 / 123 45 67'] }, '+49 (0)900 1234567')).toMatchObject({ asks: [], refused: null })
  })
  test('a landline that gets a text: an agent hears it, and a step of a workflow goes on', () => {
    expect(look({}, '+49 30 1234567', true)!.odd).toEqual([{ path: '/to', address: '+49 30 1234567', near: [], phone: { is: 'landline', country: 'DE' } }])
    expect(look({}, '+49 30 1234567')!.odd).toEqual([])
    expect(look({}, '+49 30 1234567', true, { ...sms, id: 'start-call', title: 'Call somebody' })!.odd).toEqual([])
  })
})

test('the setting takes only what can be meant', () => {
  const problem = (value: unknown): string => telephonesSchema.safeParse(value).error?.issues[0]?.message ?? 'right'
  expect([{}, { home: 'DE' }, { home: 'DE', countries: ['DE', 'AT'], beyond: 'refuse', costly: 'refuse', numbers: ['+49 180 1234567'] }].map(problem)).toEqual(['right', 'right', 'right'])
  expect([{ home: 'de' }, { home: 'XX' }, { countries: [] }, { countries: ['DE', 'DE'] }, { beyond: 'ask' }, { numbers: ['0180 1234567'] }].map(problem)).toEqual([
    expect.stringContaining('is no country with telephones'), expect.stringContaining('is no country with telephones'), expect.stringContaining('names no country'), 'names a country twice', expect.stringContaining('no country is named'), expect.stringContaining('is no telephone number with its country'),
  ])
})

test('the countries are those whose clocks the Runtime knows, so that no number is in two of them', () => {
  const wrong: string[] = []
  for (const [digits, { country }] of allPlaces()) {
    const about = aboutPhone(digits.padEnd(11, '2'))?.country ?? null
    // Canada has the same first digit as the United States, and only this table knows its towns
    if (about !== country && !(country === 'US' && about === 'CA')) wrong.push(`${digits}: ${country}, not ${about}`)
    if (COUNTRIES_WITH_PHONES.has(country) && callingCodeOf(country) === null) wrong.push(country)
  }
  expect(wrong).toEqual([])
})
