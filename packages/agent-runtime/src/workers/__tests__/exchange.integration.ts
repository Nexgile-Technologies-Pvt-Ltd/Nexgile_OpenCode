import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { getEventListeners } from 'node:events'
import { NO_PERSON_ACCESS, VERSION_CHANGED } from '../../connectors/failure.ts'
import { workerSignal } from '../../contracts/index.ts'
import { addAttempt, awaitSignal, getRun, listTroubles, listWaitingFor, listWorkers, NO_WORKER, type OfferedFunction, putConnection } from '../../store/index.ts'
import type { RuntimeKeys } from '../../record/index.ts'
import { longestStop } from '../../testing/standstill.ts'
import { callIdOf, HELD_BACK, withSystem, type WorkerExchange, type WorkerKey } from '../index.ts'
import { BOOK, done, failure, named, output, shape, TAX, WorkersWorld } from './world.ts'

let w: WorkersWorld
beforeAll(async () => {
  w = await WorkersWorld.open()
})
afterAll(() => w.close())

/** One program and one key, with nothing left from another test. */
async function fresh(): Promise<{ x: WorkerExchange; key: WorkerKey }> {
  await w.sql`delete from worker_calls`
  await w.sql`delete from workers`
  await w.sql`delete from worker_offers`
  await w.sql`delete from troubles`
  w.signals.length = 0
  return { x: w.exchange(), key: await w.key() }
}
const SECOND = 1_000

describe('for somebody who watches an area, as a test of a package does', () => {
  test('a call is open until its run has heard of the end, and one of another area is not there', async () => {
    const { x, key } = await fresh()
    const seen = async () => (await x.open('finance')).map(({ id, name, state }) => [id, name, state])
    const needs = shape({ tax: { type: 'string' } })
    const [tax, book] = [await w.ask(x, TAX, { outputSchema: needs }), await w.ask(x, BOOK)]
    expect(await seen()).toEqual([[tax, 'computeTax', 'waiting'], [book, 'book', 'waiting']])
    expect((await x.open('finance')).find(({ id }) => id === tax)).toMatchObject({ connection: 'prices', version: '1.2', kind: 'read', outputSchema: needs })
    expect(await x.open('sales')).toEqual([])

    const call = (await w.next(x, key, [TAX]))!
    expect(callIdOf(call.ticket)).toBe(tax)
    expect(await seen()).toEqual([[tax, 'computeTax', 'given'], [book, 'book', 'waiting']])
    await x.alive(key, call.ticket)
    expect((await seen())[0]).toEqual([tax, 'computeTax', 'begun'])
    // the run sleeps until it hears of the end
    expect(await w.store.inArea('finance', (tx) => awaitSignal(tx, tax))).toBeTrue()
    w.engineIsAway = true
    await x.result(key, call.ticket, output({ tax: '1.00' }))
    expect((await seen())[0]).toEqual([tax, 'computeTax', 'done'])
    w.engineIsAway = false
    w.forward(61 * SECOND)
    await x.round()
    expect(await seen()).toEqual([[book, 'book', 'waiting']])
    await x.withdraw('finance', book, { code: 'canceled', message: 'It is over.', again: false, nothingHappened: true })
    expect(await seen()).toEqual([])
  })

  test('why a call does not go to a worker, also when the reason is its input', async () => {
    const { x } = await fresh()
    const id = await w.ask(x, TAX, { input: { amount: '120.00', country: 'AT' } })
    const call = (await x.open('finance')).find((one) => one.id === id)!
    expect(await x.whyNot('finance', call, [TAX])).toBeNull()
    expect(await x.whyNot('finance', call, [BOOK])).toBe('The workers that are there do not offer it.')
    expect(await x.whyNot('finance', call, [{ ...TAX, input: shape({ amount: { type: 'string' } }) }])).toStartWith('The workers that are there say that it takes another input')
  })

  test('a connection that leads to a system of a test gives its address to the function, and any other gives none', async () => {
    const { x, key } = await fresh()
    await w.store.inArea('finance', (tx) => putConnection(tx, { name: 'prices', kind: 'worker', settings: withSystem({ functions: {} }, 'http://127.0.0.1:1/worlds/7/prices'), by: 'test', at: w.clock.now() }))
    await w.ask(x, TAX)
    expect((await w.next(x, key))!.system).toBe('http://127.0.0.1:1/worlds/7/prices')
    await w.connect('finance', 'prices')
    await w.ask(x, TAX)
    expect(await w.next(x, key)).not.toHaveProperty('system')
  })
})

describe('one call', () => {
  test('goes to a worker with everything that it needs, and its answer comes back', async () => {
    const { x, key } = await fresh()
    const runId = await w.run()
    const id = await w.ask(x, TAX, { runId, step: 'tax/2', input: { amount: '120.00', country: 'AT' }, repeatKey: 'abc', timeoutMs: 1_500 })
    const call = (await w.next(x, key))!
    expect(call).toEqual({ ticket: call.ticket, name: 'computeTax', version: '1.2', kind: 'read', input: { amount: '120.00', country: 'AT' }, secrets: {}, key: 'abc', attempt: 1, timeoutMs: 1_500, runId, step: 'tax/2' })
    expect(await w.next(x, key)).toBeNull() // it is one call
    expect(await x.wait('finance', id, 0)).toBeNull() // it has not ended
    expect(await x.alive(key, call.ticket)).toBeNull()
    expect(await x.alive(key, call.ticket)).toBeNull()
    expect(await x.result(key, call.ticket, output({ tax: '24.00' }))).toBeNull()
    expect(await x.wait('finance', id, 0)).toEqual(done({ tax: '24.00' }))
  })

  test('its result may come twice, and the second one changes nothing', async () => {
    const { x, key } = await fresh()
    const id = await w.ask(x, TAX)
    const { ticket } = (await w.next(x, key))!
    await x.alive(key, ticket)
    expect(await x.result(key, ticket, output(1))).toBeNull()
    expect(await x.result(key, ticket, output(1))).toBeNull()
    expect(await x.result(key, ticket, failure())).toBeNull()
    expect(await x.wait('finance', id, 0)).toEqual(done(1))
    expect(await x.alive(key, ticket)).toBe('too_late')
  })

  test('only the worker that has it can speak for it', async () => {
    const { x, key } = await fresh()
    const [other, sales] = [await w.key(), await w.key('sales')]
    await w.ask(x, TAX)
    const { ticket } = (await w.next(x, key))!
    expect(await x.alive(other, ticket)).toBe('too_late')
    expect(await x.result(other, ticket, output(1))).toBe('too_late')
    expect(await x.alive(sales, ticket)).toBe('unknown')
    expect(await x.result(sales, ticket, output(1))).toBe('unknown')
    for (const text of ['', 'wkt_', `${ticket}x`, `wkt_${crypto.randomUUID().replaceAll('-', '')}${'A'.repeat(22)}`, "'; drop table runs; --"]) {
      expect(await x.alive(key, text)).toBe('unknown')
      expect(await x.result(key, text, output(1))).toBe('unknown')
    }
    expect(await x.alive(key, `${ticket.slice(0, -1)}${ticket.endsWith('A') ? 'B' : 'A'}`)).toBe('too_late')
    expect(await x.alive(key, ticket)).toBeNull()
  })

  test('nothing of it can be read in the database', async () => {
    const { x, key } = await fresh()
    const id = await w.ask(x, TAX, { input: { name: 'Hidden Harry' } })
    const { ticket } = (await w.next(x, key))!
    await x.alive(key, ticket)
    await x.result(key, ticket, output({ name: 'Hidden Harry' }))
    const row = await w.row(id)
    expect(Buffer.from(row.input).toString('latin1')).not.toContain('Harry')
    expect(Buffer.from(row.output).toString('latin1')).not.toContain('Harry')
    expect(JSON.stringify({ ...row, input: 0, output: 0 })).not.toContain('Harry')
    // bytes of another call do not open here
    const other = await w.ask(x, TAX)
    await w.sql`update worker_calls set input = ${row.input} where id = ${other}`
    w.warnings.length = 0
    expect(await w.next(x, key)).toBeNull()
    expect(w.warnings).toEqual(['worker_call_unreadable'])
    expect((await w.row(other)).state).toBe('waiting')
  })

  test('is only for the area, the connection, the name, the version and the kind that a worker offers', async () => {
    const { x, key } = await fresh()
    await w.connect('finance', 'other')
    await w.ask(x, TAX)
    expect(await w.next(x, await w.key('sales'))).toBeNull()
    expect(await w.next(x, await w.key('finance', { connection: 'other' }), [TAX], { connection: 'other' })).toBeNull()
    for (const wrong of [{ name: 'computetax' }, { version: '1.20' }, { version: '1' }, { kind: 'action' as const }]) expect(await w.next(x, key, [{ ...TAX, ...wrong }])).toBeNull()
    expect(await w.next(x, key, [BOOK, TAX])).not.toBeNull()
  })

  test('the oldest goes first', async () => {
    const { x, key } = await fresh()
    for (const step of ['a', 'b', 'c']) {
      await w.ask(x, TAX, { step })
      w.forward(5)
    }
    expect([(await w.next(x, key))!.step, (await w.next(x, key))!.step, (await w.next(x, key))!.step]).toEqual(['a', 'b', 'c'])
  })
})

