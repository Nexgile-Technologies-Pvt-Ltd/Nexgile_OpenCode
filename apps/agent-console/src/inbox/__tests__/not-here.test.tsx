/** What a person reads above the buttons when a letter says that something is attached, and nothing came (docs/agents/not-attached.md). */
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
type Missing = NonNullable<Approval['notAttached']>
const SAID: Missing = { sentences: ['The receipt is attached.'], more: 0, isTheirs: false, why: 'none' }
const SEEN: Approval['unfinished'][number] = { path: ['text'], kind: 'not_attached', written: 'Thank you for the receipt.', read: null, is: null }
const view = { checks: [], danger: [], died: [], askedOtherwise: null, letterWaits: null, farAbove: [], keepsOtherwise: [], elsewhere: null, speaksFor: null, onlyClaimed: null, standsOtherwise: null, appointment: null, cameAgain: null, wanted: null, amount: null, inputFields: { titles: {}, forms: {} }, mailSender: null, mailInCopy: false, notNow: null, papers: null, readsAlike: null, putsBack: null, twoWays: [], unfinished: [], unread: [], oneOf: [], promised: null, otherDay: null, cameIn: null, nobodyReads: [], notAttached: null, answered: [], isAnswer: false, state: 'open', agent: 'payer' } as unknown as Parameters<typeof FarAbove>[0]['view'] & Parameters<typeof standsOut>[0]

function markup(language: Language, change: Partial<Missing> | null = {}, more: Partial<typeof view> = {}): string {
  const memory = createMemory()
  memory.set('language', language)
  const window = { location: { pathname: '/agents/', search: '' }, history: {}, addEventListener() {}, removeEventListener() {} } as unknown as ConsoleOptions['window']
  return renderToStaticMarkup(
    <ConsoleProvider console={createConsole({ base: 'http://runtime.test/agents/', build: '', memory, window })}>
      <FarAbove area="finance" view={{ ...view, ...more, notAttached: change && { ...SAID, ...change } }} times={timesIn(language, 'Europe/Berlin', AT, AT)} />
    </ConsoleProvider>,
  )
}
const read = (...of: Parameters<typeof markup>): string => markup(...of).replace(/<[^>]*>/g, ' ').replaceAll(/\s+/g, ' ').trim()

test('the sentence stands there as a quotation, and that no file came with the letter', () => {
  expect(read('en')).toBe('Something was to be attached, and it is not here The receipt is attached. No file came with this letter. Ask for it before you decide on what it would show.')
  expect(read('de')).toBe('Etwas sollte beiliegen, und es ist nicht hier The receipt is attached. Mit diesem Brief kam keine Datei. Fragen Sie danach, bevor Sie über etwas entscheiden, was sie zeigen würde.')
  expect(markup('en')).toMatch(/<blockquote[^>]*><bdi>The receipt is attached\.<\/bdi><\/blockquote>/)
})

test('the system that the letter came from can have it, and the address of a file is no file', () => {
  expect(read('en', { why: 'unknown' })).toContain('Look in the system that the letter came from')
  expect(read('en', { why: 'link' })).toContain('Only the address of a file stands in the letter, and nobody here has opened it. Ask for the file itself')
  expect(read('de', { why: 'link' })).toContain('In dem Brief steht nur die Adresse einer Datei')
})

test('more of them, and one that is for somebody else', () => {
  expect(read('en', { more: 2 })).toContain('There are 2 more such sentences.')
  expect(read('en', { sentences: [], isTheirs: true })).toContain('One such sentence was read with the access of a person, so it is only for this person.')
  expect(markup('en', { sentences: [], isTheirs: true })).not.toContain('<blockquote')
})

test('the text thanks for it all the same: that stands below, and what to do about it', () => {
  const both = read('en', {}, { unfinished: [SEEN], agent: 'writer', inputFields: { titles: { text: 'Text' }, forms: {} } })
  expect(both).toContain('The text reads as if the file were here Text says “Thank you for the receipt.”, and no file came with the letter. Say yes only when you have seen the file yourself. Otherwise change the text, or say no and write that the file is missing.')
  // what a step of the workflow sends nobody writes anew
  expect(read('en', {}, { unfinished: [SEEN], agent: null })).toEndWith('Say yes only when you have seen the file yourself.')
  expect(read('de', {}, { unfinished: [SEEN], agent: 'writer' })).toContain('Der Text liest sich, als wäre die Datei hier')
})

test('nothing of the letter does anything on the page, and nobody says yes before it stands there', () => {
  expect(markup('en', { sentences: ['The receipt \u202eis attached.'] })).not.toContain('\u202e')
  expect(markup('en', { sentences: ['<img src=x onerror=alert(1)> is attached.'] })).not.toContain('<img')
  expect([read('en', null), standsOut({ ...view, notAttached: SAID }), standsOut(view)]).toEqual(['', true, false])
})
