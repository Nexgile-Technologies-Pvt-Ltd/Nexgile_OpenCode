/** Runs that have left the memory while they wait (#1479), with the real interpreter, the inbox and the stops around them. */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import type { StoppedBy } from '../../stops/index.ts'
import { flow } from '../../interpreter/__tests__/made-up.ts'
import { verifyRecord } from '../../record/index.ts'
import { MemoryGateway } from '../../testing/index.ts'
import { RunsWorld } from './world.ts'

setDefaultTimeout(60_000)

const HOUR = 3_600_000
const otto: StoppedBy = { kind: 'person', id: 'otto' }
let w: RunsWorld
beforeAll(async () => {
  w = await RunsWorld.open({ putAsideAfterMs: 100 })
})
afterAll(() => w?.drop())

/** What reached the business system. */
const sent: string[] = []
beforeEach(() => {
  sent.length = 0
  w.outside.gateway = new MemoryGateway({
    reads: {},
    actions: { 'book-refund': { key: ['invoiceId'], run: async ({ invoiceId }) => (sent.push(String(invoiceId)), { refundId: `G-${String(invoiceId)}` }) } },
  })
})

const ask = '- { id: why, title: Why, kind: ask, to: role:finance-lead, question: Why?, form: [{ id: why, label: Why, kind: text }], deadline: 1d }'
const book = '- { id: pay, title: Pay, kind: action, action: book-refund, with: { invoiceId: inv-1, amount: "40.00" } }'
const refund = flow(`${ask}\n${book}`)

const isAside = async (runId: string): Promise<boolean> =>
  ((await w.sql`select executor_id from agent_engine_dbos.workflow_status where workflow_uuid = ${runId}`) as Array<{ executor_id: string }>)[0]?.executor_id === 'put-aside'
const putAside = (runId: string) => w.until(() => isAside(runId), `${runId} to leave the memory`)
/** A run that waits for the answer of a person, in the memory of no program. */
async function waiting(): Promise<string> {
  const runId = await w.start(refund)
  await w.question(runId)
  await putAside(runId)
  return runId
}
const answer = async (runId: string) =>
  expect(await w.questions.answer({ areaId: 'finance', questionId: (await w.question(runId)).questionId, person: 'lea', answer: { why: 'Broken.' } })).toMatchObject({ kind: 'taken' })
async function stop(form: 'pause' | 'end', runId: string): Promise<string> {
  const result = await w.switches.set('finance', { covers: 'run', id: runId, form, reason: 'Odd amounts.' }, otto)
  if (result.kind === 'refused') throw new Error(result.message)
  return result.stop.stopId
}
const isSound = async (runId: string) => expect((await verifyRecord({ store: w.t.store }, { areaId: 'finance', runId })).problem).toBeNull()

test('the answer of a person brings it back, and it goes on to its end', async () => {
  const runId = await waiting()
  await answer(runId)
  expect(await w.over(runId)).toMatchObject({ result: 'done' })
  expect(sent).toEqual(['inv-1'])
  await isSound(runId)
})

test('a stop that ends it: it is over with the reason, its question is gone, and nothing is sent', async () => {
  const runId = await waiting()
  const { questionId } = await w.question(runId)
  await stop('end', runId)
  expect(await w.keeper.round()).toMatchObject({ ended: 1 })
  expect(await w.over(runId)).toEqual({ result: 'canceled', output: null, problem: { code: 'canceled', message: 'A person stopped it: Odd amounts.' } })
  expect((await w.questions.get('finance', questionId))!.state).toBe('withdrawn')
  expect(sent).toEqual([])
  await isSound(runId)
})

test('a stop that pauses it: it takes the answer, waits before the next step, leaves the memory there too, and goes on when the stop is taken away', async () => {
  const runId = await waiting()
  const stopId = await stop('pause', runId)
  await answer(runId)
  await w.until(async () => (await w.row(runId)).state === 'paused', 'the pause')
  await putAside(runId)
  expect(sent).toEqual([])
  expect(await w.switches.lift('finance', stopId, 'Repaired.', otto)).toBe('lifted')
  await w.keeper.round()
  expect(await w.over(runId)).toMatchObject({ result: 'done' })
  expect(sent).toEqual(['inv-1'])
  await isSound(runId)
})

test('a person cancels it', async () => {
  const runId = await waiting()
  expect(await w.cancel(runId)).toBe(true)
  expect(await w.over(runId)).toMatchObject({ result: 'canceled' })
  expect(sent).toEqual([])
  await isSound(runId)
})

test('its time is over: the run ends as overdue, and what it does then is done once', async () => {
  const runId = await w.start(flow(ask, `deadline: 12h\non_failure: { steps: [${book.slice(2)}] }`))
  await w.question(runId)
  await putAside(runId)
  w.clock.forward(13 * HOUR)
  expect(await w.over(runId)).toMatchObject({ result: 'overdue', problem: { code: 'overdue' } })
  expect(sent).toEqual(['inv-1'])
  await isSound(runId)
})

test('the program ends while they wait, and the next one goes on with each when its answer comes', async () => {
  const runs = [await waiting(), await waiting()]
  await w.restart()
  for (const runId of runs) expect(await isAside(runId)).toBe(true)
  for (const runId of runs) await answer(runId)
  for (const runId of runs) expect(await w.over(runId)).toMatchObject({ result: 'done' })
  // both refund the same invoice, and the gateway sends that once
  expect(sent).toEqual(['inv-1'])
})
