/** The steps of the kind `code`: a call of an action worker that waits a while here and then in the engine. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { NotNow, workerSignal, type Stop, type StopPlace, type StopQuestion } from '../../contracts/index.ts'
import type { FunctionCall } from '../../interpreter/index.ts'
import { STOP } from '../../gateway/__tests__/world.ts'
import { until } from '../../testing/index.ts'
import { endOf, inStep, noRoom } from '../../testing/no-room.ts'
import { WorkerFunctions } from '../index.ts'
import { failure, output, shape, TAX, WorkersWorld } from './world.ts'

let w: WorkersWorld
beforeAll(async () => {
  w = await WorkersWorld.open()
  await w.connect('finance', 'prices-of-finance')
})
afterAll(() => w.close())
const never = new AbortController().signal

/** A worker with the function was here a moment ago, unless `isAlone`. */
async function fresh(waitHereMs = 5_000, isAlone = false, isTest = false) {
  await w.sql`delete from worker_calls`
  await w.sql`delete from workers`
  w.signals.length = 0
  const exchange = w.exchange()
  const runId = await w.run()
  const asked: Array<[StopQuestion, StopPlace | undefined]> = []
  const world = {
    exchange, runId, asked, stop: null as Stop | null, accounts: new Map([['prices', 'prices-of-finance']]),
    key: await w.key('finance', { connection: 'prices-of-finance' }),
    call: (change: Partial<FunctionCall> = {}): FunctionCall => ({
      scope: { areaId: 'finance', runId, caseId: 'case', releaseDigest: 'a' }, requestKey: 'tax/2', retries: 0, afterStop: false, package: 'refunds', workflow: 'refund',
      connection: 'prices', function: TAX.name, version: TAX.version, input: { amount: '120.00' }, output: { type: 'object', properties: { tax: { type: 'string' } }, required: ['tax'] }, timeoutMs: 60_000, ...change,
    }),
    next: (functions = [TAX], waitMs = 2_000) => w.next(exchange, world.key, functions, { waitMs, connection: 'prices-of-finance' }),
    /** A worker does the next call. */
    async work(end: Parameters<typeof exchange.result>[2]) {
      const call = (await world.next())!
      expect(await exchange.alive(world.key, call.ticket)).toBeNull()
      expect(await exchange.result(world.key, call.ticket, end)).toBeNull()
      return call
    },
  }
  const facts = { connectionsOf: async () => null, accounts: async (area: string, name: string, who: { kind: string; id: string }) => ({ own: area === 'finance' && name === 'refunds' && who.kind === 'workflow' && who.id === 'refund' ? world.accounts : new Map<string, string>() }) }
  const functions = new WorkerFunctions({ exchange, facts, stops: { covering: async (question, place) => (asked.push([question, place]), world.stop) }, isTest }, waitHereMs)
  if (!isAlone) expect(await world.next([TAX], 0)).toBeNull()
  return Object.assign(world, { functions })
}

test('it goes to the connection of the area that the workflow may use, with everything that the function needs', async () => {
  const t = await fresh()
  const result = t.functions.call(t.call({ timeoutMs: 1_500 }), never)
  expect(await t.work(output({ tax: '24.00' }))).toMatchObject({ name: 'computeTax', version: '1.2', kind: 'read', input: { amount: '120.00' }, key: `${t.runId}/tax/2`, attempt: 1, timeoutMs: 1_500, runId: t.runId, step: 'tax/2' })
  expect(await result).toEqual({ kind: 'done', output: { tax: '24.00' } })
  // the run comes back after a restart, and the function is not done a second time
  expect(await t.functions.call(t.call(), never)).toEqual({ kind: 'done', output: { tax: '24.00' } })
  // a person let the step go again, because the answer was of no use
  const again = t.functions.call(t.call({ retries: 1 }), never)
  await t.work(output({ tax: '25.00' }))
  expect(await again).toEqual({ kind: 'done', output: { tax: '25.00' } })
})

