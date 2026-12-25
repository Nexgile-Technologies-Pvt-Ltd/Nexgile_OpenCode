/** Runs that only wait leave the memory, and any worker goes on with them (#1479). */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { Pool } from 'pg'
import { systemClock } from '../../clock/index.ts'
import type { Clock, DurableContext, Json, StepOptions } from '../../contracts/index.ts'
import type { EngineNotice, PostgresEngine } from '../index.ts'
import { patience } from '../outage.ts'
import { EngineTables } from '../tables.ts'
import { createWorld, until, type World } from './world.ts'

const ONCE: StepOptions = { timeoutMs: 60_000, attempts: 1, backoffMs: 10, retryOn: 'never' }
const AFTER_MS = 200
let world: World
let engine: PostgresEngine
let tables: EngineTables
let pool: Pool
let ahead = 0
const clock: Clock = { ...systemClock, now: () => new Date(Date.now() + ahead) }
const notices: EngineNotice[] = []
/** The part of each run that would keep everything else in the memory. */
const contexts: Array<WeakRef<DurableContext>> = []
const did: string[] = []
let gate = Promise.withResolvers<string>()

beforeAll(async () => {
  world = await createWorld()
  pool = new Pool({ connectionString: world.url, max: 2 })
  tables = new EngineTables(pool, patience(() => {}, new AbortController().signal))
  engine = world.engine({ workerId: 'first', clock, putAsideAfterMs: AFTER_MS, onNotice: (notice) => notices.push(notice) })
  engine.register('waits@1', async (ctx, input) => {
    contexts.push(new WeakRef(ctx))
    const { hours } = (input ?? {}) as { hours?: number }
    await ctx.step('before', async () => (did.push(`${ctx.runId} before`), null), ONCE)
    const said = await ctx.waitFor<Json>('go', hours === undefined ? {} : { until: new Date(ctx.now().getTime() + hours * 3_600_000) })
    return ctx.step('after', async () => (did.push(`${ctx.runId} after`), said.kind === 'signal' ? said.value : said.kind), ONCE)
  })
  engine.register('sleeps@1', async (ctx) => {
    await ctx.sleepUntil(new Date(ctx.now().getTime() + 3_600_000))
    return 'awake'
  })
  engine.register('beside@1', async (ctx) => {
    const [said, booked] = await ctx.all<Json>(
      [
        async () => ((await ctx.waitFor<string>('go', {})) as { value: string }).value,
        async () => {
          const book = await ctx.step('book', () => gate.promise, ONCE)
          await ctx.waitFor('paid', {})
          return book
        },
      ],
      { atOnce: 2 },
    )
    return [said!, booked!]
  })
  engine.register('twice@1', async (ctx) => {
    const both: Json[] = []
    for (const _ of [1, 2]) both.push(((await ctx.waitFor<Json>('go', {})) as { value: Json }).value)
    return both
  })
  engine.register('both@1', (ctx) => ctx.all<Json>(['a', 'b'].map((as) => async () => ((await ctx.waitFor<Json>('go', { as })) as { value: Json }).value), { atOnce: 2 }))
  engine.register('fails@1', async (ctx) => {
    await ctx.waitFor('go', {})
    return ctx.step('breaks', async () => (did.push('breaks'), did.filter((one) => one === 'breaks').length === 1 ? Promise.reject(new Error('no')) : 'whole'), ONCE)
  })
  await engine.open()
}, 60_000)
afterEach(() => {
  ahead = 0
  did.length = 0
  contexts.length = 0
  notices.length = 0
})
afterAll(async () => {
  gate.resolve('over')
  await engine?.close()
  await pool?.end()
  await world?.drop()
}, 60_000)

const over = (runId: string, withinMs = 10_000) => until(() => engine.result(runId), { withinMs, what: () => engine.openRuns() })
const holder = async (runId: string): Promise<string> => ((await world.sql`select executor_id from agent_engine_dbos.workflow_status where workflow_uuid = ${runId}`) as Array<{ executor_id: string }>)[0]!.executor_id
const isAside = async (runId: string): Promise<boolean> => (await holder(runId)) === 'put-aside'
const aside = async (runId: string, program = 'waits@1', input: Json = null): Promise<void> => {
  await engine.start({ runId, program, input })
  await until(() => isAside(runId), { what: () => engine.openRuns() })
}
/** How long it took, in ms. */
const timed = async (work: () => Promise<unknown>): Promise<number> => {
  const began = performance.now()
  await work()
  return performance.now() - began
}

