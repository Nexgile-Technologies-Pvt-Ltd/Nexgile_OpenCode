import { expect, test } from 'bun:test'
import { LOCALES } from '../../i18n/all.ts'
import { markNames, marksOf, noAskedOf, noMeantBy, NO_TO, pathToNewNo, pathToNoes } from '../said-no.ts'

const who = (contact: string | null, texts: string[] = [], name: string | null = null) => ({ who: { name, contact, texts } }) as unknown as Parameters<typeof marksOf>[0]

test('of a request only addresses and numbers are proposed, each once, and never a name', () => {
  expect(marksOf(who(' kim@example.test ', ['KD-20417', '+49 30 5550 1234', 'Kim Example', 'kim@example.test'], 'Kim Example'))).toEqual([
    { kind: 'email', is: 'kim@example.test' }, { kind: 'number', is: 'KD-20417' }, { kind: 'phone', is: '+49 30 5550 1234' },
  ])
  expect(marksOf(who('0049 30 5550-1234'))).toEqual([{ kind: 'phone', is: '0049 30 5550-1234' }])
  // nothing that says which person it is: a street, a short number, half an address, nothing at all
  for (const text of ['12 Mill Lane', '417', 'kim@', '@example', '', '   ', 'Kim']) expect(marksOf(who(text))).toEqual([])
  expect(marksOf({ who: null } as unknown as Parameters<typeof marksOf>[0])).toEqual([])
  expect(marksOf(who(null, Array.from({ length: 14 }, (_, at) => `KD-${1000 + at}`)))).toHaveLength(10)
})

test('the address of the page says what is seen, and what nobody can have meant is left out', () => {
  const read = (text: string) => noAskedOf(new URLSearchParams(text))
  expect(read('')).toEqual({ state: 'open', what: '', search: '', after: '' })
  expect(read('state=over&what=use&search=%20kim%40example.test%20&after=12')).toEqual({ state: 'over', what: 'use', search: 'kim@example.test', after: '12' })
  expect(read('state=gone&what=constructor&after=-1')).toEqual({ state: 'open', what: '', search: '', after: '' })
  for (const what of NO_TO) expect(read(pathToNoes('credit', { what, search: 'a+b@example.test', after: '3' }).split('?')[1]!)).toEqual({ state: 'open', what, search: 'a+b@example.test', after: '3' })
  expect([pathToNoes('credit'), pathToNoes('credit', { state: 'over' }), pathToNewNo('credit'), pathToNewNo('credit', 12)]).toEqual(['areas/credit/requests/said-no', 'areas/credit/requests/said-no?state=over', 'areas/credit/requests/said-no/new', 'areas/credit/requests/said-no/new?request=12'])
})

test('a request that no program decides, and one that nothing more is done, say what is meant', () => {
  expect([noMeantBy('no_automation'), noMeantBy('limit'), noMeantBy('copy'), noMeantBy('constructor' as 'copy')]).toEqual(['decide', 'use', null, null])
})

test('by what somebody is known stands in one sentence, each kind once', () => {
  const t = (key: string) => LOCALES.en[key as keyof typeof LOCALES.en]
  expect(markNames({ t: t as never, language: 'en' }, ['email', 'number', 'email', 'phone'])).toBe('email address, telephone number, and number')
})
