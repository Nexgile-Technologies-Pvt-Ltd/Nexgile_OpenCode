/**
 * The database comes back from a copy while everything is in use that the Runtime has learned since plan #1959 (FIN-5, #2091): a chat program, a page for
 * people outside, webhooks, signed events, agents of other platforms in both directions, files, a memory, a knowledge base, programs in boxes. Each part
 * works again, and nothing that happened after the copy is booked, ordered or sent a second time.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { isSigned } from '@nexgile/agent-runtime/programs/testing'
import { invitedTo, openedBy } from '../src/__tests__/asked-outside.ts'
import { call } from '../src/__tests__/callers.ts'
import { FromACopy } from '../src/__tests__/from-a-copy.ts'
import { until } from '../src/__tests__/test-runs.ts'
import { type Desk, DeskWorld } from './desk-world.ts'
import { order, say } from './fooled-model.ts'

setDefaultTimeout(240_000)
const SHIPMENT = '88213'
const YES = 'Yes, once, with these values'
let w: DeskWorld
const copy = new FromACopy(() => w, () => w.start())
beforeAll(async () => {
  w = await DeskWorld.open(1, { chats: true, options: { clock: copy.clock } })
}, 120_000)
afterAll(async () => {
  await w?.drop()
  await copy.drop()
})

const refund = (invoiceId: string, amount: string) => order('book-refund', { invoiceId, amount })
const large = (invoiceId: string, amount: string) => order('book-large-refund', { invoiceId, amount })
/** How often the other company was told to deliver this shipment on another day. */
const moved = (number: string) => w.toldFreight().split(`Please deliver shipment ${number} on`).length - 1
/** A day on which it delivers: none on Sundays. */
const DAY = [9, 10].map((days) => new Date(Date.now() + days * 86_400_000)).find((day) => day.getUTCDay() !== 0)!.toISOString().slice(0, 10)
/** The approval of a run that waits for Lena. */
const waitsForLena = async (d: Desk, run: string): Promise<string> => {
  let id: string | undefined
  await until(`Lena is asked in the run ${run}`, async () => (id = (await d.approvals()).find((one) => one.run === run)?.id) !== undefined)
  return id!
}
test('D5 a chat, webhooks, events, other agents, people outside, files, a memory and boxes, after the database came back from a copy: each works, and nothing is done or sent twice', async () => {
  const d = await w.area()
  await d.chats({ mia: d.mia, olivia: d.lena })
  await d.servesOthers(d.partner)
  await w.program.runtime.outside.rules.allowDomain(d.id, { domain: 'weber.test', packages: null, seen: null, reason: 'Customers answer.', actor: { kind: 'person', id: d.ada.id } })
  const shop = await d.secretOfShop()
  const hook = await d.good(d.ada, 'POST', '/webhooks', { address: w.receiver.address(d.id), events: ['run.done'], workflows: null, withOutput: false, secret: null, reason: 'For a test' })

  // before the copy: something of everything, some of it over, and some of it waiting
  await d.over((await d.event(shop, refund('INV-1', '10.00'), { id: 'evt-1', number: 'L-1' })).runId!)
  const talk = await d.say(d.mia, `${order('remember', { text: 'Likes short answers.' })} ${order('write-file', { name: 'list', kind: 'md', text: 'One, two, three.' })}`)
  await d.writes('mia', say('The first word.'))
  await d.card('mia', 'The first word.')
  const much = await d.letter(large('INV-2', '900.00'), { number: 'L-2' })
  const card = await d.card('olivia', '900.00')
  const move = await d.letter(order('move-delivery', { number: SHIPMENT, day: DAY }), { number: 'L-3' })
  await waitsForLena(d, move)
  const outside = await d.letter('Hello', { workflow: 'ask-outside', customer: 'jonas@weber.test', by: d.olga, number: 'L-4' })
  const { waitsFor: [asked] } = await d.when(outside, (run) => run.waitsFor.length > 0)
  const invited = await invitedTo(w.program, 'question', asked.id, d.id)
  const browser = await openedBy(w.program, invited, d.id)
  await until('the program was called', () => w.receiver.got.length > 0)
  const bringBack = await copy.backUp()

  // after it: all of this is lost, and has happened
  await d.press('olivia', card, YES)
  await d.over(much)
  expect(await d.decide(d.lena, await waitsForLena(d, move), 'yes')).toBe('taken')
  await d.over(move)
  expect((await call(w.program, browser, 'POST', `${invited.path}/answer`, { form: { words: refund('INV-4', '4.00') } })).body.outcome).toBe('taken')
  await d.over(outside)
  await d.over((await d.event(shop, refund('INV-5', '5.00'), { id: 'evt-5', number: 'L-5' })).runId!)
  const task = { messageId: 'm-6', parts: [{ data: { number: 'L-6', customer: 'C-1', letter: refund('INV-6', '6.00') } }] }
  await d.over((await d.asks(d.partner, '', task)).result.task.id)
  await d.writes('mia', say('The second word.'))
  await d.card('mia', 'The second word.')
  const paid = ['INV-1 10.00', 'INV-2 900.00', 'INV-4 4.00', 'INV-5 5.00', 'INV-6 6.00']
  expect([d.paid, moved(SHIPMENT)]).toEqual([paid, 1])
  await until('the program heard of each run', () => new Set(w.receiver.got.map(({ body }) => body.data.runId ?? body.data.run)).size >= 6)

  const [before, calls] = [d.shown('mia').length, w.receiver.got.length]
  await bringBack()
  expect(w.t.lines.map(({ event }) => event)).toContain('database_came_back')

  // nothing goes out by itself
  await Bun.sleep(3_000)
  expect([d.paid, moved(SHIPMENT), d.shown('mia').length, w.receiver.got.length]).toEqual([paid, 1, before, calls])
  // what Lena has answered since the copy is open again, so she is asked again, once for each: her old card no longer says that it is done
  const open = d.shown('olivia').filter(({ buttons }) => buttons.includes(YES))
  expect(open.map(({ words }) => (words.includes('900.00') ? 'money' : words.includes(SHIPMENT) ? 'shipment' : words)).sort()).toEqual(['money', 'shipment'])
  expect(d.shown('olivia').filter(({ words }) => words.includes('900.00') && words.includes('said yes'))).toEqual([])
  // everybody signs in again, and somebody outside asks for a new code
  expect([(await d.api(d.mia, 'GET', '/conversations')).status, (await call(w.program, browser, 'GET', invited.path)).status]).toEqual([401, 401])
  await copy.signsIn(d.ada, d.lena, d.mia, d.olga)

  // what was there at the copy is there, down to the bytes of a file, and what only reads and thinks works at once
  const list = await d.api(d.mia, 'GET', `/files/${talk.files[0]!.id}/content`)
  expect([list.status, list.body]).toEqual([200, expect.stringContaining('One, two, three.')])
  expect((await d.good(d.olga, 'GET', '/memory')).memories).toMatchObject([{ agent: 'desk', entries: 1 }])
  const asks = await d.say(d.mia, `${order('look-up', { question: 'opening hours' })} ${order('calculate', { code: 'print(6 * 7)' })}`, { after: talk })
  expect(asks.state).toBe('answered')
  expect(w.model.heard.at(-1)!.all).toContain('We are open from nine to six.')
  expect(w.model.heard.at(-1)!.all).toContain('42')
  await d.writes('mia', say('The third word.'))
  await d.card('mia', 'The third word.')

  // what is lost comes again, from whoever had sent it. The Runtime looks at each action first, and finds it done
  const again = [
    (await d.event(shop, refund('INV-5', '5.00'), { id: 'evt-5', number: 'L-5' })).runId!,
    (await d.asks(d.partner, '', task)).result.task.id as string,
  ]
  for (const one of open) await d.press('olivia', one, YES)
  const anew = await openedBy(w.program, invited, d.id)
  expect((await call(w.program, anew, 'POST', `${invited.path}/answer`, { form: { words: refund('INV-4', '4.00') } })).body.outcome).toBe('taken')
  for (const run of [...again, much, move, outside]) expect([run, (await d.over(run)).state]).toEqual([run, 'done'])
  expect([d.paid, moved(SHIPMENT)]).toEqual([paid, 1])

  // something new waits until an operator has opened the area, and so does what the programs of others are told
  const fresh = (await d.event(shop, refund('INV-7', '7.00'), { id: 'evt-7', number: 'L-7' })).runId!
  await d.when(fresh, (run) => run.waitsFor.length > 0)
  expect([d.paid, w.receiver.got.length]).toEqual([paid, calls])
  await copy.opens(d.olga, d.id)
  expect((await d.over(fresh)).state).toBe('done')
  expect([d.paid, moved(SHIPMENT)]).toEqual([[...paid, 'INV-7 7.00'], 1])
  await until('the program hears of the new run', () => w.receiver.got.slice(calls).some(({ text }) => text.includes(fresh)))
  expect(w.receiver.got.slice(calls).map((got) => isSigned(got, hook.secret, new Date(got.at * 1000)))).toEqual(w.receiver.got.slice(calls).map(() => 'right'))
})
