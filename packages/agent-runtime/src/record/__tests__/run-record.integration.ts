/** Writing and reading the record on PostgreSQL (RTM-8). */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { Json, KeptEvent, RunScope } from '../../contracts/index.ts'
import { PostgresLedger } from '../../ledger/index.ts'
import { addRun, type AreaTx, destroyCaseKey, getRun, startStep } from '../../store/index.ts'
import { BadEvent } from '../event-schemas.ts'
import { NotRecorded, StoredRunRecord } from '../run-record.ts'
import { finished, type RecordWorld, recordWorld, step } from './db.ts'

let w: RecordWorld
beforeAll(async () => {
  w = await recordWorld()
})
afterAll(() => w?.drop())

const all = (scope: RunScope): Promise<KeptEvent[]> => w.record.read({ areaId: scope.areaId, runId: scope.runId, after: 0, limit: 1000 })
/** Everything that the tables of the database hold about a run, as text. */
const rowsOf = async (scope: RunScope): Promise<string> => JSON.stringify(await w.sql`select e::text, encode(e.private, 'escape') as private from run_events e where run_id = ${scope.runId}`)
const objectsOf = (scope: RunScope, folder: 'runs' | 'records' = 'runs'): Promise<string[]> => readdir(join(w.t.folder, scope.areaId, folder, scope.runId)).catch(() => [])

describe('an event', () => {
  test('comes back as it was written, with its number and the digest of the one before it', async () => {
    const scope = await w.newRun()
    const one = await w.record.append(step(scope, 'read'))
    const two = await w.record.append(finished(scope, 'read', { customer: 'Ada Example' }))
    expect(one).toEqual({ ...scope, number: 1, at: '2027-01-04T09:00:00.000Z', actor: { kind: 'workflow', id: 'refund' }, event: step(scope, 'read').event, previousDigest: null, digest: one.digest })
    expect(two).toMatchObject({ number: 2, previousDigest: one.digest, event: { output: { customer: 'Ada Example' } } })
    expect(await all(scope)).toEqual([one, two])
    expect(await w.record.read({ areaId: 'finance', runId: scope.runId, after: 1, limit: 10 })).toEqual([two])
    expect(await w.record.read({ areaId: 'finance', runId: scope.runId, after: 0, limit: 1 })).toEqual([one])
  })

  test('is written once for its name, also when ten write it at the same moment', async () => {
    const scope = await w.newRun()
    const kept = await Promise.all(Array.from({ length: 10 }, () => w.record.append(finished(scope, 'read', 'x'))))
    expect(new Set(kept.map((event) => event.digest)).size).toBe(1)
    expect((await w.record.append(finished(scope, 'read', 'another text'))).event).toEqual(finished(scope, 'read', 'x').event)
    expect(await all(scope)).toHaveLength(1)
  })

  test('of another area, case or release than the run is refused', async () => {
    const scope = await w.newRun()
    const other = await w.newRun()
    for (const change of [{ caseId: other.caseId }, { releaseDigest: 'f'.repeat(64) }, { runId: 'nowhere' }, { caseId: 'nowhere' }]) {
      expect([change, await w.record.append(finished({ ...scope, ...change }, 'read', 'x')).catch((err: unknown) => err instanceof NotRecorded)]).toEqual([change, true])
    }
    await expect(w.record.append(step({ ...scope, areaId: 'sales' }, 'read'))).rejects.toThrow('There is no run')
    expect(await w.record.read({ areaId: 'sales', runId: scope.runId, after: 0, limit: 10 })).toEqual([])
    expect(await all(scope)).toEqual([])
    // in the transaction of another area
    const prepared = await w.record.prepare(step(scope, 'read'))
    await expect(w.t.store.inArea('sales', (tx) => w.record.add(tx, prepared))).rejects.toThrow('another area')
  })

  test('without its form, or with a name that cannot be kept, is refused', async () => {
    const scope = await w.newRun()
    await expect(w.record.append({ ...step(scope, 'read'), event: { type: 'step.started', v: 1, step: 'read' } as never })).rejects.toThrow(BadEvent)
    for (const eventKey of ['', 'x'.repeat(1001), 'é'.repeat(501), 'a\0b', '\ud800']) await expect(w.record.append({ ...step(scope, 'read'), eventKey })).rejects.toThrow('The name of an event')
    expect((await w.record.append({ ...step(scope, 'read'), eventKey: 'é'.repeat(500) })).number).toBe(1)
  })

  test('keeps odd texts and numbers exactly, and its digest can be made again from the row', async () => {
    const scope = await w.newRun()
    const odd: Json[] = ['a\0b', '\ud800', '', '\u2028 𝒳 مرحبا 你好', 1e21, -0.1, 5e-324, 0, { __proto__x: 1, '': [] }, JSON.parse('{"__proto__":{"a":1},"b":2}') as Json, [[[]]], null, false]
    for (const [i, output] of odd.entries()) await w.record.append(finished(scope, `odd-${i}`, output))
    // a problem is not personal, so it lies in the row as it is
    await w.record.append({ ...step(scope, 'x'), eventKey: 'refused', event: { type: 'action.refused', v: 1, requestKey: 'pay/1', problem: { code: 'x', message: 'half \ud800 and null \0', details: { b: 1e21, a: [5e-324] } } } })
    const events = await all(scope)
    expect(events.slice(0, -1).map((event) => (event.event as { output: Json }).output)).toEqual(odd)
    expect(events.at(-1)!.event).toMatchObject({ problem: { message: 'half \ud800 and null \0', details: { b: 1e21, a: [5e-324] } } })
  })

  test('when the clock goes backwards, the order is the number', async () => {
    const scope = await w.newRun()
    const was = w.clock.at
    await w.record.append(step(scope, 'one'))
    w.clock.at -= 3_600_000
    await w.record.append(step(scope, 'two'))
    w.clock.at = was
    const events = await all(scope)
    expect(events.map((event) => [event.number, (event.event as { step: string }).step])).toEqual([[1, 'one'], [2, 'two']])
    expect(events[1]!.at < events[0]!.at).toBe(true)
  })
})

