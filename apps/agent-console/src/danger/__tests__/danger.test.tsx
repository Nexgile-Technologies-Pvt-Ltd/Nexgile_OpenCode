/** What the page "Danger in letters" reads out of its address, and what stands above the buttons of an approval when a letter behind it says that somebody was hurt (docs/agents/danger-in-a-letter.md). */
import { expect, test } from 'bun:test'
import { DANGERS } from '@nexgile/agent-spec/danger'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Language } from '../../i18n/all.ts'
import '../../i18n/all.ts'
import { textsOf } from '../../i18n/index.ts'
import { FarAbove } from '../../inbox/pages/FarAbove.tsx'
import { standsOut } from '../../inbox/read-first.ts'
import type { Approval } from '../../inbox/words.ts'
import { timesIn } from '../../runs/times.ts'
import { ConsoleProvider, createConsole, type ConsoleOptions } from '../../state/console.tsx'
import { createMemory } from '../../state/storage.ts'
import { askedOf, pathToDanger, pathToDangers, saysIn } from '../danger.ts'
import { whyUnread } from '../pages/Sentences.tsx'

const AT = '2027-01-05T10:00:00.000Z'
const view = { checks: [], danger: [], died: [], askedOtherwise: null, letterWaits: null, farAbove: [], elsewhere: null, speaksFor: null, onlyClaimed: null, standsOtherwise: null, cameAgain: null, wanted: null, putsBack: null, keepsOtherwise: [], amount: null, inputFields: { titles: {}, forms: {} }, mailSender: null, mailInCopy: false, notNow: null, readsAlike: null, twoWays: [], unfinished: [], unread: [], oneOf: [], promised: null, otherDay: null, notAttached: null, cameIn: null, appointment: null, nobodyReads: [], answered: [], isAnswer: false, state: 'open', agent: 'clerk', run: { mayOpen: true } } as unknown as Approval
const behind = (more: Partial<Approval['danger'][number]> = {}): Approval => ({ ...view, danger: [{ id: 'd-1', says: ['hurt'], came: '2027-01-04', sentences: ["The lamp has burnt my daughter's hand."], file: null, state: 'open', mayOpen: true, ...more }] })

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
  expect(words(markup)).toBe(
    "A letter behind this may say: Somebody was hurt From what came on 4 Jan 2027: “The lamp has burnt my daughter's hand.” Nobody looks after it yet. Open the letter Before you say yes: does this take it seriously, promise nothing, and blame nobody? Is a call better?",
  )
  expect(markup).toContain('href="/agents/areas/finance/danger/d-1"')
  expect(words(read('de', behind({ says: ['gas', 'could'] })))).toStartWith('In einem Brief dahinter steht vielleicht: Es riecht nach Gas · Etwas kann jemanden verletzen Aus dem, was am 04.01.2027 kam:')
  // nobody says yes before it stands there
  expect([standsOut(behind()), standsOut(view)]).toEqual([true, false])
})

test('data in the wrong hands: whoever decides looks for other things, and for both where both stand there', () => {
  const data = (more: Partial<Approval['danger'][number]> = {}) => words(read('en', behind({ says: ['data'], sentences: ['You have sent me the invoice of another customer.'], ...more })))
  expect(data()).toBe(
    'A letter behind this may say: Data in the wrong hands From what came on 4 Jan 2027: “You have sent me the invoice of another customer.” Nobody looks after it yet. Open the letter Before you say yes: does this thank them, repeat nothing of what they have seen, and ask them to pass it on to nobody?',
  )
  expect(data({ state: 'none' })).toContain('Somebody has said since that no data is in the wrong hands.')
  const both = data({ says: ['hurt', 'data'], state: 'none' })
  for (const one of ['Somebody was hurt · Data in the wrong hands', 'Somebody has said since that there is no danger in it.', 'blame nobody?', 'pass it on to nobody?']) expect(both).toContain(one)
})

test('who may not read it hears that it is there, and gets no link that leads nowhere', () => {
  const hidden = read('en', behind({ sentences: null, mayOpen: false, state: 'looked_after' }))
  expect(words(hidden)).toContain('What stands in it is not for you. It came on 4 Jan 2027. Somebody looks after it already. Before you say yes')
  expect(hidden).not.toContain('href')
  const gone = words(read('en', behind({ came: null, sentences: null, state: null, mayOpen: false })))
  expect(gone).toContain('Somebody was hurt The letter is not there any more. Before you say yes')
})

test('where the letter came as a file it says so, and says it in no other case', () => {
  const inFile = read('en', behind({ file: 'file-1' }))
  expect(words(inFile)).toContain("hand.” This stands in a letter that came as a file. Nobody looks after it yet.")
  expect(words(read('de', { ...behind({ file: 'file-1' }) }))).toContain('Das steht in einem Schreiben, das als Datei kam.')
  expect(read('en', behind())).not.toContain('file')
  const wanted = { what: 'answer', day: '2027-01-12', isOver: false, inTalk: false, isLast: true, file: 'file-1' } as const
  expect(words(read('en', { ...view, until: AT, goesAt: null, countsAt: null, wanted }))).toContain('This stands in a letter that came as a file.')
  expect(words(read('en', { ...view, until: AT, goesAt: null, countsAt: null, wanted: { ...wanted, file: null } }))).not.toContain('file')
})

test('a sentence that turns the text around does nothing here', () => {
  const turned = read('en', behind({ sentences: ['It \u202Eburnt my hand.\u202C <b>x</b>'] }))
  expect(turned).not.toMatch(/[\u202A-\u202E]|<b>/u)
})

test('the address says which letters, and what nobody knows in it counts as nothing', () => {
  const asked = (query: string) => askedOf(new URLSearchParams(query))
  expect([asked(''), asked('state=done&after=abc'), asked('state=late')]).toEqual([{ state: 'open', after: '' }, { state: 'done', after: 'abc' }, { state: 'open', after: '' }])
  expect([pathToDangers('a'), pathToDangers('a', { state: 'open' }), pathToDangers('a', { state: 'none', after: 'x' }), pathToDanger('a', 'd')]).toEqual(['areas/a/danger', 'areas/a/danger', 'areas/a/danger?state=none&after=x', 'areas/a/danger/d'])
  for (const state of ['looked_after', 'done', 'none'] as const) expect(asked(pathToDangers('a', { state }).split('?')[1]!).state).toBe(state)
})

test('each kind has words in both languages, and so has each reason why somebody cannot read it', () => {
  for (const language of ['en', 'de'] as const) {
    const { t } = textsOf(language)
    const all = [...DANGERS.map((one) => saysIn(t, [one])), ...(['hidden', 'shown', 'others_data'] as const).map((one) => whyUnread(t, { sentences: null, words: one, person: null })), whyUnread(t, { sentences: null, words: 'others_data', person: { id: 'e', name: 'Emma' } })]
    expect(new Set(all).size).toBe(DANGERS.length + 4)
    expect(all.filter((one) => one.includes('danger.') || one.includes('{{'))).toEqual([])
    expect(all.at(-1)).toContain('Emma')
  }
})
