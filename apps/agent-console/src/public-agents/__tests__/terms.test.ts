import { expect, test } from 'bun:test'
import { textsOf } from '../../i18n/all.ts'
import { draftOf, firstOf, freeName, hasTerms, newDraft, problemsOf, sitesIn, type TermsDraft, termsIn } from '../terms.ts'
import type { Choice, OpenedAgent } from '../words.ts'

const USUAL = { perVisitor: 30, perNetwork: 200, dayUsd: '10', keepDays: 30 }
const choice = (more: Partial<Choice> = {}): Choice => ({ package: 'lamp-help', packageTitle: 'Help', agent: 'help', name: 'Help for the shop', keepDays: null, ...more }) as Choice
const draft = (more: Partial<TermsDraft> = {}): TermsDraft => ({ ...newDraft(USUAL, choice(), []), sites: 'https://shop.example', ...more })
const problems = (more: Partial<TermsDraft>) => {
  const read = termsIn(draft(more))
  return 'problems' in read ? Object.fromEntries(Object.entries(read.problems).map(([field, { text }]) => [field, text])) : null
}
const terms = (more: Partial<TermsDraft> = {}) => {
  const read = termsIn(draft(more))
  if ('problems' in read) throw new Error(JSON.stringify(read.problems))
  return read.terms
}

test('a new one begins as a window, with the usual limits, and keeps talks no longer than its package says', () => {
  expect(newDraft(USUAL, choice(), [])).toEqual({ name: 'help', byLink: false, byWindow: true, byA2a: false, sites: '', perVisitor: '30', perNetwork: '200', forAll: '', dayUsd: '10', keepDays: '30' })
  expect(newDraft(USUAL, choice({ keepDays: 7 }), ['help'])).toMatchObject({ name: 'help-2', keepDays: '7' })
  expect(newDraft(USUAL, undefined, []).name).toBe('')
})

test('a name for the address is free, short and made of what an address can have', () => {
  expect([freeName('Help Desk', []), freeName('help', ['help', 'help-2', 'help-4']), freeName('_x_', []), freeName('a'.repeat(80), [])]).toEqual(['help-desk', 'help-3', 'x', 'a'.repeat(60)])
})

test('websites stand on lines of their own, or behind a comma, as they are pasted', () => {
  expect(sitesIn(' https://shop.example\r\n\nhttps://*.lamps.example, http://localhost:5180;shop.test ')).toEqual(['https://shop.example', 'https://*.lamps.example', 'http://localhost:5180', 'shop.test'])
})

test('what is right goes to the Runtime as numbers and an exact amount', () => {
  expect(terms({ forAll: '1,500', perNetwork: '2.000' })).toMatchObject({ forAll: 1500, perNetwork: 2000 })
  expect(terms({ name: ' lamps ', byLink: true, perVisitor: ' 5 ', forAll: '900', dayUsd: '10,50' })).toEqual({
    name: 'lamps', byLink: true, byWindow: true, byA2a: false, sites: ['https://shop.example'], perVisitor: 5, perNetwork: 200, forAll: 900, dayUsd: '10.50', keepDays: 30,
  })
  expect(terms({ byWindow: false, byLink: true, sites: 'no website at all' })).toMatchObject({ sites: [], byWindow: false })
})

test('each field says what is wrong in it, and the first of them gets the keyboard', () => {
  expect(problems({ name: 'Hilfe & mehr', byWindow: false, perVisitor: '0', perNetwork: '1.5', forAll: 'many', dayUsd: '-1', keepDays: '99999' })).toEqual({
    name: 'public.wrong.name', doors: 'public.wrong.doors', perVisitor: 'public.wrong.number', perNetwork: 'public.wrong.number', forAll: 'public.wrong.number', dayUsd: 'public.wrong.amount', keepDays: 'public.wrong.number',
  })
  expect([problems({ sites: ' ' }), problems({ sites: 'shop' }), problems({ sites: 'https://*.example' }), problems({ sites: 'https://user:word@shop.example' })]).toEqual([
    { sites: 'public.wrong.sites.none' }, { sites: 'public.wrong.sites' }, { sites: 'public.wrong.sites' }, { sites: 'public.wrong.sites' },
  ])
  expect(problems({ sites: Array.from({ length: 51 }, (_, at) => `https://s${at}.example`).join('\n') })).toEqual({ sites: 'public.wrong.sites.many' })
  for (const dayUsd of ['', '0', '0,00', 'ten', '1e3', '1.000,50', '100000.01', '1.1234567']) expect(problems({ dayUsd })).toEqual({ dayUsd: 'public.wrong.amount' })
  for (const dayUsd of ['1.500', ' 1,500 ']) expect(problems({ dayUsd })).toEqual({ dayUsd: 'inbox.field.unclear' })
  expect([firstOf({ keepDays: { text: 'public.wrong.number' }, sites: { text: 'public.wrong.sites' } }), firstOf({})]).toEqual(['sites', undefined])
  // what is said can be said in both languages
  const read = termsIn(draft({ sites: 'shop', perVisitor: '0' }))
  for (const language of ['en', 'de'] as const) for (const { text, values } of Object.values('problems' in read ? read.problems : {})) expect(textsOf(language).t(text, values)).not.toMatch(/\{\{|public\./)
})

test('only a name that is taken is a matter of a field, whatever else the Runtime says', () => {
  expect(problemsOf({ fields: [{ field: 'name', code: 'taken', message: '' }] })).toEqual({ name: { text: 'public.wrong.name.taken' } })
  expect(problemsOf({ fields: [{ field: 'name', code: 'other', message: '' }] })).toEqual({})
})

test('after a lost answer the page knows its own change again, however the Runtime writes the numbers and the websites', () => {
  const mine = terms({ sites: 'https://b.example\nHTTPS://A.example/', dayUsd: '10,50' })
  const there = { ...mine, sites: ['https://a.example', 'https://b.example'], dayUsd: '10.5' } as unknown as OpenedAgent
  expect(hasTerms(there, mine)).toBe(true)
  expect([hasTerms({ ...there, perVisitor: 31 }, mine), hasTerms({ ...there, sites: ['https://a.example'] }, mine), hasTerms({ ...there, dayUsd: '10' }, mine)]).toEqual([false, false, false])
  // and the form of a change that nobody has touched changes nothing
  const again = termsIn(draftOf(there))
  expect('terms' in again && hasTerms(there, again.terms)).toBe(true)
})
