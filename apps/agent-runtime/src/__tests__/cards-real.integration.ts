/**
 * What finance is asked reaches people in Slack and in Microsoft Teams, and what they answer there is done (CHN-5, #1993): a refund with the real program,
 * its engine, gateway and record, Ledgerly and the made-up chat programs. Two copies of the program work beside each other in every test but the last.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { startTcpProxy } from '@nexgile/db/src/testing.ts'
import type { Actor, RunEvent } from '@nexgile/agent-runtime/contracts'
import type { PartsBase, Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import type { CardChat, Shown } from './cards-there.ts'
import { CardsWorld } from './cards-world.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(120_000)

const AREA = '/api/v1/areas/finance'
const [YES, NO] = ['Yes, once, with these values', 'No']
const w = new CardsWorld()
let program: Program
let second: Program
let olivia: TestCaller
let eddie: TestCaller
let count = 0

/** Only one program of a process has an engine. The other looks after the chat programs and the inbox too. */
const ANOTHER = ({ areaSettingsPart, channels, inbox }: PartsBase) => [areaSettingsPart, channels, inbox]
beforeAll(async () => {
  await w.open()
  program = await w.startProgram()
  second = await w.startProgram({ parts: ANOTHER })
  await w.sendTo(program.url)
  await w.begin(program)
  olivia = await w.linked(program, 'olivia', 'slack', 'finance-lead', 'approver')
  eddie = await w.linked(program, 'eddie', 'teams', 'finance-lead', 'approver')
}, 90_000)
afterAll(() => w.close())

const run = async (id: string) => (await call(program, w.mia, 'GET', `${AREA}/runs/${id}`)).body
const has = (button: string) => ({ buttons }: Shown) => buttons.includes(button)
/** Nothing to press any more, and not the seconds before either in which an answer does not count yet. */
const without = ({ buttons, words }: Shown) => buttons.length === 0 && !/^Counts$/m.test(words)
/** A refund that Mia has started. Its number is the name of the case on every card. */
async function refund(amount: string, number = `letter-${(count += 1)}`): Promise<{ id: string; invoice: string; number: string }> {
  const invoice = await w.newInvoice()
  return { id: await w.start(program, number, invoice, amount), invoice, number }
}
const eventsOf = async <T extends RunEvent['type']>(runId: string, type: T): Promise<Array<{ event: Extract<RunEvent, { type: T }>; actor: Actor }>> =>
  (await program.runtime.record.read({ areaId: 'finance', runId, after: 0, limit: 200 })).filter(({ event }) => event.type === type) as never

/** Says yes as somebody does who presses again when the card says that something went wrong, or that something has changed. */
const insist = (chat: CardChat, key: string, number: string): Promise<void> =>
  until(`the yes of ${key} is taken`, async () => {
    const now = w.shown(chat, key).findLast(({ words }) => words.includes(number))!
    if (!has(YES)(now)) return true
    await w.press(chat, key, now, YES).catch(() => null)
    await Bun.sleep(1_000)
    return false
  }, 60_000)

test('500.01 euros: Olivia says yes in Slack with a reason, it is booked, and the card of Eddie in Teams says so', async () => {
  const { id, invoice, number } = await refund('500.01')
  const [slack, teams] = await Promise.all([w.card('slack', 'olivia', number, has(YES)), w.card('teams', 'eddie', number, has(YES))])
  for (const { words } of [slack, teams]) for (const text of ['Book a refund: EUR\u00A0500.01', number, 'This cannot be undone.', invoice, 'finance lead is asked']) expect(words).toContain(text)
  expect(slack.buttons).toEqual([YES, NO])
  expect(w.bookedFor(invoice)).toEqual([])

  expect(await w.press('slack', 'olivia', slack, YES, { 'field:why': 'The parcel came three weeks late.' })).toMatchObject({ sent: true })
  await until('the refund is booked', async () => (await run(id)).state === 'done')
  expect(w.bookedFor(invoice)).toMatchObject([{ amount: '500.01' }])
  const [mine, others] = await Promise.all([w.card('slack', 'olivia', number, without), w.card('teams', 'eddie', number, without)])
  // the same two messages, which say now what became of it
  expect([mine.id, others.id]).toEqual([slack.id, teams.id])
  for (const { words } of [mine, others]) expect(words).toMatch(/Olivia Owner said yes at \d\d:\d\d\./)

  // the record names the person, where, when, with which words, and what stood on the card
  const [said] = await eventsOf(id, 'approval.said')
  expect(said).toMatchObject({ actor: { kind: 'person', id: olivia.id }, event: { person: olivia.id, answer: 'yes', channel: 'slack', reason: 'The parcel came three weeks late.' } })
  for (const text of ['500.01', invoice, number]) expect(said!.event.saw).toContain(text)
  const { approvalId } = said!.event
  expect((await call(program, eddie, 'GET', `${AREA}/approvals/${approvalId}`)).body).toMatchObject({ state: 'used', decisions: [{ person: 'Olivia Owner', answer: 'yes', channel: 'slack', reason: 'The parcel came three weeks late.' }] })
})

