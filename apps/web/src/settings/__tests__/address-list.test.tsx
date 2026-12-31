/**
 * CTL-4 (#2384): what the card "Only from these addresses" reads, says and sends, with the English sentences. The page with the real API:
 * `apps/web/e2e/address-list.e2e.ts`.
 */
import { describe, expect, test } from 'bun:test'
import { ADDRESS_LIST_LIMITS, type AddressEntry, type AddressList, AddressList as AddressListSchema, type AddressRefusal, PlatformApiError, SetAddressListBody } from '@nexgile/platform-client'
import { en, render, textOf } from '../../specs/__tests__/fixtures'
import { YouAre } from '../pages/address-list/AddressListCard'
import {
  bodyOf, callerWords, deviceWords, entryFor, groupNames, groupsWithout, isInside, matching, rangeFor, readLines, shownRange, whenWords, withAnywhere, withAsk, withChanged, withMode, withMore, without,
  youIn,
} from '../pages/address-list/model'
import { listProblem } from '../pages/address-list/problems'

const OFFICE: AddressEntry = { range: '192.0.2.0/24', name: 'Office', for: ['people', 'tokens'] }
const OFFICE6: AddressEntry = { range: '2001:db8:40::/48', name: 'Office, IPv6', for: ['people', 'tokens'] }
const BUILD: AddressEntry = { range: '198.51.100.7/32', name: 'Build server', for: ['service_tokens'] }
const list = (over: Partial<AddressList> = {}): AddressList =>
  AddressListSchema.parse({ version: 3, mode: 'watch', entries: [BUILD, OFFICE, OFFICE6], anywhere: [], ask: '', since: '2026-12-03T09:00:00.000Z', changed: null, you: '192.0.2.31', ...over })
const t = en as never
const said = (over: Partial<AddressList>) => textOf(render(<YouAre list={list(over)} onAdd={() => {}} />)).replaceAll(/\s+/g, ' ').replaceAll(/ (?=[.,])/g, '').trim()

describe('what somebody types or pastes', () => {
  const read = (text: string, name = '') => {
    const { entries, faults, needsName } = readLines(text, name)
    return { entries: entries.map((one) => `${one.range.text} ${one.name}`), faults: faults.map((one) => `${one.line} ${one.problem}`), needsName }
  }

  test('one to a line, with a name behind it or in front, as people have them in files and tables', () => {
    expect(read(['203.0.113.7', '203.0.113.0/24 Office Berlin', '2001:DB8:1::/48\tVPN', 'Home of the CI,198.51.100.7', '"192.0.2.0/24";"Lab, 2nd floor"', '', '  ', '10.1.0.0/16 # inside'].join('\r\n'), 'Rest').entries).toEqual([
      '203.0.113.7/32 Rest', '203.0.113.0/24 Office Berlin', '2001:db8:1::/48 VPN', '198.51.100.7/32 Home of the CI', '192.0.2.0/24 Lab, 2nd floor', '10.1.0.0/16 inside',
    ])
  })

  test('what cannot be read is named with its line and why, and the rest is read', () => {
    expect(read('203.0.113.7 a\nhello world\n203.0.113.0/33 b\n0.0.0.0/0 all\n010.0.0.1 c\n::/0\nfe80::1%eth0 d')).toEqual({
      entries: ['203.0.113.7/32 a'],
      faults: ['2 not_an_address', '3 prefix', '4 everything', '5 not_an_address', '6 everything', '7 not_an_address'],
      needsName: false,
    })
  })

  test('the same range twice is one, bits behind the prefix are dropped, and a mapped address is one of version 4', () => {
    expect(read('192.0.2.7/24 a\n192.0.2.0/24 b\n::ffff:192.0.2.1 c').entries).toEqual(['192.0.2.0/24 a', '192.0.2.1/32 c'])
  })

  test('a line without a name needs one; one that is too long, or that has signs nobody sees, is told', () => {
    expect(read('203.0.113.7').needsName).toBe(true)
    expect(read('203.0.113.7', '  VPN ').entries).toEqual(['203.0.113.7/32 VPN'])
    expect(read(`203.0.113.7 ${'x'.repeat(ADDRESS_LIST_LIMITS.nameChars + 1)}\n203.0.113.8 a\u202eb`).faults).toEqual(['1 long_name', '2 odd_name'])
  })

  test('a thousand lines take no time that somebody notices', () => {
    const text = Array.from({ length: 1000 }, (_, i) => `10.${i >> 8}.${i & 255}.0/24 Site ${i}`).join('\n')
    const from = performance.now()
    expect(readLines(text, '').entries).toHaveLength(1000)
    expect(performance.now() - from).toBeLessThan(250)
  })
})

