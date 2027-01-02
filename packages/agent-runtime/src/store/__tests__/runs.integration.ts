/** Runs and steps on PostgreSQL (RTM-1): what is kept comes back as it was, an end happens once, and nothing hangs. */
import { SQL } from 'bun'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { startTcpProxy } from '@nexgile/db/src/testing.ts'
import type { Json } from '../../contracts/json.ts'
import { addCost, addRun, countOpenRuns, endStep, getCase, getRun, getStep, INLINE_BYTES, listRuns, listSteps, moveRun, moveStep, openStore, startStep, StoreError, takeCase, type Store } from '../index.ts'
import { addTestRelease, addTestRun, createTestStore, type TestStore } from '../testing/index.ts'

let t: TestStore
let releaseId: string
beforeAll(async () => {
  t = await createTestStore()
  releaseId = await addTestRelease(t.store, 'finance')
})
afterAll(() => t?.drop())

const at = (seconds: number): Date => new Date(Date.UTC(2026, 11, 3, 9, 0, seconds))
const codeOf = async (work: Promise<unknown>): Promise<string> => {
  try {
    await work
    return 'done'
  } catch (err) {
    return err instanceof StoreError ? err.code : String(err)
  }
}

describe('values', () => {
  // each is written as the output of a step, and read again
  const deep = (levels: number): Json => {
    let value: Json = 'bottom'
    for (let i = 0; i < levels; i++) value = [value]
    return value
  }
  const cases: Array<[name: string, value: Json, where: 'row' | 'object store']> = [
    ['null', null, 'row'],
    ['false', false, 'row'],
    ['an empty text', '', 'row'],
    ['a text that looks like JSON', '{"a": 1}', 'row'],
    ['numbers', [0, -1.5, 1e21, 5e-324, Number.MAX_VALUE, 9007199254740991], 'row'],
    ['Arabic, Chinese, emoji and quotes', { 'مرحبا': '你好 👩‍👩‍👧‍👦 " \\ \n\t' }, 'row'],
    ['names in another order than PostgreSQL keeps', { bb: 1, a: { z: 1, y: [] } }, 'row'],
    ['a null byte, which PostgreSQL refuses', { text: 'before\u0000after' }, 'object store'],
    ['a null byte in a name', { 'a\u0000b': 1 }, 'object store'],
    ['half of an emoji', '\ud83d', 'object store'],
    ['lists in lists, 499 deep', deep(499), 'row'],
    ['lists in lists, 5,000 deep', deep(5000), 'object store'],
    ['the largest text in a row', 'x'.repeat(INLINE_BYTES - 2), 'row'],
    ['one byte more', 'x'.repeat(INLINE_BYTES - 1), 'object store'],
    ['few characters of many bytes', '你'.repeat(INLINE_BYTES / 3), 'object store'],
    ['5 MB', { rows: Array.from({ length: 50_000 }, (_, i) => ({ i, text: 'y'.repeat(80) })) }, 'object store'],
  ]
  for (const [name, value, where] of cases) {
    test(`${name}: kept in the ${where}, and the same again`, async () => {
      const runId = await addTestRun(t.store, 'finance', { releaseId })
      const kept = await t.store.keep('finance', `runs/${runId}`, value)
      expect('inline' in kept ? 'row' : 'object store').toBe(where)
      await t.store.inArea('finance', async (tx) => {
        await startStep(tx, { runId, key: 'read', step: 'read', kind: 'agent', input: kept, at: at(1) })
        expect(await endStep(tx, { runId, key: 'read', state: 'done', output: kept, at: at(2) })).toBe(true)
      })
      const [step] = await t.store.inArea('finance', (tx) => listSteps(tx, runId))
      expect(await t.store.load('finance', step!.output!)).toEqual(value)
      expect(await t.store.load('finance', step!.input!)).toEqual(value)
    })
  }

  test('no output is not the output null', async () => {
    const runId = await addTestRun(t.store, 'finance', { releaseId })
    await t.store.inArea('finance', async (tx) => {
      await startStep(tx, { runId, key: 'a', step: 'a', kind: 'action', at: at(1) })
      await endStep(tx, { runId, key: 'a', state: 'done', at: at(1) })
      await startStep(tx, { runId, key: 'b', step: 'b', kind: 'action', at: at(2) })
      await endStep(tx, { runId, key: 'b', state: 'done', output: { inline: null }, at: at(2) })
      expect((await listSteps(tx, runId)).map((s) => s.output)).toEqual([undefined, { inline: null }])
    })
  })

  test('what JSON does not have is refused before anything is written', async () => {
    await expect(t.store.keep('finance', 'runs/x', undefined as unknown as Json)).rejects.toThrow('not JSON')
    await expect(t.store.keep('finance', 'runs/x', (() => 1) as unknown as Json)).rejects.toThrow('not JSON')
    await expect(t.store.keep('finance', 'runs/../../sales/runs/x', 'z'.repeat(INLINE_BYTES))).rejects.toThrow('not a key')
  })

  test('bytes that are gone or changed are not taken for the value', async () => {
    const runId = await addTestRun(t.store, 'finance', { releaseId })
    const kept = await t.store.keep('finance', `runs/${runId}`, 'x'.repeat(INLINE_BYTES))
    if ('inline' in kept) throw new Error('it is in the row')
    const key = `finance/runs/${runId}/${kept.digest}`
    await t.store.objects.put(key, new TextEncoder().encode(JSON.stringify('y'.repeat(INLINE_BYTES))))
    expect(await codeOf(t.store.load('finance', kept))).toBe('value_lost')
    expect(await t.store.objects.deleteUnder(`finance/runs/${runId}/`)).toBe(1)
    expect(await codeOf(t.store.load('finance', kept))).toBe('value_lost')
    // the value of another run cannot be written into this one, it would be deleted with the other
    await t.store.inArea('finance', async (tx) => {
      await expect(startStep(tx, { runId: 'another', key: 'a', step: 'a', kind: 'agent', input: kept, at: at(1) })).rejects.toThrow('belongs to')
    })
  })
})