describe('asked again', () => {
  test('the same question is the same call while it is open and when it went well', async () => {
    const { x, key } = await fresh()
    const runId = await w.run()
    const id = await w.ask(x, TAX, { runId })
    expect(await w.ask(x, TAX, { runId })).toBe(id)
    const { ticket } = (await w.next(x, key))!
    await x.alive(key, ticket)
    expect(await w.ask(x, TAX, { runId })).toBe(id)
    await x.result(key, ticket, output(7))
    expect(await w.ask(x, TAX, { runId })).toBe(id)
    expect(await w.next(x, key)).toBeNull()
    expect(await w.ask(x, TAX, { runId, question: 'another' })).not.toBe(id)
    expect(await w.ask(x, TAX)).not.toBe(id) // another run
  })

  test('a read that failed may be asked for again', async () => {
    const { x, key } = await fresh()
    const runId = await w.run()
    const id = await w.ask(x, TAX, { runId })
    const { ticket } = (await w.next(x, key))!
    await x.alive(key, ticket)
    await x.result(key, ticket, failure('no_rate', { again: false }))
    expect(await x.wait('finance', id, 0)).toEqual({ state: 'failed', error: { code: 'no_rate', message: 'It did not work.', again: false, nothingHappened: false } })
    expect(await w.ask(x, TAX, { runId })).not.toBe(id)
  })

  test('an action never: whoever asks again hears what became of the first one', async () => {
    const { x, key } = await fresh()
    for (const [said, state] of [[failure(), 'unknown'], [failure('refused', { nothingHappened: true }), 'failed'], [output(null), 'done']] as const) {
      const runId = await w.run()
      const id = await w.ask(x, BOOK, { runId, question: 'attempt-1' })
      const { ticket } = (await w.next(x, key, [BOOK]))!
      await x.alive(key, ticket)
      await x.result(key, ticket, said)
      expect(await w.ask(x, BOOK, { runId, question: 'attempt-1' })).toBe(id)
      expect((await x.wait('finance', id, 0))!.state).toBe(state)
      expect(await w.next(x, key, [BOOK])).toBeNull()
    }
  })
})

describe('a worker that disappears', () => {
  test('before it begins: after 10 seconds another worker gets the call, also an action', async () => {
    const { x, key } = await fresh()
    for (const fn of [TAX, BOOK]) {
      await w.ask(x, fn)
      const first = (await w.next(x, key, [fn]))!
      w.forward(9 * SECOND)
      await x.round()
      expect(await w.next(x, key, [fn])).toBeNull()
      w.forward(2 * SECOND)
      await x.round()
      expect(await x.alive(key, first.ticket)).toBe('too_late') // it waits for another one
      const second = (await w.next(x, key, [fn], { worker: 'w-2' }))!
      expect(second.ticket).not.toBe(first.ticket)
      expect(second.attempt).toBe(1) // nobody had begun
      expect(await x.alive(key, first.ticket)).toBe('too_late')
      expect(await x.result(key, first.ticket, output(1))).toBe('too_late')
      expect(await x.alive(key, second.ticket)).toBeNull()
      await x.result(key, second.ticket, output(1))
    }
  })

  test('while it reads: after 30 silent seconds another worker gets the call, three times at most', async () => {
    const { x, key } = await fresh()
    await x.round()
    w.forward(60 * SECOND)
    const id = await w.ask(x, TAX, { timeoutMs: 3_600_000 })
    for (const attempt of [1, 2, 3]) {
      const call = (await w.next(x, key))!
      expect(call.attempt).toBe(attempt)
      await x.alive(key, call.ticket)
      w.forward(29 * SECOND)
      await x.round()
      expect(await x.alive(key, call.ticket)).toBeNull() // a sign, and the time begins anew
      w.forward(29 * SECOND)
      await x.round()
      expect((await w.row(id)).state).toBe('begun')
      w.forward(2 * SECOND)
      await x.round()
    }
    expect(await x.wait('finance', id, 0)).toEqual({ state: 'failed', error: { code: 'worker_lost', message: 'The worker disappeared while the function ran.', again: true, nothingHappened: false } })
  })

  test('while it acts: nobody knows whether it happened, and nobody gets it again', async () => {
    const { x, key } = await fresh()
    await x.round()
    w.forward(60 * SECOND)
    const id = await w.ask(x, BOOK, { endsWithRun: false })
    const { ticket } = (await w.next(x, key, [BOOK]))!
    await x.alive(key, ticket)
    w.forward(31 * SECOND)
    await x.round()
    expect(await x.wait('finance', id, 0)).toMatchObject({ state: 'unknown', error: { code: 'worker_lost', nothingHappened: false } })
    expect(await w.next(x, key, [BOOK])).toBeNull()
    // its worker was only cut off. It goes on, and what it says is what became of it
    expect(await x.alive(key, ticket)).toBeNull()
    expect((await w.row(id)).state).toBe('unknown')
    const other = await w.key()
    expect([await x.result(other, ticket, output(2)), await x.alive(other, ticket)]).toEqual(['too_late', 'too_late'])
    expect(await x.result(key, ticket, output(1))).toBeNull()
    expect(await x.wait('finance', id, 0)).toEqual(done(1))
    expect(await x.result(key, ticket, output(3))).toBeNull()
    expect(await x.wait('finance', id, 0)).toEqual(done(1))
    expect(await x.alive(key, ticket)).toBe('too_late')
  })

  test('while it acts, and then it says that it failed: nobody knows more than before, unless it knows that nothing happened', async () => {
    const { x, key } = await fresh()
    await x.round()
    w.forward(60 * SECOND)
    const lost = async (said: Parameters<WorkerExchange['result']>[2]) => {
      const id = await w.ask(x, BOOK, { endsWithRun: false })
      const { ticket } = (await w.next(x, key, [BOOK]))!
      await x.alive(key, ticket)
      w.forward(31 * SECOND)
      await x.round()
      expect((await w.row(id)).state).toBe('unknown')
      expect(await x.result(key, ticket, said)).toBeNull()
      return x.wait('finance', id, 0)
    }
    expect(await lost(failure('broken'))).toMatchObject({ state: 'unknown', error: { code: 'broken', nothingHappened: false } })
    expect(await lost({ error: { code: 'closed', message: 'The books are closed.', again: false, nothingHappened: true } })).toMatchObject({ state: 'failed', error: { code: 'closed', nothingHappened: true } })
  })

  test('is not judged by a program that has just begun, or whose database was away: the silence may have been its own', async () => {
    const { x, key } = await fresh()
    const id = await w.ask(x, BOOK)
    const { ticket } = (await w.next(x, key, [BOOK]))!
    await x.alive(key, ticket)
    w.forward(300 * SECOND)
    const later = w.exchange()
    await later.round()
    w.forward(39 * SECOND)
    await later.round()
    expect((await w.row(id)).state).toBe('begun')
    expect(await later.result(key, ticket, output('booked'))).toBeNull()
    expect(await later.wait('finance', id, 0)).toEqual(done('booked'))
  })
})

test('a read that nobody waits for any more: its worker hears that it can stop, and an action goes on', async () => {
  const { x, key } = await fresh()
  const tickets: string[] = []
  for (const fn of [TAX, BOOK]) {
    const id = await w.ask(x, fn)
    const { ticket } = (await w.next(x, key, [fn]))!
    await x.alive(key, ticket)
    await x.cancelRead('finance', id)
    tickets.push(ticket)
  }
  expect([await x.alive(key, tickets[0]!), await x.alive(key, tickets[1]!)]).toEqual(['canceled', null])
  expect(await x.result(key, tickets[0]!, output(1))).toBe('canceled')
})

test('nothing is asked of a connection that is no worker, or is not there', async () => {
  const { x } = await fresh()
  await w.store.inArea('finance', (tx) => putConnection(tx, { name: 'bank', kind: 'http', settings: {}, by: 'test', at: w.clock.now() }))
  for (const connection of ['bank', 'nowhere']) await expect(w.ask(x, TAX, { connection })).rejects.toMatchObject({ code: 'no_connection' })
})

