/**
 * Connections of the engine that died and nobody said so: a firewall forgot them, or the machine of the server is gone and another took over.
 * The proxy of these tests lets nothing pass any more on the connections that are open, and new ones work.
 */
import { readFileSync } from 'node:fs'
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'bun:test'
import { startTcpProxy, type TcpProxy } from '@nexgile/db/src/testing.ts'
import type { EngineNotice, PostgresEngine } from '../index.ts'
import { ranAgain, trialProgram, trialResult } from './trial.ts'
import { createWorld, until, type World } from './world.ts'

const ROUNDS = 3
let world: World
let proxy: TcpProxy
let engine: PostgresEngine
let notices: EngineNotice[]
beforeAll(async () => {
  world = await createWorld()
})
afterAll(() => world?.drop())
beforeEach(async () => {
  await world.empty()
  await world.sql`truncate trial_steps`
  const { hostname, port } = new URL(world.url)
  proxy = startTcpProxy({ host: hostname, port: Number(port || 5432) })
  notices = []
  engine = world.engine({
    databaseUrl: Object.assign(new URL(world.url), { hostname: '127.0.0.1', port: String(proxy.port) }).href,
    workerId: 'far', silentAfterMs: 400, deadAfterMs: 20_000, onNotice: (n) => notices.push(n),
  })
  engine.register('trial@1', trialProgram(async (runId, step, attempt) => {
    await world.sql`insert into trial_steps (run_id, step, attempt, worker) values (${runId}, ${step}, ${attempt}, 'far')`
  }))
  await engine.open()
})
afterEach(async () => {
  await engine.close({ graceMs: 1_000 })
  proxy.stop()
})

const start = (count: number) => Promise.all(Array.from({ length: count }, (_, i) => engine.start({ runId: `run-${i}`, program: 'trial@1', input: { rounds: ROUNDS, stepMs: 30 } })))
/** Gives each run the signals that it waits for, until all have ended. */
async function untilEnded(count: number, withinMs: number): Promise<void> {
  await until(async () => {
    const waits = (await world.sql`select run_id, wait_key from agent_engine.waits where outcome is null and signal_name = 'go'`) as Array<{ run_id: string; wait_key: string }>
    await Promise.all(waits.map((w) => engine.signal({ runId: w.run_id, name: 'go', signalId: w.wait_key, value: 1 }).catch(() => {})))
    return (await world.counts()).SUCCESS === count
  }, { withinMs, what: () => world.counts() })
}
async function expectRight(count: number): Promise<void> {
  const outputs = (await world.sql`select distinct output from agent_engine_dbos.workflow_output`) as Array<{ output: string }>
  expect(outputs.map((o) => o.output).join()).toContain(String(trialResult(ROUNDS)))
  expect(outputs).toHaveLength(1)
  const steps = (await world.sql`select run_id, step from trial_steps order by began_at, seq`) as Array<{ run_id: string; step: string }>
  const byRun = [...Map.groupBy(steps, (s) => s.run_id).values()]
  expect(byRun).toHaveLength(count)
  expect(byRun.flatMap((run) => ranAgain(run.map((s) => s.step)))).toEqual([])
}
const pidsOf = async (state: string | null): Promise<number[]> => {
  const rows = (await world.sql`select pid from pg_stat_activity where datname = current_database() and application_name = 'agent-engine' and (${state}::text is null or state = ${state}) order by pid`) as Array<{ pid: number }>
  return rows.map((r) => r.pid)
}

for (const lost of ['all', 'answers'] as const) {
  test(`${lost === 'all' ? 'nothing passes' : 'only the answers are lost'}, three times in the middle of twenty runs: they go on by themselves, and no finished step runs again`, async () => {
    await start(20)
    const ending = untilEnded(20, 40_000)
    for (let i = 0; i < 3; i++) {
      await Bun.sleep(300)
      proxy.silence(lost)
      // the engine is at work again when it has written something after this
      const [{ now }] = (await world.sql`select clock_timestamp()::text as now`) as [{ now: string }]
      await until(async () => ((await world.counts()).SUCCESS ?? 0) === 20 || ((await world.sql`select from trial_steps where began_at > ${now}::timestamptz + interval '500 ms' limit 1`) as unknown[]).length > 0, { withinMs: 10_000 })
    }
    await ending
    await expectRight(20)
    expect(notices.filter((n) => n.kind === 'database_away')).not.toHaveLength(0)
  }, 60_000)
}

test('a statement that only waits is not taken for a dead connection', async () => {
  await start(5)
  await until(async () => ((await world.sql`select from trial_steps`) as unknown[]).length > 5)
  let before: number[] = []
  await world.sql.begin(async (sql) => {
    await sql`lock table agent_engine.steps in access exclusive mode`
    await Bun.sleep(300)
    before = await pidsOf('active')
    await Bun.sleep(4_000)
  })
  expect(before.length).toBeGreaterThan(0)
  expect(await pidsOf(null)).toEqual(expect.arrayContaining(before))
  await untilEnded(5, 20_000)
  await expectRight(5)
}, 40_000)

test('the engine closes soon while nothing answers', async () => {
  await start(5)
  await until(async () => ((await world.sql`select from trial_steps`) as unknown[]).length > 5)
  proxy.silence()
  const began = performance.now()
  await engine.close({ graceMs: 1_000 })
  expect(performance.now() - began).toBeLessThan(12_000)
}, 20_000)

// what a connection that nobody asks anything does by itself is known to the system only, and Linux tells it in a file
test.skipIf(process.platform !== 'linux')('each connection, also one that only listens, gives a sign of life after half a minute', async () => {
  const far = `0100007F:${proxy.port.toString(16).toUpperCase().padStart(4, '0')}`
  await until(() => {
    const open = readFileSync('/proc/net/tcp', 'utf8').split('\n').map((line) => line.trim().split(/\s+/)).filter(([, , to, state]) => to === far && state === '01')
    // the number of its timer, 02 for the sign of life, and when that ends in hundredths of a second
    const timers = open.map((parts) => parts[5]!.split(':'))
    return open.length >= 3 && timers.every(([timer, when]) => timer === '02' && Number.parseInt(when!, 16) <= 3_000)
  }, { withinMs: 5_000, what: () => readFileSync('/proc/net/tcp', 'utf8').split('\n').filter((line) => line.includes(far)) })
})