describe('a case and its runs', () => {
  const event = (runId: string, seconds: number, until: number) => ({ package: 'refunds', workflow: 'refund', key: 'invoice 4711', caseId: Bun.randomUUIDv7(), runId, at: at(seconds), until: at(until) })

  test('100 copies of the same event at once take the case for one run', async () => {
    const answers = await Promise.all(
      Array.from({ length: 100 }, (_, i) =>
        t.store.inArea('finance', async (tx) => {
          const taken = await takeCase(tx, event(`hundred-${i}`, 0, 50))
          if (taken.isTaken) await addRun(tx, { id: `hundred-${i}`, caseId: taken.caseId, releaseId, package: 'refunds', workflow: 'refund', state: 'queued', startedBy: { kind: 'event', id: 'trigger-1' }, input: { inline: {} }, at: at(0) })
          return taken
        }),
      ),
    )
    expect(answers.filter((a) => a.isTaken)).toHaveLength(1)
    expect(new Set(answers.map((a) => a.runId)).size).toBe(1)
    expect(new Set(answers.map((a) => a.caseId)).size).toBe(1)

    // the key is held until its end, and at its end another run takes the same case
    const winner = answers[0]!
    expect(await t.store.inArea('finance', (tx) => takeCase(tx, event('later', 49, 99)))).toEqual({ caseId: winner.caseId, runId: winner.runId, isTaken: false })
    expect(await t.store.inArea('finance', (tx) => takeCase(tx, event('later', 50, 99)))).toEqual({ caseId: winner.caseId, runId: 'later', isTaken: true })
    expect((await t.store.inArea('finance', (tx) => getCase(tx, winner.caseId)))?.key).toBe('invoice 4711')
  })

  test('a run moves only from a state that the caller names, and its end happens once', async () => {
    const runId = await addTestRun(t.store, 'finance', { releaseId })
    const open = await t.store.inArea('finance', (tx) => countOpenRuns(tx, releaseId))
    const ends = await Promise.all(
      (['done', 'canceled', 'overdue'] as const).map((to, i) => t.store.inArea('finance', (tx) => moveRun(tx, runId, { from: ['running', 'waiting'], to, at: at(20 + i), output: { inline: to } }))),
    )
    expect(ends.filter(Boolean)).toHaveLength(1)
    const run = await t.store.inArea('finance', (tx) => getRun(tx, runId))
    expect(run?.output).toEqual({ inline: run!.state })
    expect(run?.endedAt).toBeInstanceOf(Date)
    expect(await t.store.inArea('finance', (tx) => countOpenRuns(tx, releaseId))).toBe(open - 1)
    // an end without its time, or a time without an end, is refused by the table
    const owner = new SQL(t.ownerUrl, { max: 1 })
    await expect(owner`update runs set ended_at = null where id = ${runId}`.then(() => 'done')).rejects.toThrow()
    await owner.close()
  })

  test('steps: a start and an end count once, what a call cost goes to the run and to the newest attempt of the step around it, and attempts stand beside each other', async () => {
    const runId = await addTestRun(t.store, 'finance', { releaseId })
    await t.store.inArea('finance', async (tx) => {
      expect(await startStep(tx, { runId, key: 'ask', step: 'ask', kind: 'agent', at: at(1) })).toBe(true)
      expect(await startStep(tx, { runId, key: 'ask', step: 'ask', kind: 'agent', at: at(9) })).toBe(false)
      await addCost(tx, { runId, step: 'ask', usd: '0.0015' })
      expect(await moveStep(tx, { runId, key: 'ask', to: 'waiting' })).toBe(true)
      expect(await endStep(tx, { runId, key: 'ask', state: 'failed', error: { code: 'too_many_calls', message: 'The agent called tools without an end.' }, at: at(2) })).toBe(true)
      expect(await endStep(tx, { runId, key: 'ask', state: 'done', at: at(3) })).toBe(false)
      expect(await moveStep(tx, { runId, key: 'ask', to: 'running' })).toBe(false)
      expect(await startStep(tx, { runId, key: 'ask', attempt: 2, step: 'ask', kind: 'agent', at: at(4) })).toBe(true)
      expect(await startStep(tx, { runId, key: 'ask/2', step: 'ask', kind: 'agent', at: at(4) })).toBe(true)
      // a helper of the agent, in its second try; then the agent of the second item; then names that only begin alike or are no step
      for (const [step, usd] of [['ask/attempt-2/clerk/1', '0.00025'], ['ask/2/clerk/1', '0.0000000004'], ['ask/2', '0.0000000001'], ['asked', '1'], ['', '1'], ['ask/2', '0']] as const) await addCost(tx, { runId, step, usd })
      expect(await endStep(tx, { runId, key: 'ask', attempt: 2, state: 'done', at: at(5) })).toBe(true)
      expect((await listSteps(tx, runId)).map((s) => [s.key, s.attempt, s.state, s.costUsd, s.error?.code])).toEqual([
        ['ask', 1, 'failed', '0.0015', 'too_many_calls'],
        ['ask', 2, 'done', '0.00025', undefined],
        ['ask/2', 1, 'running', '0.0000000005', undefined],
      ])
      // one attempt by its whole key, and no other
      expect(await getStep(tx, runId, { key: 'ask', attempt: 2 })).toEqual((await listSteps(tx, runId))[1]!)
      for (const none of [{ key: 'ask', attempt: 3 }, { key: 'ask/', attempt: 1 }, { key: 'other, "key"', attempt: 1 }]) expect(await getStep(tx, runId, none)).toBeNull()
      expect(await getStep(tx, 'another', { key: 'ask', attempt: 1 })).toBeNull()
      expect((await getRun(tx, runId))?.costUsd).toBe('2.0017500005')
    })
  })

  test('the list: newest first, page by page without a gap when runs have the same time, and filtered', async () => {
    const salesRelease = await addTestRelease(t.store, 'sales')
    const ids: string[] = []
    for (let i = 0; i < 25; i++) ids.push(await addTestRun(t.store, 'sales', { releaseId: salesRelease, id: `run-${String(i).padStart(2, '0')}`, at: at(Math.floor(i / 10)) }))
    await t.store.inArea('sales', (tx) => moveRun(tx, 'run-03', { from: ['running'], to: 'failed', at: at(30), error: { code: 'x', message: 'y' } }))
    const seen: string[] = []
    let before: { createdAt: Date; id: string } | undefined
    for (;;) {
      const page = await t.store.inArea('sales', (tx) => listRuns(tx, { limit: 7, before }))
      if (page.length === 0) break
      seen.push(...page.map((r) => r.id))
      before = page.at(-1)
    }
    expect(seen).toEqual(ids.toReversed())
    const only = async (filter: Parameters<typeof listRuns>[1]) => (await t.store.inArea('sales', (tx) => listRuns(tx, filter))).map((r) => r.id)
    expect(await only({ states: ['failed', 'overdue'] })).toEqual(['run-03'])
    expect(await only({ states: [] })).toEqual([])
    expect(await only({ workflow: 'refund', package: 'refunds', limit: 1 })).toEqual(['run-24'])
    expect(await only({ workflow: 'another' })).toEqual([])
    await expect(only({ limit: 0 })).rejects.toThrow('page')
  })
})

