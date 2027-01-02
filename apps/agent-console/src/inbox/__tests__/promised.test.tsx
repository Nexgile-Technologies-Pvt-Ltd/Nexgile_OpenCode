/** What a person reads above the buttons when somebody writes that we have promised it (docs/agents/said-to-be-promised.md). */
import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Language } from '../../i18n/all.ts'
import '../../i18n/all.ts'
import { timesIn } from '../../runs/times.ts'
import { ConsoleProvider, createConsole, type ConsoleOptions } from '../../state/console.tsx'
import { createMemory } from '../../state/storage.ts'
import { FarAbove } from '../pages/FarAbove.tsx'
import { standsOut } from '../read-first.ts'
import type { Approval } from '../words.ts'

const AT = '2027-01-05T10:00:00.000Z'
type Promised = NonNullable<Approval['promised']>
const SAID: Promised = { sentences: ['Your colleague promised me 200 euros back.'], more: 0, isTheirs: false, amounts: [{ value: '200.00', currency: 'EUR' }] }
const view = { checks: [], danger: [], died: [], askedOtherwise: null, letterWaits: null, farAbove: [], elsewhere: null, speaksFor: null, onlyClaimed: null, standsOtherwise: null, cameAgain: null, wanted: null, amount: null, inputFields: { titles: {}, forms: {} }, mailSender: null, mailInCopy: false, notNow: null, papers: null, readsAlike: null, putsBack: null, keepsOtherwise: [], twoWays: [], unfinished: [], unread: [], oneOf: [], promised: null, otherDay: null, notAttached: null, cameIn: null, appointment: null, nobodyReads: [], answered: [], isAnswer: false, state: 'open', agent: 'payer' } as unknown as Parameters<typeof FarAbove>[0]['view'] & Parameters<typeof standsOut>[0]

function markup(language: Language, change: Partial<Promised> | null = {}): string {
  const memory = createMemory()
  memory.set('language', language)
  const window = { location: { pathname: '/agents/', search: '' }, history: {}, addEventListener() {}, removeEventListener() {} } as unknown as ConsoleOptions['window']
  return renderToStaticMarkup(
    <ConsoleProvider console={createConsole({ base: 'http://runtime.test/agents/', build: '', memory, window })}>
      <FarAbove area="finance" view={{ ...view, promised: change && { ...SAID, ...change } }} times={timesIn(language, 'Europe/Berlin', AT, AT)} />
    </ConsoleProvider>,
  )
}
const read = (...of: Parameters<typeof markup>): string => markup(...of).replace(/<[^>]*>/g, ' ').replaceAll(/\s+/g, ' ').trim()

test('the sentence stands there as a quotation, and that nobody but the letter says the amount', () => {
  expect(read('en')).toBe('Somebody writes that we have promised this Your colleague promised me 200 euros back. No system, no rule and no colleague has said EUR 200.00 in this case. Ask whoever is said to have promised it before you say yes.')
  expect(read('de')).toBe('Jemand schreibt, dass wir das zugesagt haben Your colleague promised me 200 euros back. Kein System, keine Regel und niemand von uns hat in diesem Fall 200,00 EUR genannt. Fragen Sie vor dem Ja, wer das zugesagt haben soll.')
  expect(markup('en')).toMatch(/<blockquote[^>]*><bdi>Your colleague promised me 200 euros back\.<\/bdi><\/blockquote>/)
})

test('two amounts, one without a currency, and no amount at all', () => {
  expect(read('en', { amounts: [{ value: '200.00', currency: 'EUR' }, { value: '15000', currency: null }] })).toContain('has said EUR 200.00 and 15000 in this case.')
  expect(read('en', { amounts: [] })).toEndWith('back. That is what they write, and it can be so. Ask whoever is said to have promised it.')
})

test('more of them, and one that is for somebody else', () => {
  expect(read('en', { more: 1 })).toContain('There is one more such sentence.')
  expect(read('de', { more: 1200 })).toContain('Es gibt 1.200 weitere solche Sätze.')
  const theirs = read('en', { sentences: [], isTheirs: true })
  expect(theirs).toContain('One such sentence was read with the access of a person, so it is only for this person.')
  expect(markup('en', { sentences: [], isTheirs: true })).not.toContain('<blockquote')
})

test('a sign that turns the text around does nothing here, and nobody says yes before it stands there', () => {
  expect(markup('en', { sentences: ['Your colleague \u202epromised me 200 euros.'] })).not.toContain('\u202e')
  expect(markup('en', { sentences: ['<img src=x onerror=alert(1)> You promised me 200 euros.'] })).not.toContain('<img')
  expect([read('en', null), standsOut({ ...view, promised: SAID }), standsOut(view)]).toEqual(['', true, false])
})
