/** Runs whose steps and tools are functions of an action worker (ADK-4): the real program, the real library, and no business system beside them. */
import { FunctionFailure, startWorker, type RunningWorker } from '@nexgile/adk/worker'
import { startVendors, type MadeUpVendors } from '@nexgile/agent-runtime/testing'
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { freePort } from './free-port.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'
import { openShop, SHOP_SETTINGS, type Shop, shopFunctions, shopWorkflow } from './worker-shop.ts'

let t: TestInstallation
let program: Program
let vendors: MadeUpVendors
let mia: TestCaller
let lea: TestCaller
let key: TestCaller
const workers: RunningWorker[] = []

// the same address after a new start, as the worker knows it
const port = await freePort()
const start = (change = (text: string) => text) => t.start({ workerTimes: { roundMs: 200, givenMs: 1_000, silentMs: 3_000, graceMs: 500, troubleMs: 1_000 } }, t.settings((text) => change(text.replace('listen: 127.0.0.1:0', `listen: 127.0.0.1:${port}`))))
beforeAll(async () => {
  vendors = await startVendors()
  t = await createInstallation((text) => `${text.replace('  sales:\n', `${SHOP_SETTINGS}  sales:\n`)}models:
  connections: { made-up: { kind: openai-compatible, address: "${vendors.address}/v1", key: none } }
  exchangeRates: { EUR: "1.10" }
  areas:
    finance:
      main: { connection: made-up, model: made-up, prices: { input: "1.00", output: "5.00" } }
`)
  program = await start()
  await openShop(
    program,
    shopWorkflow('returns', ['read', 'code', 'agent', 'action'], '{ tax: "${steps.tax.output.tax}", refund: "${steps.book.output.refundId}" }'),
    shopWorkflow('taxes', ['read', 'code'], '{ tax: "${steps.tax.output.tax}" }'),
    shopWorkflow('levies', ['alone'], '{ tax: "${steps.tax.output.tax}" }'),
  )
  mia = await addPerson(program, 'Mia', { finance: ['operator'] })
  lea = await addPerson(program, 'Lea', { finance: ['finance-lead'] })
  key = await addKey(program, 'finance', 'worker', { worker: { connection: 'shop', functions: ['getOrder', 'computeTax', 'getRefund', 'bookRefund'] } })
}, 60_000)
afterEach(async () => {
  await nobodyWorks()
  vendors.reset()
})
afterAll(async () => {
  await t.drop()
  await vendors.close()
})

/** All workers end, and a minute passes in which the Runtime hears from none. */
async function nobodyWorks(): Promise<void> {
  await Promise.all(workers.splice(0).map((worker) => worker.stop({ withinSeconds: 0 }).catch(() => {})))
  await t.owner`delete from workers`
}
function comes(shop: Shop, only: (name: string) => boolean = () => true): RunningWorker {
  const worker = startWorker({ address: program.url, key: key.headers.authorization!.slice(7), connection: 'shop', functions: shop.functions.filter(({ name }) => only(name)), log: () => {}, stopsAtSignals: false })
  worker.ended.catch(() => {})
  workers.push(worker)
  return worker
}
const api = async (caller: TestCaller, method: string, path: string, body?: unknown) => {
  const answer = await call(program, caller, method, `/api/v1/areas/finance/${path}`, body)
  if (answer.status >= 300) throw new Error(`${answer.status} ${JSON.stringify(answer.body)}`)
  return answer.body
}
const begin = async (workflow: string, order: string): Promise<string> => (await api(mia, 'POST', `workflows/${workflow}/runs`, { input: { order } })).runId
const run = (runId: string) => api(mia, 'GET', `runs/${runId}`)
const comesTo = (runId: string, state: string) => until(`${runId} is ${state}`, async () => {
  const now = await run(runId)
  if (now.state === 'failed' && state !== 'failed') throw new Error(JSON.stringify(now.error))
  return now.state === state
})
const eventsOf = async (runId: string): Promise<Array<Record<string, any>>> => (await api(mia, 'GET', `runs/${runId}/events?limit=200`)).events.map(({ event }: { event: unknown }) => event)
const endOf = async (runId: string) => (await eventsOf(runId)).at(-1)!
const typesOf = async (runId: string) => (await eventsOf(runId)).map(({ type, step, requestKey }) => `${type} ${step ?? requestKey ?? ''}`.trim())
/** The model reads the order with its tool, and then answers. */
const modelReads = (order: string) => vendors.plan({ kind: 'tool', name: 'get-order', input: JSON.stringify({ order }) }, { kind: 'text', text: ['{"reason":"broken"}'] })