describe('a worker that has to stop gives its call back', () => {
  const BACK = { givenBack: true } as const

  test('a read: another worker gets it at once, also one that waits already, and the first one has nothing to say any more', async () => {
    const { x, key } = await fresh()
    const y = w.exchange()
    y.start()
    const id = await w.ask(x, TAX)
    const first = (await w.next(x, key))!
    await x.alive(key, first.ticket)
    // one waits at this program, and the call comes back at another one
    const waits = w.next(y, key, [TAX], { waitMs: 10 * SECOND, worker: 'w-2' })
    await Bun.sleep(300)
    const asked = performance.now()
    expect(await x.result(key, first.ticket, BACK)).toBeNull()
    const second = (await waits)!
    expect(performance.now() - asked).toBeLessThan(1_500)
    expect(second).toMatchObject({ attempt: 2, key: first.key, input: first.input })
    for (const said of [BACK, output(1)]) expect(await x.result(key, first.ticket, said)).toBe('too_late')
    await x.alive(key, second.ticket)
    expect(await x.result(key, second.ticket, output(2))).toBeNull()
    expect(await x.wait('finance', id, 0)).toMatchObject(done(2))
    expect(await x.result(key, second.ticket, BACK)).toBe('too_late')
  })

  test('the same once more, because the answer was lost, changes nothing, and nobody begins a call that was given back', async () => {
    const { x, key } = await fresh()
    const id = await w.ask(x, TAX)
    const { ticket } = (await w.next(x, key))!
    await x.alive(key, ticket)
    for (let i = 0; i < 3; i++) expect(await x.result(key, ticket, BACK)).toBeNull()
    expect(await w.row(id)).toMatchObject({ state: 'waiting', times: 0, returned: 1 })
    expect(await x.alive(key, ticket)).toBe('too_late')
    expect(await x.result(await w.key(), ticket, BACK)).toBe('too_late')
    expect(await x.result(key, 'wkt_nothing', BACK)).toBe('unknown')
  })

  test('before it begins: nothing has happened, so an action goes to another worker too', async () => {
    const { x, key } = await fresh()
    for (const fn of [TAX, BOOK]) {
      const id = await w.ask(x, fn)
      const { ticket } = (await w.next(x, key, [fn]))!
      expect(await x.result(key, ticket, BACK)).toBeNull()
      expect(await w.row(id)).toMatchObject({ state: 'waiting', times: 0, returned: 0 })
      expect(await w.next(x, key, [fn], { worker: 'w-2' })).toMatchObject({ attempt: 1 })
    }
  })

  test('one that waits at the same program gets it at once too', async () => {
    const { x, key } = await fresh()
    await w.ask(x, TAX)
    const { ticket } = (await w.next(x, key))!
    const waits = w.next(x, key, [TAX], { waitMs: 5 * SECOND, worker: 'w-2' })
    await Bun.sleep(300)
    const back = performance.now()
    expect(await x.result(key, ticket, BACK)).toBeNull()
    expect(await waits).not.toBeNull()
    expect(performance.now() - back).toBeLessThan(1_500)
  })

  test('an action that it began: nobody gets it again, and whoever waits hears at once that it is not known', async () => {
    const { x, key } = await fresh()
    const runId = await w.run()
    const id = await w.ask(x, BOOK, { runId, endsWithRun: false })
    const { ticket } = (await w.next(x, key, [BOOK]))!
    await x.alive(key, ticket)
    expect(await x.sleep('finance', id)).toBeTrue()
    for (let i = 0; i < 2; i++) expect(await x.result(key, ticket, BACK)).toBe(i === 0 ? null : 'too_late')
    expect(await x.wait('finance', id, 0)).toEqual({ state: 'unknown', error: { code: 'stopped', message: 'The worker was stopped while the action ran.', again: true, nothingHappened: false } })
    expect(w.signals).toEqual([{ runId, name: workerSignal(id) }])
    expect(await w.next(x, key, [BOOK])).toBeNull()
  })

  test('the run is over: the worker hears it, and the call does not come back', async () => {
    const { x, key } = await fresh()
    const error = { code: 'canceled', message: 'Nobody waits for it.', again: true, nothingHappened: true }
    const id = await w.ask(x, TAX)
    const { ticket } = (await w.next(x, key))!
    await x.withdraw('finance', id, error)
    expect(await x.result(key, ticket, BACK)).toBe('canceled')
    expect((await w.row(id)).state).toBe('canceled')
  })

  test('a roll-out ends ten workers one after the other: it does not count as one of the three that disappeared. The eleventh ends the call', async () => {
    const { x, key } = await fresh()
    await x.round()
    w.forward(60 * SECOND)
    const id = await w.ask(x, TAX, { timeoutMs: 3_600_000 })
    const goes = async (attempt: number) => {
      const call = (await w.next(x, key))!
      expect(call.attempt).toBe(attempt)
      await x.alive(key, call.ticket)
      return call.ticket
    }
    for (let i = 1; i <= 10; i++) expect(await x.result(key, await goes(i), BACK)).toBeNull()
    for (const attempt of [11, 12]) {
      await goes(attempt)
      w.forward(31 * SECOND)
      await x.round()
      expect((await w.row(id)).state).toBe('waiting')
    }
    expect(await x.result(key, await goes(13), BACK)).toBeNull()
    expect(await x.wait('finance', id, 0)).toEqual({ state: 'failed', error: { code: 'stopped', message: 'The worker was stopped while the function ran, as 10 others before it. It takes longer than its workers are there.', again: true, nothingHappened: false } })
  })
})

describe('times', () => {
  test('a function that takes too long: a read has failed, and an action is not known', async () => {
    const { x, key } = await fresh()
    await x.round()
    w.forward(60 * SECOND)
    for (const [fn, state] of [[TAX, 'failed'], [BOOK, 'unknown']] as const) {
      const id = await w.ask(x, fn, { timeoutMs: 20 * SECOND })
      const { ticket } = (await w.next(x, key, [fn]))!
      w.forward(8 * SECOND) // counted from the begin
      await x.alive(key, ticket)
      w.forward(24 * SECOND)
      await x.round()
      expect((await w.row(id)).state).toBe('begun') // a result may be on its way
      w.forward(2 * SECOND)
      await x.round()
      expect(await x.wait('finance', id, 0)).toMatchObject({ state, error: { code: 'timeout', again: true } })
      // it is told to stop. What an action has done all the same is taken when it says so
      expect(await x.alive(key, ticket)).toBe('too_late')
      expect(await x.result(key, ticket, output('late'))).toBe(fn === BOOK ? null : 'too_late')
      expect(await x.wait('finance', id, 0)).toMatchObject(fn === BOOK ? done('late') : { state, error: { code: 'timeout' } })
    }
  })

  test('nobody begins in time: nothing has happened', async () => {
    const { x, key } = await fresh()
    const id = await w.ask(x, BOOK, { beginWithinMs: 20 * SECOND })
    const given = (await w.next(x, key, [BOOK]))!
    w.forward(21 * SECOND)
    expect(await x.alive(key, given.ticket)).toBe('too_late') // also before anybody looked after it
    await x.round()
    expect(await x.wait('finance', id, 0)).toMatchObject({ state: 'failed', error: { code: 'no_worker', nothingHappened: true } })
    const second = await w.ask(x, BOOK, { beginWithinMs: 20 * SECOND })
    w.forward(21 * SECOND)
    expect(await w.next(x, key, [BOOK])).toBeNull()
    expect((await w.row(second)).state).toBe('waiting')
  })
})

describe('nobody wants it any more', () => {
  test('the run is over: the worker hears it, and an action of the gateway goes on', async () => {
    const { x, key } = await fresh()
    const runId = await w.run()
    const waiting = await w.ask(x, TAX, { runId, question: 'waiting', step: 'waiting' })
    w.forward(5)
    const running = await w.ask(x, BOOK, { runId, question: 'running' })
    const kept = await w.ask(x, BOOK, { runId, question: 'kept', endsWithRun: false })
    const [one, two] = [(await w.next(x, key, [BOOK]))!, (await w.next(x, key, [BOOK]))!]
    await x.alive(key, one.ticket)
    await x.alive(key, two.ticket)
    await w.endRun(runId)
    expect(await w.next(x, key)).toBeNull() // before anybody looked after it
    expect(await x.alive(key, one.ticket)).toBe('canceled')
    expect(await x.alive(key, two.ticket)).toBeNull()
    await x.round()
    expect([(await w.row(waiting)).state, (await w.row(running)).state, (await w.row(kept)).state]).toEqual(['canceled', 'canceled', 'begun'])
    expect(await x.result(key, one.ticket, output(1))).toBe('canceled')
    expect(await x.result(key, two.ticket, output(1))).toBeNull()
  })

  test('whoever asked takes it back: only while nobody has begun', async () => {
    const { x, key } = await fresh()
    const error = { code: 'canceled', message: 'Nobody waits for it.', again: true, nothingHappened: true }
    const early = await w.ask(x, BOOK)
    expect(await x.withdraw('finance', early, error)).toBeTrue()
    expect(await w.next(x, key, [BOOK])).toBeNull()
    expect(await x.wait('finance', early, 0)).toEqual({ state: 'canceled', error })
    const given = await w.ask(x, BOOK)
    const first = (await w.next(x, key, [BOOK]))!
    expect(await x.withdraw('finance', given, error)).toBeTrue()
    expect(await x.alive(key, first.ticket)).toBe('canceled')
    const late = await w.ask(x, BOOK)
    const second = (await w.next(x, key, [BOOK]))!
    await x.alive(key, second.ticket)
    expect(await x.withdraw('finance', late, error)).toBeFalse()
    expect(await x.result(key, second.ticket, output(1))).toBeNull()
  })

  test('who waits for it hears at once that it was taken back', async () => {
    const { x } = await fresh()
    const error = { code: 'canceled', message: 'Nobody waits for it.', again: true, nothingHappened: true }
    const id = await w.ask(x, BOOK)
    const from = performance.now()
    const waits = x.wait('finance', id, 20_000)
    await Bun.sleep(100)
    await x.withdraw('finance', id, error)
    expect(await waits).toEqual({ state: 'canceled', error })
    expect(performance.now() - from).toBeLessThan(5_000)
  })

  test('a person has stopped the system: what was not begun does not begin', async () => {
    const { x, key } = await fresh()
    const [a, b] = [await w.ask(x, BOOK), await w.ask(x, BOOK)]
    const [one, two] = [(await w.next(x, key, [BOOK]))!, (await w.next(x, key, [BOOK]))!]
    await x.alive(key, one.ticket)
    w.stopped.add('prices')
    try {
      expect(await x.alive(key, one.ticket)).toBeNull() // it runs already, and to cut it off would leave nobody knowing
      expect(await x.alive(key, two.ticket)).toBe('canceled')
    } finally {
      w.stopped.clear()
    }
    const states = [(await x.wait('finance', a, 0))?.state, (await x.wait('finance', b, 0))?.state]
    expect(states.filter(Boolean)).toEqual(['failed'])
    const stopped = states[0] ? a : b
    expect(await x.wait('finance', stopped, 0)).toMatchObject({ error: { code: 'held_back', nothingHappened: true } })
  })
})