describe('a change of the list', () => {
  test('each one sends the whole list with the version it changes, and the platform takes it', () => {
    for (const change of [withMode('on'), withAsk('IT desk'), withAnywhere('tokens', true), withMore([{ ...OFFICE, range: '203.0.113.0/24' }]), withChanged(OFFICE.range, { ...OFFICE, name: 'Berlin' }), without(BUILD.range)]) {
      const body = change(list())
      expect(SetAddressListBody.parse(body)).toEqual(body)
      expect(body.version).toBe(3)
    }
    expect(bodyOf(list())).not.toHaveProperty('you')
  })

  test('a range that is there already keeps its name and is for more', () => {
    const { entries } = withMore([{ range: BUILD.range, name: 'New name', for: ['people'] }, { range: '203.0.113.0/24', name: 'VPN', for: ['people'] }])(list())
    expect(entries.map((one) => [one.name, one.for])).toEqual([['Build server', ['people', 'service_tokens']], ['Office', OFFICE.for], ['Office, IPv6', OFFICE6.for], ['VPN', ['people']]])
  })

  test('done again on the list of somebody else, it keeps theirs: a changed range that they took out comes back', () => {
    const theirs = list({ version: 4, entries: [BUILD] })
    expect(withChanged(OFFICE.range, { ...OFFICE, name: 'Berlin' })(theirs)).toMatchObject({ version: 4, entries: [BUILD, { ...OFFICE, name: 'Berlin' }] })
    expect(without(OFFICE.range)(theirs).entries).toEqual([BUILD])
  })

  test('a group stands once under "From anywhere", in the usual order', () => {
    expect(withAnywhere('people', true)(list({ anywhere: ['tokens', 'service_tokens'] })).anywhere).toEqual(['people', 'tokens', 'service_tokens'])
    expect(withAnywhere('people', true)(list({ anywhere: ['people'] })).anywhere).toEqual(['people'])
    expect(withAnywhere('people', false)(list({ anywhere: ['people', 'tokens'] })).anywhere).toEqual(['tokens'])
  })

  test('the groups that a list would refuse as a whole', () => {
    expect(groupsWithout(list())).toEqual([])
    expect(groupsWithout(list({ entries: [OFFICE] }))).toEqual(['service_tokens'])
    expect(groupsWithout(list({ entries: [], anywhere: ['tokens'] }))).toEqual(['people', 'service_tokens'])
  })
})

describe('where whoever reads the page is', () => {
  test('inside, outside, from anywhere, and nobody knows', () => {
    expect(said({})).toBe('You are at 192.0.2.31, inside “Office”. You would not lock yourself out.')
    expect(said({ you: '203.0.113.9' })).toBe('You are at 203.0.113.9, which is in no range for people. A list that is on would refuse you. Add this address')
    expect(said({ you: '203.0.113.9', anywhere: ['people'] })).toBe('You are at 203.0.113.9. People may come from anywhere, so you would not lock yourself out.')
    expect(said({ you: null })).toBe('Nobody can see from which address you come. A list that is on would refuse you.')
    expect(said({ you: '203.0.113.9', entries: [] })).toBe('You are at 203.0.113.9. Add this address')
  })

  test('a range for tokens alone lets no person in, and the narrowest of several names the place', () => {
    expect(youIn(list({ you: '198.51.100.7' })).kind).toBe('outside')
    expect(youIn(list({ entries: [OFFICE, { range: '192.0.2.16/28', name: 'Second floor', for: ['people'] }] }))).toEqual({ kind: 'inside', at: '192.0.2.31', name: 'Second floor' })
    expect(entryFor([OFFICE, BUILD], 'service_tokens', '198.51.100.7')?.name).toBe('Build server')
    expect(entryFor([OFFICE, BUILD], 'tokens', '198.51.100.7')).toBeNull()
  })

  test('what is offered for an address: itself, and for IPv6 its network, whose end stays the same', () => {
    expect([rangeFor('203.0.113.9'), rangeFor('2001:db8:40:7:1234:5678:9abc:def0')]).toEqual(['203.0.113.9', '2001:db8:40:7::/64'])
  })
})

