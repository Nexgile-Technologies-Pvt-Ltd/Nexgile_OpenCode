/** The way of the gateway to an action worker: what every connector promises, and what only this one has to do. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { JsonObject, ToolCall, WorkerNeed } from '../../contracts/index.ts'
import { listTroubles } from '../../store/index.ts'
import { type ConnectorRig, connectorTests, type SystemFault } from '../../testing/index.ts'
import { type SaidEnd, WorkerConnector, type WorkerExchange, type WorkerKey } from '../index.ts'
import { BOOK, failure, output, shape, TAX, WorkersWorld } from './world.ts'

let w: WorkersWorld
beforeAll(async () => {
  w = await WorkersWorld.open()
})
afterAll(() => w.close())

const FIND = { name: 'find', version: '1', kind: 'read' } as const
const ADD = { name: 'add', version: '1', kind: 'action' } as const
const RECORD = shape({ id: { type: 'string' }, name: { type: 'string' } })

/** One program with its connector, and nothing left from another test. */
async function fresh() {
  await w.sql`delete from worker_calls`
  await w.sql`delete from workers`
  await w.sql`delete from troubles`
  w.signals.length = 0
  const exchange = w.exchange()
  const runId = await w.run()
  const call = (fn: { name: string; version: string }, change: Partial<ToolCall> = {}): ToolCall => ({
    areaId: 'finance', connection: 'prices', operation: { function: fn.name, version: fn.version }, input: { amount: '120.00' }, outputSchema: null,
    forPerson: null, attemptId: null, key: null, expectVersion: null, from: { runId, requestKey: 'book' }, timeoutMs: 4_000, ...change,
  })
  return { exchange, key: await w.key(), connector: new WorkerConnector(exchange), runId, call }
}

describe('what every connector promises', () => {
  connectorTests(async (): Promise<ConnectorRig> => {
    const { exchange, key, connector, call } = await fresh()
    const records = new Map([['r-1', { id: 'r-1', name: 'Ada \u2713 \u4f60\u597d', internal: 'x' }]])
    let calls = 0
    let fault: SystemFault = 'none'
    let isOver = Promise.withResolvers<void>()
    const does = async ({ name, input }: { name: string; input: JsonObject }): Promise<SaidEnd | null> => {
      calls++
      const id = input.id as string
      const no = (code: string): SaidEnd => ({ error: { code, message: 'No.', again: false, nothingHappened: true } })
      if (name === 'add') {
        if (records.has(id)) return no('there_already')
        records.set(id, { id, name: 'New', internal: 'x' })
      }
      const found = records.get(id)
      const end = found ? output(found) : no('not_there')
      if (fault === 'lost_answer') return null
      if (fault === 'server_error') return failure('broken')
      if (fault === 'slow') await isOver.promise
      return end
    }
    const start = () => w.worker(exchange, key, [FIND, ADD], does)
    let working: ReturnType<WorkersWorld['worker']> | null = start()
    return {
      connector,
      read: (id) => call(FIND, { input: { id }, outputSchema: RECORD }),
      write: (id) => call(ADD, { input: { id }, outputSchema: RECORD, attemptId: `attempt-${id}-${crypto.randomUUID()}` }),
      knowsKeys: false,
      foreignOperation: { method: 'GET', path: '/records' },
      records: async () => [...records.keys()],
      calls: async () => calls,
      async fault(kind) {
        fault = kind
        isOver.resolve()
        isOver = Promise.withResolvers()
        if (kind === 'not_reachable') {
          await working?.stop()
          working = null
        } else working ??= start()
      },
      secret: null,
      async close() {
        await working?.stop()
      },
    }
  })
})