test('more workers begin at the same moment than the program has connections to its database: none waits for another', async () => {
  const { x, key } = await fresh()
  const calls = await Promise.all(Array.from({ length: 60 }, async () => (await w.ask(x, BOOK), (await w.next(x, key, [BOOK]))!)))
  const began = performance.now()
  expect(await Promise.all(calls.map(({ ticket }) => x.alive(key, ticket)))).toEqual(calls.map(() => null))
  expect(performance.now() - began).toBeLessThan(3_000)
}, 20_000)

describe('a worker that waits', () => {
  test('gets a call at once, also one that another program was asked for', async () => {
    const { x, key } = await fresh()
    const y = w.exchange()
    x.start()
    y.start()
    await Bun.sleep(300)
    for (const [asker, giver] of [[x, x], [x, y], [y, x]] as const) {
      const waiting = w.next(giver, key, [TAX], { waitMs: 10_000 })
      await Bun.sleep(100)
      const began = performance.now()
      const id = await w.ask(asker, TAX)
      const call = (await waiting)!
      expect(performance.now() - began).toBeLessThan(500)
      const end = asker.wait('finance', id, 10_000)
      await giver.alive(key, call.ticket)
      await giver.result(key, call.ticket, output(3))
      expect(await end).toEqual(done(3))
      expect(performance.now() - began).toBeLessThan(1_000)
    }
  })

  test('gets it a moment later when no program can hear the others', async () => {
    const { key } = await fresh()
    const nowhere = 'postgres://nobody@127.0.0.1:1/nothing'
    const [x, y] = [w.exchange({ lookMs: 200 }, nowhere), w.exchange({ lookMs: 200 }, nowhere)]
    x.start()
    y.start()
    const waiting = w.next(y, key, [TAX], { waitMs: 10_000 })
    await Bun.sleep(100)
    const id = await w.ask(x, TAX)
    const call = (await waiting)!
    const end = x.wait('finance', id, 10_000)
    await y.alive(key, call.ticket)
    await y.result(key, call.ticket, output(4))
    expect(await end).toEqual(done(4))
  })

  test('hears after its time that there is nothing', async () => {
    const { x, key } = await fresh()
    const began = performance.now()
    expect(await w.next(x, key, [TAX], { waitMs: 400 })).toBeNull()
    expect(performance.now() - began).toBeWithin(380, 2_000)
  })

  test('forty calls and twenty workers of two programs: each call goes out once', async () => {
    const { x, key } = await fresh()
    const y = w.exchange()
    x.start()
    y.start()
    const runId = await w.run()
    const seen: string[] = []
    const worker = async (exchange: WorkerExchange, name: string) => {
      for (;;) {
        const call = await w.next(exchange, key, [TAX], { waitMs: 1_500, worker: name })
        if (!call) return
        seen.push(call.step)
        await exchange.alive(key, call.ticket)
        await exchange.result(key, call.ticket, output(call.step))
      }
    }
    const workers = Array.from({ length: 20 }, (_, i) => worker(i % 2 ? x : y, `w-${i}`))
    await Bun.sleep(200)
    const names = Array.from({ length: 40 }, (_, i) => `s-${i}`)
    const ends = await Promise.all(names.map(async (step, i) => {
      const asker = i % 3 ? x : y
      return asker.wait('finance', await w.ask(asker, TAX, { runId, question: step, step }), 20_000)
    }))
    expect(ends).toEqual(names.map((step) => done(step)))
    await Promise.all(workers)
    expect(seen.sort()).toEqual(names.sort())
  })

  test('its way is cut: the call that it would have got stays in the queue', async () => {
    const { x, key } = await fresh()
    const gone = new AbortController()
    const waiting = w.next(x, key, [TAX], { waitMs: 20_000, signal: gone.signal })
    await Bun.sleep(100)
    gone.abort()
    const began = performance.now()
    expect(await waiting).toBeNull()
    expect(performance.now() - began).toBeLessThan(1_000)
    // cut while the call is given to it
    const id = await w.ask(x, TAX)
    const cut = new AbortController()
    w.secrets.set('finance/prices-slow', 'x')
    await w.connect('finance', 'prices', { computeTax: { secrets: ['slow'] } })
    try {
      const given = w.next(x, key, [TAX], { signal: cut.signal })
      while ((await w.row(id)).state !== 'given') await Bun.sleep(1)
      cut.abort()
      if ((await given) === null) expect((await w.row(id)).state).toBe('waiting')
    } finally {
      await w.connect('finance', 'prices')
    }
  })

  test('its key is taken back or ends meanwhile: it gets nothing more', async () => {
    const { x, key } = await fresh()
    const waiting = w.next(x, key, [TAX], { waitMs: 20_000 })
    await Bun.sleep(100)
    await w.revoke(key)
    const id = await w.ask(x, TAX)
    await expect(waiting).rejects.toThrow('This access key was taken back or has ended.')
    await waiting.catch(() => {})
    expect((await w.row(id)).state).toBe('waiting')
    const short = await w.key('finance', { endsAt: new Date(w.clock.now().getTime() + 60 * SECOND) })
    w.forward(61 * SECOND)
    await expect(w.next(x, short)).rejects.toMatchObject({ code: 'key_ended' })
  })

  test('a connection that the area does not have, or that is of another kind, ends it', async () => {
    const { x, key } = await fresh()
    await expect(w.next(x, key, [TAX], { connection: 'nothing' })).rejects.toMatchObject({ code: 'no_connection' })
  })

  test('the program ends: it hears so at once', async () => {
    const { x, key } = await fresh()
    const waiting = w.next(x, key, [TAX], { waitMs: 20_000 })
    const asked = x.wait('finance', await w.ask(x, BOOK), 20_000, { untilStop: true })
    await Bun.sleep(100)
    const began = performance.now()
    x.leave()
    expect([await waiting, await asked]).toEqual([null, null])
    expect(performance.now() - began).toBeLessThan(1_000)
  })

  test('hears both also while it looks into the database whether there is work', async () => {
    const { now } = w.clock
    const cut = new AbortController()
    try {
      for (const during of [() => cut.abort(), null]) {
        const { x, key } = await fresh()
        let asked = 0
        // the time is asked when it comes, and once more in the look
        w.clock.now = () => {
          // all programs of this file have one clock, and the round of one of them asks it at any moment
          if (/\bround\b/.test(new Error().stack ?? '')) return now()
          if (++asked === 2) (during ?? (() => x.leave()))()
          return now()
        }
        const began = performance.now()
        expect(await w.next(x, key, [TAX], { waitMs: 5_000, signal: cut.signal.aborted ? undefined : cut.signal })).toBeNull()
        expect([asked, performance.now() - began < 1_000]).toEqual([2, true])
      }
    } finally {
      w.clock.now = now
    }
  })
})

describe('two versions of a worker', () => {
  const older: OfferedFunction = { ...TAX, input: shape({ amount: { type: 'string', format: 'decimal' } }), output: shape({ tax: { type: 'string', format: 'decimal' } }) }
  const newer: OfferedFunction = { ...TAX, input: shape({ amount: { type: 'string', format: 'decimal' }, country: { type: 'string' } }), output: shape({ tax: { type: 'string', format: 'decimal' }, rate: { type: 'string', format: 'decimal' } }) }

  test('say other shapes for the same function: a call goes only to one that fits', async () => {
    const { x, key } = await fresh()
    await w.ask(x, TAX, { step: 'new', input: { amount: '1', country: 'AT' } })
    w.forward(5)
    await w.ask(x, TAX, { step: 'old', input: { amount: '1' } })
    w.forward(5)
    await w.ask(x, TAX, { step: 'needs the rate', input: { amount: '1' }, outputSchema: shape({ rate: { type: 'string', format: 'decimal' } }) })
    expect((await w.next(x, key, [older]))!.step).toBe('old')
    expect(await w.next(x, key, [older])).toBeNull()
    expect((await w.next(x, key, [newer]))!.step).toBe('new')
    expect(await w.next(x, key, [newer])).toBeNull() // the third one names no country
    expect((await w.next(x, key, [TAX]))!.step).toBe('needs the rate') // who says no shape gets everything
  })

  test('one that does not fit hands the call on to the next one at once', async () => {
    const { x, key } = await fresh()
    const wrong = Array.from({ length: 5 }, (_, i) => w.next(x, key, [older], { waitMs: 3_000, worker: `old-${i}` }))
    const right = w.next(x, key, [newer], { waitMs: 3_000, worker: 'new' })
    await Bun.sleep(200)
    const began = performance.now()
    await w.ask(x, TAX, { input: { amount: '1', country: 'AT' } })
    expect(await right).not.toBeNull()
    expect(performance.now() - began).toBeLessThan(1_000)
    expect(await Promise.all(wrong)).toEqual([null, null, null, null, null])
  })
})

