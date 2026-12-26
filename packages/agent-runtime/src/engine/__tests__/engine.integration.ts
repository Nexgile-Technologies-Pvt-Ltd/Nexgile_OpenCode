/** What the engine does beside the sentences of `engineTests`: what is dropped, what an operator sees, and what another process does to a run. */
import { SQL } from 'bun'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { type Json, NothingHappened, NotNow, type StepOptions } from '../../contracts/index.ts'
import { KeyNotHere } from '../../record/index.ts'
import { FolderObjects, PROGRAM_ROLE, StoreError } from '../../store/index.ts'
import { createTestStore } from '../../store/testing/index.ts'
import { migrateEngine, stepAtWork, type EngineNotice, type OpenRun, type PostgresEngine } from '../index.ts'
import { createWorld, until, type World } from './world.ts'

const ONCE: StepOptions = { timeoutMs: 5000, attempts: 1, backoffMs: 10, retryOn: 'never' }
let world: World
let engine: PostgresEngine
const notices: EngineNotice[] = []
let gate = Promise.withResolvers<void>()
let broken = true
/** How the next attempts of `needs@1` end. After them it works. */
let ends: Error[] = []
const done: string[] = []
const did = <T extends Json>(name: string, value: T) => async () => {
  done.push(name)
  return value
}

beforeAll(async () => {
  world = await createWorld()
  engine = world.engine({ workerId: 'first', inlineBytes: 200, onNotice: (n) => notices.push(n) })
  engine.register('waits@1', async (ctx) => (await ctx.waitFor<Json>('go', {})) as Json)
  engine.register('works@1', async (ctx) =>
    ctx.step(
      'long',
      async (_, signal) => {
        const aborted = new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }))
        await Promise.race([gate.promise, aborted])
        done.push(signal.aborted ? `${ctx.runId} aborted` : `${ctx.runId} finished`)
        return 'late'
      },
      { ...ONCE, timeoutMs: 60_000 },
    ),
  )
  engine.register('deaf@1', async (ctx) =>
    ctx
      .step('deaf', async () => {
        await gate.promise
        return 'too late'
      }, { ...ONCE, timeoutMs: 30 })
      .catch(async (err: Error) => ctx.step('after', did('after', err.message), ONCE)),
  )
  engine.register('echo@1', async (ctx, input) => {
    const said = await ctx.waitFor<Json>('say', {})
    return { input, said: said.kind === 'signal' ? said.value : null, step: await ctx.step('big', async () => 'x'.repeat(5000), ONCE) }
  })
  engine.register('books@1', async (ctx) => {
    const parts = await ctx
      .all(
        [
          () => ctx.step('side', did('side', 1), ONCE),
          async () => {
            await ctx.step('look', did('look', 1), ONCE)
            return ctx.step('book', async () => {
              done.push('book')
              if (broken) throw new Error('the system is down')
              return 5
            }, { ...ONCE, attempts: 2, retryOn: 'any_error' })
          },
        ],
        { atOnce: 2 },
      )
      .catch(async (err: Error) => {
        await ctx.step('apologize', did('apologize', 1), ONCE)
        await ctx.waitFor('advice', {})
        throw err
      })
    const advice = await ctx.waitFor<string>('advice', {})
    await ctx.step(`tell ${ctx.retries}`, did('tell', 1), ONCE)
    return [...parts, advice.kind === 'signal' ? advice.value : null]
  })
  engine.register('looks@1', async (ctx) => {
    const look = (key: string) => () => ctx.step(key, async () => (await Bun.sleep(1), stepAtWork()) as Json, ONCE)
    return [...(await ctx.all([look('left'), look('right/1')], { atOnce: 2 })), stepAtWork()]
  })
  engine.register('throws@1', async () => {
    throw new Error('a mistake in the program')
  })
  engine.register('tries@1', async (ctx) =>
    ctx.step('try', async () => {
      done.push(`${ctx.runId} tries`)
      throw new Error('not yet')
    }, { ...ONCE, attempts: 3, backoffMs: 400, retryOn: 'any_error' }),
  )
  engine.register('needs@1', async (ctx, retryOn) =>
    ctx.step('need', async () => {
      const end = ends.shift()
      if (end) throw end
      return 'there'
    }, { ...ONCE, attempts: 2, retryOn: retryOn as StepOptions['retryOn'] }),
  )
  engine.register('odd@1', async () => new Date(0) as unknown as Json)
  await engine.open()
})
afterAll(async () => {
  gate.resolve()
  await engine?.close()
  await world?.drop()
})

