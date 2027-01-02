/** What an administrator writes about who reads the pages of an area, and the two settings that come of it. */
import { describe, expect, test } from 'bun:test'
import { missingIn, placesOf, readingDraft, readingValue, serviceDraft, serviceValue, wrongIn } from '../draft.ts'
import { type Choice, kindsOf, measuredOf, type PageReading, type ReadingTest, runningOf, type Service } from '../known.ts'

const service = (more: Partial<Service> = {}): Service => ({
  id: 'google-document-ai', title: 'Google Document AI', vendor: 'Google', addressExample: 'https://eu-documentai.googleapis.com', needsAddress: false,
  fields: [
    { name: 'region', example: 'eu', choices: ['eu', 'us'], isOptional: false, onlyWith: null }, { name: 'version', example: 'stable', choices: [], isOptional: true, onlyWith: null },
    { name: 'client', example: '1111', choices: [], isOptional: true, onlyWith: ['machine'] },
  ],
  signIn: ['key', 'machine'], keyAt: 'https://example.test', keyForm: 'service_account', pricesAt: 'https://example.test', finds: ['handwriting', 'table'], extras: ['formulas', 'ticks'], usualExtras: ['formulas'], mostExtras: 1,
  whyNot: null, now: null, change: null, ...more,
})
const SETTING: PageReading['setting'] = { level: 'text', by: 'here', sends: 'checked', moneyOfDay: '5.00', moneyOfFile: '2.00', pagesOfFile: 100, atOnce: 4, change: null }
const choice = (by: string, why: Choice['why'] = null): Choice => ({ by, reader: { kind: by === 'here' ? 'here' : 'model', name: by, model: null, title: null, goesTo: null }, usdOfPage: null, why }) as Choice
const testOf = (more: Partial<ReadingTest>): ReadingTest => ({ id: 't', state: 'done', isNow: true, score: { kinds: [], madeUp: 0 }, ...more }) as ReadingTest

describe('a service that reads pages', () => {
  test('nothing filled in: every field that it needs says so, and the ones for another way of signing in stay away', () => {
    const draft = serviceDraft(service(), 'en')
    expect(draft).toMatchObject({ signIn: 'key', keyIn: null, extras: ['formulas'], isAgreed: false })
    expect(placesOf(service(), 'key').map(({ name }) => name)).toEqual(['region', 'version'])
    expect(placesOf(service(), 'machine').map(({ name }) => name)).toEqual(['region', 'version', 'client'])
    expect(Object.fromEntries(missingIn(service(), draft))).toEqual({ region: 'reads.field.missing', key: 'reads.key.missing', price: 'reads.price.missing', agreed: 'reads.yes.missing' })
    expect([...missingIn(service({ needsAddress: true, fields: [] }), { ...draft, signIn: 'machine' }).keys()]).toEqual(['address', 'price', 'agreed'])
    expect(missingIn(service(), { ...draft, keyIn: 'vault' }).get('key')).toBe('reads.key.place.missing')
  })

  test('the setting has only what somebody has filled in, with the price as a number of the files has it', () => {
    const draft = { ...serviceDraft(service(), 'de'), address: ' ', place: { region: ' eu ', version: '', client: 'left over from another sign-in' }, keyIn: 'named' as const, keyAt: 'scan-key', price: '7,50', isAgreed: true }
    expect(missingIn(service(), draft).size).toBe(0)
    expect(serviceValue(service(), draft)).toEqual({ place: { region: 'eu' }, signIn: 'key', key: { named: 'scan-key' }, extras: ['formulas'], priceOf1000: '7.50', pagesLeaveTheNetwork: true })
    // the key of before does not go along when the machine signs in by itself
    expect(serviceValue(service(), { ...draft, signIn: 'machine' })).toEqual({ place: { region: 'eu', client: 'left over from another sign-in' }, signIn: 'machine', extras: ['formulas'], priceOf1000: '7.50', pagesLeaveTheNetwork: true })
  })

  test('one that is connected comes back as it is, and the yes is given anew', () => {
    const now = { address: 'https://eu-documentai.googleapis.com', place: { region: 'eu' }, signIn: 'key' as const, key: { in: 'vault' as const, at: 'agents/scan#key' }, extras: [], priceOf1000: '1.5' }
    const draft = serviceDraft(service({ now }), 'de')
    expect(draft).toEqual({ address: '', place: { region: 'eu' }, signIn: 'key', keyIn: 'vault', keyAt: 'agents/scan#key', extras: [], price: '1,5', isAgreed: false })
    expect(serviceValue(service({ now }), draft)).toMatchObject({ key: { vault: 'agents/scan#key' }, priceOf1000: '1.5' })
    expect(serviceDraft(service({ now, needsAddress: true }), 'en').address).toBe(now.address)
  })
})