describe('what a function gives', () => {
  test('its own secrets are taken out of an answer and of an error, wherever they stand', async () => {
    const { x, key } = await fresh()
    w.secrets.set('finance/prices-table', 'made-up"table\\key')
    await w.connect('finance', 'prices', { computeTax: { secrets: ['table'] } })
    const end = async (fn: OfferedFunction, said: Parameters<WorkerExchange['result']>[2]) => {
      const id = await w.ask(x, fn)
      const { ticket } = (await w.next(x, key, [fn]))!
      await x.alive(key, ticket)
      expect(await x.result(key, ticket, said)).toBeNull()
      return x.wait('finance', id, 0)
    }
    const secret = 'made-up"table\\key'
    try {
      expect(await end(TAX, output({ text: `Bearer ${secret}`, list: [1, null, true, secret], [secret]: { deep: JSON.stringify({ secret }) } }))).toEqual(
        done({ text: 'Bearer [secret]', list: [1, null, true, '[secret]'], '[secret]': { deep: '{"secret":"[secret]"}' } }),
      )
      expect(await end(TAX, { error: { code: 'failed', message: `The key ${secret} is wrong.`, again: true, nothingHappened: false } })).toMatchObject({ error: { message: 'The key [secret] is wrong.' } })
      // another function did not get it, so it is only a text
      expect(await end(BOOK, output(secret))).toEqual(done(secret))
    } finally {
      await w.connect('finance', 'prices')
    }
  })

  test('a large answer is looked through in pieces, and everything else goes on meanwhile', async () => {
    const { x, key } = await fresh()
    const names = ['a', 'b', 'c', 'd', 'e']
    for (const name of names) w.secrets.set(`finance/prices-${name}`, `made-up-secret-${name}`)
    await w.connect('finance', 'prices', { computeTax: { secrets: names } })
    try {
      // about 8 MB
      const lines = Array.from({ length: 60_000 }, (_, i) => ({ id: `inv-${i}`, note: `Paid by card, sent to Main Street ${i}, ada${i}@example.test, +49 30 ${1_000_000 + i}` }))
      lines[59_999]!.note = 'With made-up-secret-e'
      const id = await w.ask(x, TAX)
      const { ticket } = (await w.next(x, key, [TAX]))!
      await x.alive(key, ticket)
      const stop = await longestStop(async () => expect(await x.result(key, ticket, output(lines))).toBeNull())
      // about 40 milliseconds on a quiet machine, and 700 in one piece
      expect(stop).toBeLessThan(300)
      expect(await x.wait('finance', id, 0)).toEqual(done([...lines.slice(0, -1), { id: 'inv-59999', note: 'With [secret]' }]))
    } finally {
      await w.connect('finance', 'prices')
    }
  }, 30_000)

  const changes: Array<[string, () => unknown]> = [
    ['has another value', () => w.secrets.set('finance/prices-table', 'made-up-new-secret')],
    ['cannot be read', () => w.secrets.delete('finance/prices-table')],
    ['is not named for the function any more', () => w.connect('finance', 'prices')],
    ['has gone with its connection', () => w.sql`delete from connections where area_id = 'finance' and name = 'prices'`],
  ]
  for (const [what, change] of changes) {
    test(`the secret that the function got is taken out also when it ${what} by the time of the result, and an action that is done is done`, async () => {
      const { x, key } = await fresh()
      w.secrets.set('finance/prices-table', 'made-up-old-secret')
      const own = { secrets: ['table'] }
      await w.connect('finance', 'prices', { computeTax: own, book: own })
      try {
        const begun = async (fn: OfferedFunction) => {
          const id = await w.ask(x, fn)
          const call = (await w.next(x, key, [fn]))!
          expect(call.secrets).toEqual({ table: 'made-up-old-secret' })
          await x.alive(key, call.ticket)
          return { id, ticket: call.ticket }
        }
        const [read, action, fails] = [await begun(TAX), await begun(BOOK), await begun(TAX)]
        await change()
        // another program takes the results
        const other = w.exchange()
        expect(await other.result(key, read.ticket, output({ said: 'login with made-up-old-secret' }))).toBeNull()
        expect(await other.result(key, action.ticket, output('booked with made-up-old-secret'))).toBeNull()
        expect(await other.result(key, fails.ticket, { error: { code: 'failed', message: 'made-up-old-secret is wrong', again: false, nothingHappened: true } })).toBeNull()
        expect(await x.wait('finance', read.id, 0)).toEqual(done({ said: 'login with [secret]' }))
        expect(await x.wait('finance', action.id, 0)).toEqual(done('booked with [secret]'))
        expect(await x.wait('finance', fails.id, 0)).toMatchObject({ state: 'failed', error: { message: '[secret] is wrong' } })
        // nothing of it stays, and it never stood there as it is
        expect((await w.sql`select count(*)::int as n from worker_calls where secrets is not null`)[0].n).toBe(0)
      } finally {
        await w.connect('finance', 'prices')
      }
    })
  }

  test('what a worker gets stands sealed beside its call, and the next worker gets what it is then', async () => {
    const { x, key } = await fresh()
    w.secrets.set('finance/prices-table', 'made-up-old-secret')
    await w.connect('finance', 'prices', { computeTax: { secrets: ['table'] } })
    try {
      const id = await w.ask(x, TAX)
      const first = (await w.next(x, key))!
      const [{ secrets }] = await w.sql`select secrets from worker_calls where id = ${id}`
      expect(Buffer.from(secrets as Uint8Array).toString('latin1')).not.toContain('made-up')
      w.secrets.set('finance/prices-table', 'made-up-new-secret')
      w.forward(11 * SECOND)
      await x.round()
      const second = (await w.next(x, key))!
      expect(second.secrets).toEqual({ table: 'made-up-new-secret' })
      // and nothing of it stays when a third one gets none
      const other = await w.ask(x, TAX)
      await w.next(x, key)
      await w.connect('finance', 'prices')
      expect((await w.row(other)).secrets).not.toBeNull()
      w.forward(5 * SECOND)
      await x.alive(key, second.ticket)
      w.forward(6 * SECOND)
      await x.round()
      expect((await w.next(x, key))!.secrets).toEqual({})
      expect((await w.row(other)).secrets).toBeNull()
      expect(await x.alive(key, first.ticket)).toBe('too_late')
      await x.alive(key, second.ticket)
      await x.result(key, second.ticket, output(['made-up-new-secret', 'nothing of the first one']))
      expect(await x.wait('finance', id, 0)).toEqual(done(['[secret]', 'nothing of the first one']))
    } finally {
      await w.connect('finance', 'prices')
    }
  })

  test('a call that nobody wants any more when its secrets are there does not leave with them, and the worker gets the next one', async () => {
    const { x, key } = await fresh()
    w.secrets.set('finance/prices-table', 'made-up-secret')
    await w.connect('finance', 'prices', { computeTax: { secrets: ['table'] } })
    try {
      const [gone, wanted] = [await w.ask(x, TAX), await w.ask(x, TAX)]
      w.whileReading = async () => {
        w.whileReading = async () => {}
        await x.withdraw('finance', gone, { code: 'canceled', message: 'Nobody waits for it any more.', again: true, nothingHappened: true })
      }
      const given = (await w.next(x, key))!
      expect(await x.alive(key, given.ticket)).toBeNull()
      expect([(await w.row(gone)).state, (await w.row(wanted)).state]).toEqual(['canceled', 'begun'])
    } finally {
      await w.connect('finance', 'prices')
    }
  })

  test('what only the Runtime can say, it cannot say', async () => {
    const { x, key } = await fresh()
    for (const code of [NO_WORKER, HELD_BACK, NO_PERSON_ACCESS, VERSION_CHANGED, 'timeout']) {
      const id = await w.ask(x, TAX)
      const { ticket } = (await w.next(x, key))!
      await x.alive(key, ticket)
      await x.result(key, ticket, failure(code))
      expect(await x.wait('finance', id, 0)).toMatchObject({ state: 'failed', error: { code: code === 'timeout' ? 'timeout' : 'failed' } })
    }
  })
})

describe('secrets', () => {
  test('a function gets its own and no others', async () => {
    const { x, key } = await fresh()
    w.secrets.set('finance/prices-table', 'made-up-table')
    w.secrets.set('finance/prices-bank', 'made-up-bank')
    w.secrets.set('sales/prices-table', 'of the other area')
    await w.connect('finance', 'prices', { computeTax: { secrets: ['table'] }, book: { secrets: ['table', 'bank'] } })
    try {
      for (const fn of [TAX, BOOK, { ...TAX, name: 'other' }]) await w.ask(x, fn)
      expect((await w.next(x, key, [TAX]))!.secrets).toEqual({ table: 'made-up-table' })
      expect((await w.next(x, key, [BOOK]))!.secrets).toEqual({ table: 'made-up-table', bank: 'made-up-bank' })
      expect((await w.next(x, key, [{ ...TAX, name: 'other' }]))!.secrets).toEqual({})
      // one that cannot be read: nothing goes out without it, and the worker gets the next call
      w.secrets.delete('finance/prices-bank')
      const id = await w.ask(x, BOOK)
      w.forward(5)
      await w.ask(x, TAX, { step: 'after it' })
      expect((await w.next(x, key, [BOOK, TAX]))!.step).toBe('after it')
      expect(await x.wait('finance', id, 0)).toMatchObject({ state: 'failed', error: { code: 'no_secret', nothingHappened: true } })
    } finally {
      await w.connect('finance', 'prices')
    }
  })
})

