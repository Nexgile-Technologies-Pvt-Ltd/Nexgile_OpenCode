/** What a person reads above the buttons when something else stands in the calendar at the time of an appointment, and the free time that they give with one press (docs/agents/appointments.md). */
import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Language } from '../../i18n/all.ts'
import '../../i18n/all.ts'
import { timesIn } from '../../runs/times.ts'
import { ConsoleProvider, createConsole, type ConsoleOptions } from '../../state/console.tsx'
import { createMemory } from '../../state/storage.ts'
import { allIn, correctionsOf } from '../corrections.ts'
import { otherTimesFree } from '../other-time.ts'
import { FarAbove } from '../pages/FarAbove.tsx'
import { standsOut } from '../read-first.ts'
import type { Approval } from '../words.ts'

type Appointment = NonNullable<Approval['appointment']>
const at = (from: string, until: string, day = '13') => ({ from: `2027-01-${day}T${from}:00+01:00`, until: `2027-01-${day}T${until}:00+01:00` })
const FOUND: Appointment = {
  ...at('11:00', '12:00'), isSeries: false, timeZone: 'Europe/Berlin', taken: [{ of: 'mia@acme.test', kind: 'calendar', ...at('11:30', '12:30'), isOurs: false }], more: 0, isPast: false,
  free: [at('09:30', '10:30'), at('12:30', '13:30'), at('15:00', '16:00'), at('11:00', '12:00', '14'), at('11:00', '12:00', '15')],
}
const view = { checks: [], danger: [], keepsOtherwise: [], died: [], askedOtherwise: null, letterWaits: null, farAbove: [], elsewhere: null, cameAgain: null, wanted: null, amount: null, inputFields: { titles: {}, forms: {} }, mailSender: null, notNow: null, papers: null, readsAlike: null, putsBack: null, twoWays: [], unfinished: [], unread: [], oneOf: [], promised: null, otherDay: null, notAttached: null, cameIn: null, nobodyReads: [], speaksFor: null, onlyClaimed: null, standsOtherwise: null, appointment: null, answered: [], isAnswer: false, state: 'open', moving: null } as unknown as Parameters<typeof FarAbove>[0]['view']

function markup(language: Language, change: Partial<Appointment> | null = {}, zone = 'Europe/Berlin'): string {
  const memory = createMemory()
  memory.set('language', language)
  const window = { location: { pathname: '/agents/', search: '' }, history: {}, addEventListener() {}, removeEventListener() {} } as unknown as ConsoleOptions['window']
  return renderToStaticMarkup(
    <ConsoleProvider console={createConsole({ base: 'http://runtime.test/agents/', build: '', memory, window })}>
      <FarAbove area="finance" view={{ ...view, appointment: change && { ...FOUND, ...change } }} times={timesIn(language, zone, '2027-01-12T10:00:00.000Z', '2027-01-12T10:00:00.000Z')} />
    </ConsoleProvider>,
  )
}
const read = (...of: Parameters<typeof markup>): string => markup(...of).replace(/<[^>]*>/g, ' ').replaceAll(/\s+/g, ' ').replaceAll(' :', ':').trim()

test('when it would be, who is busy then, and when all of them are free', () => {
  expect(read('en', { free: FOUND.free.slice(0, 2) })).toBe('Something else stands in the calendar at this time The appointment would be on Wednesday, 13 January 2027, 11:00–12:00. Busy then: mia@acme.test: Wednesday, 13 January 2027, 11:30–12:30 All of them are free: Wednesday, 13 January 2027, 09:30–10:30 Wednesday, 13 January 2027, 12:30–13:30 Nobody has read what stands there. Look into the calendar before you say yes. If several appointments may stand in this calendar at the same time, such as that of a whole team, whoever looks after the connection can say so in its settings. Then nobody is asked because of it.')
  expect(read('de', { free: FOUND.free.slice(0, 1) })).toBe('Zu dieser Zeit steht schon etwas anderes im Kalender Der Termin wäre am Mittwoch, 13. Januar 2027, 11:00–12:00 Uhr. Dann belegt: mia@acme.test: Mittwoch, 13. Januar 2027, 11:30–12:30 Uhr Alle sind frei: Mittwoch, 13. Januar 2027, 09:30–10:30 Uhr Was dort steht, hat niemand gelesen. Sehen Sie vor dem Ja in den Kalender. Dürfen in diesem Kalender mehrere Termine zur selben Zeit stehen, etwa in dem eines ganzen Teams, kann das in den Einstellungen der Verbindung festgelegt werden. Dann wird deswegen niemand mehr gefragt.')
})

