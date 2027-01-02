/** What a person reads above the buttons when a request says another day than the one on which something came in (docs/agents/came-in.md). */
import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Language } from '../../i18n/all.ts'
import '../../i18n/all.ts'
import { timesIn } from '../../runs/times.ts'
import { ConsoleProvider, createConsole, type ConsoleOptions } from '../../state/console.tsx'
import { createMemory } from '../../state/storage.ts'
import { otherReadings } from '../other-reading.ts'
import { textsOf } from '../pages/ChangeText.tsx'
import { FarAbove } from '../pages/FarAbove.tsx'
import { standsOut } from '../read-first.ts'
import type { Approval } from '../words.ts'

const AT = '2026-12-02T10:00:00.000Z'
type CameIn = NonNullable<Approval['cameIn']>
const FIELD: CameIn['says'][number] = { path: ['received_on'], written: null, day: '2026-12-02' }
const SENTENCE: CameIn['says'][number] = { path: ['text'], written: 'We received your cancellation today.', day: '2026-12-02' }
const FOUND: CameIn = { says: [FIELD], late: [], came: ['2026-11-30'] }
const view = { checks: [], danger: [], keepsOtherwise: [], died: [], askedOtherwise: null, letterWaits: null, farAbove: [], elsewhere: null, speaksFor: null, onlyClaimed: null, standsOtherwise: null, appointment: null, cameAgain: null, wanted: null, amount: null, inputFields: { titles: { received_on: 'Received on' }, forms: {} }, mailSender: null, mailInCopy: false, notNow: null, papers: null, readsAlike: null, putsBack: null, twoWays: [], unfinished: [], unread: [], oneOf: [], promised: null, otherDay: null, notAttached: null, cameIn: null, nobodyReads: [], answered: [], isAnswer: false, state: 'open', agent: 'writer' } as unknown as Parameters<typeof FarAbove>[0]['view'] & Parameters<typeof standsOut>[0]

function markup(language: Language, change: Partial<CameIn> | null = {}): string {
  const memory = createMemory()
  memory.set('language', language)
  const window = { location: { pathname: '/agents/', search: '' }, history: {}, addEventListener() {}, removeEventListener() {} } as unknown as ConsoleOptions['window']
  return renderToStaticMarkup(
    <ConsoleProvider console={createConsole({ base: 'http://runtime.test/agents/', build: '', memory, window })}>
      <FarAbove area="finance" view={{ ...view, cameIn: change && { ...FOUND, ...change } }} times={timesIn(language, 'Europe/Berlin', AT, AT)} />
    </ConsoleProvider>,
  )
}
const read = (...of: Parameters<typeof markup>): string => markup(...of).replace(/<[^>]*>/g, ' ').replaceAll(/\s+/g, ' ').trim()

test('both days stand there, and that a period counts from the first one', () => {
  expect(read('en')).toBe('It says another day than the one on which something came in Something of this case came in on 30 November 2026. The request says: Received on: 2 December 2026 A period counts from the day on which something came in. Say yes only when the other day means something else.')
  expect(read('de')).toBe('Dort steht ein anderer Tag als der, an dem etwas eingegangen ist Zu diesem Fall ist am 30. November 2026 etwas eingegangen. In der Anfrage steht: Received on: 2. Dezember 2026 Eine Frist zählt ab dem Tag, an dem etwas eingegangen ist. Sagen Sie nur Ja, wenn der andere Tag etwas anderes meint.')
})

test('a sentence, two days, somebody who was too late, and a day that is for somebody else', () => {
  expect(read('en', { says: [SENTENCE], came: ['2026-11-30', '2026-12-01'] })).toContain('came in on 30 November 2026 and 1 December 2026. The request says: “We received your cancellation today.” That is 2 December 2026.')
  const late = read('en', { says: [], late: ['Your cancellation came too late.'] })
  expect(late).toBe('It says that somebody was too late Something of this case came in on 30 November 2026. The request says: “Your cancellation came too late.” Look whether it was in time on the day on which it came in.')
  expect(read('de', { says: [], late: ['Zu spät.'] })).not.toContain('inbox.far')
  expect(read('en', { came: [] })).toContain('was read with the access of a person, so it is only for this person. The request says: Received on: 2 December 2026')
})

test('no sign turns the text around, and nobody says yes before it stands there', () => {
  expect(markup('en', { says: [{ ...SENTENCE, written: 'Came \u202etoday' }], late: ['Too \u202elate'] })).not.toContain('\u202e')
  expect([read('en', null), standsOut({ ...view, cameIn: FOUND }), standsOut(view)]).toEqual(['', true, false])
})

test('with one press the agent books the right day, where nobody can mean another one', () => {
  const input = { contract: 'K-4711', received_on: '2026-12-02', part: { received_on: '2026-12-02' } }
  const of = { agent: 'writer', takesBack: false, speaksFor: null, onlyClaimed: null, standsOtherwise: null, input, twoWays: [], unread: [], nobodyReads: [], cameIn: FOUND }
  expect(otherReadings(of, 'en')).toEqual([{ kind: 'came', written: '2 December 2026', value: '30 November 2026', along: [], wanted: { ...input, received_on: '2026-11-30' } }])
  // all fields that say so at once
  expect(otherReadings({ ...of, cameIn: { ...FOUND, says: [FIELD, { ...FIELD, path: ['part', 'received_on'] }] } }, 'en')[0]!.wanted).toEqual({ contract: 'K-4711', received_on: '2026-11-30', part: { received_on: '2026-11-30' } })
  const none = { says: [{ ...FIELD, path: ['gone'] }] }
  for (const change of [{ came: [] }, { came: ['2026-11-30', '2026-12-01'] }, { says: [] }, { says: [SENTENCE] }, { says: [FIELD, SENTENCE] }, none]) expect([change, otherReadings({ ...of, cameIn: { ...FOUND, ...change } }, 'en')]).toEqual([change, []])
  expect([otherReadings({ ...of, agent: null }, 'en'), otherReadings({ ...of, input: { received_on: '2026-12-02T10:00:00Z' } }, 'en')]).toEqual([[], []])
})

test('a text with such a sentence can be changed there', () => {
  const of = { agent: 'writer', takesBack: false, speaksFor: null, onlyClaimed: null, standsOtherwise: null, input: { text: 'Dear Anna, We received your cancellation today.', note: 'Too late.' }, shows: null, moving: null, unfinished: [], otherDay: null, cameIn: { ...FOUND, says: [SENTENCE] } }
  expect([textsOf(of), textsOf({ ...of, cameIn: { ...FOUND, says: [], late: ['Too late.'] } }), textsOf({ ...of, cameIn: FOUND }), textsOf({ ...of, cameIn: null })]).toEqual([['text'], ['note'], [], []])
})