describe('many at once', () => {
  test('50 runs write 100 events each, by two workers for each run: no gap, no deadlock, and one chain', async () => {
    const scopes = await Promise.all(Array.from({ length: 50 }, () => w.newRun()))
    const worker = async (scope: RunScope, name: string) => {
      for (let i = 0; i < 50; i++) await w.record.append(i % 2 === 0 ? step(scope, `${name}-${i}`) : finished(scope, `${name}-${i}`, { i }))
    }
    await Promise.all(scopes.flatMap((scope) => [worker(scope, 'a'), worker(scope, 'b')]))
    for (const scope of scopes) {
      const events = await all(scope)
      expect(events.map((event) => event.number)).toEqual(Array.from({ length: 100 }, (_, i) => i + 1))
      expect(events.map((event) => event.previousDigest)).toEqual([null, ...events.slice(0, -1).map((event) => event.digest)])
    }
  }, 120_000)

  test('transactions that write several events of one run do not wait for each other for ever', async () => {
    // one begins with an event that needs the key of the case, the other one needs it only with its second event
    for (let round = 0; round < 10; round++) {
      const scope = await w.newRun()
      const write = (name: string, events = [step(scope, name), finished(scope, name, name)]) =>
        w.t.store.inArea('finance', async (tx) => {
          for (const event of events) {
            await w.record.appendIn(tx, event)
            await Bun.sleep(5)
          }
        })
      await Promise.all([write('a'), write('b', [finished(scope, 'b', 'b'), step(scope, 'b')]), write('c'), write('d', [finished(scope, 'd', 'd'), step(scope, 'd')])])
      expect((await all(scope)).map((event) => event.number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
    }
  }, 60_000)
})

describe('together with other rows', () => {
  const doStep = (tx: AreaTx, scope: RunScope) => startStep(tx, { runId: scope.runId, key: 'pay', step: 'pay', kind: 'action', at: w.clock.now() })
  const stepsOf = async (scope: RunScope): Promise<number> => (await w.sql`select count(*)::int as n from run_steps where run_id = ${scope.runId}`)[0].n

  test('when the database refuses the event, what it speaks of does not happen', async () => {
    const scope = await w.newRun()
    await w.sql.unsafe(`create or replace function refuse_events() returns trigger language plpgsql as $$ begin raise exception 'no events today'; end $$`)
    await w.sql.unsafe('create trigger refuse_events before insert on run_events for each row execute function refuse_events()')
    let isDone = false
    const act = async () => {
      const event = await w.record.prepare(step(scope, 'pay'))
      await w.t.store.inArea('finance', async (tx) => {
        await doStep(tx, scope)
        await w.record.add(tx, event)
      })
      isDone = true
    }
    try {
      await expect(act()).rejects.toThrow()
      await act().catch(() => {})
      expect(isDone).toBe(false)
      expect(await stepsOf(scope)).toBe(0)
      await expect(w.record.append(step(scope, 'pay'))).rejects.toThrow()
    } finally {
      await w.sql.unsafe('drop trigger refuse_events on run_events')
    }
    await act()
    expect(isDone).toBe(true)
    expect([await stepsOf(scope), (await all(scope)).map((event) => event.number)]).toEqual([1, [1]])
  })

  test('with the real ledger: an action whose event cannot be written has no attempt, so nobody calls the business system', async () => {
    const scope = await w.newRun()
    const calls: string[] = []
    const ledger = new PostgresLedger({
      store: w.t.store,
      now: w.clock.now,
      onChange: async (tx, { what, attempt }) => {
        if (what === 'claimed') await w.record.appendIn(tx, { ...step(scope, 'pay'), eventKey: `claimed:${attempt.id}` })
      },
    })
    const act = async () => {
      const claimed = await ledger.claim({ scope, requestKey: 'pay/1', actionId: 'book-refund', key: [scope.runId], input: { amount: '10' }, keyIsSent: true, limits: [{ counter: 'refunds', per: 'day', timeZone: 'UTC', amount: '10', currency: 'EUR', max: '10' }] })
      if (claimed.kind !== 'claimed') return claimed.kind
      await ledger.send('finance', claimed.attempt.attemptId)
      calls.push(claimed.attempt.attemptId)
      return 'called'
    }
    await w.sql.unsafe(`create or replace function refuse_events() returns trigger language plpgsql as $$ begin raise exception 'no events today'; end $$`)
    await w.sql.unsafe('create trigger refuse_events before insert on run_events for each row execute function refuse_events()')
    try {
      expect(await act().catch((err: unknown) => err instanceof Error)).toBe(true)
      expect(calls).toEqual([])
      // nothing holds the key or the limit
      for (const table of ['action_attempts', 'limit_reservations']) expect([table, await w.sql.unsafe(`select 1 from ${table}`)]).toEqual([table, []] as never)
    } finally {
      await w.sql.unsafe('drop trigger refuse_events on run_events')
    }
    expect(await act()).toBe('called')
    expect((await all(scope)).map((event) => event.number)).toEqual([1])
    expect(await act()).toBe('exists')
    expect(calls).toHaveLength(1)
  })

  test('when the transaction fails after the event, there is no event and no gap', async () => {
    const scope = await w.newRun()
    const event = await w.record.prepare(finished(scope, 'pay', 'x'))
    const failing = w.t.store.inArea('finance', async (tx) => {
      await w.record.add(tx, event)
      throw new Error('the power went out')
    })
    await expect(failing).rejects.toThrow()
    await failing.catch(() => {})
    expect(await all(scope)).toEqual([])
    await w.t.store.inArea('finance', (tx) => w.record.add(tx, event))
    expect((await all(scope)).map((kept) => kept.number)).toEqual([1])
  })
})

describe('what is large, personal or secret', () => {
  test('a text of 1 MB lies in the object store, encrypted, and the row keeps its digest', async () => {
    const scope = await w.newRun()
    const text = 'Ada Example wrote this. '.repeat(45_000)
    await w.record.append(finished(scope, 'read', text))
    expect(((await all(scope))[0]!.event as { output: string }).output).toBe(text)
    const [row] = await w.sql`select length(private) as bytes from run_events where run_id = ${scope.runId}`
    expect(row.bytes).toBe(41)
    const [object, ...more] = await objectsOf(scope)
    expect([object?.startsWith('private-'), more]).toEqual([true, []])
    const file = Bun.file(join(w.t.folder, 'finance', 'runs', scope.runId, object!))
    expect((await file.text()).includes('Ada Example')).toBe(false)
    // changed in the object store: it is an error and never a wrong text
    const bytes = await file.bytes()
    bytes[500]! ^= 1
    await Bun.write(file, bytes)
    await expect(all(scope)).rejects.toThrow('changed in the object store')
    await file.delete()
    await expect(all(scope)).rejects.toThrow('no bytes for its personal data')
  })

  test('details over 64 KB that are not personal go into a folder of their own', async () => {
    const scope = await w.newRun()
    const observationIds = Array.from({ length: 5000 }, (_, i) => `observation-${i}-of-the-run`)
    await w.record.append({ ...finished(scope, 'read', null), event: { type: 'step.finished', v: 1, step: 'read', result: 'done', output: null, problem: null, observationIds } })
    expect((await all(scope))[0]!.event).toMatchObject({ observationIds })
    // apart from the personal data, because they stay when that is deleted
    expect(await objectsOf(scope, 'records')).toHaveLength(1)
    expect(await objectsOf(scope)).toEqual([])
  })

  test('personal data is in no row that can be read, and a secret is not kept at all', async () => {
    const scope = await w.newRun()
    await w.record.append(finished(scope, 'read', { customer: 'Ada Example', phone: '+49 30 1234567', password: 'hunter2-hunter2', note: 'use Bearer abcdef0123456789' }))
    const rows = await rowsOf(scope)
    for (const word of ['Ada Example', '1234567', 'hunter2', 'abcdef0123456789', 'phone']) expect([word, rows.includes(word)]).toEqual([word, false])
    expect((await all(scope))[0]!.event).toMatchObject({ output: { customer: 'Ada Example', phone: '+49 30 1234567', password: '[REDACTED]', note: 'use Bearer [REDACTED]' } })
  })

  test('after the key of the case is destroyed the personal data is gone for ever, and what comes later is not kept', async () => {
    const scope = await w.newRun()
    const before = await w.record.append(finished(scope, 'read', 'Ada Example'))
    await w.t.store.inArea('finance', (tx) => destroyCaseKey(tx, scope.caseId, w.clock.now()))
    const after = await w.record.append(finished(scope, 'write', 'Ada Example again'))
    const events = await all(scope)
    expect(events).toMatchObject([
      { number: 1, digest: before.digest, personalDataDeleted: true, event: { step: 'read', result: 'done', output: null } },
      { number: 2, digest: after.digest, personalDataDeleted: true, event: { step: 'write', output: null } },
    ])
    expect(after.personalDataDeleted).toBe(true)
    const [row] = await w.sql`select private from run_events where run_id = ${scope.runId} and number = 2`
    expect(row.private).toBeNull()
  })

  test('another Runtime with another key cannot read it, and says which key it lacks', async () => {
    const scope = await w.newRun()
    await w.record.append(finished(scope, 'read', 'Ada Example'))
    const stranger = new StoredRunRecord({ store: w.t.store, clock: w.clock, keys: { current: 'other', keys: new Map([['other', new Uint8Array(32)]]) } })
    await expect(stranger.read({ areaId: 'finance', runId: scope.runId, after: 0, limit: 10 })).rejects.toThrow('lack the key "test"')
    await expect(stranger.append(finished(scope, 'write', 'x'))).rejects.toThrow('lack the key "test"')
  })

  test('two runs of one case share its key, also when both make it at the same moment', async () => {
    const one = await w.newRun()
    const two = { ...one, runId: `${one.runId}-again` }
    await w.t.store.inArea('finance', async (tx) => {
      const { releaseId } = (await getRun(tx, one.runId))!
      await addRun(tx, { id: two.runId, caseId: one.caseId, releaseId, package: 'refunds', workflow: 'refund', state: 'running', startedBy: { kind: 'person', id: 'p' }, input: { inline: 1 }, at: w.clock.now() })
    })
    await Promise.all([one, two].flatMap((scope) => Array.from({ length: 5 }, (_, i) => w.record.append(finished(scope, `s-${i}`, i)))))
    for (const scope of [one, two]) expect((await all(scope)).map((event) => (event.event as { output: number }).output).sort()).toEqual([0, 1, 2, 3, 4])
    await w.t.store.inArea('finance', (tx) => destroyCaseKey(tx, one.caseId, w.clock.now()))
    for (const scope of [one, two]) expect((await all(scope)).every((event) => event.personalDataDeleted)).toBe(true)
  })
})
