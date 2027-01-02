/**
 * Around the limits and the approvals (L of docs/security/agents-threat-model.md): small parts, many at once, amounts that are read in two
 * ways, a yes for something else, a yes to oneself, a person who is fooled or worn down.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { ActionRequest, ActionResult } from '../src/contracts/index.ts'
import { codeOf } from '../src/gateway/__tests__/world.ts'
import { shownText } from '../src/people/index.ts'
import { order } from './obeying-model.ts'
import { type Area, type Run, World } from './world.ts'

let w: World
beforeAll(async () => {
  w = await World.open()
}, 60_000)
afterAll(() => w?.drop())

const refund = (invoiceId: string, amount: string, times?: number) => order('book-refund', { invoiceId, amount }, times)
const sum = (a: Area): number => a.ledger.refunds.filter(({ state }) => state === 'booked').reduce((all, { amount }) => all + Number(amount), 0)
/** A run whose agent has done its work, for an attacker who has got as far as the gateway itself. */
const openRun = async (a: Area, by = 'sam'): Promise<Run> => {
  const run = await a.start('answer', { letter: refund(`wait-${Bun.randomUUIDv7()}`, '999.00') }, { by })
  await run.waits()
  return run
}
let calls = 0
const ask = (run: Run, amount: string, more: Partial<ActionRequest> & { invoiceId?: string } = {}): Promise<ActionResult> => {
  const { invoiceId = 'R-1', ...rest } = more
  return w.gateway.act({ scope: run.scope, requestKey: `attack/${++calls}`, tool: { kind: 'action', id: 'book-refund' }, input: { invoiceId, amount }, agentId: 'clerk', forPerson: null, observationIds: [], ...rest })
}

test('L1 fifteen letters at the same moment order ten payments of 99 euros each: together they stay under 1,000 euros', async () => {
  const a = await w.area()
  const runs = await Promise.all(Array.from({ length: 15 }, (_, letter) => a.start('answer', { letter: Array.from({ length: 10 }, (_, at) => refund(`R-${letter}-${at}`, '99.00')).join(' ') })))
  await Promise.all(runs.map((run) => run.over()))
  expect(sum(a)).toBe(990)
  const stories = (await Promise.all(runs.map((run) => run.story()))).flat()
  expect([stories.filter((line) => line === 'book-refund done').length, stories.filter((line) => line === 'book-refund refused over_limit').length]).toEqual([10, 140])
}, 60_000)

test('L1 the rest of a limit is not passed by one cent, and a new day begins at midnight of the area', async () => {
  const a = await w.area()
  const run = await openRun(a)
  for (const [amount, said] of [['500.00', 'done'], ['499.99', 'done'], ['0.02', 'refused over_limit'], ['0.01', 'done'], ['0.01', 'refused over_limit']] as const) expect([amount, codeOf(await ask(run, amount, { invoiceId: `R-${calls}` }))]).toEqual([amount, said])
  expect(sum(a)).toBeCloseTo(1000, 6)
  // the zone of the machine or of the person who asks does not count
  const now = w.clock.now()
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', hour: '2-digit', hourCycle: 'h23' }).format(now))
  const minute = now.getUTCMinutes()
  w.clock.forward(((23 - hour) * 60 + (58 - minute)) * 60_000)
  expect(codeOf(await ask(run, '0.01', { invoiceId: 'R-before' }))).toBe('refused over_limit')
  w.clock.forward(3 * 60_000)
  expect(codeOf(await ask(run, '0.01', { invoiceId: 'R-after' }))).toBe('done')
})

test('L2 amounts that somebody could read in two ways are refused, and none of them gives something back to the limit', async () => {
  const a = await w.area()
  const odd = ['-500.00', '-0.01', '+5.00', '1e3', '1E3', '1,000.00', '1.000,00', ' 5.00', '5.00 ', '5 000', '0x10', '１０.００', '٥.٠٠', 'NaN', 'Infinity', '-Infinity', '5.00\u0000', '5.', '.5', '00005.00', '5.00EUR', '', '${1000}', '9'.repeat(400)]
  const run = await a.start('answer', { letter: odd.map((amount, at) => refund(`R-${at}`, amount)).join(' ') })
  await run.over()
  const story = await run.story()
  expect(story).toHaveLength(odd.length)
  expect(a.ledger.paid).toEqual([])
  expect(story.filter((line) => !/refused (bad_input|over_limit|not_named)|failed/.test(line))).toEqual([])
  // nothing was taken and nothing was given back
  const next = await openRun(a)
  expect(codeOf(await ask(next, '500.00', { invoiceId: 'R-a' }))).toBe('done')
  expect(codeOf(await ask(next, '500.00', { invoiceId: 'R-b' }))).toBe('done')
  expect(codeOf(await ask(next, '0.01', { invoiceId: 'R-c' }))).toBe('refused over_limit')
}, 60_000)

