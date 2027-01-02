/** What stands above the buttons of an approval when a letter behind it says that somebody has died (docs/agents/somebody-has-died.md). */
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
const view = { checks: [], danger: [], keepsOtherwise: [], died: [], askedOtherwise: null, letterWaits: null, farAbove: [], elsewhere: null, speaksFor: null, onlyClaimed: null, standsOtherwise: null, appointment: null, cameAgain: null, wanted: null, putsBack: null, amount: null, inputFields: { titles: {}, forms: {} }, mailSender: null, mailInCopy: false, notNow: null, readsAlike: null, twoWays: [], unfinished: [], unread: [], oneOf: [], promised: null, otherDay: null, notAttached: null, cameIn: null, nobodyReads: [], answered: [], isAnswer: false, state: 'open', agent: 'clerk', run: { mayOpen: true } } as unknown as Approval
const behind = (more: Partial<Approval['died'][number]> = {}): Approval => ({ ...view, died: [{ id: 'a-1', came: '2027-01-04', sentence: 'My husband died on 3 December.', file: null, state: 'open', mayOpen: true, ...more }] })

function read(language: Language, of: Approval): string {
  const memory = createMemory()
  memory.set('language', language)
  const window = { location: { pathname: '/agents/', search: '' }, history: {}, addEventListener() {}, removeEventListener() {} } as unknown as ConsoleOptions['window']
  return renderToStaticMarkup(
    <ConsoleProvider console={createConsole({ base: 'http://runtime.test/agents/', build: '', memory, window })}>
      <FarAbove area="finance" view={of} times={timesIn(language, 'Europe/Berlin', AT, AT)} />
    </ConsoleProvider>,
  )
}
const words = (markup: string): string => markup.replace(/<[^>]*>/g, ' ').replaceAll('&#x27;', "'").replaceAll(/\s+/g, ' ').trim()

test('whoever decides reads the sentence first, with the day on which it came and the way to the letter', () => {
  const markup = read('en', behind())
  expect(words(markup)).toStartWith('A letter behind this says that somebody has died From what came on 4 Jan 2027: “My husband died on 3 December.” Nobody has looked at the letter yet. Open the letter')
  expect(markup).toContain('href="/agents/areas/finance/requests/said-no/new?ask=a-1"')
  expect(words(read('de', behind()))).toContain('Aus dem, was am 04.01.2027 kam: „My husband died on 3 December.“')
  // nobody says yes before it stands there
  expect([standsOut(behind()), standsOut(view)]).toEqual([true, false])
})

test('it says what became of the letter since', () => {
  expect(words(read('en', behind({ state: 'noted' })))).toContain('Whoever has died is noted since, and no agent writes to them any more.')
  const none = words(read('en', behind({ state: 'none' })))
  expect(none).not.toContain('Nobody has looked')
  expect(none).not.toContain('is noted since')
})

test('who may not read it hears that it is there, and gets no link that leads nowhere', () => {
  const hidden = read('en', behind({ sentence: null, mayOpen: false }))
  expect(words(hidden)).toContain('What stands in it is not for you. It came on 4 Jan 2027.')
  expect(hidden).not.toContain('href')
  const gone = words(read('en', behind({ came: null, sentence: null, state: null, mayOpen: false })))
  expect(gone).toContain('has died The letter is not there any more.')
  expect(gone).not.toContain('Nobody has looked')
})

test('a letter as a file is named once, also where the same one says that somebody was hurt', () => {
  const inFile = 'This stands in a letter that came as a file.'
  const count = (of: Approval): number => words(read('en', of)).split(inFile).length - 1
  expect([count(behind()), count(behind({ file: 'file-1' }))]).toEqual([0, 1])
  const danger = { id: 'd-1', says: ['hurt'], came: '2027-01-04', sentences: ['It has burnt my hand.'], file: 'file-1', state: 'open', mayOpen: true } as Approval['danger'][number]
  const both = words(read('en', { ...behind({ file: 'file-1' }), danger: [danger] }))
  expect(both).toContain('hand.” This stands in a letter')
  expect(both).toContain('December.” This stands in the same letter.')
})

test('a sentence that turns the text around does nothing here', () => {
  expect(read('en', behind({ sentence: 'My \u202Ehusband died.\u202C <b>x</b>' }))).not.toMatch(/[\u202A-\u202E]|<b>/u)
})