describe('a run that sleeps in the engine', () => {
  test('hears once that its call has ended, and later when the engine was away', async () => {
    const { x, key } = await fresh()
    const runId = await w.run()
    const id = await w.ask(x, TAX, { runId })
    expect(await x.sleep('finance', id)).toBeTrue()
    const { ticket } = (await w.next(x, key))!
    await x.alive(key, ticket)
    w.engineIsAway = true
    await x.result(key, ticket, output(1))
    expect(w.signals).toEqual([])
    expect(w.warnings).toContain('workers.signal_failed')
    w.engineIsAway = false
    await x.round()
    await x.round()
    expect(w.signals).toEqual([{ runId, name: workerSignal(id) }])
    expect(await x.sleep('finance', id)).toBeFalse()
  })

  test('hears of an end that no worker gave', async () => {
    const { x, key } = await fresh()
    await x.round()
    w.forward(60 * SECOND)
    const id = await w.ask(x, BOOK)
    await x.sleep('finance', id)
    await x.alive(key, (await w.next(x, key, [BOOK]))!.ticket)
    w.forward(31 * SECOND)
    await x.round()
    expect(w.signals.map(({ name }) => name)).toEqual([workerSignal(id)])
  })

  test('waits until such a worker is there, and one after the other is let in', async () => {
    const { x, key } = await fresh()
    expect(await x.isThere(w.asked(TAX, ''))).toBeFalse()
    const runs = [await w.run(), await w.run(), await w.run()]
    const ids: string[] = []
    for (const runId of runs) {
      ids.push(await x.want(w.asked(TAX, runId)))
      w.forward(5)
    }
    expect(await x.want(w.asked(TAX, runs[0]!))).toBe(ids[0]!)
    expect(await w.next(x, key, [BOOK])).toBeNull()
    expect(w.signals).toEqual([])
    expect(await w.next(x, key)).toBeNull()
    expect(w.signals).toEqual([{ runId: runs[0]!, name: workerSignal(ids[0]!) }])
    expect(await x.isThere(w.asked(TAX, ''))).toBeTrue()
    expect(await x.isThere(w.asked({ ...TAX, kind: 'action' }, ''))).toBeFalse()
    expect(await x.isThere(w.asked(TAX, '', { connection: 'other' }))).toBeFalse()
    expect(await w.next(x, key)).toBeNull()
    expect(w.signals.map(({ runId }) => runId)).toEqual(runs.slice(0, 2))
    // a run that is over is not let in
    await w.endRun(runs[2]!)
    expect(await w.next(x, key)).toBeNull()
    expect(w.signals).toHaveLength(2)
    w.forward(61 * SECOND)
    expect(await x.isThere(w.asked(TAX, ''))).toBeFalse()
  })

  test('is not let in by a worker whose answer lacks what the release needs', async () => {
    const { x, key } = await fresh()
    const needs = shape({ rate: { type: 'string', format: 'decimal' } })
    await x.want(w.asked(TAX, await w.run(), { outputSchema: needs }))
    const offer = { ...TAX, output: shape({ tax: { type: 'string', format: 'decimal' } }) }
    expect(await w.next(x, key, [offer])).toBeNull()
    expect(w.signals).toEqual([])
    expect(await x.isThere(w.asked(TAX, '', { outputSchema: needs }))).toBeFalse()
    expect(await w.next(x, key, [{ ...offer, output: needs }])).toBeNull()
    expect(w.signals).toHaveLength(1)
  })
})

describe('a run that asks again', () => {
  const NONE = { code: 'no_worker', message: 'No worker began with it in time.', again: true, nothingHappened: true }

  test('keeps its place: what waited longest goes first', async () => {
    const { x, key } = await fresh()
    const [early, late] = [await w.run(), await w.run()]
    const first = await w.ask(x, BOOK, { runId: early, question: 'attempt-1' })
    w.forward(5 * SECOND)
    await w.ask(x, BOOK, { runId: late, question: 'attempt-2' })
    expect(await x.withdraw('finance', first, NONE)).toBeTrue()
    const wanted = await x.want(w.asked(BOOK, early, { question: 'worker:step' }))
    w.forward(5 * SECOND)
    await w.ask(x, BOOK, { runId: early, question: 'attempt-3' })
    const rows = [await w.row(first), await w.row(wanted)]
    expect(rows[1]!.asked_at).toEqual(rows[0]!.asked_at)
    expect([(await w.next(x, key, [BOOK]))!.runId, (await w.next(x, key, [BOOK]))!.runId]).toEqual([early, late])
  })

  test('the place belongs to the step and its function, and not to the run', async () => {
    const { x } = await fresh()
    const runId = await w.run()
    await x.withdraw('finance', await w.ask(x, BOOK, { runId }), NONE)
    w.forward(5 * SECOND)
    const at = async (id: string) => (await w.row(id)).asked_at.getTime()
    const same = await at(await w.ask(x, BOOK, { runId, question: 'next' }))
    for (const other of [w.ask(x, BOOK, { runId, question: 'a', step: 'other' }), w.ask(x, TAX, { runId, question: 'b' }), w.ask(x, { ...BOOK, version: '2' }, { runId, question: 'c' }), w.ask(x, BOOK)]) {
      expect((await at(await other)) - same).toBeGreaterThanOrEqual(5 * SECOND)
    }
    // a function that failed was not waiting in vain
    const { x: y, key } = await fresh()
    const id = await w.ask(y, TAX, { runId })
    const { ticket } = (await w.next(y, key))!
    await y.alive(key, ticket)
    await y.result(key, ticket, failure())
    w.forward(5 * SECOND)
    expect((await at(await w.ask(y, TAX, { runId }))) - (await at(id))).toBeGreaterThanOrEqual(5 * SECOND)
  })

  test('is let in after a growing pause when it was let in for nothing', async () => {
    const { x, key } = await fresh()
    const runId = await w.run()
    const pauses: number[] = []
    for (let i = 0; i < 9; i++) {
      const row = await w.row(await x.want(w.asked(TAX, runId)))
      const now = w.clock.now().getTime()
      const pause = Math.max(0, Math.round((row.invite_from.getTime() - now) / 1_000))
      pauses.push(pause)
      if (pause > 0) {
        expect(await w.next(x, key)).toBeNull()
        expect(w.signals).toHaveLength(i)
        w.forward(pause * SECOND)
      }
      expect(await w.next(x, key)).toBeNull()
      expect(w.signals).toHaveLength(i + 1)
    }
    expect(pauses).toEqual([0, 1, 2, 4, 8, 16, 32, 60, 60])
  })

  test('the operators hear of it after a minute, also when each call waits for a shorter time, and once', async () => {
    const { x } = await fresh()
    const runId = await w.run()
    const troubles = async () => (await w.store.inArea('finance', (tx) => listTroubles(tx))).map(({ code, times }) => [code, times])
    for (let i = 0; i < 6; i++) {
      const id = await w.ask(x, BOOK, { runId, question: `attempt-${i}` })
      w.forward(20 * SECOND)
      await x.round()
      expect(await troubles()).toEqual(i < 2 ? [] : [['worker.missing', 1]])
      await x.withdraw('finance', id, NONE)
    }
  })

  test('a worker that cannot take the input does not let it in', async () => {
    const { x, key } = await fresh()
    const narrow = { ...TAX, input: shape({ country: { type: 'string' } }) }
    const asked = w.asked(TAX, await w.run())
    await x.want(asked)
    expect(await w.next(x, key, [narrow])).toBeNull()
    expect(w.signals).toEqual([])
    expect(await x.isThere(asked)).toBeFalse()
    expect(await x.isThere({ ...asked, input: { country: 'AT' } })).toBeTrue()
    expect(await w.next(x, key, [{ ...TAX, input: shape({ amount: { type: 'string', format: 'decimal' } }) }])).toBeNull()
    expect(w.signals).toHaveLength(1)
  })
})

