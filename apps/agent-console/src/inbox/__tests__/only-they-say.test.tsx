/** What a person reads above the buttons when something rests on what only the customer says (docs/agents/their-word.md). */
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
type Claimed = NonNullable<Approval['onlyClaimed']>
type Claim = Claimed['all'][number]
const BACK: Claim = { kind: 'sent_back', sentences: ['I have sent the lamp back.'], more: 0, isTheirs: false, says: null }
const view = { checks: [], danger: [], keepsOtherwise: [], died: [], askedOtherwise: null, letterWaits: null, farAbove: [], elsewhere: null, speaksFor: null, onlyClaimed: null, standsOtherwise: null, cameAgain: null, wanted: null, amount: null, inputFields: { titles: {}, forms: {} }, mailSender: null, mailInCopy: false, notNow: null, papers: null, readsAlike: null, putsBack: null, twoWays: [], unfinished: [], unread: [], oneOf: [], promised: null, otherDay: null, notAttached: null, appointment: null, cameIn: null, nobodyReads: [], answered: [], isAnswer: false, state: 'open', agent: 'writer' } as unknown as Parameters<typeof FarAbove>[0]['view'] & Parameters<typeof standsOut>[0]

function markup(language: Language, onlyClaimed: Claimed | null, change: object = {}): string {
  const memory = createMemory()
  memory.set('language', language)
  const window = { location: { pathname: '/agents/', search: '' }, history: {}, addEventListener() {}, removeEventListener() {} } as unknown as ConsoleOptions['window']
  return renderToStaticMarkup(
    <ConsoleProvider console={createConsole({ base: 'http://runtime.test/agents/', build: '', memory, window })}>
      <FarAbove area="finance" view={{ ...view, onlyClaimed, ...change }} times={timesIn(language, 'Europe/Berlin', AT, AT)} />
    </ConsoleProvider>,
  )
}
const plain = (html: string): string => html.replace(/<[^>]*>/g, ' ').replaceAll(/\s+/g, ' ').trim()
const read = (language: Language, claim: Partial<Claim>, writes: string[] = [], change: object = {}): string => plain(markup(language, { all: [{ ...BACK, ...claim }], writes }, change))

test('the sentence stands there as a quotation, that nobody knows it, and where to ask', () => {
  expect(read('en', {})).toBe('Only they say that this is so I have sent the lamp back. Nothing that was read says whether it is so. Ask where your returns come in, or ask them for the number of the parcel. It can be true all the same. Say yes only when you know it.')
  expect(read('de', {})).toBe('Dass das stimmt, steht nur im Brief I have sent the lamp back. Nichts, was gelesen wurde, sagt, ob das stimmt. Fragen Sie dort, wo Rücksendungen ankommen, oder fragen Sie nach der Nummer des Pakets. Es kann trotzdem stimmen. Sagen Sie nur Ja, wenn Sie es wissen.')
  expect(markup('en', { all: [BACK], writes: [] })).toMatch(/<blockquote[^>]*><bdi>I have sent the lamp back\.<\/bdi><\/blockquote>/)
})

test('what a system says stands beside it, as the system has it', () => {
  expect(read('en', { kind: 'paid', says: { says: 'no', field: 'payment_status', value: 'open' } })).toStartWith('They say one thing, and your systems say another I have sent the lamp back. A system says something else: payment_status: open Look whether the money has come in')
  expect(read('de', { says: { says: 'no', field: 'returned_at', value: null } })).toContain('Ein System sagt etwas anderes: returned_at: leer')
  expect(read('en', { says: { says: 'underway', field: 'return_status', value: 'in transit' } })).toStartWith('Only they say that this is so I have sent the lamp back. A system says that it is on its way, and not here yet: return_status: in transit')
  expect(read('en', { says: { says: 'no', field: null, value: null } })).toContain('A system says something else. That was read with the access of a person, so it is only for this person.')
})

test('each of the five kinds says where somebody can look, in both languages', () => {
  const kinds = ['paid', 'paid_twice', 'sent_back', 'not_arrived', 'ended'] as const
  for (const language of ['en', 'de'] as const) for (const more of [{}, { sentences: [], isTheirs: true }]) expect(new Set(kinds.map((kind) => read(language, { kind, ...more }))).size).toBe(5)
})

test('more of them, and one that is for somebody else', () => {
  expect(read('en', { more: 2, isTheirs: true })).toContain('There are 2 more such sentences. One such sentence was read with the access of a person, so it is only for this person.')
  expect(read('en', { sentences: [], isTheirs: true })).toContain('Somebody writes that they have sent something back. It was read with the access of a person, so it is only for this person.')
  expect(markup('en', { all: [{ ...BACK, sentences: [], isTheirs: true }], writes: [] })).not.toContain('<blockquote')
})

test('a text that says that it is so: an agent can write another one, a step cannot, and after the decision nobody is told what to do', () => {
  const ARRIVED = 'Your return has arrived.'
  expect(read('en', {}, [ARRIVED])).toEndWith('The text says that it is so: Your return has arrived. In writing, your company has confirmed it then. Say yes only when you know that it is so. Otherwise change the text, or say no and write what the answer should say.')
  expect(read('en', {}, [ARRIVED], { agent: null })).toEndWith('Say yes only when you know that it is so.')
  expect(read('en', {}, [ARRIVED], { state: 'used' })).toEndWith('The text says that it is so: Your return has arrived.')
  expect(read('en', {}, [], { state: 'used' })).toEndWith('Nothing that was read says whether it is so.')
})

test('the text that says it can be changed there', () => {
  const of = { agent: 'writer', takesBack: false, input: { order: '4711', text: 'Hello Anna, your return has arrived.', subject: 'Your letter' }, shows: null, moving: null, unfinished: [], otherDay: null, cameIn: null, speaksFor: null, standsOtherwise: null }
  expect([textsOf({ ...of, onlyClaimed: { all: [BACK], writes: ['your return has arrived.'] } }), textsOf({ ...of, onlyClaimed: { all: [BACK], writes: [] } }), textsOf({ ...of, onlyClaimed: null, standsOtherwise: null })]).toEqual([['text'], [], []])
})

test('nothing of the letter does anything on the page, and nobody says yes before it stands there', () => {
  const html = markup('en', { all: [{ ...BACK, sentences: ['<img src=x onerror=alert(1)> I have \u202epaid.'], says: { says: 'no', field: '<b>state</b>', value: 'o\u202epen' } }], writes: ['<i>Here</i>'] })
  expect(html).not.toMatch(/<img|<b>state|<i>Here|\u202e/)
  expect([plain(markup('en', null)), standsOut({ ...view, onlyClaimed: { all: [BACK], writes: [] } }), standsOut(view)]).toEqual(['', true, false])
})