describe('when something is wrong with the database', () => {
  test('a transaction that fails leaves nothing behind', async () => {
    const runId = await addTestRun(t.store, 'finance', { releaseId })
    const work = t.store.inArea('finance', async (tx) => {
      await startStep(tx, { runId, key: 'a', step: 'a', kind: 'agent', at: at(1) })
      throw new Error('stopped on purpose')
    })
    await expect(work).rejects.toThrow('stopped on purpose')
    await work.catch(() => {})
    expect(await t.store.inArea('finance', (tx) => listSteps(tx, runId))).toEqual([])
  })

  test('a transaction that is over takes no more work', async () => {
    const late = await t.store.inArea('finance', async (tx) => tx)
    await expect(listRuns(late)).rejects.toThrow('over')
  })

  test('the disk is full while a step ends: a clear error, the step is still open, and its end works once there is room', async () => {
    const runId = await addTestRun(t.store, 'finance', { releaseId })
    await t.store.inArea('finance', (tx) => startStep(tx, { runId, key: 'pay', step: 'pay', kind: 'action', at: at(1) }))
    const end = () =>
      t.store.inArea('finance', async (tx) => {
        const isNew = await endStep(tx, { runId, key: 'pay', state: 'done', output: { inline: 'paid' }, at: at(2) })
        await addCost(tx, { runId, step: 'pay', usd: '0.00001' })
        return isNew
      })
    const owner = new SQL(t.ownerUrl, { max: 1 })
    // what PostgreSQL answers when it cannot make a file longer: the second statement of the end fails, after the first one was done
    await owner.unsafe(`create function disk_is_full() returns trigger language plpgsql as $$ begin raise exception 'could not extend file "base/16384/16385": No space left on device' using errcode = 'disk_full'; end $$`)
    await owner.unsafe(`create trigger disk_is_full before update on runs for each row execute function disk_is_full()`)
    try {
      const problem = (await end().catch((err: unknown) => err)) as StoreError
      expect(problem.code).toBe('full')
      expect(problem.message).toContain('Nothing was written')
      const [step] = await t.store.inArea('finance', (tx) => listSteps(tx, runId))
      expect([step!.state, step!.output, step!.costUsd]).toEqual(['running', undefined, '0'])
    } finally {
      await owner.unsafe('drop trigger disk_is_full on runs')
      await owner.close()
    }
    expect(await end()).toBe(true)
  })

  test('every connection is in use: a clear error after the time that was set, and work goes on afterwards', async () => {
    const small = await openStore({ url: t.ownerUrl, objects: t.store.objects, allowOwner: true, connections: 2, acquireTimeoutMs: 300 })
    try {
      const gate = Promise.withResolvers<void>()
      const holders = [1, 2].map(() => small.inArea('finance', () => gate.promise))
      const started = performance.now()
      const outcomes = await Promise.all([1, 2, 3].map(() => codeOf(small.inArea('finance', (tx) => listRuns(tx)))))
      expect(outcomes).toEqual(['busy', 'busy', 'busy'])
      expect(performance.now() - started).toBeLessThan(2000)
      // the health check has a connection of its own
      await small.ping()
      gate.resolve()
      await Promise.all(holders)
      expect(await codeOf(small.inArea('finance', (tx) => listRuns(tx)))).toBe('done')
    } finally {
      await small.close()
    }
    expect(await codeOf(small.inArea('finance', (tx) => listRuns(tx)))).toBe('closed')
    expect(await codeOf(small.ping())).toBe('closed')
  })

  test('work that asks for a second connection while it holds one is found by every test that runs it, and what is only begun there goes on', async () => {
    const own = await createTestStore()
    const other = (name: string) => own.store.inArea('finance', (tx) => countOpenRuns(tx, releaseId), name)
    const all = own.store.asAdministrator(async () => 'read', 'inner.admin')
    expect(await all).toBe('read')
    for (const [outer, inner] of [[(work: () => Promise<unknown>) => own.store.inArea('finance', work, 'outer'), () => other('inner')], [(work: () => Promise<unknown>) => own.store.asAdministrator(work, 'outer'), () => own.store.asAdministrator(async () => null, 'inner')]] as const) {
      await expect(outer(inner)).rejects.toThrow('"inner" asks for a connection to the database while "outer" holds one.')
      // also behind something else that was waited for
      await expect(outer(async () => (await Bun.sleep(1), inner()))).rejects.toThrow('while "outer" holds one')
    }
    // beside it and after it nobody waits for the other
    let later: Promise<number> | undefined
    await own.store.inArea('finance', async () => void (later = Bun.sleep(20).then(() => other('later'))), 'outer')
    for (const count of await Promise.all([later, other('a'), other('b')])) expect(count).toBeGreaterThanOrEqual(0)
    // once more at the end
    await expect(own.drop()).rejects.toThrow('"inner" asked for a connection to the database while "outer" held one.')
  })

  test('the end of a test says it too when the code took the failure for another one, and says nothing about work beside it or in another store', async () => {
    const own = await createTestStore()
    const count = (store: Store, name: string) => store.inArea('finance', (tx) => countOpenRuns(tx, releaseId), name)
    expect(await own.store.inArea('finance', () => count(own.store, 'inner').catch(() => 'the service does not answer'), 'outer')).toBe('the service does not answer')
    await expect(own.drop()).rejects.toThrow('"inner" asked for a connection to the database while "outer" held one.')
    const quiet = await createTestStore()
    await quiet.store.inArea('finance', () => count(t.store, 'other-store'), 'outer')
    await Promise.all([count(quiet.store, 'a'), count(quiet.store, 'b')])
    await quiet.drop()
  })

  test('the database goes away and comes back: an error, then work again without a restart', async () => {
    const { hostname, port } = new URL(t.ownerUrl)
    const proxy = startTcpProxy({ host: hostname, port: Number(port) })
    const url = new URL(t.ownerUrl)
    url.port = String(proxy.port)
    const store = await openStore({ url: url.toString(), objects: t.store.objects, allowOwner: true, connections: 2, acquireTimeoutMs: 300 })
    try {
      expect(await codeOf(store.inArea('finance', (tx) => listRuns(tx)))).toBe('done')
      proxy.down()
      expect(await codeOf(store.inArea('finance', (tx) => listRuns(tx)))).toBe('unreachable')
      expect(await codeOf(store.ping())).toBe('unreachable')
      proxy.up()
      let last = ''
      for (let i = 0; i < 20 && last !== 'done'; i++) last = await codeOf(store.inArea('finance', (tx) => listRuns(tx)))
      expect(last).toBe('done')
    } finally {
      await store.close()
      proxy.stop()
    }
  })
})