test('a function that failed is asked anew, and the run hears whether that can help', async () => {
  const t = await fresh()
  for (const isWorthIt of [true, false]) {
    const result = t.functions.call(t.call(), never)
    await t.work(failure('no_rate', { again: isWorthIt }))
    expect(await result).toEqual({ kind: 'failed', code: 'no_rate', message: 'It did not work.', again: isWorthIt })
  }
  const last = t.functions.call(t.call(), never)
  await t.work(output({ tax: '1' }))
  expect(await last).toMatchObject({ kind: 'done' })
})

test('while no worker takes it, or while it runs long, the run waits in the engine and hears of the end', async () => {
  const t = await fresh(150)
  const first = await t.functions.call(t.call(), never)
  if (first.kind !== 'waiting') throw new Error(JSON.stringify(first))
  const call = (await t.next())!
  await t.exchange.alive(t.key, call.ticket)
  // the same call, also while it runs
  expect(await t.functions.call(t.call(), never)).toEqual(first)
  expect(w.signals).toEqual([])
  await t.exchange.result(t.key, call.ticket, output({ tax: '24.00' }))
  expect(w.signals).toEqual([{ runId: t.runId, name: workerSignal(first.waitId) }])
  expect(await t.functions.call(t.call(), never)).toEqual({ kind: 'done', output: { tax: '24.00' } })
})

test('when no worker is there that can do it, the run goes into the engine at once', async () => {
  const t = await fresh(30_000, true)
  const waits = await t.functions.call(t.call(), never)
  if (waits.kind !== 'waiting') throw new Error(JSON.stringify(waits))
  await t.work(output({ tax: '24.00' }))
  expect(w.signals).toEqual([{ runId: t.runId, name: workerSignal(waits.waitId) }])
  expect(await t.functions.call(t.call(), never)).toEqual({ kind: 'done', output: { tax: '24.00' } })
})

test('a program that ends lets the run go into the engine at once', async () => {
  const t = await fresh(30_000)
  const result = t.functions.call(t.call(), never)
  await Bun.sleep(150)
  const began = performance.now()
  t.exchange.leave()
  expect(await result).toMatchObject({ kind: 'waiting' })
  expect(performance.now() - began).toBeLessThan(500)
})

test('a cancel ends the wait, and the call stays for the run that comes back', async () => {
  const t = await fresh()
  const over = new AbortController()
  await expect(t.functions.call(t.call(), AbortSignal.abort(new Error('over before it began')))).rejects.toThrow('over before it began')
  expect((await w.sql`select count(*)::int as n from worker_calls`)[0].n).toBe(0)
  const result = t.functions.call(t.call(), over.signal)
  await Bun.sleep(100)
  over.abort(new Error('the step takes too long'))
  await expect(result).rejects.toThrow('the step takes too long')
  const again = t.functions.call(t.call(), never)
  await t.work(output({ tax: '2' }))
  expect(await again).toMatchObject({ kind: 'done' })
  expect((await w.sql`select count(*)::int as n from worker_calls`)[0].n).toBe(1)
})

test('without the access to the connection, or without the connection itself, nothing is asked', async () => {
  // in a test it is said at once; else the run waits until an administrator has put the connection back
  const running = await fresh()
  running.accounts.set('prices', 'gone')
  const waits = await running.functions.call(running.call(), never).catch((error: unknown) => error)
  expect([NotNow.is(waits), String(waits)]).toEqual([true, 'NotNow: This area has no connection "gone" of the kind "worker".'])
  expect((await w.sql`select count(*)::int as n from worker_calls`)[0].n).toBe(0)
  const t = await fresh(5_000, false, true)
  for (const wrong of [{ connection: 'bank' }, { package: 'other' }, { workflow: 'other' }]) expect(await t.functions.call(t.call(wrong), never)).toMatchObject({ kind: 'failed', code: 'no_access', again: false })
  t.accounts.set('prices', 'gone')
  expect(await t.functions.call(t.call(), never)).toMatchObject({ kind: 'failed', code: 'no_connection', message: 'This area has no connection "gone" of the kind "worker".', again: false })
  expect((await w.sql`select count(*)::int as n from worker_calls`)[0].n).toBe(0)
})