test('nothing of it stays in the memory', async () => {
  const runs = Array.from({ length: 50 }, (_, i) => `gone-${i}`)
  for (const runId of runs) await engine.start({ runId, program: 'waits@1', input: null })
  await until(async () => (await Promise.all(runs.map(isAside))).every(Boolean))
  expect(contexts).toHaveLength(50)
  // The last ones can stand on the stack of a machine that collects carefully
  await until(() => {
    Bun.gc(true)
    return contexts.filter((context) => context.deref() !== undefined).length <= 2
  }, { what: () => contexts.filter((context) => context.deref() !== undefined).length })
  const { DBOSExecutor } = await import('@dbos-inc/dbos-sdk/internal/dbos-executor')
  expect(runs.filter((runId) => DBOSExecutor.globalInstance!.systemDatabase.checkForRunningWorkflow(runId))).toEqual([])
  for (const runId of runs) await engine.cancel(runId, 'end of the test')
}, 30_000)

test('its signal ends the wait within two seconds, and nothing is done twice', async () => {
  await aside('signal')
  expect(await timed(async () => {
    expect(await engine.signal({ runId: 'signal', name: 'go', signalId: 's', value: { answer: 42 } })).toBe('taken')
    expect(await over('signal')).toEqual({ status: 'done', output: { answer: 42 } })
  })).toBeLessThan(2000)
  expect(did).toEqual(['signal before', 'signal after'])
  expect(await engine.signal({ runId: 'signal', name: 'go', signalId: 's', value: null })).toBe('repeated')
})

test('a signal that nobody could tell a program is found', async () => {
  await aside('untold')
  await world.sql`insert into agent_engine.signals (run_id, signal_id, name, value) values ('untold', 's', 'other', '{"v":1}'), ('untold', 't', 'go', '{"v":"found"}')`
  expect(await over('untold', 2000)).toEqual({ status: 'done', output: 'found' })
})

test('a signal with another name changes nothing', async () => {
  await aside('other')
  await engine.signal({ runId: 'other', name: 'come', signalId: 's', value: null })
  await Bun.sleep(500)
  expect(await isAside('other')).toBe(true)
  expect(await engine.status('other')).toBe('waiting')
  await engine.cancel('other', 'end of the test')
})

test('its deadline ends the wait, and so does the end of a sleep', async () => {
  await aside('deadline', 'waits@1', { hours: 1 })
  await aside('sleep', 'sleeps@1')
  ahead = 3_590_000
  await Bun.sleep(300)
  expect([await engine.status('deadline'), await engine.status('sleep')]).toEqual(['waiting', 'waiting'])
  ahead = 3_700_000
  expect(await timed(() => over('deadline'))).toBeLessThan(2000)
  expect(await engine.result('deadline')).toEqual({ status: 'done', output: 'deadline' })
  expect(await over('sleep')).toEqual({ status: 'done', output: 'awake' })
})

test('a deadline that is near keeps the run in the memory', async () => {
  ahead = 3_600_000
  await engine.start({ runId: 'near', program: 'waits@1', input: { hours: AFTER_MS / 2 / 3_600_000 } })
  expect(await over('near')).toMatchObject({ output: 'deadline' })
  expect(did).toEqual(['near before', 'near after'])
})

test('a run that works beside its wait stays, and leaves once both branches wait', async () => {
  gate = Promise.withResolvers()
  await engine.start({ runId: 'beside', program: 'beside@1', input: null })
  await until(async () => (await engine.status('beside')) !== null && (await engine.openRuns()).some(({ runId, steps, waits }) => runId === 'beside' && steps.length === 1 && waits.length === 1))
  await Bun.sleep(4 * AFTER_MS)
  expect(await holder('beside')).toBe('first')
  gate.resolve('booked')
  await until(() => isAside('beside'))
  // One of the two goes on, and the run leaves again
  await engine.signal({ runId: 'beside', name: 'paid', signalId: 'p', value: null })
  await until(async () => !(await isAside('beside')))
  await until(() => isAside('beside'))
  await engine.signal({ runId: 'beside', name: 'go', signalId: 'g', value: 'gone' })
  expect(await over('beside')).toEqual({ status: 'done', output: ['gone', 'booked'] })
})

test('two waits of one name take their signals one after the other', async () => {
  await aside('twice', 'twice@1')
  await engine.signal({ runId: 'twice', name: 'go', signalId: '1', value: 1 })
  await until(async () => !(await isAside('twice')))
  await until(() => isAside('twice'))
  await engine.signal({ runId: 'twice', name: 'go', signalId: '2', value: 2 })
  expect(await over('twice')).toEqual({ status: 'done', output: [1, 2] })
})

test('a signal that two wait for together brings the run back, and both have it', async () => {
  await aside('both-1', 'both@1')
  await engine.signal({ runId: 'both-1', name: 'go', signalId: 's1', value: 'yes' })
  expect(await over('both-1')).toEqual({ status: 'done', output: ['yes', 'yes'] })
})

