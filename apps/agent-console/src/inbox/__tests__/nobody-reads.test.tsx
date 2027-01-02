/** What a person reads above the buttons when a request goes to an address that nobody reads (docs/agents/nobody-reads-it.md). */
import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Language } from '../../i18n/all.ts'
import '../../i18n/all.ts'
import { timesIn } from '../../runs/times.ts'
import { ConsoleProvider, createConsole, type ConsoleOptions } from '../../state/console.tsx'
import { createMemory } from '../../state/storage.ts'
import { correctionsOf } from '../corrections.ts'
import { otherReadings } from '../other-reading.ts'
import { FarAbove } from '../pages/FarAbove.tsx'
import { standsOut } from '../read-first.ts'
import type { Approval } from '../words.ts'

const AT = '2026-12-02T10:00:00.000Z'
type One = Approval['nobodyReads'][number]
const FORM: One = { path: ['to'], address: 'noreply@shop.test', why: 'name', written: null, near: ['anna@hill.test'], isHidden: false }
const view = { checks: [], danger: [], keepsOtherwise: [], died: [], askedOtherwise: null, letterWaits: null, farAbove: [], elsewhere: null, speaksFor: null, onlyClaimed: null, standsOtherwise: null, appointment: null, cameAgain: null, wanted: null, amount: null, inputFields: { titles: { to: 'To' }, forms: {} }, mailSender: null, notNow: null, papers: null, readsAlike: null, putsBack: null, twoWays: [], unfinished: [], unread: [], oneOf: [], promised: null, otherDay: null, notAttached: null, cameIn: null, nobodyReads: [], answered: [], isAnswer: false, state: 'open', agent: 'writer' } as unknown as Parameters<typeof FarAbove>[0]['view'] & Parameters<typeof standsOut>[0]

function markup(language: Language, all: One[], change: Partial<typeof view> = {}): string {
  const memory = createMemory()
  memory.set('language', language)
  const window = { location: { pathname: '/agents/', search: '' }, history: {}, addEventListener() {}, removeEventListener() {} } as unknown as ConsoleOptions['window']
  return renderToStaticMarkup(
    <ConsoleProvider console={createConsole({ base: 'http://runtime.test/agents/', build: '', memory, window })}>
      <FarAbove area="finance" view={{ ...view, ...change, nobodyReads: all }} times={timesIn(language, 'Europe/Berlin', AT, AT)} />
    </ConsoleProvider>,
  )
}
const read = (...of: Parameters<typeof markup>): string => markup(...of).replace(/<[^>]*>/g, ' ').replaceAll(/\s+/g, ' ').trim()

test('the mailbox that nobody opens stands there, and who waits for the answer', () => {
  expect(read('en', [{ ...FORM, path: ['to', '0'] }])).toBe('Nobody would read this To: nobody opens the mailbox “noreply@shop.test”. Most likely anna@hill.test waits for the answer. Say yes only when you know that somebody reads it there, or a program does.')
  expect(read('de', [FORM])).toBe('Das würde niemand lesen To: Das Postfach „noreply@shop.test“ öffnet niemand. Auf die Antwort wartet höchstwahrscheinlich anna@hill.test. Sagen Sie nur Ja, wenn Sie wissen, dass dort jemand mitliest oder ein Programm.')
})

test('a mail that says it itself, the program of a website, several people, nobody, and what only one person may see', () => {
  const says = { ...FORM, address: 'orders@market.test', why: 'says', written: 'Please do not reply to this email.', near: [] } satisfies One
  expect(read('en', [says])).toContain('To: the email from “orders@market.test” says itself that nobody reads an answer. It says: “Please do not reply to this email.” Nothing that was read says who waits for an answer.')
  expect(read('en', [{ ...says, written: null, isHidden: true }])).toContain('says itself that nobody reads an answer. The email names who waits for the answer. It was read with the access of a person, so only this person sees who.')
  expect(read('en', [{ ...FORM, why: 'form', near: ['anna@hill.test', 'ben@one.test'] }])).toContain('is the program of a website, which passes on what somebody has typed there. Most likely one of these waits for the answer: anna@hill.test or ben@one.test.')
  expect(read('en', [{ ...FORM, path: null }])).toContain('This answers something from “noreply@shop.test”, and nobody opens that mailbox. Most likely anna@hill.test waits for the answer. The system writes to this address by itself. Change there who has asked, or let the run write a new email.')
  for (const why of ['name', 'says', 'form'] as const) expect(read('de', [{ ...FORM, why, written: 'x' }, { ...FORM, path: null, isHidden: true, near: [] }])).not.toContain('inbox.far')
})