describe('what people see', () => {
  test('a function that nobody takes for a minute is told once to the operators, with the reason', async () => {
    const { x, key } = await fresh()
    await w.ask(x, TAX)
    await w.ask(x, TAX)
    await x.want(w.asked(BOOK, await w.run()))
    w.forward(59 * SECOND)
    await x.round()
    const troubles = () => w.store.inArea('finance', (tx) => listTroubles(tx))
    expect(await troubles()).toEqual([])
    await w.next(x, key, [{ ...TAX, version: '1.1' }])
    w.forward(2 * SECOND)
    await x.round()
    await x.round()
    const told = await troubles()
    expect(told.map(({ code, times }) => [code, times])).toEqual([['worker.missing', 1], ['worker.missing', 1]])
    const of = (name: string) => told.find(({ about }) => about.function === name)!
    expect(of('computeTax').about).toEqual({ connection: 'prices', function: 'computeTax', version: '1.2' })
    expect(of('computeTax').message).toMatch(/^No worker takes the function "computeTax" in the version "1\.2" of the connection "prices"\. 2 runs wait for it since \S+Z\. The workers that are there offer it in the version "1\.1"\.$/)
    expect(of('book').message).toMatch(/^No worker takes the action "book" .* A run waits for it since \S+\. The workers that are there \("w-1"\) do not offer it\.$/)
    expect((await w.store.inArea('finance', (tx) => listWaitingFor(tx))).map(({ name, count }) => [name, count])).toEqual([['computeTax', 2], ['book', 1]])

    // one of them is taken at last. Of the other, the operators still read it
    for (const tax of [TAX, TAX]) { const given = await w.next(x, key, [tax]); await x.result(key, given!.ticket, output({ tax: '1.00' })) }
    w.forward(11 * 60 * SECOND)
    await x.round()
    expect((await troubles()).map(({ about }) => about.function)).toEqual(['book'])
  })

  test('the operators read when the workers that are there take another input, or give something else', async () => {
    const { x, key } = await fresh()
    const needs = shape({ tax: { type: 'string', format: 'decimal' } })
    await w.ask(x, TAX, { outputSchema: needs })
    await w.ask(x, BOOK, { outputSchema: needs })
    await w.next(x, key, [{ ...TAX, input: shape({ country: { type: 'string' } }), output: needs }, { ...BOOK, output: shape({ rate: { type: 'string' } }) }])
    w.forward(61 * SECOND)
    await w.next(x, key, [{ ...TAX, input: shape({ country: { type: 'string' } }), output: needs }, { ...BOOK, output: shape({ rate: { type: 'string' } }) }])
    await x.round()
    const says = Object.fromEntries((await w.store.inArea('finance', (tx) => listTroubles(tx))).map(({ about, message }) => [about.function, message]))
    expect(says).toEqual({ computeTax: expect.stringContaining('takes another input than the release gives'), book: expect.stringContaining('gives something else than the release needs') })
  })

  test('the workers that are there, without those whose key was taken back', async () => {
    const { x, key } = await fresh()
    const other = await w.key()
    await w.next(x, key, [TAX, BOOK], { worker: 'a' })
    await w.next(x, other, [TAX], { worker: 'b' })
    expect((await x.here('finance')).map(({ name, functions }) => [name, functions.length]).sort()).toEqual([['a', 2], ['b', 1]])
    const rate = { ...TAX, version: 'of the other one' }
    await w.next(x, other, [rate], { worker: 'b' })
    expect(await x.isThere(w.asked(rate, ''))).toBeTrue()
    await w.revoke(other)
    expect((await x.here('finance')).map(({ name }) => name)).toEqual(['a'])
    expect(await x.isThere(w.asked(rate, ''))).toBeFalse()
    // one whose function runs asks for no work, and is there all the same
    await w.ask(x, TAX)
    const { ticket } = (await w.next(x, key, [TAX, BOOK], { worker: 'a' }))!
    for (let i = 0; i < 3; i++) {
      w.forward(50 * SECOND)
      await x.alive(key, ticket)
    }
    expect((await x.here('finance')).map(({ name }) => name)).toEqual(['a'])
    expect(await w.store.inArea('sales', (tx) => listWorkers(tx, { since: new Date(0), now: w.clock.now() }))).toEqual([])
  })
})

describe('what one key can keep here', () => {
  const MANY = /already has 200 workers that are there/
  const LISTS = /already offer 20 different lists of functions/
  /** A list of functions that no other one has. */
  const list = (at: number): OfferedFunction[] => [{ ...TAX, input: shape({ [`field${at}`]: { type: 'string' } }) }, { ...BOOK, version: `${at}` }]
  const kept = async (key: WorkerKey) => {
    const [row] = await w.sql`select (select count(*)::int from workers where access_key = ${key.id}) as workers, (select count(distinct offer)::int from worker_offers where access_key = ${key.id}) as lists, (select count(*)::int from worker_offers where access_key = ${key.id}) as functions`
    return row as { workers: number; lists: number; functions: number }
  }

  test('200 workers with one list, each with its name, and their list once. No other one comes in until one of them is gone for a minute', async () => {
    const { x, key } = await fresh()
    // all of them at the same moment, as after a roll-out: each has to count the others
    const come = await Promise.allSettled(Array.from({ length: 230 }, (_, at) => w.next(x, key, [TAX, BOOK], { worker: `w-${at}` })))
    const refused = come.flatMap((one) => (one.status === 'rejected' ? [one.reason] : []))
    expect(refused.map(({ name, code, message }) => [name, code, MANY.test(message)])).toEqual(Array.from({ length: 30 }, () => ['WorkerRefused', 'too_many', true]))
    expect(await kept(key)).toEqual({ workers: 200, lists: 1, functions: 2 })
    expect(await x.here('finance')).toHaveLength(200)
    const [one, ...others] = (await x.here('finance')).map(({ name }) => name)
    // those that are in stay in, and a worker of another key is not held up
    expect(await w.next(x, key, [TAX, BOOK], { worker: one })).toBeNull()
    expect(await w.next(x, await w.key(), [TAX], { worker: 'other' })).toBeNull()
    w.forward(50 * SECOND)
    for (const worker of others) await w.next(x, key, [TAX, BOOK], { worker })
    await expect(w.next(x, key, [TAX, BOOK], { worker: 'late' })).rejects.toThrow(MANY)
    w.forward(11 * SECOND)
    expect(await w.next(x, key, [TAX, BOOK], { worker: 'late' })).toBeNull()
    expect((await x.here('finance')).filter(({ keyId }) => keyId === key.id).map(({ name }) => name).sort()).toEqual([...others, 'late'].sort())
    expect(await kept(key)).toEqual({ workers: 200, lists: 1, functions: 2 })
  }, 60_000)

  test('a worker that starts again and again under a new name, and with new functions, never runs into it, and leaves no more than that', async () => {
    const { x, key } = await fresh()
    for (let at = 0; at < 260; at++) {
      await w.next(x, key, list(at), { worker: `start-${at}` })
      w.forward(5 * SECOND)
    }
    expect(await kept(key)).toEqual({ workers: 20, lists: 20, functions: 40 })
    for (let at = 0; at < 260; at++) {
      await w.next(x, key, [TAX], { worker: `again-${at}` })
      w.forward(SECOND)
    }
    expect(await kept(key)).toMatchObject({ workers: 200 })
  }, 60_000)

  test('20 lists of functions at the same time. One that no worker offers any more goes at once', async () => {
    const { x, key } = await fresh()
    for (let at = 0; at < 20; at++) await w.next(x, key, list(at), { worker: `w-${at}` })
    await expect(w.next(x, key, list(20), { worker: 'late' })).rejects.toThrow(LISTS)
    // a list that is there already, and a new one in the place of an old one
    expect(await w.next(x, key, list(3), { worker: 'late' })).toBeNull()
    expect(await w.next(x, key, list(20), { worker: 'w-7' })).toBeNull()
    expect(await kept(key)).toEqual({ workers: 21, lists: 20, functions: 40 })
    expect(await x.isThere(w.asked({ ...BOOK, version: '7' }, ''))).toBeFalse()
    expect(await x.isThere(w.asked({ ...BOOK, version: '20' }, ''))).toBeTrue()
    // the third list has two workers
    await w.next(x, key, list(4), { worker: 'late' })
    expect(await x.isThere(w.asked({ ...BOOK, version: '3' }, ''))).toBeTrue()
  })

  test('the same version with another input or another output is another list, so a step sees what the worker takes now', async () => {
    const { x, key } = await fresh()
    const input = shape({ other: { type: 'string' } })
    const fits = () => x.isThere({ ...w.asked(TAX, ''), input: { other: 'x' } })
    await w.next(x, key, [{ ...TAX, input: shape({ amount: { type: 'string' } }) }], { worker: 'one' })
    expect(await fits()).toBeFalse()
    // the program behind this name was changed, and nobody thought of the version
    await w.next(x, key, [{ ...TAX, input }], { worker: 'one' })
    expect([await fits(), await kept(key)]).toEqual([true, { workers: 1, lists: 1, functions: 1 }])
    await w.next(x, key, [{ ...TAX, input, output: shape({ other: { type: 'string' } }) }], { worker: 'two' })
    expect(await kept(key)).toEqual({ workers: 2, lists: 2, functions: 2 })
  })

  test('one name that waits with ever new functions: 20 lists in memory, and none when they are gone', async () => {
    const { x, key } = await fresh()
    const gone = new AbortController()
    const held = () => [...(Reflect.get(x, 'offered') as Map<string, Map<string, { polls: number }>>).values()].map((lists) => [...lists.values()].map(({ polls }) => polls))
    const waits = Array.from({ length: 22 }, (_, at) => x.next(key, { worker: 'w', connection: 'prices', functions: list(Math.min(at, 19)), waitMs: 20 * SECOND }, gone.signal))
    for (let left = 50; (held()[0]?.reduce((sum, polls) => sum + polls, 0) ?? 0) < 22 && left > 0; left--) await Bun.sleep(50)
    expect(held().map((polls) => polls.sort())).toEqual([[...Array.from({ length: 19 }, () => 1), 3]])
    const inMemory = [...(Reflect.get(x, 'polls') as Set<{ offer: { functions: unknown } }>)].map(({ offer }) => offer.functions)
    expect([inMemory.length, new Set(inMemory).size]).toEqual([22, 20])
    await expect(w.next(x, key, list(30))).rejects.toThrow(LISTS)
    expect(await w.next(x, await w.key(), list(30))).toBeNull()
    gone.abort()
    expect(await Promise.all(waits)).toEqual(waits.map(() => null))
    expect(held()).toEqual([])
    expect(await w.next(x, key, list(30))).toBeNull()
  })

  test('of more than ten lists that have the function, a step sees the newest ten, and a worker that fits still gets the call', async () => {
    const { x, key } = await fresh()
    await w.next(x, key, [TAX], { worker: 'fits' })
    for (let at = 0; at < 10; at++) {
      w.forward(SECOND)
      await w.next(x, key, list(at), { worker: `w-${at}` })
    }
    expect(await x.isThere(w.asked(TAX, ''))).toBeFalse()
    const id = await x.want(w.asked(TAX, await w.run()))
    expect(await w.next(x, key, [TAX], { worker: 'fits' })).toBeNull()
    expect(w.signals.map(({ name }) => name)).toEqual([workerSignal(id)])
    w.forward(6 * SECOND)
    await w.next(x, key, [TAX], { worker: 'fits' })
    expect(await x.isThere(w.asked(TAX, ''))).toBeTrue()
  })

  test('a worker that an older program of the Runtime has written down is there for people, and for the runs when it asks again', async () => {
    const { x, key } = await fresh()
    await w.next(x, key, [TAX])
    await w.sql`delete from worker_offers where access_key = ${key.id}`
    await w.sql`update workers set offer = null, functions = ${JSON.stringify([{ ...TAX, input: shape({ a: { type: 'string' } }) }])}::text::jsonb where access_key = ${key.id}`
    expect((await x.here('finance')).map(({ functions }) => functions)).toMatchObject([[TAX]])
    expect(await x.isThere(w.asked(TAX, ''))).toBeFalse()
    await w.next(x, key, [TAX])
    expect(await x.isThere(w.asked(TAX, ''))).toBeTrue()
    expect((await x.here('finance')).map(({ functions }) => functions)).toEqual([[named(TAX)]])
  })
})