test('signals that come while runs are put aside are not lost', async () => {
  const runs = Array.from({ length: 200 }, (_, i) => `race-${i}`)
  await Promise.all(runs.map(async (runId) => {
    await engine.start({ runId, program: 'waits@1', input: null })
    await until(async () => (await engine.status(runId)) === 'waiting')
    // Around the moment at which the run leaves
    await Bun.sleep(AFTER_MS - 60 + Math.random() * 160)
    await engine.signal({ runId, name: 'go', signalId: 's', value: runId })
  }))
  for (const runId of runs) expect(await over(runId, 20_000)).toEqual({ status: 'done', output: runId })
  expect(did.length).toBe(400)
  expect(new Set(did).size).toBe(400)
}, 60_000)

describe('a person', () => {
  test('sees a run that waits, and no trouble', async () => {
    await aside('seen', 'waits@1', { hours: 5 })
    expect((await engine.openRuns()).find(({ runId }) => runId === 'seen')).toMatchObject({ program: 'waits@1', workerId: null, trouble: null, steps: [], waits: [{ signal: 'go', until: expect.any(Date) }] })
    expect((await engine.openRuns({ onlyTrouble: true })).map(({ runId }) => runId)).not.toContain('seen')
    expect(await engine.activity('seen')).toMatchObject({ steps: [], waits: [{ signal: 'go' }] })
    expect(await engine.activity('seen')).toEqual(await engine.activity('seen'))
    // The clock was set: from here on it is on its way
    ahead = 6 * 3_600_000
    expect(await engine.activity('seen')).toBeNull()
    engine.clockWasSet()
    expect(await over('seen')).toMatchObject({ output: 'deadline' })
  })

  test('cancels it: it does nothing more, and its id is free again', async () => {
    await aside('canceled')
    await engine.cancel('canceled', 'not needed')
    expect(await engine.result('canceled')).toEqual({ status: 'canceled', reason: 'not needed' })
    expect(await engine.signal({ runId: 'canceled', name: 'go', signalId: 's', value: null })).toBe('run_over')
    await Bun.sleep(300)
    expect(did).toEqual(['canceled before'])
    expect(await engine.forget('canceled')).toBe(true)
    await engine.start({ runId: 'canceled', program: 'waits@1', input: null })
    await engine.signal({ runId: 'canceled', name: 'go', signalId: 's', value: 'again' })
    expect(await over('canceled')).toEqual({ status: 'done', output: 'again' })
  })

  test('cancels it while the clock says that its time is over: it does not come back', async () => {
    await aside('late', 'waits@1', { hours: 1 })
    await engine.cancel('late', 'not needed')
    ahead = 2 * 3_600_000
    await until(async () => (await world.sql`select 1 from agent_engine.waits where run_id = 'late' and aside`).length === 0)
    expect(await engine.status('late')).toBe('canceled')
    expect(did).toEqual(['late before'])
  })

  test('lets a step run again that failed after the wait', async () => {
    await aside('fails', 'fails@1')
    await engine.signal({ runId: 'fails', name: 'go', signalId: 's', value: null })
    expect(await over('fails')).toMatchObject({ status: 'failed', step: 'breaks' })
    expect(await engine.retryStep({ runId: 'fails', step: 'breaks', by: 'person:ann', reason: 'repaired' })).toBe('started')
    expect(await over('fails')).toEqual({ status: 'done', output: 'whole' })
  })
})

describe('the two statements', () => {
  test('a worker puts aside only what it holds and what waits', async () => {
    await engine.start({ runId: 'mine', program: 'waits@1', input: { hours: AFTER_MS / 2 / 3_600_000 } })
    await until(async () => (await engine.status('mine')) === 'waiting')
    expect(await tables.putAside('another', ['mine', 'nobody'])).toEqual([])
    await over('mine')
    expect(await tables.putAside('first', ['mine'])).toEqual([])
  })

  test('the answer to a second call is the same, and of many workers one gets the run', async () => {
    await aside('one')
    expect(await tables.putAside('first', ['one'])).toEqual(['one'])
    const claims = await Promise.all(Array.from({ length: 2 }, (_, i) => tables.claimAside(`gone-${i}`, { runId: 'one' })))
    expect(claims.toSorted()).toEqual([0, 1])
    expect(await tables.claimAside('gone-3', { runId: 'one' })).toBe(0)
    // Whoever got it stopped before the run had its place among the work. The others see a holder that does not live
    await engine.signal({ runId: 'one', name: 'go', signalId: 's', value: 'taken over' })
    expect(await over('one')).toEqual({ status: 'done', output: 'taken over' })
    expect(notices.filter(({ kind }) => kind === 'worker_gone')).toEqual([{ kind: 'worker_gone', workerId: expect.stringMatching(/^gone-[01]$/), runs: 1 }])
  })

  test('a worker that does not hold the run any more takes no signal of it', async () => {
    await aside('elsewhere')
    const [wait] = (await world.sql`select wait_key from agent_engine.waits where run_id = 'elsewhere'`) as Array<{ wait_key: string }>
    await world.sql`insert into agent_engine.signals (run_id, signal_id, name, value) values ('elsewhere', 's', 'go', '{"v":7}')`
    expect(await tables.decideWait('elsewhere', wait!.wait_key, { overdue: true, hadBy: null, workerId: 'an-old-one' })).toEqual({ kind: 'elsewhere' })
    expect(await over('elsewhere')).toEqual({ status: 'done', output: 7 })
  })
})