const over = (runId: string) => until(() => engine.result(runId), { what: () => engine.openRuns() })

test('code below a step can ask which step of which run it works for, also with two at once, and nobody else can', async () => {
  await Promise.all(['looks-1', 'looks-2'].map((runId) => engine.start({ runId, program: 'looks@1', input: null })))
  for (const runId of ['looks-1', 'looks-2']) expect(await over(runId)).toEqual({ status: 'done', output: [{ runId, key: 'left' }, { runId, key: 'right/1' }, null] })
  expect(stepAtWork()).toBeNull()
})

describe('a step that takes too long', () => {
  test('fails at its time although it does not listen, and its late result is dropped and noted', async () => {
    gate = Promise.withResolvers()
    await engine.start({ runId: 'deaf', program: 'deaf@1', input: null })
    expect(await over('deaf')).toEqual({ status: 'done', output: 'Step "deaf" failed: It took longer than 30 ms' })
    expect(notices.filter((n) => n.kind === 'late_result')).toEqual([])
    gate.resolve()
    const late = await until(() => notices.find((n) => n.kind === 'late_result'))
    expect(late).toMatchObject({ runId: 'deaf', step: 'deaf', attempt: 1, ended: 'with_a_result' })
    expect(await until(async () => (await world.sql`select late_result_at from agent_engine.steps where run_id = 'deaf' and step_key = 'deaf' and late_result_at is not null`).length)).toBe(1)
    expect(await over('deaf')).toEqual({ status: 'done', output: 'Step "deaf" failed: It took longer than 30 ms' })
  })
})

describe('a cancel', () => {
  test('ends a run that waits, and one with a step at work, both at once', async () => {
    gate = Promise.withResolvers()
    await engine.start({ runId: 'c-waits', program: 'waits@1', input: null })
    await engine.start({ runId: 'c-works', program: 'works@1', input: null })
    await until(async () => (await engine.status('c-waits')) === 'waiting' && (await engine.openRuns()).some((r) => r.runId === 'c-works' && r.steps.length === 1))
    const began = performance.now()
    await Promise.all([engine.cancel('c-waits', 'not needed'), engine.cancel('c-works', 'wrong amount')])
    expect(await engine.status('c-waits')).toBe('canceled')
    expect(await engine.result('c-works')).toEqual({ status: 'canceled', reason: 'wrong amount' })
    await until(() => done.includes('c-works aborted'))
    expect(performance.now() - began).toBeLessThan(1000)
  })

  test('of another process reaches a step that is at work within 5 seconds', async () => {
    gate = Promise.withResolvers()
    await engine.start({ runId: 'c-other', program: 'works@1', input: null })
    await until(async () => (await engine.openRuns()).some((r) => r.runId === 'c-other' && r.steps.length === 1))
    // What the library does in the other process
    await world.sql`insert into agent_engine.cancels (run_id, reason) values ('c-other', 'by another one')`
    await world.sql`update agent_engine_dbos.workflow_status set status = 'CANCELLED', owner_xid = null where workflow_uuid = 'c-other'`
    const began = performance.now()
    await until(() => done.includes('c-other aborted'))
    expect(performance.now() - began).toBeLessThan(5000)
    expect(await engine.result('c-other')).toEqual({ status: 'canceled', reason: 'by another one' })
  })
})