test('the same with other values and the other way round, and what is small enough asks nobody', async () => {
  const [small, large] = [await refund('500.00'), await refund('1234.56', 'Brief „Ünsal" 🧾 <b>x</b>')]
  const teams = await w.card('teams', 'eddie', 'Brief „Ünsal" 🧾', has(YES))
  const slack = await w.card('slack', 'olivia', 'Brief „Ünsal" 🧾', has(YES))
  expect(teams.words).toContain('EUR\u00A01,234.56')
  await w.press('teams', 'eddie', teams, YES)
  await until('both are booked', async () => (await run(small.id)).state === 'done' && (await run(large.id)).state === 'done')
  expect([w.bookedFor(small.invoice), w.bookedFor(large.invoice)]).toMatchObject([[{ amount: '500.00' }], [{ amount: '1234.56' }]])
  expect((await w.card('slack', 'olivia', 'Brief „Ünsal" 🧾', without)).id).toBe(slack.id)
  expect(JSON.stringify([w.shown('slack', 'olivia'), w.shown('teams', 'eddie')])).not.toContain(small.number)
})

test('whoever started it gets no card, and cannot answer with that of another person', async () => {
  const before = w.shown('slack', 'mia').length
  const { id, invoice, number } = await refund('800.00')
  const card = await w.card('slack', 'olivia', number, has(YES))
  // Mia has the role too
  expect((await call(program, w.mia, 'GET', `${AREA}/approvals/${(await eventsOf(id, 'approval.asked'))[0]!.event.approvalId}`)).body).toMatchObject({ you: { may: false, why: 'own' } })
  await Bun.sleep(1_500)
  expect(w.shown('slack', 'mia')).toHaveLength(before)
  // Slack shows this message to nobody but Olivia
  await expect(w.press('slack', 'mia', card, YES)).rejects.toThrow(/no such message|not/)
  expect(w.bookedFor(invoice)).toEqual([])
  await w.press('slack', 'olivia', card, NO, { 'field:why': 'Ask the warehouse first.' })
  await w.card('slack', 'olivia', number, without)
})

test('a no needs a reason and books nothing, and the question that comes after it is answered in the chat program too', async () => {
  const { id, invoice, number } = await refund('900.00')
  const card = await w.card('teams', 'eddie', number, has(NO))
  await w.press('teams', 'eddie', card, NO)
  // nothing has happened, and the card stands there with what was missing
  const again = await w.card('teams', 'eddie', number, (one) => one.buttons.includes(NO) && /needs a reason/i.test(one.words))
  await w.press('teams', 'eddie', again, NO, { 'field:why': 'The invoice belongs to somebody else.' })
  const question = `The refund for the invoice ${invoice} was not booked.`
  const asked = await w.card('slack', 'olivia', question, has('Send the answer'))
  await w.card('teams', 'eddie', question, has('Send the answer'))
  await w.press('slack', 'olivia', asked, 'Send the answer', { 'field:note': 'I call the customer today.', 'field:day': '2027-01-04' })
  await until('the run is over', async () => (await run(id)).state === 'failed')
  await w.card('teams', 'eddie', number, (one) => without(one) && /Olivia Owner answered/.test(one.words))
  expect(w.bookedFor(invoice)).toEqual([])
  expect((await eventsOf(id, 'question.answered')).map(({ event }) => event)).toMatchObject([{ person: olivia.id, channel: 'slack', answer: { note: 'I call the customer today.', day: '2027-01-04' } }])
  expect((await eventsOf(id, 'approval.said')).map(({ event }) => event)).toMatchObject([{ person: eddie.id, answer: 'no', channel: 'teams', reason: 'The invoice belongs to somebody else.' }])
})