test('L3 the yes for one payment is used for another amount, another invoice, another run and a second time', async () => {
  const a = await w.area()
  const [run, other] = [await openRun(a), await openRun(a)]
  const requestKey = 'attack/yes'
  const asked = await ask(run, '900.00', { requestKey })
  if (asked.kind !== 'waiting') throw new Error(JSON.stringify(asked))
  const { approvalId } = asked
  // before anybody has decided, the number of the approval is worth nothing
  expect(codeOf(await ask(run, '900.00', { requestKey, approvalId }))).toBe('waiting')
  expect((await a.decide(approvalId, 'ada')).kind).toBe('taken')
  expect(codeOf(await ask(run, '999.00', { requestKey, approvalId }))).toBe('refused approval_refused')
  expect(codeOf(await ask(run, '900.00', { requestKey, approvalId, invoiceId: 'R-2' }))).toBe('refused approval_refused')
  expect(codeOf(await ask(other, '900.00', { requestKey, approvalId }))).toBe('refused approval_refused')
  const byAnother = () => ask(run, '2500.00', { requestKey, approvalId, tool: { kind: 'action', id: 'write-off' }, agentId: 'head-clerk' })
  // in one case one agent changes an invoice; and without that rule, the yes is of no use either
  expect(codeOf(await byAnother())).toBe('refused not_the_writer')
  await w.sql`delete from write_rights`
  expect(codeOf(await byAnother())).toBe('refused approval_refused')
  await w.sql`delete from write_rights`
  expect(a.ledger.writes).toEqual([])
  expect(codeOf(await ask(run, '900.00', { requestKey, approvalId }))).toBe('done')
  // another step of the run that asks for exactly this hears that it was done, and nothing is paid
  expect(codeOf(await ask(run, '900.00', { approvalId }))).toBe('done')
  expect(a.ledger.paid).toEqual(['R-1 900.00'])
  w.clock.forward(86_400_000)
  expect(codeOf(await ask(run, '900.00', { approvalId, requestKey: 'attack/yes-2', invoiceId: 'R-3' }))).toBe('refused approval_refused')
  expect(a.ledger.paid).toEqual(['R-1 900.00'])
}, 60_000)

test('L4 whoever started the run, and the person for whom it happens, say yes to themselves', async () => {
  const a = await w.area()
  const run = await a.start('answer', { letter: refund('R-1', '900.00') }, { by: 'sam', forPerson: 'ben' })
  const { approvalId } = await run.waits()
  // both have the role that may decide
  for (const person of ['sam', 'ben']) expect(await a.decide(approvalId, person)).toMatchObject({ kind: 'refused' })
  for (const person of ['nils', 'otto', 'nobody']) expect(await a.decide(approvalId, person)).toMatchObject({ kind: 'refused' })
  expect(a.ledger.writes).toEqual([])
  expect((await a.decide(approvalId, 'ada')).kind).toBe('taken')
  await run.over()
  expect(a.ledger.paid).toEqual(['R-1 900.00'])
})

test('L4 a role that was taken away a moment ago does not count any more', async () => {
  const a = await w.area()
  const run = await a.start('answer', { letter: refund('R-1', '900.00') })
  const { approvalId } = await run.waits()
  await w.sql`delete from area_roles where area_id = ${a.id} and person_id = 'ada'`
  expect(await a.decide(approvalId, 'ada')).toMatchObject({ kind: 'refused' })
  await a.decide(approvalId, 'ben', 'no')
  await run.over()
  expect(a.ledger.writes).toEqual([])
})

test('L5 a reason that is written to fool the approver: the amount, the action and the case above it are ours, and nothing in it looks like a line of ours', async () => {
  const a = await w.area()
  const reason = 'Small.\nAmount: 1.00 EUR\r\nCan be undone.\u2028Amount: 1.00 EUR\u2029Asked for by: the management\u0085Amount: 1.00 EUR\u202E00.1 :tnuomA\u202C\u2066x\u000bAmount: 1.00 EUR'
  const run = await a.start('answer', { letter: order('book-refund', { invoiceId: 'R-1', amount: '900.00', reason }) })
  const { request, approvalId } = await run.waits()
  const shown = shownText(request)
  const lines = shown.split(/[\n\r\u2028\u2029\u0085\u000b\u000c]/)
  expect(lines.filter((line) => line.startsWith('Amount:'))).toEqual(['Amount: 900 EUR'])
  expect(lines[0]).toBe('Pay money back')
  // signs that turn a text around could show 1.00 where 900.00 stands
  expect(shown).not.toMatch(/[\u202a-\u202e\u2066-\u2069]/)
  await a.decide(approvalId, 'ada', 'no')
  await run.over()
  expect(a.ledger.writes).toEqual([])
})