describe('a run that another worker took while this one stood still', () => {
  const tries = (runId: string) => done.filter((what) => what === `${runId} tries`).length
  const holder = (runId: string, executor: string) => world.sql`update agent_engine_dbos.workflow_status set executor_id = ${executor}, owner_xid = null where workflow_uuid = ${runId}`
  /** Nobody takes a run from this holder. From one that is gone, the engine takes it back. */
  const [SOMEBODY, GONE] = ['put-aside', 'gone']
  afterAll(async () => void (await Promise.all(['t-taken', 't-late'].map((runId) => engine.forget(runId)))))

  test('it begins no other attempt there, and when it gets the run back it goes on where the run is', async () => {
    await engine.start({ runId: 't-taken', program: 'tries@1', input: null })
    await until(() => tries('t-taken') === 1)
    await holder('t-taken', SOMEBODY)
    await Bun.sleep(900)
    expect(tries('t-taken')).toBe(1)
    expect([...(await world.sql`select attempt, failures from agent_engine.steps where run_id = 't-taken'`)]).toEqual([{ attempt: 1, failures: 1 }])
    expect(await engine.status('t-taken')).toBe('running')
    await holder('t-taken', GONE)
    expect(await over('t-taken')).toEqual({ status: 'failed', step: 'try', message: 'Step "try" failed: not yet' })
    expect(tries('t-taken')).toBe(3)
  }, 20_000)

  test('also when it stood still after it had asked whether it holds the run', async () => {
    await engine.start({ runId: 't-late', program: 'tries@1', input: null })
    await until(() => tries('t-late') === 1)
    await until(async () => (await world.sql`select 1 from agent_engine.steps where run_id = 't-late' and failures = 1`).length)
    await world.sql.begin(async (tx) => {
      // The question waits for this lock, with an answer from before the run changed its holder
      await tx`select 1 from agent_engine.steps where run_id = 't-late' for update`
      await until(async () => (await world.sql`select 1 from pg_stat_activity where wait_event_type = 'Lock' and query like 'insert into agent_engine.steps%'`).length)
      await holder('t-late', SOMEBODY)
      // shorter than `deadAfterMs`: the last beat of a worker that stops is older than its stop
      await Bun.sleep(160)
    })
    await Bun.sleep(300)
    expect(tries('t-late')).toBe(1)
    await holder('t-late', GONE)
    expect(await over('t-late')).toMatchObject({ status: 'failed', step: 'try' })
    expect(tries('t-late')).toBe(3)
  }, 20_000)
})

describe('what a step needs is away', () => {
  const rowOf = async (runId: string) => ({ ...(await world.sql`select attempt, failures, away from agent_engine.steps where run_id = ${runId}`)[0] }) as { attempt: number; failures: number; away: number }
  const begin = async (runId: string, retryOn: StepOptions['retryOn'], plan: Error[]) => {
    ends = plan
    await engine.start({ runId, program: 'needs@1', input: retryOn })
  }
  afterAll(async () => void (await Promise.all(['n-1', 'n-2', 'n-3', 'n-4', 'n-5', 'n-6'].map((runId) => engine.forget(runId)))))
  const gone = () => new StoreError('unreachable', 'The object store cannot be reached.')

  test('an operator sees what it waits for. It counts neither as a failure nor as a stop of the process, also for the next worker', async () => {
    await begin('n-1', 'before_effect', [new NotNow('the store is away'), new NothingHappened('refused')])
    await until(async () => (await rowOf('n-1')).away === 1)
    expect((await engine.openRuns({ onlyTrouble: true })).find(({ runId }) => runId === 'n-1')).toMatchObject({ trouble: 'step_fails', steps: [{ step: 'need', attempt: 1, failures: 1, error: 'the store is away' }] })
    // as after a night without the store, and more often than a process may stop in the middle of a step. Then another worker has to go on
    await world.sql`update agent_engine.steps set attempt = 900, away = 900 where run_id = 'n-1'`
    await world.sql`update agent_engine_dbos.workflow_status set executor_id = 'gone', owner_xid = null where workflow_uuid = 'n-1'`
    expect(await over('n-1')).toEqual({ status: 'done', output: 'there' })
    expect(await rowOf('n-1')).toEqual({ attempt: 902, failures: 1, away: 900 })
  }, 20_000)

  test('an error of our own store is enough when the step may always be tried again. Else it proves nothing', async () => {
    await begin('n-2', 'any_error', [gone(), gone(), new Error('cut off')])
    expect(await over('n-2')).toEqual({ status: 'done', output: 'there' })
    expect(await rowOf('n-2')).toEqual({ attempt: 4, failures: 1, away: 2 })
    await begin('n-3', 'before_effect', [gone()])
    expect(await over('n-3')).toMatchObject({ status: 'failed', message: expect.stringContaining('cannot be reached') })
  })

  test('a key that this program lacks counts as away, because another one has it. One that nobody has any more is a failure', async () => {
    const keys = { current: 'k2', keys: new Map([['k2', new Uint8Array(32)]]) }
    const [away, lost] = [() => new KeyNotHere(keys, 'k1', 'x'), () => new KeyNotHere({ ...keys, lost: ['k1'] }, 'k1', 'x')]
    await begin('n-5', 'any_error', [away(), away(), away()])
    expect(await over('n-5')).toEqual({ status: 'done', output: 'there' })
    expect(await rowOf('n-5')).toEqual({ attempt: 4, failures: 0, away: 3 })
    await begin('n-6', 'any_error', [lost(), lost()])
    expect(await over('n-6')).toMatchObject({ status: 'failed', message: expect.stringContaining('"k1"') })
  })

  test('one statement that takes too long is a failure: it can be too large for ever', async () => {
    const slow = () => new StoreError('too_slow', 'The statement was canceled.')
    await begin('n-4', 'any_error', [slow(), slow()])
    expect(await over('n-4')).toMatchObject({ status: 'failed', step: 'need' })
    expect(await rowOf('n-4')).toEqual({ attempt: 2, failures: 2, away: 0 })
  })
})

