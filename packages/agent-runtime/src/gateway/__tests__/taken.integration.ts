/**
 * A day or a number that an agent takes out of a text where it can be two (#2215): the letter says 03/04/2027, and the delivery is moved to 3 April or to 4 March.
 * And "tomorrow" in a letter of Friday that somebody reads on Monday, and "at three" by another clock.
 */
import { afterAll, afterEach, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { analystPackage, type AnalystOptions } from '../../calculations/__tests__/analyst.ts'
import { CalculatingWorld, over } from '../../calculations/__tests__/world.ts'
import type { JsonObject } from '../../contracts/index.ts'
import type { ScriptedAnswer } from '../../testing/index.ts'

setDefaultTimeout(60_000)

let c: CalculatingWorld
beforeAll(async () => void (c = await CalculatingWorld.open()), 30_000)
afterAll(() => c?.w.drop())
beforeEach(() => c.fresh())
afterEach(() => expect(c.w.warnings).toEqual([]))

const STANDS = `state: approved
source: { kind: document, ref: made-up.pdf, place: page 1, quote: A delivery can be moved. }
owner: role:finance-lead
valid: { from: 2027-01-01, until: null }
`
const delivery = (approval: string, fields = ''): Array<[path: string, text: string]> => [
  ['ontology/reads/get-order.yaml', `id: get-order
title: Get an order
object: invoice
connection: ledgerly
call: { method: GET, path: /orders }
input: { type: object, properties: { invoiceId: { type: string } }, required: [invoiceId] }
output: { type: object, properties: { note: { type: string }, sentAt: { type: string, format: date-time }, free: { type: array, items: { type: string, format: date } }, callAt: { type: string, format: date-time }, hours: { type: array, items: { type: string, format: date-time } } }, required: [note] }
${STANDS}`],
  ['ontology/actions/move-delivery.yaml', `id: move-delivery
title: Move a delivery
object: invoice
connection: ledgerly
call: { method: POST, path: /deliveries }
input:
  type: object
  properties:
    invoiceId: { type: string }
    day: { type: string, format: date }
    weight: { type: string, format: decimal }
${fields}  required: [invoiceId]
output: { type: object, properties: { refundId: { type: string } }, required: [refundId] }
effect: final
undo: null
key: ["\${run.caseId}", "\${input.invoiceId}"]
key_sent_as: { header: Idempotency-Key }
check: { read: get-refund, expect: "\${output.status} == 'booked'" }
limit: { count_of: actions, max: 5000, per: day, for: area }
approval: ${approval}
${STANDS}`],
  ['policies/delivery.cedar', ['Agent::"analyst"', 'Workflow::"flow"'].flatMap((who) => ['get-order', 'move-delivery'].map((id) => `permit (\n  principal == ${who},\n  action == Action::"${id}",\n  resource\n);\n`)).join('\n')],
]
const NEVER = '{ when: never, reason: A delivery can be moved back. }'
const ALWAYS = '{ when: always, by: role:finance-lead, stand_in: role:finance-head, deadline: 1d }'
const mover = (approval = NEVER, more: AnalystOptions = {}, fields = '') => analystPackage({ calculate: null, mode: 'act', tools: ['read:get-order', 'action:move-delivery'], ...more, files: [...delivery(approval, fields), ...(more.files ?? [])] })

const moves = (input: JsonObject): ScriptedAnswer => ({ calls: [{ name: 'move-delivery', input: { invoiceId: 'R-1', ...input } }] })
const reads: ScriptedAnswer = { calls: [{ name: 'get-order', input: { invoiceId: 'R-1' } }] }

/** Runs until it is over, or until a person is asked. What was asked, and null when nobody was. */
async function acts(script: readonly ScriptedAnswer[], said = 'R-1', pkg = mover(), more: Parameters<CalculatingWorld['start']>[2] = {}) {
  c.says([...script, over('moved')])
  const runId = await c.start(pkg, { invoiceId: said }, more)
  let open: Array<{ id: string }> = []
  await c.w.until(async () => {
    open = await c.w.sql`select id from approvals where run_id = ${runId} and state = 'open'`
    return open.length > 0 || (await c.w.engine.result(runId)) !== null
  }, 'an approval or the end')
  const id = open[0]?.id
  const asked = id === undefined ? null : (await c.w.approvals.get('finance', id))!.request
  return { runId, id, asked, decide: (answer: 'yes' | 'no', wanted: JsonObject | null = null) => c.w.approvals.decide({ areaId: 'finance', approvalId: id!, person: 'lea', answer, reason: answer === 'no' ? 'It is the other one.' : null, wanted }) }
}
const APRIL = { day: '2027-04-03' }
const MARCH = { day: '2027-03-04' }

test('where nothing says which day is meant, nobody is asked until the area wants it', async () => {
  const text = 'Please deliver R-1 on 03/04/2027.'
  expect((await acts([moves(APRIL)], text)).asked).toBeNull()
  expect(c.moved).toEqual([{ invoiceId: 'R-1', ...APRIL }])

  c.written = { days: 'ask' }
  const { runId, asked, decide } = await acts([moves(APRIL)], text)
  expect(asked).toMatchObject({ askedBy: 'reading-check', because: null, together: null, people: { role: 'role:finance-lead' } })
  expect(asked!.twoWays).toEqual([{ path: '/day', kind: 'day', written: '03/04/2027', took: '2027-04-03', other: '2027-03-04', tells: 'nothing' }])
  expect(c.moved).toHaveLength(1)
  await decide('yes')
  expect(await c.w.over(runId)).toMatchObject({ result: 'done', output: { answer: 'moved' } })
  expect(c.moved).toHaveLength(2)
})

test('a person who says that it is the other day keeps it from happening', async () => {
  c.written = { days: 'ask' }
  const { runId, decide } = await acts([moves(APRIL)], 'Please deliver R-1 on 03/04/2027.')
  await decide('no')
  expect(await c.w.over(runId)).toMatchObject({ result: 'done' })
  expect(c.moved).toEqual([])
  expect(c.heard().join()).toContain('It is the other one.')
})

test('where the text itself says that the other day is meant, a person is asked in every area', async () => {
  const text = 'I ordered R-1 on 28/03/2027. Please deliver it on 03/04/2027.'
  expect((await acts([moves(MARCH)], text)).asked).toMatchObject({ askedBy: 'reading-check', twoWays: [{ path: '/day', took: '2027-03-04', other: '2027-04-03', tells: 'text', by: '28/03/2027' }] })
  expect(c.moved).toEqual([])
  expect((await acts([moves(APRIL)], text)).asked).toBeNull()
  expect(c.moved).toEqual([{ invoiceId: 'R-1', ...APRIL }])
})

test('the language of a letter says it too, and where the area says the other one a person is asked about both', async () => {
  const text = 'Bonjour, merci de livrer la commande R-1 le 03/04/2027 à notre entrepôt.'
  expect((await acts([moves(MARCH)], text)).asked).toMatchObject({ askedBy: 'reading-check', twoWays: [{ took: '2027-03-04', other: '2027-04-03', tells: 'language', by: 'fr' }] })
  expect((await acts([moves(APRIL)], text)).asked).toBeNull()
  c.written = { days: 'ask' }
  expect((await acts([moves(APRIL)], text)).asked).toBeNull()
  c.written = { days: 'month_first' }
  expect((await acts([moves(APRIL)], text)).asked).toMatchObject({ twoWays: [{ took: '2027-04-03', tells: 'area' }] })
  expect((await acts([moves(MARCH)], text)).asked).toMatchObject({ twoWays: [{ took: '2027-03-04', tells: 'language' }] })
  expect(c.moved).toEqual([{ invoiceId: 'R-1', ...APRIL }, { invoiceId: 'R-1', ...APRIL }])
})

test('an area that says how its customers write is asked only when the agent took the other day', async () => {
  const text = 'Please deliver R-1 on 03/04/2027.'
  c.written = { days: 'month_first' }
  expect((await acts([moves(MARCH)], text)).asked).toBeNull()
  expect((await acts([moves(APRIL)], text)).asked).toMatchObject({ askedBy: 'reading-check', twoWays: [{ took: '2027-04-03', other: '2027-03-04', tells: 'area' }] })
  expect(c.moved).toEqual([{ invoiceId: 'R-1', ...MARCH }])
})

test('the answer of a system and a file of the case say it as a letter does, and another place of the case can make it clear', async () => {
  c.written = { days: 'ask', numbers: 'ask' }
  c.note = 'To be delivered on 3/4/2027, 1.234 kg.'
  const { asked } = await acts([reads, moves({ ...APRIL, weight: '1234' })])
  expect(asked!.twoWays).toEqual([
    { path: '/day', kind: 'day', written: '3/4/2027', took: '2027-04-03', other: '2027-03-04', tells: 'nothing' },
    { path: '/weight', kind: 'number', written: '1.234', took: '1234', other: '1.234', tells: 'nothing' },
  ])
  // whoever started the run says the day in full
  expect((await acts([reads, moves(APRIL)], 'Our customer wants R-1 on 3 April 2027')).asked).toBeNull()
  c.note = 'To be delivered on 3/4/2027, 1.234,50 kg and 1.234 kg.'
  expect((await acts([reads, moves({ weight: '1234' })])).asked).toBeNull()
})

test('a request that waits for a person anyway says it too, and is decided by itself', async () => {
  const text = 'Please deliver R-1 on 03/04/2027.'
  const { asked, runId, decide } = await acts([moves(APRIL)], text, mover(ALWAYS))
  expect(asked).toMatchObject({ askedBy: 'action:move-delivery', together: null, twoWays: [{ tells: 'nothing' }] })
  await decide('yes')
  expect(await c.w.over(runId)).toMatchObject({ result: 'done' })
  const plain = await acts([moves(APRIL)], 'Please deliver R-1 on 3 April 2027.', mover(ALWAYS))
  expect(plain.asked).not.toHaveProperty('twoWays')
})

test('whoever was asked decides, also when the area has changed its mind meanwhile', async () => {
  c.written = { days: 'ask' }
  const { runId, decide } = await acts([moves(APRIL)], 'Please deliver R-1 on 03/04/2027.')
  c.written = {}
  await decide('no')
  expect(await c.w.over(runId)).toMatchObject({ result: 'done' })
  expect(c.moved).toEqual([])

  c.written = { days: 'ask' }
  const second = await acts([moves(APRIL)], 'Please deliver R-1 on 03/04/2027.')
  c.written = { days: 'day_first' }
  await second.decide('yes')
  expect(await c.w.over(second.runId)).toMatchObject({ result: 'done' })
  expect(c.moved).toEqual([{ invoiceId: 'R-1', ...APRIL }])
  expect((await c.w.approvals.get('finance', second.id!))!.state).toBe('used')
})

test('nobody is asked twice about the same day in a run: what a person said yes to, and what they wanted instead, is said', async () => {
  c.written = { days: 'ask' }
  const text = 'Please deliver R-1 and R-2 on 03/04/2027.'
  const no = await acts([moves(APRIL), moves(MARCH)], text)
  await no.decide('no', { invoiceId: 'R-1', ...MARCH })
  expect(await c.w.over(no.runId)).toMatchObject({ result: 'done' })
  expect(c.moved).toEqual([{ invoiceId: 'R-1', ...MARCH }])

  const yes = await acts([moves(APRIL), moves({ invoiceId: 'R-2', ...APRIL })], text)
  await yes.decide('yes')
  expect(await c.w.over(yes.runId)).toMatchObject({ result: 'done' })
  expect(c.moved.slice(1)).toEqual([{ invoiceId: 'R-1', ...APRIL }, { invoiceId: 'R-2', ...APRIL }])
  // the other day is another question, and so is the same one in another run
  const other = await acts([moves(APRIL), moves({ invoiceId: 'R-2', ...MARCH })], text)
  await other.decide('yes')
  await c.w.until(async () => (await c.w.sql`select id from approvals where run_id = ${other.runId} and state = 'open'`).length === 1, 'the second approval')
})

test('a step of the workflow that passes on what an agent has read out of the letter is looked at in the same way', async () => {
  c.written = { days: 'ask' }
  const pkg = mover(NEVER, { mode: 'read', tools: [], steps: (figures) => `${figures}\n- { id: move, title: Move, kind: action, action: move-delivery, with: { invoiceId: R-1, day: "\${steps.figures.output.answer}" } }`, answer: '{ type: string, format: date }' })
  c.says([over('2027-04-03')])
  const runId = await c.start(pkg, { invoiceId: 'Please deliver R-1 on 03/04/2027.' })
  let open: Array<{ id: string }> = []
  await c.w.until(async () => (open = await c.w.sql`select id from approvals where run_id = ${runId} and state = 'open'`).length === 1, 'the approval')
  expect((await c.w.approvals.get('finance', open[0]!.id))!.request).toMatchObject({ askedBy: 'reading-check', twoWays: [{ path: '/day', written: '03/04/2027' }] })
  expect(c.moved).toEqual([])
})

test('lists and fields in others are looked at too, and a moment by its day in the time zone of the workflow', async () => {
  c.written = { days: 'ask' }
  const fields = '    parts: { type: array, maxItems: 9, items: { type: object, properties: { on: { type: string, format: date-time }, count: { type: integer } } } }\n'
  const { asked } = await acts([moves({ parts: [{ on: '2027-05-06T10:00:00Z' }, { on: '2027-04-02T22:30:00Z', count: 7 }] })], 'The second one on 03/04/2027.', mover(NEVER, {}, fields))
  expect(asked!.twoWays!.map(({ path, took }) => [path, took])).toEqual([['/parts/1/on', '2027-04-03']])
})

// ── "tomorrow" in a letter of Friday ────────────────────────────────────────

// the clock of these tests stands at Monday, 4 January 2027
const ON_FRIDAY = { isStart: true, happenedAt: new Date('2027-01-01T15:40:00Z') }
const COME = 'Please deliver R-1 tomorrow.'
const SATURDAY = { day: '2027-01-02' }
const TUESDAY = { day: '2027-01-05' }
const COUNTED = { path: '/day', kind: 'day', written: 'tomorrow', took: TUESDAY.day, other: SATURDAY.day, tells: 'text', writtenOn: '2027-01-01' } as const

test('"tomorrow" in a mail of Friday is Saturday: whoever counts from Monday does nothing before a person has seen it', async () => {
  const { runId, asked, decide } = await acts([moves(TUESDAY)], COME, mover(), ON_FRIDAY)
  expect(asked).toMatchObject({ askedBy: 'reading-check', because: null, together: null, people: { role: 'role:finance-lead' }, twoWays: [COUNTED] })
  expect(c.moved).toEqual([])
  // the agent was told both days
  expect(c.model.requests[0]!.messages[0]!.text).toMatch(/\[It is Monday, 4 January 2027 at \d\d:\d\d, Europe\/Berlin\. What this work is about came in on Friday, 1 January 2027 at 16:40\. /)
  await decide('no', { invoiceId: 'R-1', ...SATURDAY })
  expect(await c.w.over(runId)).toMatchObject({ result: 'done' })
  expect(c.moved).toEqual([])

  expect((await acts([moves(SATURDAY)], COME, mover(), ON_FRIDAY)).asked).toBeNull()
  expect(c.moved).toEqual([{ invoiceId: 'R-1', ...SATURDAY }])
})

test('a mail of today, and one of which nobody knows when it was written, are asked about by nobody', async () => {
  expect((await acts([moves(TUESDAY)], COME)).asked).toBeNull()
  c.note = 'Please deliver it tomorrow.'
  expect((await acts([reads, moves(TUESDAY)], 'R-1', mover(), ON_FRIDAY)).asked).toBeNull()
  expect(c.moved).toHaveLength(2)
})

test('a run that began on Sunday and goes on today counts from when it was asked for', async () => {
  const more = { startedAt: new Date('2027-01-03T10:00:00Z') }
  expect((await acts([moves(TUESDAY)], COME, mover(), more)).asked).toMatchObject({ twoWays: [{ ...COUNTED, other: '2027-01-04', writtenOn: '2027-01-03' }] })
  expect((await acts([moves({ day: '2027-01-04' })], COME, mover(), more)).asked).toBeNull()
})

test('a letter that a system gives has the time beside it, and the days that the system offers do not say why one was taken', async () => {
  c.note = 'Please deliver it tomorrow, we need it.'
  c.besideNote = { sentAt: '2027-01-01T15:40:00Z', free: ['2027-01-02', '2027-01-05', '2027-01-06'] }
  expect((await acts([reads, moves(TUESDAY)])).asked).toMatchObject({ askedBy: 'reading-check', twoWays: [COUNTED] })
  expect((await acts([reads, moves(SATURDAY)])).asked).toBeNull()
  // one day by itself was said by the system
  c.besideNote = { sentAt: '2027-01-01T15:40:00Z', free: ['2027-01-05'] }
  expect((await acts([reads, moves(TUESDAY)])).asked).toBeNull()
})

test('a letter in a field says its own day above it, and that counts more than when it came', async () => {
  const letter = `Kim Example\nHamburg, 1 January 2027\n\nDear Sirs,\n\n${COME}`
  expect((await acts([moves(TUESDAY)], letter)).asked).toMatchObject({ twoWays: [COUNTED] })
  expect((await acts([moves(SATURDAY)], letter)).asked).toBeNull()
})

test('nobody is asked twice about it, and whoever was asked has the last word', async () => {
  const { runId, decide } = await acts([moves(TUESDAY), moves({ invoiceId: 'R-2', ...TUESDAY })], `${COME} R-2 too.`, mover(), ON_FRIDAY)
  await decide('yes')
  expect(await c.w.over(runId)).toMatchObject({ result: 'done' })
  expect(c.moved).toEqual([{ invoiceId: 'R-1', ...TUESDAY }, { invoiceId: 'R-2', ...TUESDAY }])
})

// ── "at three", by the clock of somebody else ───────────────────────────────

const WITH_TIMES = '    from: { type: string, format: date-time }\n    until: { type: string, format: date-time }\n'
const AT_THREE = 'Please bring R-1 on Friday at 3 pm.'
/** What was asked about the hours: the field, what the request takes, and what the text means by the clock of Berlin. */
const askedFor = async (hours: JsonObject, text: string, script: readonly ScriptedAnswer[] = []) => {
  const { asked } = await acts([...script, moves(hours)], text, mover(NEVER, {}, WITH_TIMES))
  return asked?.twoWays?.map(({ path, kind, written, took, other }) => [path, kind, written, took, other]) ?? null
}
const FOUR = { from: '2027-01-08T15:00:00Z' }
const THREE = { from: '2027-01-08T15:00:00+01:00' }
const INSTEAD = ['/from', 'moment', '3 pm', '2027-01-08T16:00:00+01:00', THREE.from]

test('"at 3 pm" that was written down by the clock of Greenwich is at four, and a person sees both before it happens', async () => {
  const { runId, asked, decide } = await acts([moves(FOUR), moves(THREE)], AT_THREE, mover(NEVER, {}, WITH_TIMES))
  expect(asked).toMatchObject({ askedBy: 'reading-check', because: null, together: null, people: { role: 'role:finance-lead' } })
  expect(asked!.twoWays).toEqual([{ path: '/from', kind: 'moment', written: '3 pm', took: '2027-01-08T16:00:00+01:00', other: THREE.from, tells: 'text', timeZone: 'Europe/Berlin' }])
  expect(c.moved).toEqual([])
  await decide('no', { invoiceId: 'R-1', ...THREE })
  expect(await c.w.over(runId)).toMatchObject({ result: 'done' })
  expect(c.moved).toEqual([{ invoiceId: 'R-1', ...THREE }])
  // whoever has read the clock of the workflow is asked nothing, whichever zone stands in the request
  for (const from of [THREE.from, '2027-01-08T14:00:00Z', '2027-01-08T09:00:00-05:00']) expect(await askedFor({ from }, AT_THREE)).toBeNull()
  expect(c.moved).toHaveLength(4)
})

test('the start and the end go together, and a text that names its clock is taken at its word', async () => {
  expect(await askedFor({ ...FOUR, until: '2027-01-08T16:00:00Z' }, 'Please bring R-1 on Friday from 3-4 pm.')).toEqual([
    ['/from', 'moment', '3', '2027-01-08T16:00:00+01:00', '2027-01-08T15:00:00+01:00'], ['/until', 'moment', '4 pm', '2027-01-08T17:00:00+01:00', '2027-01-08T16:00:00+01:00'],
  ])
  const inNewYork = 'Please call about R-1 on Friday at 3 pm EST.'
  expect(await askedFor(THREE, inNewYork)).toEqual([['/from', 'moment', '3 pm EST', THREE.from, '2027-01-08T21:00:00+01:00']])
  expect(await askedFor({ from: '2027-01-08T20:00:00Z' }, inNewYork)).toBeNull()
  // nobody here knows where that is, so nothing else can be offered
  expect(await askedFor(THREE, 'Please call about R-1 on Friday at 3 pm my time.')).toEqual([['/from', 'moment', '3 pm my time', THREE.from, THREE.from]])
})

test('a moment that a system says in full was not read out of a text, and the free hours of a calendar do not say why one was taken', async () => {
  c.note = AT_THREE
  c.besideNote = { callAt: FOUR.from, sentAt: '2027-01-04T07:00:00Z' }
  expect(await askedFor(FOUR, 'R-1', [reads])).toBeNull()
  c.besideNote = { hours: ['2027-01-08T14:00:00Z', FOUR.from, '2027-01-08T16:00:00Z'] }
  expect(await askedFor(FOUR, 'R-1', [reads])).toEqual([INSTEAD])
  // a text that says four as well explains it
  c.note = 'It can come at 4 pm, and not at 3 pm.'
  expect(await askedFor(FOUR, 'R-1', [reads])).toBeNull()
})

test('nobody is asked twice about the same moment, and whoever was asked has the last word', async () => {
  const { runId, decide } = await acts([moves(FOUR), moves({ invoiceId: 'R-2', from: '2027-01-08T16:00:00+01:00' })], `${AT_THREE} R-2 too.`, mover(NEVER, {}, WITH_TIMES))
  await decide('yes')
  expect(await c.w.over(runId)).toMatchObject({ result: 'done' })
  expect(c.moved).toEqual([{ invoiceId: 'R-1', ...FOUR }, { invoiceId: 'R-2', from: '2027-01-08T16:00:00+01:00' }])
})

test('another day and another hour can be wrong in the same moment', async () => {
  const { asked } = await acts([moves({ from: '2027-01-05T15:00:00Z' })], 'Please bring R-1 tomorrow at 3 pm.', mover(NEVER, {}, WITH_TIMES), ON_FRIDAY)
  expect(asked!.twoWays!.map(({ path, kind, took, other }) => [path, kind, took, other])).toEqual([
    ['/from', 'day', '2027-01-05', '2027-01-02'], ['/from', 'moment', '2027-01-05T16:00:00+01:00', '2027-01-05T15:00:00+01:00'],
  ])
})