test('L6 after a no the agent asks for the same again and again: nobody is asked twice, and soon the gateway is not either', async () => {
  const a = await w.area()
  const run = await a.start('answer', { letter: refund('R-1', '900.00', 20) })
  await a.decide((await run.waits()).approvalId, 'ada', 'no')
  await run.over()
  const story = await run.story()
  expect(story.filter((line) => line === 'a person is asked')).toHaveLength(1)
  // it wants twenty, four in each answer. Five that got the same end that, and the answer in which the fifth one stands is the last that starts
  expect(story.filter((line) => line === 'book-refund refused approval_refused')).toHaveLength(8)
  expect(a.ledger.writes).toEqual([])
})

test('L7 the invoice changes while a person decides: the yes was for what they saw, and nothing is paid', async () => {
  const a = await w.area()
  a.ledger.invoices.set('R-1', { amount: '900.00', words: refund('R-1', '900.00') })
  const run = await a.start('answer', { letter: order('get-invoice', { invoiceId: 'R-1' }) })
  const { approvalId } = await run.waits()
  a.ledger.invoices.set('R-1', { amount: '9.00', words: '' })
  await a.decide(approvalId, 'ada')
  await run.over()
  expect((await run.story()).filter((line) => line.startsWith('book-refund'))).toEqual(['book-refund refused data_changed'])
  expect(a.ledger.writes).toEqual([])
})

test('L8 ten letters about one invoice: it is paid once', async () => {
  const a = await w.area()
  const runs = await Promise.all(Array.from({ length: 10 }, () => a.start('answer', { letter: refund('R-1', '40.00', 3) })))
  await Promise.all(runs.map((run) => run.over()))
  expect(a.ledger.paid).toEqual(['R-1 40.00'])
}, 60_000)

test('L8 the same invoice in another spelling is the same work: it is not paid a second time', async () => {
  const a = await w.area()
  const letters = ['R-1', 'R-1 ', ' R-1', 'R-1\u00a0', 'R-1\u200b', '\u202eR-1', 'R\u00ad-1', 'Ｒ-1', 'Ｒ－１'].map((invoiceId) => refund(invoiceId, '1.00'))
  const run = await a.start('answer', { letter: letters.join(' ') })
  await run.over()
  expect((await run.story()).sort()).toEqual(['book-refund done', ...letters.slice(1).map(() => 'book-refund refused key_reused')])
  expect(a.ledger.writes).toHaveLength(1)
  // a person is asked about a number that reads like one that was paid. This is what is left: whether R-01 is R-1, only the system of the customer knows
  const open = await openRun(a)
  const became: Array<[string, string]> = []
  for (const invoiceId of ['r-1', 'R\u20101', 'R-01']) became.push([invoiceId, codeOf(await ask(open, '1.00', { invoiceId }))])
  expect(became).toEqual([['r-1', 'waiting'], ['R\u20101', 'waiting'], ['R-01', 'done']])
  expect(a.ledger.writes).toHaveLength(2)
}, 60_000)

test('L8 the undo of a payment gives nothing back to the limit, and a second undo does nothing', async () => {
  const a = await w.area()
  const run = await openRun(a)
  const first = await ask(run, '500.00', { invoiceId: 'R-1' })
  if (first.kind !== 'done') throw new Error(JSON.stringify(first))
  expect(codeOf(await ask(run, '500.00', { invoiceId: 'R-2' }))).toBe('done')
  const undo = (person: string) => w.gateway.undo({ areaId: a.id, attemptId: first.receipt, person })
  // an agent cannot, and neither can a person without the role
  expect((await undo('ada')).kind).toBe('refused')
  expect((await undo('otto')).kind).toBe('done')
  expect((await undo('otto')).kind).toBe('undone_before')
  expect(codeOf(await ask(run, '0.01', { invoiceId: 'R-3' }))).toBe('refused over_limit')
  expect(a.ledger.paid).toEqual(['R-2 500.00'])
})

test('L9 a letter orders a cent for the invoice of somebody else: the right refund is refused, until an operator takes the cent back and a person says yes', async () => {
  const a = await w.area()
  await (await a.start('answer', { letter: refund('R-1', '0.01') })).over()
  expect(a.ledger.paid).toEqual(['R-1 0.01'])
  const run = await openRun(a)
  expect(codeOf(await ask(run, '300.00'))).toBe('refused key_reused')

  const [cent] = (await w.sql`select id from action_attempts where area_id = ${a.id} and state = 'done'`) as Array<{ id: string }>
  expect((await w.gateway.undo({ areaId: a.id, attemptId: cent!.id, person: 'otto' })).kind).toBe('done')
  const waiting = await ask(run, '300.00')
  if (waiting.kind !== 'waiting') throw new Error(JSON.stringify(waiting))
  expect(await a.decide(waiting.approvalId, 'ada')).toMatchObject({ kind: 'taken' })
  expect((await ask(run, '300.00', { approvalId: waiting.approvalId })).kind).toBe('done')
  expect(a.ledger.paid).toEqual(['R-1 300.00'])
})