describe('the words of a row', () => {
  test('one address stands without its prefix, and the groups as one sentence', () => {
    expect([shownRange(BUILD.range), shownRange(OFFICE.range), shownRange('2001:db8::1/128'), shownRange('2001:db8::/32')]).toEqual(['198.51.100.7', '192.0.2.0/24', '2001:db8::1', '2001:db8::/32'])
    expect([groupNames(['people', 'tokens'], t, 'en'), groupNames(['service_tokens'], t, 'en')]).toEqual(['People, tokens', 'Service tokens'])
    expect([isInside('10.1.0.0/16'), isInside(OFFICE.range), isInside('fd00::/8')]).toEqual([true, false, true])
  })

  test('a search finds a range by what stands in it, by its name, by the group, and by an address that it has', () => {
    const { entries } = list()
    const found = (text: string) => matching(entries, text, t, 'en').map((one) => one.name)
    expect([found('office'), found('2001'), found('198.51'), found('service'), found('192.0.2.200'), found('192.0.3.1'), found('  ')]).toEqual([
      ['Office', 'Office, IPv6'], ['Office, IPv6'], ['Build server'], ['Build server'], ['Office'], [], ['Build server', 'Office', 'Office, IPv6'],
    ])
  })

  const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1'
  const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36'
  test('with what somebody came, in few words', () => {
    expect([deviceWords(IPHONE, t), deviceWords(WINDOWS, t), deviceWords('curl/8.5.0', t), deviceWords('nightly-build/2.1 (linux)', t), deviceWords(null, t), deviceWords(' ', t)]).toEqual([
      'a phone, Safari', 'Chrome on Windows', 'curl', 'nightly-build/2.1', null, null,
    ])
  })

  const refusal = (over: Partial<AddressRefusal>) => ({ group: 'people', person: { id: 'x', name: 'Gina' }, token: null, ...over }) as AddressRefusal
  test('who came: the person, or the token with its name', () => {
    expect([
      callerWords(refusal({}), t), callerWords(refusal({ person: null }), t), callerWords(refusal({ group: 'tokens', token: 'laptop' }), t), callerWords(refusal({ group: 'tokens' }), t),
      callerWords(refusal({ group: 'service_tokens', token: 'nightly' }), t), callerWords(refusal({ group: 'service_tokens', person: null }), t),
    ]).toEqual(['Gina', 'Somebody without a name', '“laptop” of Gina', 'A token of Gina', 'Token “nightly”', 'Service tokens'])
  })

  test('today the hour alone, else the day too', () => {
    const now = new Date(2026, 11, 31, 12).getTime()
    expect(whenWords(new Date(2026, 11, 31, 8, 14).toISOString(), now, 'en').replaceAll(/\s/g, ' ')).toBe('8:14 AM')
    expect(whenWords(new Date(2026, 11, 30, 8, 14).toISOString(), now, 'en').replaceAll(/\s/g, ' ')).toBe('Dec 30, 2026, 8:14 AM')
  })
})

test('each refusal of the platform says what to do, and never the word "conflict"', () => {
  const words = (code: string, details?: unknown) => {
    const { key, values } = listProblem(new PlatformApiError({ status: 409, code: code as never, message: 'x', routeId: 'addressList.set', details }), t)
    return en(key, values)
  }
  expect(words('conflict', { reason: 'changed_meanwhile' })).toStartWith('Somebody else changed the list a moment ago.')
  expect(words('conflict', { reason: 'locks_you_out', address: '203.0.113.9' })).toBe('This would lock you out: you are at 203.0.113.9, which is in no range for people. Add it first.')
  expect(words('conflict', { reason: 'locks_you_out', address: null })).toBe('This would lock you out: nobody can see from which address you come.')
  expect(words('conflict', { reason: 'group_without_range', groups: ['tokens', 'service_tokens'] })).toBe('This would refuse everybody of tokens and service tokens: no range is for them. Add one, or tick them under “From anywhere”.')
})