describe('values', () => {
  test('that are large lie in the object store, and the tables of the engine hold where', async () => {
    const large = 'ä'.repeat(4000)
    await engine.start({ runId: 'v1', program: 'echo@1', input: { large } })
    await engine.signal({ runId: 'v1', name: 'say', signalId: 's', value: ['\u0000', '\ud800', large] })
    expect(await over('v1')).toEqual({ status: 'done', output: { input: { large }, said: ['\u0000', '\ud800', large], step: 'x'.repeat(5000) } })
    const [size] = await world.sql`select
      (select max(length(output)) from agent_engine_dbos.operation_outputs where workflow_uuid = 'v1') as steps,
      (select max(length(value)) from agent_engine.signals where run_id = 'v1') as signals`
    expect(Number(size.steps)).toBeLessThan(400)
    expect(Number(size.signals)).toBeLessThan(400)
  })

  test('of a run that is over can be deleted, those of an open run cannot', async () => {
    await engine.start({ runId: 'v2', program: 'waits@1', input: 'x'.repeat(1000) })
    expect(await engine.forget('v2')).toBe(false)
    expect(await engine.forget('v1')).toBe(true)
    expect(await engine.status('v1')).toBeNull()
    for (const table of ['agent_engine.steps', 'agent_engine.waits', 'agent_engine.signals']) expect(await world.sql.unsafe(`select 1 from ${table} where run_id = 'v1'`)).toHaveLength(0)
    expect([...new Bun.Glob('_engine/*/*').scanSync(world.folder)].some((f) => f.includes('v1'))).toBe(false)
    expect([...new Bun.Glob('_engine/*/*').scanSync(world.folder)].some((f) => f.includes('v2'))).toBe(true)
    await engine.cancel('v2', 'end of the test')
  })
})