test('a stop of the connection by its name in the area holds it back', async () => {
  const t = await fresh()
  t.stop = STOP
  expect(await t.functions.call(t.call(), never)).toEqual({ kind: 'stopped', stopId: 'stop-1' })
  const place = { scope: t.call().scope, step: 'tax/2' }
  expect(t.asked).toEqual([[{ areaId: 'finance', runId: t.runId, workflowId: 'refund', connection: 'prices-of-finance' }, { ...place, again: false }]])
  expect((await w.sql`select count(*)::int as n from worker_calls`)[0].n).toBe(0)
  t.stop = null
  const result = t.functions.call(t.call({ afterStop: true }), never)
  await t.work(output({ tax: '1' }))
  expect(await result).toMatchObject({ kind: 'done' })
  expect(t.asked[1]![1]).toEqual({ ...place, again: true })
})

test('a stop that comes before a worker begins holds it back too', async () => {
  const t = await fresh()
  const result = t.functions.call(t.call(), never)
  const { ticket } = (await t.next())!
  w.stopped.add('prices-of-finance')
  t.stop = STOP
  expect(await t.exchange.alive(t.key, ticket)).toBe('canceled')
  expect(await result).toEqual({ kind: 'stopped', stopId: 'stop-1' })
  // it was over before the run looked: the call goes out again
  t.stop = null
  const next = t.functions.call(t.call(), never)
  const second = (await t.next())!
  expect(await t.exchange.alive(t.key, second.ticket)).toBe('canceled')
  w.stopped.clear()
  await t.work(output({ tax: '1' }))
  expect(await next).toMatchObject({ kind: 'done' })
})

test('nobody has the key any more with which the run asked: it asks again, whether it waits here or in the engine', async () => {
  for (const waitHereMs of [5_000, 100]) {
    const t = await fresh(waitHereMs)
    // it hears of an end that another program has brought about
    t.exchange.start()
    const later = w.exchange({}, undefined, { current: 'key-2', keys: new Map([['key-2', new Uint8Array(32).fill(2)]]), lost: ['test'] })
    const result = t.functions.call(t.call(), never)
    await until('the call waits', async () => (await w.sql`select id from worker_calls where state = 'waiting' and (${waitHereMs > 1_000} or signal_due)`).length > 0)
    await later.round()
    if (waitHereMs < 1_000) expect(w.signals).toHaveLength(1)
    const next = waitHereMs > 1_000 ? result : t.functions.call(t.call(), never)
    await t.work(output({ tax: '1' }))
    expect(await next).toMatchObject({ kind: 'done' })
    await t.exchange.stop()
  }
})

test('a worker that says that it gives something else does not get the call', async () => {
  const t = await fresh(150)
  expect(await t.functions.call(t.call(), never)).toMatchObject({ kind: 'waiting' })
  expect(await t.next([{ ...TAX, output: shape({ rate: { type: 'string' } }) }], 0)).toBeNull()
  expect(await t.next([{ ...TAX, output: shape({ tax: { type: 'string' } }) }], 0)).not.toBeNull()
})

test('there is no room for a large answer: the step gets the same answer when it comes again, and the function is not done twice', async () => {
  const t = await fresh()
  const others = noRoom()
  try {
    const mine = () => endOf(inStep(() => t.functions.call(t.call(), never)))
    const first = mine()
    await t.work(output({ tax: '1'.repeat(1_100_000) }))
    expect(await first).toBe('NoRoom')
    expect(await mine()).toBe('NoRoom')
    others[0]!.end()
    expect(await mine()).toBe('done')
    expect(await t.next([TAX], 0)).toBeNull()
  } finally {
    for (const other of others) other.end()
  }
})
