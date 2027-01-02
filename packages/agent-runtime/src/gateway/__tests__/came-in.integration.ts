/** The cancellation came on 2 January, and it is booked for the 4th (#2215): an agent writes the day on which it works, and the period counts from the other one. */
import { afterAll, afterEach, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { analystPackage, type AnalystOptions } from '../../calculations/__tests__/analyst.ts'
import { CalculatingWorld, over } from '../../calculations/__tests__/world.ts'
import type { Json, JsonObject } from '../../contracts/index.ts'
import { getRun, releaseOfRun } from '../../store/index.ts'
import type { ScriptedAnswer } from '../../testing/index.ts'

setDefaultTimeout(60_000)

let c: CalculatingWorld
beforeAll(async () => void (c = await CalculatingWorld.open()), 30_000)
afterAll(() => c?.w.drop())
beforeEach(() => c.fresh())
afterEach(() => expect(c.w.warnings).toEqual([]))

const STANDS = `state: approved
source: { kind: document, ref: made-up.pdf, place: page 1, quote: Customers get an answer. }
owner: role:finance-lead
valid: { from: 2027-01-01, until: null }
`
const action = (id: string, title: string, input: string, key: string, approval = '{ when: never, reason: It is only written down. }'): [path: string, text: string] => [`ontology/actions/${id}.yaml`, `id: ${id}
title: ${title}
object: invoice
connection: ledgerly
call: { method: POST, path: /addresses }
input: ${input}
output: { type: object, properties: { refundId: { type: string } } }
effect: final
undo: null
key: ["\${run.caseId}", ${key}]
key_sent_as: { header: Idempotency-Key }
check: { read: get-refund, with: { invoiceId: "\${run.caseId}" }, expect: "\${output.status} == 'booked'" }
limit: { count_of: actions, max: 5000, per: day, for: area }
approval: ${approval}
${STANDS}`]
const BOOKING = '{ type: object, properties: { contract: { type: string }, received_on: { type: string, format: date, title: Received on }, ends_on: { type: string, format: date }, note: { type: string, maxLength: 2000 } }, required: [contract] }'
const LETTER = '{ type: object, properties: { to: { type: string }, text: { type: string, maxLength: 2000 } }, required: [to, text] }'
const ACTIONS = ['send-answer', 'book-cancellation', 'book-parcel', 'ask-first']
const FILES: Array<[path: string, text: string]> = [
  ['ontology/reads/get-ticket.yaml', `id: get-ticket
title: Get a ticket
object: invoice
connection: ledgerly
call: { method: GET, path: /tickets }
input: { type: object, properties: { ticket: { type: string } }, required: [ticket] }
output:
  type: object
  properties:
    from: { type: string }
    to: { type: array, items: { type: string } }
    subject: { type: string }
    body: { type: string }
    date: { type: string }
    received_at: { type: string }
    created_at: { type: string }
    visited_on: { type: string }
    note: { type: string }
    mails: { type: array, items: { type: object, properties: { from: { type: string }, contract: { type: string }, received_at: { type: string } } } }
${STANDS}`],
  action('send-answer', 'Send an answer', LETTER, '"${input.text}"'),
  action('book-cancellation', 'Book a cancellation', BOOKING, '"${input.received_on}"'),
  action('book-parcel', 'Book a parcel that came back', BOOKING, '"${input.received_on}"'),
  action('ask-first', 'Write to the customer', LETTER, '"${input.text}"', '{ when: always, by: role:finance-lead, deadline: 24h, stand_in: role:finance-head }'),
  ['policies/answers.cedar', ['Agent::"analyst"', 'Workflow::"flow"'].flatMap((who) => ['get-ticket', ...ACTIONS].map((id) => `permit (\n  principal == ${who},\n  action == Action::"${id}",\n  resource\n);\n`)).join('\n')],
]
const TOOLS = ['read:get-ticket', ...ACTIONS.map((id) => `action:${id}`)]
const booker = (more: AnalystOptions = {}) => analystPackage({ calculate: null, mode: 'act', tools: TOOLS, ...more, files: FILES })

const MAIL = 'Hello, I cancel my contract K-4711. Anna Miller, anna@one.test'
/** A Saturday, and the run works on the Monday after it. */
const CAME = new Date('2027-01-02T20:50:00Z')
const TODAY = '2027-01-04'
const TICKET: ScriptedAnswer = { calls: [{ name: 'get-ticket', input: { ticket: 'T-9' } }] }
const books = (input: JsonObject, name = 'book-cancellation'): ScriptedAnswer => ({ calls: [{ name, input: { contract: 'K-4711', ...input } }] })
const sends = (text: string, name = 'send-answer'): ScriptedAnswer => ({ calls: [{ name, input: { to: 'anna@one.test', text } }] })

type More = NonNullable<Parameters<CalculatingWorld['start']>[2]>
const ofMail: More = { isStart: true, happenedAt: CAME }
/** A program of somebody else has begun it, and nobody says when it happened over there. */
const byProgram = (startedAt: Date): More => ({ startedAt, isStart: true, startedBy: { kind: 'api', id: 'shop' } })
/** And something else has come for the case today. */
function cameAgain(kind: 'event' | 'person'): More {
  const runId = Bun.randomUUIDv7()
  return { ...ofMail, runId, beforeIt: async (tx) => {
    const { caseId } = (await getRun(tx, runId))!
    await c.w.record.appendIn(tx, {
      scope: { areaId: 'finance', runId, caseId, releaseDigest: (await releaseOfRun(tx, runId))! }, eventKey: 'case.came_again:1', actor: { kind: 'system' },
      event: { type: 'case.came_again', v: 1, number: 1, start: 'refunds.flow.letter', startedBy: { kind, id: 'mia' }, input: { invoiceId: 'Here is the number of my contract.' }, changed: ['invoiceId'], waits: false },
    })
  } }
}

/** Runs until it is over, or until a person is asked. */
async function works(script: readonly ScriptedAnswer[], { said = MAIL, input = {}, pkg = booker(), more = ofMail }: { said?: string; input?: JsonObject; pkg?: ReturnType<typeof booker>; more?: More } = {}) {
  c.says([...script, over('done')])
  const runId = await c.start(pkg, { invoiceId: said, ...input }, more)
  return { runId, ...(await next(runId)) }
}
async function next(runId: string) {
  let open: Array<{ id: string }> = []
  await c.w.until(async () => {
    open = await c.w.sql<Array<{ id: string }>>`select id from approvals where run_id = ${runId} and state = 'open'`
    return open.length > 0 || (await c.w.engine.result(runId)) !== null
  }, 'an approval or the end')
  const id = open[0]?.id
  const asked = id === undefined ? null : (await c.w.approvals.get('finance', id))!.request
  return { asked, decide: (answer: 'yes' | 'no', wanted?: JsonObject) => c.w.approvals.decide({ areaId: 'finance', approvalId: id!, person: 'lea', answer, reason: answer === 'no' ? 'It came on the 2nd.' : null, ...(wanted && { wanted }) }) }
}
const done = (field = 'received_on'): Json[] => c.changed.map((one) => one[field]!)
const told = () => c.heard().filter((text) => text.includes('came_earlier'))

test('the agent hears on which day it came in, and books that one', async () => {
  const { asked } = await works([books({ received_on: TODAY }), books({ received_on: '2027-01-02' })])
  expect([asked, done()]).toEqual([null, ['2027-01-02']])
  expect(told()).toHaveLength(1)
  expect(told()[0]).toContain('"received_on" says 2027-01-04. What this work is about came in on 2027-01-02.')
  expect(told()[0]).toContain('Nothing happened.')
})

test('it books the same again: a person reads both days, and a yes books it', async () => {
  const { runId, asked, decide } = await works([books({ received_on: TODAY }), books({ received_on: TODAY })])
  expect(asked).toMatchObject({ askedBy: 'received-check', people: { role: 'role:finance-lead' }, cameIn: { says: [{ path: '/received_on', written: null, day: TODAY }], late: [], came: ['2027-01-02'] } })
  expect(done()).toEqual([])
  await decide('yes')
  await c.w.over(runId)
  expect(done()).toEqual([TODAY])
})

test('the day that a person wants in its place goes through, and nobody is asked once more', async () => {
  const { runId, decide } = await works([books({ received_on: TODAY }), books({ received_on: TODAY }), books({ received_on: '2027-01-02' })])
  await decide('no', { contract: 'K-4711', received_on: '2027-01-02' })
  await c.w.over(runId)
  expect(done()).toEqual(['2027-01-02'])
  expect(told()).toHaveLength(1)
})

test('a sentence of a letter says the wrong day', async () => {
  const wrong = 'We received your cancellation on 4 January 2027.'
  const right = 'We received your cancellation on 2 January 2027.'
  const { asked } = await works([sends(`Dear Anna Miller, ${wrong}`), sends(`Dear Anna Miller, ${right}`)])
  expect([asked, done('text')]).toEqual([null, [`Dear Anna Miller, ${right}`]])
  expect(told()[0]).toContain(`“Dear Anna Miller, ${wrong}” in "text" says 2027-01-04.`)
})
test.each(['We received your cancellation today.', 'Ihre Kündigung ist heute bei uns eingegangen.', 'Ihre Kündigung haben wir am 03.01.2027 erhalten.', 'Nous avons reçu votre résiliation le 4 janvier 2027.'])('it stays with its sentence, and a person decides: %s', async (text) => {
  const { asked } = await works([sends(text), sends(text)])
  expect(asked).toMatchObject({ askedBy: 'received-check', cameIn: { says: [{ path: '/text', written: text }], came: ['2027-01-02'] } })
  expect(done('text')).toEqual([])
})

test.each<[string, ScriptedAnswer]>([
  ['the right day', books({ received_on: '2027-01-02' })],
  ['no day at all', books({ note: 'She cancels.', received_on: '2027-01-02' })],
  ['another day, which says something else', books({ received_on: '2027-01-02', ends_on: '2027-03-31' })],
  ['a parcel, which comes on a day of its own', books({ received_on: TODAY }, 'book-parcel')],
  ['a letter with the right day', sends('We received your cancellation on Saturday, 2 January 2027.')],
  ['a day that the area hides, and that stands there as another one', sends('We received your cancellation on [date 1 kfzqt 4 January 2027].')],
  ['a letter about what was done today', sends('We have received your cancellation and entered it on 4 January 2027.')],
])('nobody hears of %s', async (_, call) => {
  const { asked } = await works([call])
  expect([asked, c.changed.length, told()]).toEqual([null, 1, []])
})

test('ten to midnight in Berlin is still that day, and half past twelve is the next one', async () => {
  const at = (day: string): ScriptedAnswer[] => [books({ received_on: day })]
  expect((await works(at('2027-01-02'), { more: { isStart: true, happenedAt: new Date('2027-01-02T22:59:00Z') } })).asked).toBeNull()
  expect((await works(at('2027-01-03'), { more: { isStart: true, happenedAt: new Date('2027-01-02T23:01:00Z') } })).asked).toBeNull()
  expect([done(), told()]).toEqual([['2027-01-02', '2027-01-03'], []])
})

test('a program has started it, and the run works two days later: it is here since then', async () => {
  const { asked } = await works([books({ received_on: TODAY }), books({ received_on: TODAY })], { more: byProgram(CAME) })
  expect(asked).toMatchObject({ askedBy: 'received-check', cameIn: { came: ['2027-01-02'] } })
})
test('a program that brings nothing has brought no letter', async () => {
  expect((await works([books({ received_on: TODAY })], { said: '', more: byProgram(CAME) })).asked).toBeNull()
  expect([done(), told()]).toEqual([[TODAY], []])
})
test('a run above it has read the mailbox at night, and this one is about one mail of it', async () => {
  const below: More = { isStart: true, startedBy: { kind: 'workflow', id: 'flow' }, above: new Date(`${TODAY}T01:00:00Z`) }
  const { asked } = await works([books({ received_on: TODAY }), books({ received_on: TODAY })], { input: { mail: { from: 'anna@one.test', received_at: '2027-01-02T20:50:00Z' } }, more: below })
  expect(asked).toMatchObject({ askedBy: 'received-check', cameIn: { came: ['2027-01-02'] } })
})

const mails = (...all: Array<[contract: string, day: number]>): JsonObject => ({ mails: all.map(([contract, day]) => ({ from: 'somebody@one.test', contract, received_at: `2027-01-0${day}T09:00:00Z` })) })
test('of several mails, the one counts that is about the same contract', async () => {
  c.ticket = mails(['K-4710', 1], ['K-4711', 2], ['K-4712', 3])
  const byHand: More = { isStart: true }
  expect((await works([TICKET, books({ received_on: TODAY }), books({ received_on: TODAY })], { more: byHand })).asked).toMatchObject({ cameIn: { came: ['2027-01-02'] } })
  // none of them is: so many as a person can read, they read
  c.ticket = mails(['K-1', 1], ['K-2', 2], ['K-3', 3])
  expect((await works([TICKET, books({ received_on: TODAY }), books({ received_on: TODAY })], { more: byHand })).asked).toMatchObject({ cameIn: { came: ['2027-01-01', '2027-01-02', '2027-01-03'] } })
})
const PASSED_ON = { from: 'eddie@acme.test', to: ['service@acme.test'], subject: 'FW: K-4711', received_at: `${TODAY}T07:00:00Z`, text: 'Please look at this.\n\nFrom: Anna Miller <anna@one.test>\nSent: Monday, 30 November 2026 09:12\nTo: eddie@acme.test\nSubject: K-4711\n\nI cancel my contract.' }
test('a letter that a colleague has passed on came in on the day on which its writer has sent it', async () => {
  const { asked } = await works([books({ received_on: TODAY }), books({ received_on: '2026-11-30' })], { input: { mail: PASSED_ON }, more: { ...ofMail, happenedAt: new Date(PASSED_ON.received_at) } })
  expect([asked, done()]).toEqual([null, ['2026-11-30']])
  expect(told()[0]).toContain('"received_on" says 2027-01-04. What this work is about came in on 2026-11-30.')
})
test('the same letter, read by the agent', async () => {
  const { text: body, ...mail } = PASSED_ON
  c.ticket = { ...mail, body }
  const { asked } = await works([TICKET, books({ received_on: TODAY }), books({ received_on: TODAY })], { more: { isStart: true } })
  expect(asked).toMatchObject({ askedBy: 'received-check', cameIn: { came: ['2026-11-30'] } })
})

test('of a whole mailbox nobody knows which mail is meant, and nothing is said', async () => {
  c.ticket = { mails: ['2026-12-28', '2026-12-29', '2026-12-30', '2027-01-02'].map((day) => ({ from: 'somebody@one.test', received_at: `${day}T09:00:00Z` })) }
  expect((await works([TICKET, books({ received_on: TODAY })], { more: { isStart: true } })).asked).toBeNull()
  expect([done(), told()]).toEqual([[TODAY], []])
})

/** It sends once in a night what came in since the last one. */
const ofNight = (): More => byProgram(new Date(`${TODAY}T01:00:00Z`))
test.each<[string, JsonObject, string[] | null]>([
  ['the day of receipt', { received_at: '2027-01-02T20:50:00Z' }, ['2027-01-02']],
  ['the day of receipt as it is called in German', { mail: { Eingangsdatum: '02.01.2027' } }, ['2027-01-02']],
  ['the day of receipt that can be two, of which one has not come yet', { mail: { received: '01/02/2027' } }, ['2027-01-02']],
  ['the day of receipt that can be two days which are over', { mail: { received: '11/12/2026' } }, null],
  ['when the mail was sent', { mail: { from: 'anna@one.test', sent_at: '2027-01-02T20:50:00Z', text: MAIL } }, ['2027-01-02']],
  ['a letter with its own day, which may have been a week on its way', { letter: { sender: 'Anna Miller', date: '2026-12-28', text: MAIL } }, null],
  ['a mail of this very hour that was sent before midnight', { from: 'anna@one.test', sent_at: '2027-01-04T00:59:00Z' }, null],
  ['when a parcel came', { parcel: { received_at: '2027-01-02T20:50:00Z' } }, null],
])('what the start brings along: %s', async (_, more, came) => {
  const { asked } = await works([books({ received_on: TODAY }), books({ received_on: TODAY })], { input: more, more: ofNight() })
  if (came === null) expect([asked, done()[0]]).toEqual([null, TODAY])
  else expect(asked).toMatchObject({ askedBy: 'received-check', cameIn: { came } })
})
test('a second letter for the same case came in today, and its day is right too', async () => {
  expect((await works([books({ received_on: TODAY })], { more: cameAgain('event') })).asked).toBeNull()
  expect([done(), told()]).toEqual([[TODAY], []])
  const { asked } = await works([books({ received_on: '2027-01-03' }), books({ received_on: '2027-01-03' })], { more: cameAgain('event') })
  expect(asked).toMatchObject({ askedBy: 'received-check', cameIn: { came: ['2027-01-02', TODAY] } })
  // a colleague adds something by hand, and nobody says when they got it
  expect((await works([books({ received_on: TODAY }), books({ received_on: TODAY })], { more: cameAgain('person') })).asked).toMatchObject({ cameIn: { came: ['2027-01-02'] } })
})

test('somebody of ours has started it by hand: nobody knows when it came in, and nothing is said', async () => {
  const { asked } = await works([books({ received_on: TODAY })], { more: { isStart: true } })
  expect([asked, done(), told()]).toEqual([null, [TODAY], []])
})

test.each<[string, JsonObject, string]>([
  ['a field of the ticket', { received_at: '2027-01-02T20:50:00Z', body: 'I cancel.' }, '2027-01-02'],
  ['a field of the ticket as people write it', { received_at: '30.12.2026 21:50', body: 'I cancel.' }, '2026-12-30'],
  ['the time of a mail', { from: 'anna@one.test', subject: 'Cancellation', date: 'Sat, 2 Jan 2027 20:50:00 +0000', body: 'I cancel.' }, '2027-01-02'],
])('by hand, and %s says it', async (_, ticket, day) => {
  c.ticket = ticket
  const { asked } = await works([TICKET, books({ received_on: TODAY }), books({ received_on: TODAY })], { more: { isStart: true } })
  expect(asked).toMatchObject({ askedBy: 'received-check', cameIn: { came: [day] } })
})

test('a ticket that was made for it today says nothing, and a visit of today does', async () => {
  c.ticket = { created_at: `${TODAY}T07:00:00Z` }
  expect((await works([TICKET, books({ received_on: TODAY }), books({ received_on: TODAY })])).asked).toMatchObject({ askedBy: 'received-check' })
  c.ticket = { visited_on: TODAY }
  expect((await works([TICKET, books({ received_on: TODAY })])).asked).toBeNull()
  expect(done()).toEqual([TODAY])
})

test('an earlier day that somebody names is not ours to doubt, and one that nobody names is', async () => {
  c.ticket = { note: 'Her first letter from 28 December lay in the house.' }
  expect((await works([TICKET, books({ received_on: '2026-12-28' })])).asked).toBeNull()
  c.ticket = {}
  expect((await works([TICKET, books({ received_on: '2026-12-27' }), books({ received_on: '2026-12-27' })])).asked).toMatchObject({ cameIn: { says: [{ day: '2026-12-27' }] } })
})

// --- Too late --------------------------------------------------------------------------------------------------------------------------------

const LATE = 'Your cancellation came too late, and the contract goes on for a year.'

test('a letter that says "too late" hears since when the case is here, and then it goes', async () => {
  const { asked } = await works([sends(LATE), sends(LATE)])
  expect([asked, done('text')]).toEqual([null, [LATE]])
  expect(told()).toHaveLength(1)
  expect(told()[0]).toContain(`“${LATE}” says that somebody was too late. What this work is about came in on 2027-01-02, and today is 2027-01-04.`)
})
test('whoever reads the day there can count themselves, and on the same day nothing is said', async () => {
  expect((await works([sends(`We received your letter on 2 January 2027. ${LATE}`)])).asked).toBeNull()
  expect((await works([sends(LATE)], { more: { isStart: true, happenedAt: new Date(`${TODAY}T05:00:00Z`) } })).asked).toBeNull()
  expect(told()).toEqual([])
})
test('whoever is asked about the letter anyway reads it too', async () => {
  const { asked } = await works([sends(LATE, 'ask-first'), sends(LATE, 'ask-first')])
  expect(asked).toMatchObject({ askedBy: 'action:ask-first' })
  expect(told()).toHaveLength(1)
})

// --- Steps ----------------------------------------------------------------------------------------------------------------------------------

test('an agent gives the day, and a step of the workflow books it: a person decides, since nobody can tell a step', async () => {
  const steps = (figures: string): string => `${figures}\n- { id: book, title: Book, kind: action, action: book-cancellation, with: { contract: K-4711, received_on: "\${steps.figures.output.answer}" } }`
  c.says([over(TODAY)])
  const runId = await c.start(booker({ mode: 'read', tools: ['read:get-ticket'], steps, answer: '{ type: string, format: date }' }), { invoiceId: MAIL }, ofMail)
  const { asked, decide } = await next(runId)
  expect(asked).toMatchObject({ askedBy: 'received-check', cameIn: { says: [{ path: '/received_on', day: TODAY }], came: ['2027-01-02'] } })
  await decide('yes')
  await c.w.over(runId)
  expect(done()).toEqual([TODAY])
})

test('the same request after a restart hears the same again, and it is booked once', async () => {
  c.says([books({ received_on: TODAY }), books({ received_on: TODAY }), over('done')])
  const runId = await c.start(booker(), { invoiceId: MAIL }, ofMail)
  const { decide } = await next(runId)
  await c.restart()
  await decide('yes')
  await c.w.over(runId)
  expect(done()).toEqual([TODAY])
})