test('a read, a step of code, a tool of an agent and an action are functions of the worker, each done once', async () => {
  const shop = shopFunctions()
  comes(shop)
  modelReads('A-120')
  const runId = await begin('returns', 'A-120')
  await comesTo(runId, 'done')
  expect(await endOf(runId)).toMatchObject({ result: 'done', output: { tax: '24.00', refund: 'R-A-120' } })
  // the third time, the gateway looks whether what the action rests on is still so
  expect(shop.did).toEqual(['getOrder A-120', 'computeTax 120.00', 'getOrder A-120', 'getOrder A-120', 'bookRefund A-120', 'getRefund A-120'])
  // the record knows each of them, and is whole
  const events = await eventsOf(runId)
  expect(events.filter(({ type }) => type === 'step.finished').map(({ step, result }) => [step, result])).toEqual([['order', 'done'], ['tax', 'done'], ['why', 'done'], ['book', 'done'], ['done', 'done']])
  expect(events.filter(({ type }) => type === 'action.done')).toHaveLength(3)
  const auditor = await addPerson(program, 'Ada', { finance: ['auditor'] })
  expect(await api(auditor, 'GET', `runs/${runId}/check`)).toMatchObject({ problem: null })
}, 60_000)

test.each([['getOrder', 'the read of a system', 'W-50'], ['computeTax', 'the step of code', 'X-50']])('a worker that is stopped while %s runs, %s: another one gets the call at once, and the run ends well', async (name, _, order) => {
  const hold = Promise.withResolvers<void>()
  const shop = shopFunctions((fn) => (fn === name ? hold.promise : undefined))
  const first = comes(shop)
  const runId = await begin('taxes', order)
  await until('the function runs', () => shop.did.at(-1)?.startsWith(name) === true)
  const other = shopFunctions()
  await first.stop({ withinSeconds: 0 })
  comes(other)
  await comesTo(runId, 'done')
  hold.resolve()
  expect(other.did).toEqual(name === 'getOrder' ? [`getOrder ${order}`, 'computeTax 50.00'] : ['computeTax 50.00'])
  expect((await typesOf(runId)).filter((type) => type.startsWith('step.'))).toEqual(['step.started order', 'step.finished order', 'step.started tax', 'step.finished tax', 'step.started done', 'step.finished done'])
}, 60_000)

/** For what the run waits, as soon as its page and the list of the runs, which are two questions, say the same. */
async function waitsFor(runId: string): Promise<Array<Record<string, unknown>>> {
  let said: Array<Record<string, unknown>> = []
  await until('the page and the list say the same', async () => {
    const listed = (await api(mia, 'GET', 'runs?limit=100')).runs.find(({ id }: { id: string }) => id === runId)
    said = (await run(runId)).waitsFor
    return Bun.deepEquals(said, listed.waitsFor)
  })
  return said
}

test('without a worker each step waits, the operators hear why, and the run goes on when one comes', async () => {
  const runId = await begin('returns', 'B-600')
  await comesTo(runId, 'waiting')
  expect(await waitsFor(runId)).toEqual([expect.objectContaining({ about: 'worker', name: 'shop', key: 'getOrder', since: expect.any(String), until: null })])
  await until('the operators hear of it', async () => (await api(mia, 'GET', 'troubles')).troubles.some(({ code }: { code: string }) => code === 'worker.missing'))
  const seen = await api(mia, 'GET', 'workers')
  expect(seen).toMatchObject({ workers: [], waiting: [{ connection: 'shop', function: 'getOrder', version: '1', kind: 'read', count: 1 }] })
  // one that has everything but the function of the next step
  const shop = shopFunctions()
  comes(shop, (name) => name === 'getOrder')
  await until('the order is read', () => shop.did.length === 1)
  await until('the run waits for the tax', async () => (await api(mia, 'GET', 'workers')).waiting.some((one: { function: string }) => one.function === 'computeTax'))
  await comesTo(runId, 'waiting')
  expect(await waitsFor(runId)).toEqual([expect.objectContaining({ about: 'worker', name: 'shop', key: 'computeTax', since: expect.any(String), until: null })])
  modelReads('B-600')
  comes(shop)
  // the action needs the yes of a person
  await until('Lea is asked', async () => (await api(lea, 'GET', 'inbox')).entries.length === 1)
  expect((await waitsFor(runId)).map(({ about }) => about)).toEqual(['approval'])
  await nobodyWorks()
  expect(shop.did).toEqual(['getOrder B-600', 'computeTax 600.00', 'getOrder B-600'])
  const [{ id }] = (await api(lea, 'GET', 'inbox')).entries
  await api(lea, 'POST', `approvals/${id}/decide`, { answer: 'yes' })
  // nobody is there that can book it, and nothing is lost
  await Bun.sleep(1_000)
  expect((await run(runId)).state).toBe('waiting')
  comes(shop)
  await comesTo(runId, 'done')
  // what the yes rests on is read once more before it leaves
  expect(shop.did.slice(3)).toEqual(['getOrder B-600', 'bookRefund B-600', 'getRefund B-600'])
  // one person was asked once
  expect((await typesOf(runId)).filter((type) => type.startsWith('approval'))).toEqual(['approval.asked book', 'approval.said book', 'approval.decided book'])
}, 90_000)