describe('how it ends', () => {
  const ends = async (fn: typeof TAX, end: SaidEnd) => {
    const { exchange, key, connector, call } = await fresh()
    const working = w.worker(exchange, key, [fn], () => end)
    const outcome = await (fn.kind === 'read' ? connector.read(call(fn)) : connector.write(call(fn, { attemptId: crypto.randomUUID() })))
    await working.stop()
    return 'code' in outcome ? `${outcome.kind} ${outcome.code}` : outcome.kind
  }

  test.each<[string, Parameters<typeof failure>[1], string, string]>([
    ['may go better', {}, 'not_known failed', 'not_known failed'],
    ['will never go better', { again: false }, 'refused failed', 'not_known failed'],
    ['may go better, and changed nothing', { nothingHappened: true }, 'not_sent failed', 'not_sent failed'],
    ['will never go better, and changed nothing', { again: false, nothingHappened: true }, 'refused failed', 'refused failed'],
  ])('a function that failed and %s', async (_, more, read, action) => {
    expect([await ends(TAX, failure('failed', more)), await ends(BOOK, failure('failed', more))]).toEqual([read, action])
  })

  test('an answer of another shape comes as it is, so that nobody takes the action for one that did not happen', async () => {
    const { exchange, key, connector, call } = await fresh()
    const working = w.worker(exchange, key, [BOOK], () => output({ number: 7 }))
    expect(await connector.write(call(BOOK, { attemptId: 'a', outputSchema: shape({ id: { type: 'string' } }) }))).toMatchObject({ kind: 'done', output: { number: 7 } })
    await working.stop()
  })
})

describe('an action', () => {
  test('is one call for its attempt, however often it is asked for, and has the key of the ledger', async () => {
    const { exchange, key, connector, call } = await fresh()
    const keys: string[] = []
    const working = w.worker(exchange, key, [BOOK], ({ key: one }) => (keys.push(one), output('booked')))
    const same = call(BOOK, { attemptId: 'attempt-1', key: 'key-of-the-ledger' })
    const outcomes = await Promise.all([connector.write(same), connector.write(same), connector.write(same)])
    outcomes.push(await connector.write(same))
    expect(outcomes.map((one) => one.kind === 'done' && one.output)).toEqual(['booked', 'booked', 'booked', 'booked'])
    expect(keys).toEqual(['key-of-the-ledger'])
    await connector.write(call(BOOK, { attemptId: 'attempt-2' }))
    expect(keys).toEqual(['key-of-the-ledger', 'attempt-2'])
    await working.stop()
  })

  test('of a worker that disappeared is not known, and no other worker gets it', async () => {
    const { exchange, key, connector, call } = await fresh()
    let begun = 0
    const working = w.worker(exchange, key, [BOOK], () => (begun++, null))
    const same = call(BOOK, { attemptId: 'attempt-1' })
    expect(await connector.write(same)).toMatchObject({ kind: 'not_known', code: 'timeout' })
    await exchange.round()
    w.forward(41_000)
    await exchange.round()
    expect(await connector.write(same)).toMatchObject({ kind: 'not_known', code: 'timeout' })
    expect(begun).toBe(1)
    await working.stop()
  })

  test('that no worker begins was never sent, and none begins it later', async () => {
    const { exchange, key, connector, call } = await fresh()
    const began = performance.now()
    expect(await connector.write(call(BOOK, { attemptId: 'attempt-1', timeoutMs: 600 }))).toMatchObject({ kind: 'not_sent', code: 'no_worker' })
    expect(performance.now() - began).toBeWithin(280, 580)
    expect(await w.next(exchange, key, [BOOK])).toBeNull()
  })

  test('that a worker got and did not begin was never sent: when it wants to begin, it is too late', async () => {
    const { exchange, key, connector, call } = await fresh()
    const outcome = connector.write(call(BOOK, { attemptId: 'attempt-1', timeoutMs: 600 }))
    const given = (await w.next(exchange, key, [BOOK], { waitMs: 250 }))!
    expect(await outcome).toMatchObject({ kind: 'not_sent', code: 'no_worker' })
    expect(await exchange.alive(key, given.ticket)).toBe('canceled')
  })

  test('that began at the last moment has its whole time', async () => {
    const { exchange, key, connector, call } = await fresh()
    const outcome = connector.write(call(BOOK, { attemptId: 'attempt-1', timeoutMs: 1_600 }))
    await Bun.sleep(600)
    const given = (await w.next(exchange, key, [BOOK]))!
    expect(given.timeoutMs).toBe(800)
    expect(await exchange.alive(key, given.ticket)).toBeNull()
    await Bun.sleep(600)
    expect(await exchange.result(key, given.ticket, output(1))).toBeNull()
    expect(await outcome).toMatchObject({ kind: 'done', output: 1 })
  })
})

