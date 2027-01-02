/** How values are written on a card in a chat program (CHN-5): times of the area, both languages, and what somebody could take for something else. */
import { describe, expect, test } from 'bun:test'
import type { AskCard } from '@nexgile/agent-runtime/channels'
import { NO_FIELDS } from '@nexgile/agent-spec/values'
import { CardWriter, caseOnCard, fitted, MOST_CARD_ROWS, MOST_OF_CARD, neverOnCard, sawOn } from '../inbox/cards/values.ts'
import { fieldsOf } from '../inbox/fields.ts'

const SPACE = '\u00A0'
const writer = (now = '2026-12-28T12:00:00Z', language: 'en' | 'de' = 'en', timeZone = 'Europe/Berlin') => new CardWriter(language, timeZone, new Date(now))

describe('a time', () => {
  test('stands in the time zone of the area, also on the two days on which the clocks change', () => {
    // 29 March 2026: after 01:59 comes 03:00. 25 October 2026: 02:30 is there twice
    expect(['2026-03-29T00:59:00Z', '2026-03-29T01:00:00Z', '2026-10-25T00:30:00Z', '2026-10-25T01:30:00Z', '2026-10-25T02:00:00Z'].map((at) => writer().moment(at))).toEqual([
      '29 Mar 2026, 01:59', '29 Mar 2026, 03:00', '25 Oct 2026, 02:30', '25 Oct 2026, 02:30', '25 Oct 2026, 03:00',
    ])
    expect(writer(undefined, 'de').moment('2026-12-30T00:05:00Z')).toBe('30.12.2026, 01:05')
    expect(writer(undefined, 'en', 'America/New_York').moment('2026-12-30T00:05:00Z')).toBe('29 Dec 2026, 19:05')
  })
  test('of today is the hour alone, and today is a day of the area', () => {
    // half past midnight in Berlin
    const now = '2026-10-24T22:30:00Z'
    expect(['2026-10-24T22:05:00Z', '2026-10-24T21:59:00Z'].map((at) => writer(now).time(at))).toEqual(['00:05', '24 Oct 2026, 23:59'])
    expect(writer('2026-10-25T22:59:00Z').time('2026-10-24T22:00:00Z')).toBe('00:00')
  })
  test('of a value stands beside what the system gets, and a day has no time zone', () => {
    const fields = fieldsOf({ type: 'object', properties: { at: { type: 'string', format: 'date-time' }, wrong: { type: 'string', format: 'date-time' } } })
    expect(writer().rows({ at: '2026-10-25T01:30:59Z', wrong: 'soon' }, fields).map(({ value }) => value)).toEqual(['25 Oct 2026, 02:30 (2026-10-25T01:30:59Z)', 'soon'])
    expect(['Pacific/Kiritimati', 'America/New_York'].map((zone) => writer(undefined, 'en', zone).day('2026-12-31'))).toEqual(['31 Dec 2026', '31 Dec 2026'])
  })
})

test('the title of a card from an area for tests says so, in both languages, and no other does', () => {
  const titles = ([false, true] as const).map((isTest) => (['en', 'de'] as const).map((language) => new CardWriter(language, 'Europe/Berlin', new Date(), isTest).titled('Pay back 300 EUR')))
  expect(titles).toEqual([['Pay back 300 EUR', 'Pay back 300 EUR'], ['Test: Pay back 300 EUR', 'Test: Pay back 300 EUR']])
})

test('for somebody who works in several areas a card says which one it is from, whoever is asked', () => {
  const asked = (area: string | null, role: string | null, language: 'en' | 'de' = 'en') => new CardWriter(language, 'Europe/Berlin', new Date(), false, area).asked({ role, standIn: null, you: { asStandIn: false } })
  expect([asked('Purchasing', 'role:finance-lead'), asked('Purchasing', 'role:finance-lead', 'de'), asked('Purchasing', 'person:mia'), asked(null, 'role:finance-lead'), asked(null, null)])
    .toEqual(['finance lead is asked · Area Purchasing', 'Gefragt ist finance lead · Bereich Purchasing', 'Area Purchasing', 'finance lead is asked', null])
})

test('who is not asked, because it is about them, in both languages: each of a few, and the number of many', () => {
  const people = Array.from({ length: 6 }, (_, at) => `p${at}@acme.test`)
  const said = (many: number) => (['en', 'de'] as const).map((language) => neverOnCard(people.slice(0, many), writer(undefined, language)))
  expect(said(0)).toEqual([[], []])
  expect(said(1)).toEqual([['Not asked, because it is about them: p0@acme.test.'], ['Nicht gefragt, weil es um sie geht: p0@acme.test.']])
  expect(said(5)[0]).toEqual(['Not asked, because it is about them: p0@acme.test, p1@acme.test, p2@acme.test, p3@acme.test and p4@acme.test.'])
  expect(said(6)).toEqual([['Not asked, because it is about them: 6 people of the company.'], ['Nicht gefragt, weil es um sie geht: 6 Personen aus dem Unternehmen.']])
  // an address with a sign that nobody sees says so
  expect(neverOnCard(['y\u202E@acme.test'], writer())).toEqual(['Not asked, because it is about them: y[U+202E]@acme.test.'])
})

