/** "We come tomorrow" through the whole program (#2215, docs/agents/days-that-move.md): what whoever decides reads on Monday and on Wednesday, in the Console and on a card, and what their yes keeps. */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import type { AskNow } from '@nexgile/agent-runtime/channels'
import { type MovingWord, plusDays } from '@nexgile/agent-spec/moved-days'
import { asksIn } from '../inbox/cards/index.ts'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { askApproval, type AskOptions, openRun } from './inbox-things.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

setDefaultTimeout(30_000)
const DAY = 86_400_000
let t: TestInstallation
let program: Program
/** The clock of the program goes with the real one, and a test moves it forward. */
let ahead = 0
beforeAll(async () => {
  t = await createInstallation()
  // noon in Berlin, so that an hour more is the same day
  ahead = Date.parse(`${new Date().toISOString().slice(0, 10)}T11:00:00Z`) + DAY - Date.now()
  program = await t.start({ parts: () => [], clock: { now: () => new Date(Date.now() + ahead), waitUntil: () => Promise.resolve() } })
}, 30_000)
afterAll(() => t?.drop())

const get = (who: TestCaller, path: string) => call(program, who, 'GET', `/api/v1/areas/finance${path}`)
const post = (who: TestCaller, path: string, body?: unknown) => call(program, who, 'POST', `/api/v1/areas/finance${path}`, body)
const today = (): string => program.runtime.clock.now().toISOString().slice(0, 10)
const TEXT = 'We come tomorrow between 9 and 11.'
const tomorrow = (): MovingWord => ({ path: '/text', written: 'tomorrow', says: 'day', shift: 1, writtenOn: today(), meant: plusDays(today(), 1), rightUntil: today() })
async function asked(more: AskOptions = {}) {
  const role = `lead-${crypto.randomUUID().slice(0, 8)}`
  // whoever was signed in some days ago has to sign in again, so somebody else with the same role looks after the days
  const signsIn = () => addPerson(program, 'Mia', { finance: ['approver', role] })
  const ask = () => askApproval(program, { role, hours: 400, input: { text: TEXT, invoiceId: 'INV-1' }, moving: { words: [tomorrow()], timeZone: 'Europe/Berlin' }, ...more })
  return { mia: await signsIn(), signsIn, role, ask, id: await ask() }
}
const ALL = { approvals: 'all', alsoForGood: true, questions: true, tellsWhatWaits: true } as const
async function cardOf(who: TestCaller & { id: string }, id: string, language: 'en' | 'de' = 'en'): Promise<Extract<AskNow, { kind: 'open' }>> {
  const now = await asksIn(() => program.runtime, () => ALL).look({ areaId: 'finance', channel: 'chat', personId: who.id, about: 'approval', id, language, onlyName: false }, { looksAgain: false })
  if (now.kind !== 'open') throw new Error(now.kind)
  return now
}
const long = (language: 'en-GB' | 'de-DE', day: string): string => new Intl.DateTimeFormat(language, { dateStyle: 'full', timeZone: 'UTC' }).format(Date.parse(day))

test('on the day on which it was written nothing is said, and two days later the page says what it meant and what it means now', async () => {
  const { mia, signsIn, id } = await asked()
  const [day, first] = [today(), (await get(mia, `/approvals/${id}`)).body]
  const word = { path: ['text'], written: 'tomorrow', says: 'day', shift: 1, writtenOn: day, meant: plusDays(day, 1), rightUntil: day }
  expect(first.moving).toEqual({ on: day, timeZone: 'Europe/Berlin', words: [{ ...word, isMoved: false, reads: plusDays(day, 1) }] })
  ahead += 2 * DAY
  const later = await signsIn()
  const { body } = await get(later, `/approvals/${id}`)
  expect(body.moving).toEqual({ on: plusDays(day, 2), timeZone: 'Europe/Berlin', words: [{ ...word, isMoved: true, reads: plusDays(day, 3) }] })

  const given = (await post(later, `/approvals/${id}/decide`, { answer: 'yes' })).body
  expect(given).toMatchObject({ outcome: 'taken', approval: { state: 'given' } })
  // the record keeps what stood there on the day of the yes, and a year later the page still says that day
  expect(given.approval.decisions[0].saw).toContain(`Says something else than when it was written: text. “tomorrow” was written on ${day} and meant ${plusDays(day, 1)}. On ${plusDays(day, 2)} it is ${plusDays(day, 3)}.`)
  ahead += 3 * DAY
  expect((await get(await signsIn(), `/approvals/${id}`)).body.moving.on).toBe(plusDays(day, 2))
})

