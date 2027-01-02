/** What a person reads above the buttons when it rests on terms that hold on other days than the one of the order (docs/agents/which-day-counts.md). */
import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Language } from '../../i18n/all.ts'
import '../../i18n/all.ts'
import { timesIn } from '../../runs/times.ts'
import { ConsoleProvider, createConsole, type ConsoleOptions } from '../../state/console.tsx'
import { createMemory } from '../../state/storage.ts'
import { textsOf } from '../pages/ChangeText.tsx'
import { FarAbove } from '../pages/FarAbove.tsx'
import { standsOut } from '../read-first.ts'
import type { Approval } from '../words.ts'

const AT = '2027-01-20T10:00:00.000Z'
type OtherDay = NonNullable<Approval['otherDay']>
const TERMS: OtherDay['documents'][number] = { title: 'Terms of sale', address: 'https://docs.acme.test/terms', from: '2027-01-01', until: null }
const FOUND: OtherDay = { says: ['14 days'], documents: [TERMS], of: { kind: 'order', day: '2026-12-28' }, askedOn: null }
const view = { checks: [], danger: [], died: [], askedOtherwise: null, letterWaits: null, farAbove: [], elsewhere: null, speaksFor: null, onlyClaimed: null, standsOtherwise: null, cameAgain: null, wanted: null, amount: null, inputFields: { titles: {}, forms: {} }, mailSender: null, mailInCopy: false, notNow: null, papers: null, readsAlike: null, putsBack: null, keepsOtherwise: [], twoWays: [], unfinished: [], unread: [], oneOf: [], promised: null, otherDay: null, notAttached: null, cameIn: null, appointment: null, nobodyReads: [], answered: [], isAnswer: false, state: 'open', agent: 'writer' } as unknown as Parameters<typeof FarAbove>[0]['view'] & Parameters<typeof standsOut>[0]

function markup(language: Language, change: Partial<OtherDay> | null = {}): string {
  const memory = createMemory()
  memory.set('language', language)
  const window = { location: { pathname: '/agents/', search: '' }, history: {}, addEventListener() {}, removeEventListener() {} } as unknown as ConsoleOptions['window']
  return renderToStaticMarkup(
    <ConsoleProvider console={createConsole({ base: 'http://runtime.test/agents/', build: '', memory, window })}>
      <FarAbove area="finance" view={{ ...view, otherDay: change && { ...FOUND, ...change } }} times={timesIn(language, 'Europe/Berlin', AT, AT)} />
    </ConsoleProvider>,
  )
}
const read = (...of: Parameters<typeof markup>): string => markup(...of).replace(/<[^>]*>/g, ' ').replaceAll(/\s+/g, ' ').replaceAll(' ,', ',').trim()

test('both days stand there, the text that holds from a day on, and what comes from nowhere else', () => {
  expect(read('en')).toBe('It rests on a text that holds on other days The day of the order is 28 December 2026. This text does not hold on that day: Terms of sale, holds from 1 January 2027 on “14 days” stands there, and in nothing else that was read for this case. Look what held on that day before you say yes.')
  expect(read('de')).toBe('Es stützt sich auf einen Text, der an anderen Tagen gilt Der Tag der Bestellung ist der 28. Dezember 2026. An diesem Tag gilt dieser Text nicht: Terms of sale, gilt ab dem 1. Januar 2027 „14 days“ steht dort und in nichts anderem, was für diesen Fall gelesen wurde. Sehen Sie vor dem Ja nach, was an diesem Tag galt.')
  expect(markup('en')).toContain('<a href="https://docs.acme.test/terms"')
})

test.each(['order', 'purchase', 'contract', 'booking', 'trip', 'expense', 'damage'] as const)('it says what has this day: %s', (kind) => {
  for (const language of ['en', 'de'] as const) expect(read(language, { of: { kind, day: '2026-12-28' } })).not.toContain('inbox.far')
  expect(read('en', { of: { kind, day: '2026-12-28' } })).toContain(`The day of the ${kind} is 28 December 2026.`)
})

test('until a day, between two days, several numbers, and what was decided without one', () => {
  expect(read('en', { documents: [{ ...TERMS, from: null, until: '2026-06-30' }, { ...TERMS, title: 'Price list', until: '2027-03-31' }], says: ['14 days', '20 EUR'] })).toContain(
    'Terms of sale, holds until 30 June 2026 Price list, holds from 1 January 2027 to 31 March 2027 “14 days” and “20 EUR” stand there, and in nothing else',
  )
  expect(read('en', { says: [] })).toEndWith('What was decided rests on it. Look what held on that day before you say yes.')
})

test('nobody has said a day, and a day that is for somebody else', () => {
  expect(read('en', { of: null, askedOn: '2027-01-20' })).toContain('Nobody has said of which day this case is. On 20 January 2027, when you were asked, it did not hold:')
  const theirs = markup('en', { of: { kind: 'order', day: null }, documents: [{ ...TERMS, title: null, address: null }] })
  expect(theirs).toContain('was read with the access of a person, so it is only for this person.')
  expect(theirs).toContain('A document that was read with the access of a person')
  expect(theirs).not.toContain('<a ')
})

test('an address that is none of the web is no link, no sign turns the text around, and nobody says yes before it stands there', () => {
  for (const address of ['documents/terms.md', 'javascript:alert(1)']) expect(markup('en', { documents: [{ ...TERMS, address }] })).not.toContain('<a ')
  expect(markup('en', { documents: [{ ...TERMS, title: 'Terms \u202eof sale' }], says: ['14\u202e days'] })).not.toContain('\u202e')
  expect([read('en', null), standsOut({ ...view, otherDay: FOUND, cameIn: null, nobodyReads: [] }), standsOut(view)]).toEqual(['', true, false])
})

test('the text with the number can be changed there, also where its system shows nothing of it', () => {
  const input = { text: 'You have 14\n days to send it back.', subject: 'Your lamp', days: 14 }
  const of = { agent: 'writer', takesBack: false, speaksFor: null, onlyClaimed: null, standsOtherwise: null, input, shows: null, moving: null, unfinished: [], otherDay: FOUND, cameIn: null, nobodyReads: [] }
  expect([textsOf(of), textsOf({ ...of, otherDay: { ...FOUND, says: [] } }), textsOf({ ...of, otherDay: null, cameIn: null }), textsOf({ ...of, agent: null })]).toEqual([['text'], [], [], []])
})