describe('a read', () => {
  test('is a new call each time, and nothing of it stays', async () => {
    const { exchange, key, connector, call, runId } = await fresh()
    let count = 0
    const keys = new Set<string>()
    const working = w.worker(exchange, key, [TAX], ({ key: one }) => (keys.add(one), output(++count)))
    expect([await connector.read(call(TAX)), await connector.read(call(TAX))]).toMatchObject([{ output: 1 }, { output: 2 }])
    expect([...keys]).toEqual([`${runId}/book`])
    await working.stop()
    expect((await w.sql`select count(*)::int as n from worker_calls`)[0].n).toBe(0)
  })

  test('that nobody waits for any more ends at its worker too', async () => {
    const { exchange, key, connector, call } = await fresh()
    const over = new AbortController()
    const outcome = connector.read(call(TAX), over.signal)
    const { ticket } = (await w.next(exchange, key, [TAX], { waitMs: 1_000 }))!
    expect(await exchange.alive(key, ticket)).toBeNull()
    over.abort()
    expect(await outcome).toMatchObject({ kind: 'not_known', code: 'canceled' })
    expect(await exchange.alive(key, ticket)).toBe('canceled')
  })

  test('its answer is as old as the moment when the worker began', async () => {
    const { exchange, key, connector, call } = await fresh()
    const outcome = connector.read(call(TAX))
    const { ticket } = (await w.next(exchange, key, [TAX], { waitMs: 1_000 }))!
    await Bun.sleep(200)
    const at = w.clock.now().getTime()
    await exchange.alive(key, ticket)
    await Bun.sleep(300)
    await exchange.result(key, ticket, output(1))
    const read = await outcome
    expect(read.kind === 'done' && Date.parse(read.at) - at).toBeWithin(-5, 200)
  })
})

describe('whether a worker is there', () => {
  const need = ({ areaId, connection, operation, input, outputSchema, from }: ToolCall, way: 'read' | 'write', isBusy = false): WorkerNeed => ({ areaId, connection, operation, input, outputSchema, from: from!, way, isBusy })

  test('nobody waits when one is there. Else the run hears as soon as one comes, and the same request waits once', async () => {
    const { exchange, key, connector, call, runId } = await fresh()
    const asks = need(call(BOOK), 'write')
    const waitId = (await connector.workerFor(asks))!
    expect(waitId).toBeString()
    expect(await connector.workerFor(asks)).toBe(waitId)
    // the same request needs another function too, and waits for each of them by itself
    expect([waitId, null]).not.toContain(await connector.workerFor({ ...need(call(TAX), 'read'), from: asks.from }))
    expect(await w.next(exchange, key, [BOOK])).toBeNull()
    expect(w.signals).toEqual([{ runId, name: `worker:${waitId}` }])
    expect(await connector.workerFor(asks)).toBeNull()
    // it offers an action, and this is asked for as a read
    expect(await connector.workerFor(need(call(BOOK), 'read'))).toBeString()
    // it is there, and had no place
    expect(await connector.workerFor({ ...asks, isBusy: true })).toBeString()
  })

  test('a run that is over waits for none, and nobody hears of it', async () => {
    const { exchange, connector, call, runId } = await fresh()
    await connector.workerFor(need(call(BOOK), 'write'))
    await w.endRun(runId)
    w.forward(120_000)
    await exchange.round()
    expect(await w.store.inArea('finance', (tx) => listTroubles(tx))).toEqual([])
    expect(w.signals).toEqual([])
  })

  test('a call for no run is a mistake of our code', async () => {
    const { connector, call } = await fresh()
    for (const wrong of [connector.read({ ...call(TAX), from: undefined }), connector.write(call(BOOK))]) await expect(wrong).rejects.toThrow(TypeError)
  })
})