test('the card says it in the language of whoever reads it, and nobody says yes on Wednesday with the card of Monday', async () => {
  const { mia, id } = await asked()
  const [day, before] = [today(), await cardOf(mia, id)]
  expect(before.card.notes.filter((note) => note.startsWith('text'))).toEqual([])
  ahead += 2 * DAY
  const now = await cardOf(mia, id)
  expect(now.about).not.toBe(before.about)
  const [en, de] = [(add: number) => long('en-GB', plusDays(day, add)), (add: number) => long('de-DE', plusDays(day, add))]
  expect(now.card.notes.filter((note) => note.startsWith('text'))).toEqual([`text: “tomorrow” was written on ${en(0)} and meant ${en(1)}. Whoever reads it on ${en(2)} takes it for ${en(3)}.`])
  const german = await cardOf(mia, id, 'de')
  expect(german.card.notes.filter((note) => note.startsWith('text'))).toEqual([`text: „tomorrow“ wurde am ${de(0)} geschrieben und hieß ${de(1)}. Wer es am ${de(2)} liest, versteht ${de(3)}.`])
  // an hour later it is the same
  ahead += 3_600_000
  expect((await cardOf(mia, id)).about).toBe(now.about)
})

test('the other words of a card: a week, a month, a day of the week, and what is over', async () => {
  const day = today()
  const word = (more: Partial<MovingWord>): MovingWord => ({ ...tomorrow(), ...more })
  const words = [
    word({ written: 'next week', says: 'week', meant: '2027-01-11', rightUntil: day }), word({ written: 'next month', says: 'month', meant: '2027-02-01', rightUntil: day }),
    word({ written: 'on Friday', says: 'weekday', shift: 0 }), word({ written: 'until 8 January', says: 'date', shift: null }),
    word({ path: '/visit_on', written: null, says: 'date', shift: null }), word({ path: '/at', written: null, says: 'moment', shift: null, meant: '2027-01-08T08:00:00.000Z', rightUntil: program.runtime.clock.now().toISOString() }),
  ]
  const { signsIn, id } = await asked({ moving: { words, timeZone: 'Europe/Berlin' } })
  ahead += 10 * DAY
  // after so long it is over, whatever the words say
  expect((await get(await signsIn(), `/approvals/${id}`)).body.moving.words.map(({ isMoved }: any) => isMoved)).toEqual(words.map(() => true))
  ahead -= 9 * DAY
  const mia = await signsIn()
  const notes = (await cardOf(mia, id)).card.notes.filter((note) => /^(text|visit|at)/u.test(note))
  expect(notes).toEqual([
    expect.stringMatching(/^text: “next week” .* meant the week from Monday,? 11 January 2027\. .* takes it for the week from Monday,? /), expect.stringMatching(/^text: “next month” .* meant February 2027\. .* takes it for /),
    expect.stringMatching(/^text: “on Friday” .* can take it for another day\.$/), `text: “until 8 January” is over on ${long('en-GB', today())}.`,
    `visit_on is ${long('en-GB', plusDays(day, 1))}, and that is over.`, expect.stringMatching(/^at is .*2027.*, and that is over\.$/),
  ])
})

test('a yes for a later day: the page counts from that day, and the record has what it says then', async () => {
  const shows = { parts: [{ to: 'Ada', title: null, text: TEXT }], people: 1, records: null, leftOut: [], facts: [], others: [] }
  const { mia, id } = await asked({ shows: shows as never, waitsUntil: null })
  const day = today()
  const goesAt = new Date(program.runtime.clock.now().getTime() + 3 * DAY).toISOString()
  const { body } = await post(mia, `/approvals/${id}/decide`, { answer: 'yes', goesAt })
  expect(body).toMatchObject({ outcome: 'taken', approval: { state: 'open', goesAt, moving: { on: plusDays(day, 3), words: [{ isMoved: true, reads: plusDays(day, 4) }] } } })
})

test('several at once: one whose day is another one by now is read alone', async () => {
  const amount = { value: '20.00', currency: 'EUR' }
  const { mia, signsIn, role, ask, id } = await asked({ together: 'Small ones are alike.', amount })
  const plain = await askApproval(program, { role, hours: 400, amount, together: 'Small ones are alike.' })
  const both = await ask()
  const alike = async (of: string, who: TestCaller = mia) => (await get(who, `/approvals/${of}/alike`)).body.approvals.map((one: { id: string }) => one.id).sort()
  expect(await alike(plain)).toEqual([id, plain, both].sort())
  ahead += DAY
  const later = await signsIn()
  expect([await alike(plain, later), await alike(id, later)]).toEqual([[plain], []])
  const { body } = await post(later, '/approvals/decide-together', { approvals: [plain, id], answer: 'yes' })
  expect(body.results.map(({ outcome }: any) => outcome)).toEqual(['taken', 'not_together'])
})

test('who may not read the values reads no words of it, and a request without such words has none', async () => {
  const head = `head-${crypto.randomUUID().slice(0, 8)}`
  const dora = await addPerson(program, 'Dora', { finance: ['approver', head] })
  const { id, mia, role } = await asked({ standIn: head })
  const { body } = await get(dora, `/approvals/${id}`)
  expect([body.values, body.moving]).toEqual(['not_yet', null])
  const none = await askApproval(program, { role, run: await openRun(program) })
  expect((await get(mia, `/approvals/${none}`)).body.moving).toBeNull()
})