describe('who reads the pages, and for how much', () => {
  test('comes back unchanged when nobody writes anything', () => {
    const { change: _, ...before } = SETTING
    for (const language of ['en', 'de'] as const) expect(readingValue(readingDraft(SETTING, language), SETTING)).toEqual(before)
  })

  test('money counts only for whoever costs some, and what the form does not show stays as it was', () => {
    const draft = { ...readingDraft(SETTING, 'en'), moneyOfDay: 'much', atOnce: '0' }
    expect(wrongIn(draft, choice('here')).size).toBe(0)
    expect(readingValue(draft, SETTING)).toMatchObject({ by: 'here', moneyOfDay: '5.00', atOnce: 4 })
    expect(Object.fromEntries(wrongIn({ ...draft, by: 'main' }, choice('main')))).toEqual({ moneyOfDay: 'reads.price.wrong', atOnce: 'reads.atOnce.wrong' })
    expect(readingValue({ ...draft, by: 'main', moneyOfDay: '7.5', atOnce: '10', isAll: true, level: 'itself' }, SETTING)).toMatchObject({ by: 'main', moneyOfDay: '7.5', atOnce: 10, sends: 'all', level: 'itself' })
  })

  test('a reader that cannot read now is refused, except where only the words are read', () => {
    const draft = { ...readingDraft(SETTING, 'en'), level: 'everything' as const }
    expect(wrongIn(draft, choice('here', 'no_folder')).get('by')).toBe('reads.by.missing')
    expect(wrongIn({ ...draft, level: 'text' }, choice('here', 'no_folder')).size).toBe(0)
    expect(wrongIn(draft, undefined).get('by')).toBe('reads.by.missing')
    for (const pagesOfFile of ['', '0', '1001', '1.5', '-3', 'ten']) expect(wrongIn({ ...draft, pagesOfFile }, choice('here')).get('pagesOfFile'), pagesOfFile).toBe('reads.pagesOfFile.wrong')
    for (const pagesOfFile of ['1000', '1,000']) expect([wrongIn({ ...draft, pagesOfFile }, choice('here')).size, readingValue({ ...draft, pagesOfFile }, SETTING)['pagesOfFile']]).toEqual([0, 1000])
  })
})

test('the newest test of whoever reads now counts, and only what stood on the pages is shown', () => {
  const tests = [testOf({ id: 'runs', state: 'running' }), testOf({ id: 'stopped', state: 'stopped' }), testOf({ id: 'other', isNow: false }), testOf({ id: 'mine' }), testOf({ id: 'older' })]
  expect([measuredOf(tests)?.id, runningOf(tests)?.id, measuredOf([]), runningOf(tests.slice(1))]).toEqual(['mine', 'runs', null, null])
  expect(kindsOf({ kinds: [{ kind: 'tables', right: 0, all: 0 }, { kind: 'charts', right: 0, all: 3 }] })).toEqual([{ kind: 'charts', right: 0, all: 3 }])
})