describe('what is cleaned', () => {
  test('workers that were not here for a week go with their functions, and those of the others stay', async () => {
    const { x, key } = await fresh()
    const both = await w.key()
    await w.next(x, key, [TAX])
    await w.next(x, both, [TAX], { worker: 'old' })
    w.forward(6 * 86_400 * SECOND)
    await w.next(x, both, [BOOK], { worker: 'new' })
    w.forward(2 * 86_400 * SECOND)
    await x.round()
    expect([...(await w.sql`select name from workers`)]).toEqual([{ name: 'new' }])
    expect([...(await w.sql`select function from worker_offers`)]).toEqual([{ function: 'book' }])
  })

  test('an end goes after an hour, and the one of an action when the ledger knows it', async () => {
    const { x, key } = await fresh()
    const runId = await w.run()
    const attempt = Bun.randomUUIDv7()
    await w.store.inArea('finance', async (tx) => {
      const { caseId } = (await getRun(tx, runId))!
      await addAttempt(tx, { id: attempt, runId, caseId, releaseDigest: 'a'.repeat(64), requestKey: 'book', action: 'book', key: 'k', keyFields: ['k'], input: { inline: {} }, inputDigest: 'd'.repeat(64), keyIsSent: true, at: w.clock.now() })
    })
    const read = await w.ask(x, TAX, { runId })
    const action = await w.ask(x, BOOK, { runId, question: attempt, endsWithRun: false })
    for (const fn of [TAX, BOOK]) {
      const { ticket } = (await w.next(x, key, [fn]))!
      await x.alive(key, ticket)
      await x.result(key, ticket, output(1))
    }
    await x.round()
    w.forward(61 * 60 * SECOND)
    await x.round()
    expect(await w.row(read)).toBeUndefined()
    expect((await w.row(action)).state).toBe('done')
    await w.sql`update action_attempts set state = 'failed', ended_at = now() where id = ${attempt}`
    w.forward(11 * 60 * SECOND)
    await x.round()
    expect(await w.row(action)).toBeUndefined()
  })
})

test('a program that goes round for weeks keeps nothing of a round, and ends in the middle of a pause', async () => {
  await fresh()
  const x = w.exchange({ roundMs: 1 })
  let rounds = 0
  const { round } = x
  x.round = () => (rounds++, round.call(x))
  x.start()
  while (rounds < 20) await Bun.sleep(10)
  expect(getEventListeners(x['closing'].signal, 'abort')).toHaveLength(1)
  await x.stop()
  const slow = w.exchange({ roundMs: 60_000 })
  slow.start()
  await Bun.sleep(200)
  const began = performance.now()
  await slow.stop()
  expect(performance.now() - began).toBeLessThan(2_000)
})

describe('a call whose input cannot be opened, because this program has not the key that encrypted it', () => {
  const [ONE, OTHER] = [1, 2].map((fill) => ({ current: `key-${fill}`, keys: new Map([[`key-${fill}`, new Uint8Array(32).fill(fill)]]) }))
  const TIMES = {}

  test('stands in nobody\'s way: the worker gets the next one, and the program says once which call it could not open', async () => {
    await fresh()
    const [before, now, key] = [w.exchange(TIMES, undefined, ONE), w.exchange(TIMES, undefined, OTHER), await w.key()]
    const [closed, open] = [await w.ask(before, TAX), await w.ask(now, TAX)]
    w.warnings.length = 0
    expect(callIdOf((await w.next(now, key))!.ticket)).toBe(open)
    expect(await w.next(now, key)).toBeNull()
    expect((await w.row(closed)).state).toBe('waiting')
    expect(w.warnings.filter((event) => event === 'worker_call_unreadable')).toEqual(['worker_call_unreadable'])
    // whoever has the key gives it out as ever
    expect(callIdOf((await w.next(before, key))!.ticket)).toBe(closed)
  })

  test('its run asks once more, and then the call has an input that opens: the same call, once', async () => {
    await fresh()
    const [before, now, key] = [w.exchange(TIMES, undefined, ONE), w.exchange(TIMES, undefined, OTHER), await w.key()]
    const runId = await w.run()
    const closed = await w.ask(before, TAX, { runId })
    // also one that waits already hears of it
    const waits = w.next(now, key, [TAX], { waitMs: 20_000 })
    await Bun.sleep(300)
    expect(await w.ask(now, TAX, { runId })).toBe(closed)
    const given = (await waits)!
    expect([callIdOf(given.ticket), given.input]).toEqual([closed, { amount: '120.00' }])
    // one that a worker has keeps what it was given
    const row = await w.row(closed)
    expect(await w.ask(before, TAX, { runId })).toBe(closed)
    expect(await w.row(closed)).toEqual(row)
  })

  test('when nobody has its key any more, it ends without having begun, so its run asks again and a worker takes that', async () => {
    await fresh()
    const lost: RuntimeKeys = { ...OTHER!, lost: ['key-1'] }
    const [before, now, key] = [w.exchange(TIMES, undefined, ONE), w.exchange(TIMES, undefined, lost), await w.key()]
    const runId = await w.run()
    const [read, action, other] = [await w.ask(before, TAX, { runId }), await w.ask(before, BOOK), await w.ask(now, TAX)]
    const held = await w.ask(before, BOOK, { runId })
    expect(await w.store.inArea('finance', (tx) => awaitSignal(tx, read))).toBeTrue()
    // a worker has this one, and knows what it is asked
    const { ticket } = (await w.next(before, key, [BOOK]))!
    await before.alive(key, ticket)
    expect(callIdOf(ticket)).toBe(action)
    await w.exchange(TIMES, undefined, { ...OTHER! }).round()
    expect((await w.row(read)).state).toBe('waiting')

    w.signals.length = 0
    await now.round()
    for (const id of [read, held]) expect(await now.wait('finance', id, 0)).toMatchObject({ state: 'failed', error: { code: 'no_worker', again: true, nothingHappened: true } })
    expect(w.signals.map(({ runId }) => runId)).toEqual([runId])
    expect([(await w.row(action)).state, (await w.row(other)).state]).toEqual(['begun', 'waiting'])
    const again = await w.ask(now, TAX, { runId })
    expect(again).not.toBe(read)
    // it has kept its place before the other one
    expect(callIdOf((await w.next(now, key))!.ticket)).toBe(again)
  })

  test('an answer that nobody can open any more is no answer: the run hears that it is lost, and why', async () => {
    await fresh()
    const lost: RuntimeKeys = { ...OTHER!, lost: ['key-1'] }
    const [before, now, key] = [w.exchange(TIMES, undefined, ONE), w.exchange(TIMES, undefined, lost), await w.key()]
    const id = await w.ask(before, TAX)
    const { ticket } = (await w.next(before, key))!
    await before.alive(key, ticket)
    await before.result(key, ticket, output({ tax: '1.00' }))
    const ended = await now.wait('finance', id, 1_000)
    expect(ended).toMatchObject({ error: { code: 'key_lost' } })
    expect(JSON.stringify(ended)).toContain('key-1')
  })
})
