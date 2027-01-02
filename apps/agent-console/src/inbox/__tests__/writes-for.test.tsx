/** What a person reads above the buttons when somebody writes for a customer, and nothing says that they may (docs/agents/for-somebody-else.md). */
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

const AT = '2027-01-05T10:00:00.000Z'
type Speaks = NonNullable<Approval['speaksFor']>
const SAID: Speaks = { sentences: ['I am writing for my mother.'], more: 0, isTheirs: false, proof: null, does: 'tells', gives: ['INV-7', '84.03 EUR'], whose: 'Rosa Lamont (K-1002)' }
const view = { checks: [], danger: [], keepsOtherwise: [], died: [], askedOtherwise: null, letterWaits: null, farAbove: [], elsewhere: null, speaksFor: null, onlyClaimed: null, standsOtherwise: null, cameAgain: null, wanted: null, amount: null, inputFields: { titles: {}, forms: {} }, mailSender: null, mailInCopy: false, notNow: null, papers: null, readsAlike: null, putsBack: null, twoWays: [], unfinished: [], unread: [], oneOf: [], promised: null, otherDay: null, notAttached: null, appointment: null, cameIn: null, nobodyReads: [], answered: [], isAnswer: false, state: 'open', agent: 'writer' } as unknown as Parameters<typeof FarAbove>[0]['view'] & Parameters<typeof standsOut>[0]

function markup(language: Language, change: Partial<Speaks> | null = {}): string {
  const memory = createMemory()
  memory.set('language', language)
  const window = { location: { pathname: '/agents/', search: '' }, history: {}, addEventListener() {}, removeEventListener() {} } as unknown as ConsoleOptions['window']
  return renderToStaticMarkup(
    <ConsoleProvider console={createConsole({ base: 'http://runtime.test/agents/', build: '', memory, window })}>
      <FarAbove area="finance" view={{ ...view, speaksFor: change && { ...SAID, ...change } }} times={timesIn(language, 'Europe/Berlin', AT, AT)} />
    </ConsoleProvider>,
  )
}
const read = (...of: Parameters<typeof markup>): string => markup(...of).replace(/<[^>]*>/g, ' ').replaceAll(/\s+/g, ' ').trim()

test('the sentence stands there as a quotation, and what this would tell them', () => {
  expect(read('en')).toBe('This is written for somebody else I am writing for my mother. Whoever writes is not the customer whom it is about, and nothing that was read says that they may speak for them. This tells them, out of the records about Rosa Lamont (K-1002): INV-7 84.03 EUR Say yes only when you know that they may.')
  expect(read('de')).toBe('Hier schreibt jemand für eine andere Person I am writing for my mother. Wer hier schreibt, ist nicht die Person, um die es geht. Nichts, was gelesen wurde, sagt, dass das erlaubt ist. Das verrät der Text aus den Daten zu Rosa Lamont (K-1002): INV-7 84.03 EUR Sagen Sie nur Ja, wenn Sie wissen, dass das erlaubt ist.')
  expect(markup('en')).toMatch(/<blockquote[^>]*><bdi>I am writing for my mother\.<\/bdi><\/blockquote>/)
})

test('it changes something, for a customer whose name nobody knows or may read', () => {
  expect(read('en', { does: 'changes', gives: [] })).toContain('This changes something for Rosa Lamont (K-1002). Say yes only')
  expect(read('en', { does: 'changes', gives: [], whose: null })).toContain('This changes something for the customer. Say yes only')
  expect(read('de', { does: 'changes', gives: [], whose: null })).toContain('Das ändert etwas für die Person, um die es geht.')
})

test('a letter that asks for the proof tells nothing: only the sentence stands there', () => {
  expect(read('en', { does: null, gives: [] })).toEndWith('nothing that was read says that they may speak for them.')
})

test('what they say of a power of attorney, and the paper that came', () => {
  expect(read('en', { proof: 'said' })).toContain('They write that they may speak for them, and nobody has looked at that.')
  expect(read('en', { proof: 'paper' })).toContain('nobody has looked whether it is real. Read for whom it is, for what and until when.')
})

test('more of them, and one that is for somebody else', () => {
  expect(read('en', { more: 2 })).toContain('There are 2 more such sentences.')
  expect(read('en', { sentences: [], isTheirs: true })).toContain('One such sentence was read with the access of a person, so it is only for this person.')
  expect(markup('en', { sentences: [], isTheirs: true })).not.toContain('<blockquote')
})

test('nothing of the letter does anything on the page, and nobody says yes before it stands there', () => {
  expect(markup('en', { sentences: ['I write \u202efor my mother.'], gives: ['IN\u202eV-7'] })).not.toContain('\u202e')
  expect(markup('en', { sentences: ['<img src=x onerror=alert(1)> for my mother.'], whose: '<b>Rosa</b>' })).not.toMatch(/<img|<b>Rosa/)
  expect([read('en', null), standsOut({ ...view, speaksFor: SAID }), standsOut(view)]).toEqual(['', true, false])
})

test('the text that tells it can be changed there, and a number in a field of its own is no text', () => {
  const of = { agent: 'writer', takesBack: false, input: { invoice: 'INV-7', text: 'Hello Ben, your mother owes 84.03 EUR for INV-7.', subject: 'Your letter' }, shows: null, moving: null, unfinished: [], otherDay: null, cameIn: null, onlyClaimed: null, standsOtherwise: null }
  expect([textsOf({ ...of, speaksFor: SAID }), textsOf({ ...of, speaksFor: { ...SAID, does: 'changes', gives: [] } }), textsOf({ ...of, speaksFor: null })]).toEqual([['text'], [], []])
})