test('the engine closes and opens: what was put aside is not taken into the memory', async () => {
  await aside('stays')
  await engine.close()
  const second = world.engine({ workerId: 'second', putAsideAfterMs: AFTER_MS, onNotice: (notice) => notices.push(notice) })
  const began: string[] = []
  second.register('waits@1', async (ctx) => {
    began.push(ctx.runId)
    return ((await ctx.waitFor<Json>('go', {})) as { value: Json }).value
  })
  await second.open()
  try {
    await Bun.sleep(1000)
    expect(began).toEqual([])
    await second.signal({ runId: 'stays', name: 'go', signalId: 's', value: 'here' })
    expect(await until(() => second.result('stays'))).toEqual({ status: 'done', output: 'here' })
    expect(notices).toEqual([])
  } finally {
    await second.close()
  }
}, 30_000)

test('the database comes back from a backup: what was put aside then waits on, also when it had gone on since, and what was at work in a program that is gone is taken over', async () => {
  await engine.close()
  const atWork = Promise.withResolvers<string>()
  const third = world.engine({ workerId: 'third', putAsideAfterMs: AFTER_MS })
  const fourth = world.engine({ workerId: 'fourth', putAsideAfterMs: AFTER_MS })
  for (const each of [third, fourth]) {
    each.register('waits@1', async (ctx) => {
      const said = await ctx.waitFor<Json>('go', {})
      return ctx.step('after', async () => (said.kind === 'signal' ? said.value : said.kind), ONCE)
    })
    each.register('works@1', (ctx) => ctx.step('work', async () => (each === third ? atWork.promise : 'taken over'), ONCE))
  }
  await third.open()
  await third.start({ runId: 'before the backup', program: 'waits@1', input: null })
  await until(() => isAside('before the backup'))
  await third.start({ runId: 'at work', program: 'works@1', input: null })
  await until(async () => (await third.activity('at work'))?.steps.length)
  const restore = await backup()
  atWork.resolve('ended before the restore')
  expect(await until(() => third.result('at work'))).toEqual({ status: 'done', output: 'ended before the restore' })
  await third.signal({ runId: 'before the backup', name: 'go', signalId: 's', value: 'the first time' })
  expect(await until(() => third.result('before the backup'))).toEqual({ status: 'done', output: 'the first time' })
  await third.close()
  await restore()
  await fourth.open()
  try {
    expect(await fourth.status('before the backup')).toBe('waiting')
    expect(await isAside('before the backup')).toBe(true)
    await fourth.signal({ runId: 'before the backup', name: 'go', signalId: 's', value: 'after the backup' })
    expect(await until(() => fourth.result('before the backup'))).toEqual({ status: 'done', output: 'after the backup' })
    expect(await until(() => fourth.result('at work'))).toEqual({ status: 'done', output: 'taken over' })
  } finally {
    await fourth.close()
  }
}, 30_000)

/** Every table of the engine and of the library as it is now, in one moment, to put it back later. */
async function backup(): Promise<() => Promise<void>> {
  const names = ((await world.sql`select format('%I.%I', schemaname, tablename) as name from pg_tables where schemaname like 'agent_engine%' order by 1`) as Array<{ name: string }>).map(({ name }) => name)
  await world.sql.begin('isolation level repeatable read', async (tx) => {
    await tx`create schema kept`
    for (const [index, name] of names.entries()) await tx.unsafe(`create table kept.t${index} as table ${name}`)
  })
  return () =>
    world.sql.begin(async (tx) => {
      await tx`set local session_replication_role = replica`
      await tx.unsafe(`truncate ${names.join(', ')} cascade`)
      for (const [index, name] of names.entries()) await tx.unsafe(`insert into ${name} overriding system value table kept.t${index}`)
    })
}