test('whoever has several people in one calendar reads where to say so, and for a busy guest it is of no use', () => {
  const SETTING = 'whoever looks after the connection can say so in its settings'
  const shown = (kind: 'calendar' | 'guest', isOurs = false) => read('en', { taken: [{ ...FOUND.taken[0]!, kind, isOurs }] }).includes(SETTING)
  expect([shown('calendar'), shown('guest'), shown('calendar', true)]).toEqual([true, false, false])
})

test('another agent in the same moment, a calendar without an address, a series, and more than fit', () => {
  const words = read('en', { isSeries: true, more: 3, taken: [{ of: null, kind: 'calendar', ...at('11:00', '12:00'), isOurs: true }], free: [] })
  expect(words).toContain('11:00–12:00. It is a series, and this is its first date. Busy then: This calendar: Wednesday, 13 January 2027, 11:00–12:00 (another agent takes it in this moment) and 3 more Nobody')
  expect(words).not.toContain('free')
})

test('a time that is over, alone and with something else in the calendar', () => {
  expect(read('en', { isPast: true, taken: [], free: [] })).toBe('The time of this appointment is over The appointment would be on Wednesday, 13 January 2027, 11:00–12:00.')
  expect(read('en', { isPast: true })).toContain('11:00–12:00. This time is over, too. Busy then:')
})

test('whoever lives by another clock reads by which one these times are', () => {
  expect(read('en', {}, 'America/New_York')).toContain('11:00–12:00. All times here are by the clock of Europe/Berlin.')
  for (const language of ['en', 'de'] as const) expect(read(language, { isPast: true, isSeries: true, more: 1 }, 'Asia/Tokyo')).not.toContain('inbox.far')
})

test('no sign turns an address around, and nobody says yes before it stands there', () => {
  expect(markup('en', { taken: [{ ...FOUND.taken[0]!, of: 'mia\u202e@acme.test' }] })).not.toContain('\u202e')
  expect([read('en', null), standsOut({ ...view, appointment: FOUND }), standsOut(view)]).toEqual(['', true, false])
})

const input = { title: 'Visit', from: '2027-01-13T10:00:00Z', until: '2027-01-13T12:00:00+01:00', text: 'See you at 11 on 2027-01-13.', guests: ['otto@northwind.test'] }
const of = (change: Partial<Approval> = {}) => ({ agent: 'desk', takesBack: false, input, appointment: FOUND, twoWays: [], unread: [], oneOf: [], cameIn: null, nobodyReads: [], ...change }) as unknown as Parameters<typeof correctionsOf>[0]

test('one press gives the agent a free time, the nearest first: begin and end move together, and the rest stays', () => {
  const all = otherTimesFree(of(), 'en')
  expect(all.map(({ value }) => value)).toEqual(['Wednesday, 13 January 2027 at 09:30', 'Wednesday, 13 January 2027 at 12:30', 'Wednesday, 13 January 2027 at 15:00', 'Thursday, 14 January 2027 at 11:00', 'Friday, 15 January 2027 at 11:00'])
  expect(all[1]).toEqual({ written: 'Wednesday, 13 January 2027 at 11:00', value: 'Wednesday, 13 January 2027 at 12:30', wanted: { ...input, ...at('12:30', '13:30') } })
})

test('also of a move that says no end, and where the times stand deeper in the request', () => {
  expect(otherTimesFree(of({ input: { event: 'E-1', from: input.from } }), 'de')[0]!.wanted).toEqual({ event: 'E-1', from: FOUND.free[0]!.from })
  expect(otherTimesFree(of({ input: { visits: [{ at: input }] } }), 'de')[0]!.wanted).toEqual({ visits: [{ at: { ...input, ...FOUND.free[0]! } }] })
})

test('no press without an agent, for what is taken back, without a free time, and where the begin stands nowhere', () => {
  for (const change of [{ agent: null }, { takesBack: true }, { appointment: null }, { appointment: { ...FOUND, free: [] } }, { input: { slot: 'S-11' } }]) expect(otherTimesFree(of(change as Partial<Approval>), 'en')).toEqual([])
})

test('with another thing that is wrong, both stand in one form, and one no is for both', () => {
  const both = of({ input: { ...input, to: 'ana@hill.test' }, unread: [{ path: ['to'], address: 'ana@hill.test', near: ['anna@hill.test'], phone: null }] as unknown as Approval['unread'] })
  const all = correctionsOf(both, 'en')
  expect(all.map(({ kind, written, ways }) => [kind, written, ways.length])).toEqual([['address', 'ana@hill.test', 1], ['time', 'Wednesday, 13 January 2027 at 11:00', 5]])
  expect(allIn(both.input, [all[0]!.ways[0]!.wanted, all[1]!.ways[1]!.wanted])).toEqual({ ...input, to: 'anna@hill.test', ...at('12:30', '13:30') })
})