test('an amount in both languages, exactly as it is, however long', () => {
  const fields = fieldsOf({ type: 'object', properties: { amount: { type: 'string', format: 'decimal', currency: 'EUR' }, rate: { type: 'string', format: 'decimal' } } })
  const input = { amount: '12345678901234567.89', rate: '0.1234567890123456789' }
  expect(writer().rows(input, fields).map(({ value }) => value)).toEqual([`EUR${SPACE}12,345,678,901,234,567.89`, '0.1234567890123456789'])
  expect(writer(undefined, 'de').rows(input, fields).map(({ value }) => value)).toEqual([`12.345.678.901.234.567,89${SPACE}EUR`, '0,1234567890123456789'])
})

test('a word for nothing is told apart from somebody who has written that word', () => {
  expect(writer().rows({ a: null, b: 'nothing', c: '', d: ' An empty text ', e: [], f: 'an empty list', g: {}, h: 'something' }, NO_FIELDS).map(({ value }) => value)).toEqual(['nothing', '“nothing”', 'an empty text', '“ An empty text ”', 'an empty list', '“an empty list”', 'nothing in it', 'something'])
  expect(writer(undefined, 'de').rows({ a: null, b: 'nichts', c: 'nothing' }, NO_FIELDS).map(({ value }) => value)).toEqual(['nichts', '“nichts”', 'nothing'])
})

test('a field that the Runtime has written in says who the person is, and a text that ends like it stands in quotation marks (FIN-7)', () => {
  const fields = { ...NO_FIELDS, titles: { askedBy: 'For', itsName: 'Name' }, people: { askedBy: 'Mia Member', itsName: 'Mia Member' } }
  const input = { askedBy: 'mia@acme.test', itsName: 'Mia Member', note: 'Hans Fremd (from the list of people)' }
  expect(writer().rows(input, fields)).toEqual([{ name: 'For', value: 'Mia Member, mia@acme.test (from the list of people)' }, { name: 'Name', value: 'Mia Member (from the list of people)' }, { name: 'note', value: '“Hans Fremd (from the list of people)”' }])
  expect(writer(undefined, 'de').rows(input, fields)[0]!.value).toBe('Mia Member, mia@acme.test (aus der Liste der Personen)')
})

describe('what fits', () => {
  const card = (rows: number, value = 'x', more: Partial<AskCard> = {}): AskCard => ({ title: 'Book a refund', asked: null, rows: Array.from({ length: rows }, (_, n) => ({ name: `n${n}`, value })), notes: ['This cannot be undone.'], fields: [], ...more })
  test(`${MOST_CARD_ROWS} rows, and one more does not`, () => {
    expect([fitted(card(MOST_CARD_ROWS)).fits, fitted(card(MOST_CARD_ROWS + 1)).fits]).toEqual([true, false])
    expect(fitted(card(MOST_CARD_ROWS + 1)).card.rows).toHaveLength(MOST_CARD_ROWS)
  })
  test('300 letters of a value, and one more is cut with a sign, never in the middle of an emoji', () => {
    expect([fitted(card(1, 'x'.repeat(300))).fits, fitted(card(1, 'x'.repeat(301))).fits]).toEqual([true, false])
    expect(fitted(card(1, `${'x'.repeat(299)}🧾`)).card.rows[0]!.value).toBe(`${'x'.repeat(299)}…`)
  })
  test('of many long values only as much as a card can have, and no row of which nothing is left', () => {
    const { card: now, fits } = fitted(card(20, 'x'.repeat(290)))
    expect(fits).toBe(false)
    expect(sawOn(now).length).toBeLessThan(MOST_OF_CARD + 100)
    expect(now.rows.every(({ name, value }) => name !== '…' || value !== '…')).toBe(true)
  })
})

test('the case of a conversation is called what it is, and not by a number that nobody has given it (#2087)', () => {
  const talk = { caseKey: '01a2c15e-ba60-758b-8648-9779aa731121', subject: null, workflow: 'chat:help-desk' } // gitleaks:allow: a made-up number of a case, not a secret (OPS-05)
  expect(['en', 'de'].map((language) => caseOnCard(talk, writer(undefined, language as 'en' | 'de')))).toEqual([{ name: 'Case', value: 'A conversation with an agent' }, { name: 'Vorgang', value: 'Ein Gespräch mit einem Agenten' }])
  expect(caseOnCard({ ...talk, subject: 'INV-7' }, writer()).value).toBe(`${talk.caseKey}, INV-7`)
  expect(caseOnCard({ caseKey: 'letter-106', subject: null, workflow: 'letter' }, writer()).value).toBe('letter-106')
})