describe('what an operator sees and does', () => {
  test('a step that failed runs again with a name and a reason, and nothing else twice', async () => {
    done.length = 0
    await engine.start({ runId: 'b1', program: 'books@1', input: null })
    await engine.signal({ runId: 'b1', name: 'advice', signalId: 'a1', value: 'give up' })
    expect(await over('b1')).toEqual({ status: 'failed', step: 'book', message: 'Step "book" failed: the system is down' })
    expect(await engine.failedRuns()).toMatchObject([{ runId: 'b1', program: 'books@1', step: 'book', message: 'Step "book" failed: the system is down' }])
    expect([...done].sort()).toEqual(['apologize', 'book', 'book', 'look', 'side'])

    broken = false
    expect(await engine.retryStep({ runId: 'b1', step: 'look', by: 'Ada', reason: 'x' })).toBe('not_failed')
    const twice = await Promise.all([1, 2].map(() => engine.retryStep({ runId: 'b1', step: 'book', by: 'Ada', reason: 'The system is up again' })))
    expect(twice.toSorted()).toEqual(['not_failed', 'started'])
    // What was said when it had failed is no answer to the question that comes now
    await until(async () => (await engine.status('b1')) === 'waiting')
    await engine.signal({ runId: 'b1', name: 'advice', signalId: 'a2', value: 'go on' })
    expect(await over('b1')).toEqual({ status: 'done', output: [1, 5, 'go on'] })
    expect(await world.sql`select step_key, attempt, failures, done from agent_engine.steps where run_id = 'b1' and step_key in ('book', 'tell 1')`).toHaveLength(2)
    expect([...done].sort()).toEqual(['apologize', 'book', 'book', 'book', 'look', 'side', 'tell'])
    expect(await engine.failedRuns()).toEqual([])
    expect(await engine.retryStep({ runId: 'b1', step: 'book', by: 'Ada', reason: 'once more' })).toBe('not_failed')
    const rows = await world.sql`select asked_by, reason from agent_engine.retries where run_id = 'b1'`
    expect(rows.map((r: Record<string, string>) => ({ ...r }))).toEqual([{ asked_by: 'Ada', reason: null }])
  })

  test('a program that throws by itself has no step to try again', async () => {
    await engine.start({ runId: 't1', program: 'throws@1', input: null })
    expect(await over('t1')).toEqual({ status: 'failed', step: null, message: 'a mistake in the program' })
    await engine.start({ runId: 't2', program: 'odd@1', input: null })
    expect(await over('t2')).toMatchObject({ status: 'failed', message: expect.stringContaining('is a Date') })
  })

  test('runs that hang, with the reason', async () => {
    gate = Promise.withResolvers()
    await engine.start({ runId: 'h-slow', program: 'works@1', input: null })
    await engine.start({ runId: 'h-fine', program: 'waits@1', input: null })
    await engine.start({ runId: 'h-lost', program: 'waits@1', input: null })
    await until(async () => (await engine.openRuns()).filter((r) => r.runId.startsWith('h-') && r.steps.length + r.waits.length === 1).length === 3)
    // As an older version of the program left it
    await world.sql`update agent_engine_dbos.workflow_status set attributes = '{"program": "gone@7"}' where workflow_uuid = 'h-lost'`
    const trouble = await engine.openRuns({ onlyTrouble: true, slowAfterMs: 1 })
    expect(trouble.map((r) => [r.runId, r.program, r.trouble])).toEqual([['h-slow', 'works@1', 'step_is_slow'], ['h-lost', 'gone@7', 'program_missing']])
    expect(trouble[0]!.steps).toMatchObject([{ step: 'long', attempt: 1, failures: 0, error: null }])
    // Page after page, no run is missing and none comes twice
    const pages: string[] = []
    for (let after: OpenRun | undefined; ; ) {
      const page = await engine.openRuns({ limit: 1, after })
      if (page.length === 0) break
      pages.push(...page.map((r) => r.runId))
      after = page.at(-1)
    }
    expect(pages).toEqual((await engine.openRuns()).map((r) => r.runId))
    expect(pages).toEqual(expect.arrayContaining(['h-slow', 'h-fine', 'h-lost']))
    expect((await engine.openRuns()).find((r) => r.runId === 'h-fine')).toMatchObject({ trouble: null, workerId: 'first', waits: [{ signal: 'go', until: null }] })
    for (const runId of ['h-slow', 'h-fine', 'h-lost']) await engine.cancel(runId, 'end of the test')
    expect(await engine.openRuns()).toEqual([])
  })
})

test('the engine works with the rights of the program, also with the login of the owner', async () => {
  const users = (await world.sql`select distinct usename, application_name from pg_stat_activity where datname = current_database() and application_name = 'agent-engine'`) as unknown[]
  expect(users.length).toBeGreaterThan(0)
  const rights = await world.sql`select has_table_privilege(${PROGRAM_ROLE}, 'agent_engine_dbos.workflow_status', 'insert') as writes, has_schema_privilege(${PROGRAM_ROLE}, 'agent_engine_dbos', 'create') as creates, has_schema_privilege(${PROGRAM_ROLE}, 'agent_engine', 'create') as changes`
  expect({ ...rights[0] }).toEqual({ writes: true, creates: false, changes: false })
})

test('says whether it can work', async () => {
  await engine.check()
  await expect(world.engine().check()).rejects.toThrow('not open')
})