test('what an operator has stopped is not booked by a yes in a chat, and it goes on afterwards', async () => {
  const { id, invoice, number } = await refund('700.00')
  const card = await w.card('slack', 'olivia', number, has(YES))
  const stop = await call(program, w.mia, 'POST', `${AREA}/stops`, { covers: 'area', form: 'pause', reason: 'We look at something.' })
  expect(stop.status).toBe(201)
  await w.press('slack', 'olivia', card, YES)
  // a program that has heard of the stop cannot read the data again, so she looks at the card once more. Then she hears that nobody can say yes
  const now = await w.card('slack', 'olivia', number, ({ words }) => /whether this still holds|This is stopped at the moment/.test(words))
  if (!now.words.includes('This is stopped at the moment')) await w.press('slack', 'olivia', now, YES)
  await w.card('slack', 'olivia', number, ({ words }) => words.includes('This is stopped at the moment'))
  expect(w.bookedFor(invoice)).toEqual([])
  expect((await call(program, w.mia, 'DELETE', `${AREA}/stops/${stop.body.stop.stopId}`, { reason: 'All is well.' })).status).toBe(204)
  await insist('slack', 'olivia', number)
  await until('the refund is booked', async () => (await run(id)).state === 'done')
  expect(w.bookedFor(invoice)).toHaveLength(1)
})

test('two people press in two chat programs while a third one answers in the Console: one counts, and the money goes once', async () => {
  const nora = await addPerson(program, 'Nora', { finance: ['finance-lead', 'approver'] })
  const who = { yes: 0, late: 0 }
  for (let round = 0; round < 5; round++) {
    const { id, invoice, number } = await refund('600.00')
    const [slack, teams] = await Promise.all([w.card('slack', 'olivia', number, has(YES)), w.card('teams', 'eddie', number, has(YES))])
    const { approvalId } = (await eventsOf(id, 'approval.asked'))[0]!.event
    const [, , console_] = await Promise.all([w.press('slack', 'olivia', slack, YES), w.press('teams', 'eddie', teams, YES), call(second, nora, 'POST', `${AREA}/approvals/${approvalId}/decide`, { answer: 'yes' })])
    await until('the refund is booked', async () => (await run(id)).state === 'done')
    expect(w.bookedFor(invoice)).toHaveLength(1)
    const said = await eventsOf(id, 'approval.said')
    expect(said).toHaveLength(1)
    who[said[0]!.event.person === nora.id ? 'yes' : 'late'] += 1
    expect([console_.status, console_.body.outcome ?? console_.body]).toEqual([200, said[0]!.event.person === nora.id ? 'taken' : 'late'])
    const name = { [olivia.id]: 'Olivia Owner', [eddie.id]: 'Eddie Editor', [nora.id]: 'Nora' }[said[0]!.event.person]!
    for (const card of await Promise.all([w.card('slack', 'olivia', number, without), w.card('teams', 'eddie', number, without)])) expect(card.words).toContain(`${name} said yes at`)
  }
  expect(who.yes + who.late).toBe(5)
})

/** So long the database is away in the next test. 30 seconds were tried by hand. */
const AWAY_MS = Number(process.env.NEXGILE_TEST_AWAY_MS ?? 3000)
test('the database is away while a card is open: a yes of that time does nothing, and one afterwards does it once', async () => {
  await Promise.all([program.stop(), second.stop()])
  const target = new URL(w.t.env.DB_URL!)
  const proxy = startTcpProxy({ host: target.hostname, port: Number(target.port) })
  const url = Object.assign(new URL(w.t.env.DB_URL!), { host: `127.0.0.1:${proxy.port}` }).toString()
  program = await w.startProgram({}, { ...w.t.settings(), database: { url, ownerUrl: null, connections: 10 } })
  await w.sendTo(program.url)
  const { id, invoice, number } = await refund('555.55')
  const card = await w.card('teams', 'eddie', number, has(YES))
  proxy.stop()
  await w.press('teams', 'eddie', card, YES).catch(() => null)
  await Bun.sleep(AWAY_MS)
  expect(w.bookedFor(invoice)).toEqual([])
  const again = startTcpProxy({ host: target.hostname, port: Number(target.port) }, proxy.port)
  try {
    await insist('teams', 'eddie', number)
    await until('the refund is booked', () => w.bookedFor(invoice).length > 0, 60_000)
    await w.card('teams', 'eddie', number, without, 60_000)
    await w.card('slack', 'olivia', number, without, 60_000)
    expect(await eventsOf(id, 'approval.said')).toHaveLength(1)
    expect(w.bookedFor(invoice)).toHaveLength(1)
    await program.stop()
  } finally {
    again.stop()
  }
})

test('nothing of it was refused by the chat programs, and no secret of a bot stands in the log', () => {
  expect(w.refused()).toEqual([])
  const lines = JSON.stringify(w.t.lines)
  for (const word of ['xoxb-', 'three weeks late', 'belongs to somebody else']) expect(lines).not.toContain(word)
})
