/** What a person reads above the buttons when a text says that something stands otherwise than a system says it (docs/agents/how-it-stands.md). */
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
type Stands = NonNullable<Approval['standsOtherwise']>
type One = Stands['all'][number]
const SENTENCE = 'Your lamp is on its way to you.'
const PACKED: One = { kind: 'on_its_way', written: SENTENCE, field: 'status', value: 'packed', readAt: null }
const view = { checks: [], danger: [], keepsOtherwise: [], died: [], askedOtherwise: null, letterWaits: null, farAbove: [], elsewhere: null, speaksFor: null, onlyClaimed: null, standsOtherwise: null, cameAgain: null, wanted: null, amount: null, inputFields: { titles: {}, forms: {} }, mailSender: null, mailInCopy: false, notNow: null, papers: null, readsAlike: null, putsBack: null, twoWays: [], unfinished: [], unread: [], oneOf: [], promised: null, otherDay: null, notAttached: null, appointment: null, cameIn: null, nobodyReads: [], answered: [], isAnswer: false, state: 'open', agent: 'writer' } as unknown as Parameters<typeof FarAbove>[0]['view'] & Parameters<typeof standsOut>[0]

function markup(language: Language, standsOtherwise: Stands | null, change: object = {}): string {
  const memory = createMemory()
  memory.set('language', language)
  const window = { location: { pathname: '/agents/', search: '' }, history: {}, addEventListener() {}, removeEventListener() {} } as unknown as ConsoleOptions['window']
  return renderToStaticMarkup(
    <ConsoleProvider console={createConsole({ base: 'http://runtime.test/agents/', build: '', memory, window })}>
      <FarAbove area="finance" view={{ ...view, standsOtherwise, ...change }} times={timesIn(language, 'Europe/Berlin', AT, AT)} />
    </ConsoleProvider>,
  )
}
const plain = (html: string): string => html.replace(/<[^>]*>/g, ' ').replaceAll(/\s+/g, ' ').trim()
const read = (language: Language, one: Partial<One>, more = 0, change: object = {}): string => plain(markup(language, { all: [{ ...PACKED, ...one }], more }, change))

test('the sentence stands there as a quotation, what the system says of it, and where to look', () => {
  expect(read('en', {})).toBe(`The text says one thing, and your systems say another ${SENTENCE} A system says otherwise: status: packed Look at the order, or ask those who send your parcels. Say yes only when you know that the text is right. Otherwise change the text, or say no and write how it really stands.`)
  expect(read('de', {})).toBe(`Im Text steht etwas anderes als in Ihren Systemen ${SENTENCE} Ein System sagt etwas anderes: status: packed Sehen Sie bei der Bestellung nach, oder fragen Sie im Versand. Sagen Sie nur Ja, wenn Sie wissen, dass der Text stimmt. Sonst ändern Sie den Text, oder sagen Sie Nein und schreiben Sie, wie der Stand wirklich ist.`)
  expect(markup('en', { all: [PACKED], more: 0 })).toMatch(/<blockquote[^>]*><bdi>Your lamp is on its way to you\.<\/bdi><\/blockquote>/)
})

test('when it was read, an empty field, and a record of somebody else', () => {
  expect(read('en', { readAt: '2027-01-05T08:30:00.000Z' })).toMatch(/status: packed \(read [^)]*9:30[^)]*\)/)
  expect(read('de', { field: 'delivered_at', value: null })).toContain('Ein System sagt etwas anderes: delivered_at: leer')
  expect(read('en', { field: null, value: null })).toContain('A system says otherwise. That was read with the access of a person, so it is only for this person.')
})

test('each kind says where somebody can look, in both languages, and the same place stands there once', () => {
  const kinds = ['on_its_way', 'sent', 'delivered', 'not_sent', 'paid', 'unpaid', 'refunded', 'came_back', 'not_back', 'ended', 'running', 'approved', 'refused', 'in_review', 'in_stock', 'sold_out'] as const
  for (const language of ['en', 'de'] as const) expect(new Set(kinds.map((kind) => read(language, { kind }))).size).toBe(7)
  const two = plain(markup('en', { all: [PACKED, { ...PACKED, kind: 'delivered', written: 'Your chair was delivered.' }], more: 2 }))
  expect(two.split('Look at the order')).toHaveLength(2)
  expect(two).toContain('There are 2 more such sentences.')
})

test('an agent can write another text, a step cannot, and after the decision nobody is told what to do', () => {
  expect(read('en', {}, 0, { agent: null })).toEndWith('Say yes only when you know that the text is right.')
  expect(read('en', {}, 0, { state: 'used' })).toEndWith('A system says otherwise: status: packed')
})

test('the text that says it can be changed there', () => {
  const of = { agent: 'writer', takesBack: false, input: { order: 'B-7', text: `Hello Ben, ${SENTENCE}`, subject: 'Your letter' }, shows: null, moving: null, unfinished: [], otherDay: null, cameIn: null, speaksFor: null, onlyClaimed: null }
  expect([textsOf({ ...of, standsOtherwise: { all: [PACKED], more: 0 } }), textsOf({ ...of, standsOtherwise: { all: [{ ...PACKED, written: 'Your lamp is on its…' }], more: 0 } }), textsOf({ ...of, standsOtherwise: null })]).toEqual([['text'], ['text'], []])
})

test('nothing of the text does anything on the page, and nobody says yes before it stands there', () => {
  const html = markup('en', { all: [{ ...PACKED, written: '<img src=x onerror=alert(1)> It is \u202epaid.', field: '<b>state</b>', value: 'o\u202epen' }], more: 0 })
  expect(html).not.toMatch(/<img|<b>state|\u202e/)
  expect([plain(markup('en', null)), standsOut({ ...view, standsOtherwise: { all: [PACKED], more: 0 } }), standsOut(view)]).toEqual(['', true, false])
})