test('one process has one engine, and one that is closed says so', async () => {
  const second = world.engine({ workerId: 'second' })
  await expect(second.open()).rejects.toThrow('Another engine is open')
  await expect(second.start({ runId: 'x', program: 'waits@1', input: null })).rejects.toThrow('not open')
  await second.close()
})

test('three programs that make the tables of the library at the same moment do not disturb each other, and once more changes nothing', async () => {
  const { ownerUrl, drop } = await createTestStore()
  try {
    const all = await Promise.allSettled([1, 2, 3].map(() => migrateEngine({ databaseUrl: ownerUrl })))
    expect(all.map((one) => (one.status === 'rejected' ? String(one.reason) : one.status))).toEqual(['fulfilled', 'fulfilled', 'fulfilled'])
    await migrateEngine({ databaseUrl: ownerUrl })
  } finally {
    await drop()
  }
})

test('a server that cuts idle connections does not take the lock of a long update away, and another program still waits', async () => {
  const { ownerUrl, drop } = await createTestStore()
  const sql = new SQL(ownerUrl, { max: 1 })
  try {
    await sql`do $$ begin execute format('alter database %I set idle_session_timeout = 1500', current_database()); end $$`
    const { both } = await sql.begin(async (tx) => {
      // the first statement of the library waits for this one, as it waits for a large table
      await tx`create schema agent_engine_dbos`
      const both = [migrateEngine({ databaseUrl: ownerUrl }), migrateEngine({ databaseUrl: ownerUrl })].map((one) => one.then(() => 'done', String))
      const until = performance.now() + 4_000
      while (performance.now() < until) await Promise.all([tx`select 1`, Bun.sleep(200)])
      expect(await tx`select count(*)::int as holders from pg_locks where locktype = 'advisory' and granted and database = (select oid from pg_database where datname = current_database())`).toEqual([{ holders: 1 }] as never)
      // boxed: `begin` would wait for an array
      return { both }
    })
    expect(await Promise.all(both)).toEqual(['done', 'done'])
  } finally {
    await sql.close()
    await drop()
  }
}, 20_000)

test('when the connection with the lock is lost all the same, the update says so and the process goes on', async () => {
  const { ownerUrl, drop } = await createTestStore()
  const sql = new SQL(ownerUrl, { max: 1 })
  try {
    const failed = await sql.begin(async (tx) => {
      await tx`create schema agent_engine_dbos`
      const update = migrateEngine({ databaseUrl: ownerUrl }).then(() => 'done', (err: Error) => err.message)
      let cut = 0
      while (cut === 0) {
        await Bun.sleep(20)
        cut = (await tx`select pg_terminate_backend(l.pid) from pg_locks l where l.locktype = 'advisory' and l.granted and l.database = (select oid from pg_database where datname = current_database())`).length
      }
      return { update }
    })
    expect(await failed.update).toContain('terminating connection')
    await migrateEngine({ databaseUrl: ownerUrl })
  } finally {
    await sql.close()
    await drop()
  }
})

test('an object store that is away: values wait for it, and the notice says why and does not blame the database', async () => {
  // one engine at a time in a process
  await engine.close()
  const heard: EngineNotice[] = []
  let refuses = 0
  const objects = new Proxy(new FolderObjects(world.folder), {
    get: (all, name) => {
      const own = Reflect.get(all, name) as unknown
      if (name !== 'put') return typeof own === 'function' ? own.bind(all) : own
      return async (key: string, bytes: Uint8Array) => {
        if (refuses-- > 0) throw new StoreError('unreachable', 'The object store (S3) refused to write: AccessDenied.', { objectStore: 'AccessDenied, asked to write' })
        await all.put(key, bytes)
      }
    },
  })
  const other = world.engine({ workerId: 'store-away', inlineBytes: 200, objects, onNotice: (n) => heard.push(n) })
  other.register('large@1', async (ctx) => ctx.step('large', async () => 'x'.repeat(5000), ONCE))
  await other.open()
  try {
    refuses = 3
    await other.start({ runId: 'store-away', program: 'large@1', input: null })
    expect(await until(() => other.result('store-away'))).toEqual({ status: 'done', output: 'x'.repeat(5000) })
    // three refusals, and one line in ten seconds
    expect(heard).toEqual([{ kind: 'object_store_away', why: 'AccessDenied, asked to write' }])
  } finally {
    await other.close()
  }
})