test('no sign turns the text around, and nobody says yes before it stands there', () => {
  expect(markup('en', [{ ...FORM, address: 'a\u202e@shop.test', written: 'Do \u202enot', near: ['an\u202ena@hill.test'] }])).not.toContain('\u202e')
  expect([read('en', []), standsOut({ ...view, nobodyReads: [FORM] }), standsOut(view)]).toEqual(['', true, false])
})

test('a letter through the form of a website: nobody knows who has filled it in', () => {
  expect(read('en', [], { mailSender: 'passed_on' })).toStartWith('The letter behind this came through a form of a website Nothing proves who has filled it in')
  expect(read('de', [], { mailSender: 'passed_on' })).toStartWith('Der Brief dahinter kam über ein Formular einer Website Nichts belegt, wer es ausgefüllt hat')
})

const EDDIE: One = { ...FORM, address: 'eddie@shop.test', why: 'colleague' }
test('an answer to a customer that goes to the colleague who has passed the letter on', () => {
  expect(read('en', [EDDIE])).toBe('What is written for the customer would go to a colleague To: “eddie@shop.test” is a colleague who has only passed the letter on. Most likely anna@hill.test waits for the answer. Say yes only when your colleague is to have this text, such as a draft that they send on themselves.')
  expect(read('de', [EDDIE])).toStartWith('Was für den Kunden geschrieben ist, ginge an jemanden im Unternehmen To: „eddie@shop.test“ hat den Brief nur weitergeleitet. Auf die Antwort wartet höchstwahrscheinlich anna@hill.test.')
  expect(read('en', [{ ...EDDIE, path: null }])).toContain('This answers something from “eddie@shop.test”, a colleague who has only passed the letter on. Most likely anna@hill.test waits for the answer. The system writes to this address by itself.')
  // both at once are two things, and the address that nobody reads stands first
  expect(read('en', [EDDIE, { ...FORM, path: ['cc'] }])).toMatch(/^Nobody would read this .* What is written for the customer would go to a colleague /u)
  for (const language of ['en', 'de'] as const) expect(read(language, [EDDIE, { ...EDDIE, path: null, isHidden: true, near: [] }], { mailSender: 'through_colleague' })).not.toMatch(/inbox\.|\{\{/u)
})

test('a letter that a colleague has passed on: nobody knows who has written it', () => {
  expect(read('en', [], { mailSender: 'through_colleague' })).toStartWith('A colleague has passed on the letter behind this Nothing proves who has written it')
  expect(read('de', [], { mailSender: 'through_colleague' })).toStartWith('Den Brief dahinter hat jemand im Unternehmen weitergeleitet Nichts belegt, wer ihn geschrieben hat')
})

test('with one press the agent writes to whoever waits', () => {
  const input = { to: ['noreply@shop.test', 'lea@acme.test'], text: 'We are sorry.' }
  const of = { agent: 'writer', takesBack: false, input, twoWays: [], unread: [], cameIn: null, appointment: null, oneOf: [], nobodyReads: [{ ...FORM, path: ['to', '0'] }] }
  const right = { kind: 'nobody' as const, written: 'noreply@shop.test', value: 'anna@hill.test', along: [], wanted: { ...input, to: ['anna@hill.test', 'lea@acme.test'] } }
  expect(otherReadings(of, 'en')).toEqual([right])
  // the name before the address is the one of the website, and of several in one text only this one changes
  expect(otherReadings({ ...of, input: { to: 'Lamp House <NoReply@shop.test>' }, nobodyReads: [FORM] }, 'en')[0]!.wanted).toEqual({ to: 'anna@hill.test' })
  expect(otherReadings({ ...of, input: { to: 'lea@acme.test, noreply@shop.test' }, nobodyReads: [FORM] }, 'en')[0]!.wanted).toEqual({ to: 'lea@acme.test, anna@hill.test' })
  expect(otherReadings({ ...of, input: { to: 'Eddie Editor <eddie@shop.test>' }, nobodyReads: [EDDIE] }, 'en')).toEqual([{ kind: 'colleague', written: 'eddie@shop.test', value: 'anna@hill.test', along: [], wanted: { to: 'anna@hill.test' } }])
  // one choice between two people, and none where nobody knows, where a system writes by itself, and where a step has sent it
  expect(correctionsOf({ ...of, nobodyReads: [{ ...FORM, path: ['to', '0'], near: ['anna@hill.test', 'ben@one.test'] }] }, 'en').map(({ kind, ways }) => [kind, ways.map(({ name }) => name)])).toEqual([['nobody', ['anna@hill.test', 'ben@one.test']]])
  for (const change of [{ nobodyReads: [{ ...FORM, near: [] }] }, { nobodyReads: [{ ...FORM, path: null }] }, { nobodyReads: [{ ...FORM, path: ['gone'] }] }, { agent: null }]) expect(otherReadings({ ...of, ...change }, 'en')).toEqual([])
})
