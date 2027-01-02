/** What a person reads above the buttons when a request names one of several records that fit just as well (docs/agents/approvals.md#one-of-several). */
import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Language } from '../../i18n/all.ts'
import '../../i18n/all.ts'
import { timesIn } from '../../runs/times.ts'
import { ConsoleProvider, createConsole, type ConsoleOptions } from '../../state/console.tsx'
import { createMemory } from '../../state/storage.ts'
import { OneOfSeveral } from '../pages/OneOfSeveral.tsx'
import { standsOut } from '../read-first.ts'
import type { Approval } from '../words.ts'

const AT = '2027-01-05T10:00:00.000Z'
type One = Approval['oneOf'][number]
const one: One = {
  paths: [['customerId']], by: 'name', name: 'Anna Miller', more: 0, tells: 'nothing', said: null, isTheirs: false, isCut: false, fields: { titles: { city: 'Town', 'last.total': 'Last order' }, forms: { 'last.total': { format: 'decimal', currency: 'EUR', currencyField: null } } },
  took: { key: 'K-1', name: 'Anna Miller', values: { city: 'Hamburg', orders: 2 } },
  others: [{ key: 'K-2', name: 'Anna Miller', values: { city: 'Berlin', last: { total: '48.50' } }, puts: [] }],
}

function read(language: Language, change: Partial<One> = {}): string {
  const memory = createMemory()
  memory.set('language', language)
  const window = { location: { pathname: '/agents/', search: '' }, history: {}, addEventListener() {}, removeEventListener() {} } as unknown as ConsoleOptions['window']
  return renderToStaticMarkup(
    <ConsoleProvider console={createConsole({ base: 'http://runtime.test/agents/', build: '', memory, window })}>
      <OneOfSeveral one={{ ...one, ...change }} times={timesIn(language, 'Europe/Berlin', AT, AT)} />
    </ConsoleProvider>,
  ).replaceAll(/<span aria-hidden="true"[^>]*>.*?<\/span>/g, '').replace(/<[^>]*>/g, ' ').replaceAll(/\s+/g, ' ').trim()
}

test('all of them stand side by side, with what the package calls their fields', () => {
  expect(read('en')).toBe('2 records fit “Anna Miller” This request takes K-1. Nothing in the case says which one is meant. Compare them, or ask whoever wrote. Which one Town orders last › Last order K-1 Anna Miller In this request Hamburg 2 nothing K-2 Anna Miller Berlin nothing EUR 48.50')
  expect(read('de')).toStartWith('2 Datensätze passen zu „Anna Miller“ Diese Anfrage nimmt K-1. Nichts im Fall sagt, welcher gemeint ist.')
})

test('what speaks for another one, and that there are more', () => {
  expect(read('en', { tells: 'other', said: 'Berlin' })).toContain('This request takes K-1. The case says “Berlin”, and that is K-2. Which one')
  expect(read('en', { tells: 'both', said: 'Berlin', more: 7 })).toMatch(/^9 records fit .* The case says “Berlin” too, and that is K-2\. .* There are 7 more\. They stand in the data below\.$/)
  expect(read('en', { tells: 'other' })).toContain('What was read with the access of a person speaks for K-2.')
})

test('of a list nobody has to read a table, and what a person has read stays with them', () => {
  expect(read('en', { by: 'list', name: null })).toStartWith('One of 2 in a list Nobody has named one of them. This request takes K-1. Compare them Which one')
  expect(read('en', { others: [], more: 2, isTheirs: true, tells: 'other', said: 'Berlin' })).toBe('3 records fit “Anna Miller” This request takes K-1. The case says “Berlin”, and that is another one. They were read with the access of a person, so what stands in them is only for this person.')
})

test('only the first one was looked at', () => {
  expect(read('en', { isCut: true, others: [] })).toBe('There can be more than one “Anna Miller” This request takes the first that came, K-1. Nobody has looked whether there are others with this name, and nothing in the case says that it is this one. Look in the system, or ask whoever wrote. Which one Town orders K-1 Anna Miller In this request Hamburg 2')
  expect(read('de', { isCut: true, others: [], isTheirs: true })).toMatch(/^Es kann mehr als einen Datensatz zu „Anna Miller“ geben .* Was darin steht, ist nur für diese Person\.$/)
})

test('a sign that turns the text around does nothing here, and nobody says yes before it stands there', () => {
  expect(read('en', { name: 'Anna\u202e', took: { ...one.took, key: 'K\u202e1', values: { 'city\u202e': '\u202emaH' } } })).not.toContain('\u202e')
  const view = { checks: [], danger: [], died: [], askedOtherwise: null, letterWaits: null, farAbove: [], elsewhere: null, mailSender: null, mailInCopy: false, notNow: null, readsAlike: null, putsBack: null, speaksFor: null, onlyClaimed: null, standsOtherwise: null, keepsOtherwise: [], cameAgain: null, wanted: null, twoWays: [], promised: null, otherDay: null, notAttached: null, cameIn: null, appointment: null, nobodyReads: [], unfinished: [], unread: [], answered: [], isAnswer: false, state: 'open' } as unknown as Parameters<typeof standsOut>[0]
  expect([standsOut({ ...view, oneOf: [one] }), standsOut({ ...view, oneOf: [] })]).toEqual([true, false])
})