test('the program starts again while a run waits for a worker: the run goes on', async () => {
  const runId = await begin('taxes', 'C-50')
  await comesTo(runId, 'waiting')
  await program.stop()
  program = await start()
  expect((await run(runId)).state).toBe('waiting')
  const shop = shopFunctions()
  comes(shop)
  await comesTo(runId, 'done')
  expect(shop.did).toEqual(['getOrder C-50', 'computeTax 50.00'])
}, 60_000)

test('the settings lack the connection: a step of code waits, and goes on when it is back', async () => {
  await program.stop()
  program = await start((text) => text.replace(SHOP_SETTINGS, ''))
  const runId = await begin('levies', 'E-50')
  // so long that a step that fails has done so
  await Bun.sleep(3_000)
  expect((await run(runId)).state).toBe('running')
  expect((await t.owner`select count(*)::int as n from worker_calls where run_id = ${runId}`)[0].n).toBe(0)
  await program.stop()
  program = await start()
  const shop = shopFunctions()
  comes(shop)
  await comesTo(runId, 'done')
  expect(shop.did).toEqual(['computeTax 50.00'])
}, 60_000)

test('the program starts again while a function runs: its result is taken, and the function is not done a second time', async () => {
  const [begun, goOn] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  const shop = shopFunctions((name) => (name === 'computeTax' ? (begun.resolve(), goOn.promise) : undefined))
  comes(shop)
  const runId = await begin('taxes', 'D-50')
  await begun.promise
  await program.stop()
  program = await start()
  goOn.resolve()
  await comesTo(runId, 'done')
  expect(shop.did.filter((what) => what.startsWith('computeTax'))).toHaveLength(1)
}, 60_000)

test('a function that fails is tried again as the package says, and then its words are the problem of the run', async () => {
  let times = 0
  const shop = shopFunctions((name) => {
    if (name === 'computeTax' && ++times === 1) throw new FunctionFailure('The tariff does not answer.', { code: 'no_tariff' })
  })
  comes(shop)
  const first = await begin('taxes', 'E-50')
  await comesTo(first, 'done')
  expect(times).toBe(2)
  await nobodyWorks()
  comes(shopFunctions((name) => {
    if (name === 'computeTax') throw new FunctionFailure('There is no tariff for this.', { code: 'no_such_tariff', again: false })
  }))
  const second = await begin('taxes', 'E-51')
  await comesTo(second, 'failed')
  expect((await run(second)).error).toMatchObject({ code: 'no_such_tariff', step: 'tax' })
  expect(await endOf(second)).toMatchObject({ result: 'failed', problem: { code: 'no_such_tariff', message: 'There is no tariff for this.' } })
}, 60_000)

test('a run that is ended while its function waits or runs: nobody does it any more', async () => {
  const waiting = await begin('taxes', 'F-50')
  await comesTo(waiting, 'waiting')
  await api(mia, 'POST', 'stops', { covers: 'run', id: waiting, form: 'end', reason: 'Late.' })
  await comesTo(waiting, 'canceled')
  expect(await waitsFor(waiting)).toEqual([])
  // the same at a step of code
  comes(shopFunctions(), (name) => name === 'getOrder')
  const inCode = await begin('taxes', 'F-52')
  await until('it waits for the tax', async () => (await waitsFor(inCode)).some(({ key }) => key === 'computeTax'))
  await api(mia, 'POST', 'stops', { covers: 'run', id: inCode, form: 'end', reason: 'Late.' })
  await comesTo(inCode, 'canceled')
  expect(await waitsFor(inCode)).toEqual([])
  await nobodyWorks()
  let signal: AbortSignal | null = null
  const shop = shopFunctions()
  shop.functions = shop.functions.map((one) => (one.name === 'computeTax' ? { ...one, run: (input: never, context: { signal: AbortSignal }) => new Promise((_, reject) => (signal = context.signal).addEventListener('abort', () => reject(context.signal.reason as Error))) } : one)) as never
  comes(shop)
  const running = await begin('taxes', 'F-51')
  await until('the function runs', () => signal !== null)
  // a worker is at it, so the run does not wait for one
  expect(await waitsFor(running)).toEqual([])
  await api(mia, 'POST', 'stops', { covers: 'run', id: running, form: 'end', reason: 'Late.' })
  await until('the function hears it', () => signal!.aborted)
  expect(shop.did).toEqual(['getOrder F-51'])
  expect((await api(mia, 'GET', 'workers')).waiting).toEqual([])
}, 60_000)

test('while a person holds the connection back, no function begins, and afterwards the run goes on by itself', async () => {
  const shop = shopFunctions()
  comes(shop)
  const { stop } = await api(mia, 'POST', 'stops', { covers: 'connection', id: 'shop', form: 'pause', reason: 'The shop moves.' })
  const runId = await begin('taxes', 'G-50')
  await comesTo(runId, 'paused')
  expect(shop.did).toEqual([])
  await call(program, mia, 'DELETE', `/api/v1/areas/finance/stops/${stop.stopId}`, { reason: 'It has moved.' })
  await comesTo(runId, 'done')
  expect(shop.did).toEqual(['getOrder G-50', 'computeTax 50.00'])
}, 60_000)
