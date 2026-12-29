/**
 * Runs that survive: the process is stopped hard at random moments, a second worker takes over, a new version of the program starts, and the
 * database is away. In CI with 20 stops; by hand with more:
 *
 *   ENGINE_STOPS=200 ENGINE_AWAY_MS=60000 bun run test:platform engine/__tests__/stops
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { startTcpProxy } from '@nexgile/db/src/testing.ts'
import { withCredentials } from '@nexgile/db/src/url.ts'
import { systemClock } from '../../clock/index.ts'
import { type Clock, NotNow } from '../../contracts/index.ts'
import { PROGRAM_ROLE } from '../../store/index.ts'
import type { EngineNotice, PostgresEngine } from '../index.ts'
import { EngineTables } from '../tables.ts'
import { ranAgain, readsProgram, STEP, trialProgram, trialResult } from './trial.ts'
import { createWorld, until, type World } from './world.ts'

const STOPS = Number(process.env.ENGINE_STOPS ?? 20)
const AWAY_MS = Number(process.env.ENGINE_AWAY_MS ?? 3000)
let world: World
beforeAll(async () => {
  world = await createWorld()
})
afterAll(() => world?.drop())
afterEach(async () => {
  await world.sql`truncate trial_steps`
})

const ids = (name: string, count: number): string[] => Array.from({ length: count }, (_, i) => `${name}-${i}`)

/** How the runs ended, from what each step wrote down itself, and not from what the engine says about its steps. */
async function look(runIds: string[]): Promise<{ results: unknown[]; steps: number; interrupted: number; ranAgain: string[]; stoodStill: number }> {
  const all = (await world.sql`select run_id, step, stood_still from trial_steps where run_id in ${world.sql(runIds)} order by began_at, seq`) as Array<{ run_id: string; step: string; stood_still: boolean }>
  const rows = all.filter((r) => !r.stood_still)
  const byRun = Map.groupBy(rows, (r) => r.run_id)
  const steps = runIds.map((id) => (byRun.get(id) ?? []).map((r) => r.step))
  const different = steps.reduce((sum, s) => sum + new Set(s).size, 0)
  const outputs = (await world.sql`select o.output from agent_engine_dbos.workflow_output o where o.workflow_uuid in ${world.sql(runIds)}`) as Array<{ output: string }>
  return {
    results: [...new Set(outputs.map((o) => (JSON.parse(o.output) as { v: unknown }).v))],
    // on a full machine a worker can stand still right before a step that nobody else does: it did it
    steps: new Set(all.map((r) => `${r.run_id} ${r.step}`)).size,
    interrupted: rows.length - different,
    ranAgain: steps.flatMap((s, i) => ranAgain(s).map((step) => `${runIds[i]} ${step}`)),
    stoodStill: all.length - rows.length,
  }
}

const ended = async (runIds: string[]): Promise<boolean> =>
  Number((await world.sql`select count(*)::int as n from agent_engine_dbos.workflow_status where status = 'SUCCESS' and workflow_uuid in ${world.sql(runIds)}`)[0].n) === runIds.length

/** The trial program for an engine in this process. */
const here = (worker: string) =>
  trialProgram(async (runId, step, attempt) => {
    await world.sql`insert into trial_steps (run_id, step, attempt, worker) values (${runId}, ${step}, ${attempt}, ${worker})`
  })

/** Answers the runs that wait, for as long as `work` takes. */
async function answering(engine: PostgresEngine, work: () => Promise<unknown>): Promise<void> {
  const timer = setInterval(async () => {
    const waits = (await world.sql`select run_id, wait_key from agent_engine.waits where outcome is null and signal_name = 'go'`) as Array<{ run_id: string; wait_key: string }>
    await Promise.all(waits.map((w) => engine.signal({ runId: w.run_id, name: 'go', signalId: w.wait_key, value: 1 }).catch(() => {})))
  }, 50)
  try {
    await work()
  } finally {
    clearInterval(timer)
  }
}

test('the check of these tests finds a finished step that ran again', () => {
  expect(ranAgain(['r0.first', 'r0.second', 'r0.b0.x', 'r0.b1.x', 'r0.b0.x', 'r0.b0.y', 'r1.first'])).toEqual([])
  expect(ranAgain(['r0.first', 'r0.second', 'r0.first'])).toEqual(['r0.first'])
  expect(ranAgain(['r0.b0.x', 'r0.b0.y', 'r0.b1.x', 'r0.b0.x'])).toEqual(['r0.b0.x'])
  expect(ranAgain(['r0.b0.y', 'r1.first', 'r0.b0.y'])).toEqual(['r0.b0.y'])
})

test(
  `${STOPS} stops at random moments with 20 runs: all runs end, and no finished step runs again`,
  async () => {
    const batches: string[][] = [ids('stop0', 20)]
    const rounds = 5
    for (let stop = 0; stop < STOPS; stop++) {
      // There is always work that a stop can hit
      if (await ended(batches.at(-1)!)) batches.push(ids(`stop${batches.length}`, 20))
      const worker = world.worker({ workerId: `stop-${stop}`, start: { runIds: batches.at(-1)!, rounds, stepMs: 30 } })
      // One of five comes while the engine opens. The others come while it takes the runs of the last one over, or in the middle of steps
      if (stop % 5 > 0) await worker.open
      await Bun.sleep(Math.random() * 1500)
      await worker.kill()
    }
    const last = world.worker({ workerId: 'stop-last', start: { runIds: batches.at(-1)!, rounds, stepMs: 5 } })
    const all = batches.flat()
    await until(() => ended(all), { withinMs: 60_000, what: () => world.counts() })
    await last.end()
    const found = await look(all)
    console.log(`[engine] ${STOPS} stops, ${all.length} runs, ${found.steps} steps, ${found.interrupted} of them interrupted and done again, ${found.ranAgain.length} finished steps ran again`)
    expect(found).toMatchObject({ results: [trialResult(rounds)], ranAgain: [] })
    expect(found.interrupted).toBeGreaterThan(0)
  },
  STOPS * 3000 + 90_000,
)

test('two workers: when one is stopped hard, the other ends its runs', async () => {
  const [mine, others] = [ids('two-a', 5), ids('two-b', 5)]
  const a = world.worker({ workerId: 'two-a', start: { runIds: mine, rounds: 6, stepMs: 30 } })
  const b = world.worker({ workerId: 'two-b', start: { runIds: others, rounds: 6, stepMs: 30 } })
  await Promise.all([a.open, b.open])
  await until(async () => (await world.sql`select distinct worker from trial_steps`).length === 2)
  await a.kill()
  await until(() => ended([...mine, ...others]), { withinMs: 20_000, what: () => world.counts() })
  await b.end()
  // It can also notice the last worker that the test before this one stopped
  const gone = b.lines.filter((l) => l.includes('worker_gone')).map((l) => JSON.parse(l) as { workerId: string })
  expect(gone.filter(({ workerId }) => !workerId.startsWith('stop-'))).toEqual([{ kind: 'worker_gone', workerId: 'two-a', runs: 5 }] as never)
  expect(await look([...mine, ...others])).toMatchObject({ results: [trialResult(6)], ranAgain: [] })
  const [taken] = await world.sql`select count(*)::int as steps from trial_steps where worker = 'two-b' and run_id like 'two-a%'`
  expect(taken.steps).toBeGreaterThan(0)
}, 40_000)

test('a worker whose connections are all at work, with a long line behind them, still says that it lives: nobody takes its runs', async () => {
  const runIds = ids('busy', 60)
  const other = world.worker({ workerId: 'other', deadAfterMs: 1000 })
  await other.open
  const steps = async () => Number((await world.sql`select count(*)::int as n from trial_steps`)[0].n)
  const busy = world.worker({ workerId: 'busy', deadAfterMs: 1000, start: { runIds, rounds: 2, stepMs: 50 } })
  await until(async () => (await steps()) > 60)
  // Each step asks for a row of this table before it begins, so each run waits, and all but ten of them wait for a connection
  await world.sql.begin(async (tx) => {
    await tx`lock table agent_engine.steps in access exclusive mode`
    await Bun.sleep(3500)
  })
  await until(() => ended(runIds), { withinMs: 60_000, what: () => world.counts() })
  await Promise.all([busy.end(), other.end()])
  expect(other.lines.filter((line) => line.includes('worker_gone'))).toEqual([])
  expect(await look(runIds)).toMatchObject({ results: [trialResult(2)], interrupted: 0, ranAgain: [] })
}, 90_000)

test('a worker that stands still until another one has its runs, and then goes on, asks for no step that is finished', async () => {
  const runs = ids('still', 30)
  const settings = { rounds: 8, stepMs: 150 }
  const a = world.worker({ workerId: 'still-a', start: { runIds: runs, ...settings } })
  const b = world.worker({ workerId: 'still-b' })
  await Promise.all([a.open, b.open])
  await until(async () => (await world.sql`select 1 from trial_steps limit 60`).length === 60)
  for (let i = 0; i < 6; i++) {
    const worker = [a, b][i % 2]!
    worker.process.kill('SIGSTOP')
    await Bun.sleep(900)
    worker.process.kill('SIGCONT')
    await Bun.sleep(400)
  }
  await until(() => ended(runs), { withinMs: 60_000, what: () => world.counts() })
  await Promise.all([a.end(), b.end()])
  const found = await look(runs)
  console.log(`[engine] 2 workers stood still 3 times each, ${found.steps} steps, ${found.interrupted} of them done twice, because both workers were in them, ${found.stoodStill} begun by one that stood still right before them, ${found.ranAgain.length} finished steps ran again`)
  expect(found).toMatchObject({ results: [trialResult(settings.rounds)], ranAgain: [] })
  // Each one did lose its runs in the middle of steps
  for (const [one, other] of [[a, 'still-b'], [b, 'still-a']] as const) expect(one.lines.join()).toContain(`{"kind":"worker_gone","workerId":"${other}"`)
  expect(found.interrupted).toBeGreaterThan(0)
}, 90_000)

test('a worker that is asked to end gives its runs to the others at once, and interrupts no step', async () => {
  const runs = ids('hand', 5)
  // Nobody would notice within the test that this worker is silent
  const a = world.worker({ workerId: 'hand-a', deadAfterMs: 600_000, start: { runIds: runs, rounds: 6, stepMs: 30 } })
  await a.open
  const b = world.worker({ workerId: 'hand-b', deadAfterMs: 600_000 })
  await b.open
  await until(async () => (await world.sql`select 1 from trial_steps limit 20`).length === 20)
  await a.end()
  await until(() => ended(runs), { withinMs: 20_000, what: () => world.counts() })
  await b.end()
  expect(await look(runs)).toMatchObject({ results: [trialResult(6)], interrupted: 0, ranAgain: [] })
}, 40_000)

test('a worker that is asked to end while a step waits for its next attempt ends at once, and the run is still there', async () => {
  const worker = world.worker({ workerId: 'pause-a', answer: false, start: { runIds: ['pause-1'], rounds: 1, stepMs: 1, program: 'away@1' } })
  await worker.open
  // the pauses get longer: the one after the fifth attempt takes four seconds and more
  await until(() => worker.lines.filter((line) => line.includes('"asked"')).length === 5, { withinMs: 20_000 })
  const from = performance.now()
  await worker.end()
  expect(performance.now() - from).toBeLessThan(2_500)
  expect((await world.sql`select status from agent_engine_dbos.workflow_status where workflow_uuid = 'pause-1'`)[0]).toEqual({ status: 'ENQUEUED' })
  await world.sql`delete from agent_engine_dbos.workflow_status where workflow_uuid = 'pause-1'`
}, 40_000)

test('a worker is asked to end while the database is away: what it could not write is no failure of a step, and the next one goes on', async () => {
  const direct = new URL(world.url)
  const proxy = startTcpProxy({ host: direct.hostname, port: Number(direct.port || 5432) })
  const throughProxy = new URL(world.url)
  throughProxy.host = `127.0.0.1:${proxy.port}`
  const engine = world.engine({ databaseUrl: throughProxy.href, workerId: 'cut-a', deadAfterMs: 2_000 })
  engine.register('trial@1', here('cut-a'))
  await engine.open()
  // some have a step at work, and some wait for an answer
  const runs = ids('cut', 10)
  for (const [i, runId] of runs.entries()) await engine.start({ runId, program: 'trial@1', input: { rounds: 3, stepMs: i % 2 === 0 ? 300 : 20 } })
  await until(async () => (await world.sql`select 1 from trial_steps where run_id like 'cut-%' limit 20`).length === 20)
  proxy.down()
  await Bun.sleep(400)
  const closing = engine.close({ graceMs: 10_000 })
  // each question to the database has failed once more, and the library of the engine can write again before the worker is gone
  await Bun.sleep(1_500)
  proxy.up()
  await closing
  const next = world.worker({ workerId: 'cut-b' })
  await next.open
  const over = async () => { const { PENDING = 0, ENQUEUED = 0 } = await world.counts(); return PENDING + ENQUEUED === 0 }
  await until(over, { withinMs: 30_000, what: () => world.counts() })
  await next.end()
  proxy.stop()
  expect(await world.sql`select run_id, step_key, error from agent_engine.steps where run_id like 'cut-%' and error is not null`).toHaveLength(0)
  expect(await ended(runs)).toBe(true)
  expect(await look(runs)).toMatchObject({ results: [trialResult(3)], ranAgain: [] })
}, 60_000)

test('what its own tables answer while the engine closes is no result, neither of a step nor of a wait', async () => {
  const { endStep, decideWait } = EngineTables.prototype
  let isLost = false
  const lost = () => Promise.reject(new Error('Connection terminated unexpectedly'))
  EngineTables.prototype.endStep = function (...input) {
    return isLost ? lost() : endStep.apply(this, input)
  }
  EngineTables.prototype.decideWait = function (...input) {
    return isLost ? lost() : decideWait.apply(this, input)
  }
  let works = 0
  const open = async (workerId: string): Promise<PostgresEngine> => {
    const engine = world.engine({ workerId })
    engine.register('works@1', (ctx) =>
      ctx.step('work', async () => {
        const first = ++works === 1
        await Bun.sleep(400)
        // its key service is away too
        if (first) throw new NotNow('not now')
        return 'done'
      }, STEP),
    )
    engine.register('waits@1', async (ctx) => (await ctx.waitFor('go', {})).kind)
    await engine.open()
    return engine
  }
  try {
    const engine = await open('close-a')
    await engine.start({ runId: 'close-works', program: 'works@1', input: null })
    await engine.start({ runId: 'close-waits', program: 'waits@1', input: null })
    await until(async () => works === 1 && (await world.sql`select 1 from agent_engine.waits where run_id = 'close-waits'`).length === 1)
    const closed = engine.close({ graceMs: 5_000 })
    isLost = true
    // it looks at the wait once more, because its signal comes
    await world.sql`insert into agent_engine.signals (run_id, signal_id, name, value) values ('close-waits', 's1', 'go', '{"v":1}')`
    const from = performance.now()
    await closed
    const tookMs = performance.now() - from
    isLost = false
    const next = await open('close-b')
    expect(await until(() => next.result('close-works'))).toEqual({ status: 'done', output: 'done' })
    expect(await until(() => next.result('close-waits'))).toEqual({ status: 'done', output: 'signal' })
    expect(works).toBe(2)
    await next.close()
    // nor does the end of an engine wait for a step that will not end there any more
    expect(tookMs).toBeLessThan(4_000)
  } finally {
    Object.assign(EngineTables.prototype, { endStep, decideWait })
  }
}, 30_000)

test('a new version starts while 100 runs are open: all of them end with the steps of their version', async () => {
  const [old, fresh] = [ids('old', 100), ids('new', 10)]
  const one = world.worker({ workerId: 'version-1', start: { runIds: old, rounds: 3, stepMs: 30 }, answer: false })
  await one.open
  // Some have begun, all are open: nobody answers them yet
  await until(async () => (await world.sql`select 1 from agent_engine.waits where run_id like 'old-%' limit 50`).length === 50, { withinMs: 30_000 })
  await one.kill()
  const two = world.worker({ workerId: 'version-2', version: '2', start: { runIds: fresh, rounds: 3, stepMs: 30 } })
  await until(() => ended([...old, ...fresh]), { withinMs: 60_000, what: () => world.counts() })
  await two.end()
  expect(await look(old)).toMatchObject({ results: [trialResult(3)], steps: 100 * 3 * 10, ranAgain: [] })
  expect(await look(fresh)).toMatchObject({ results: [trialResult(3)], steps: 10 * 3 * 11, ranAgain: [] })
  const names = (await world.sql`select distinct split_part(step, '.', 2) as name, run_id like 'old-%' as old from trial_steps where step not like '%.b_.%' order by 2, 1`) as Array<{ name: string; old: boolean }>
  expect(names.filter((n) => n.old).map((n) => n.name)).toEqual(['first', 'second'])
  expect(names.filter((n) => !n.old).map((n) => n.name)).toEqual(['first', 'new', 'second-renamed'])
}, 120_000)

test('a program that this version does not know leaves its runs open, and says which', async () => {
  const runs = ids('later', 3)
  const two = world.worker({ workerId: 'later-2', version: '2', start: { runIds: runs, rounds: 2, stepMs: 5 }, answer: false })
  await until(async () => (await world.sql`select 1 from agent_engine.waits where run_id like 'later-%'`).length === 3)
  await two.kill()
  // Somebody went back to version 1
  const one = world.worker({ workerId: 'later-1' })
  await until(() => one.lines.filter((l) => l.includes('program_missing')).length === 3)
  expect(one.lines.filter((l) => l.includes('program_missing')).map((l) => JSON.parse(l) as unknown)).toContainEqual({ kind: 'program_missing', runId: 'later-1', program: 'trial@2' })
  await one.end()
  const again = world.worker({ workerId: 'later-3', version: '2' })
  await until(() => ended(runs), { what: () => world.counts() })
  await again.end()
  expect(await look(runs)).toMatchObject({ results: [trialResult(2)], ranAgain: [] })
}, 60_000)

describe('two versions beside each other', () => {
  test('what only the newer one can do goes on at the newer one, whoever got it first', async () => {
    const old = world.worker({ workerId: 'beside-old', answer: false, putAsideAfterMs: 300 })
    await old.open
    const runs = ids('beside', 30)
    const gone = world.worker({ workerId: 'beside-gone', version: '2', start: { runIds: runs, rounds: 6, stepMs: 20 }, answerAfterMs: [0, 1500], putAsideAfterMs: 300 })
    await gone.open
    const there = world.worker({ workerId: 'beside-there', version: '2', answerAfterMs: [0, 1500], putAsideAfterMs: 300 })
    await there.open
    await Bun.sleep(1000)
    // its runs go to the two that live
    await gone.kill()
    await Bun.sleep(3000)
    // and those that the older one gave back, to the next one that knows them
    await there.kill()
    const next = world.worker({ workerId: 'beside-next', version: '2', answerAfterMs: [0, 1500], putAsideAfterMs: 300 })
    await until(() => ended(runs), { withinMs: 30_000, what: () => world.counts() })
    expect(await look(runs)).toMatchObject({ results: [trialResult(6)], ranAgain: [] })
    // the older one says it once of each run that it got, also when the run waited and went on later
    const got = old.lines.filter((line) => line.includes('program_missing'))
    expect(new Set(got).size).toBe(got.length)
    await Promise.all([old.end(), next.end()])
  }, 60_000)

  test('a person lets runs of the newer one go again at the older one: they go on within a moment', async () => {
    const runs = ids('mended', 20)
    const newer = world.worker({ workerId: 'mended-2', version: '2', answer: false, start: { runIds: runs, rounds: 0, stepMs: 0, program: 'mended@2' } })
    await newer.open
    const notices: EngineNotice[] = []
    const older = world.engine({ workerId: 'mended-1', onNotice: (notice) => notices.push(notice) })
    older.register('trial@1', here('mended-1'))
    await older.open()
    try {
      const resultsOf = () => Promise.all(runs.map((runId) => older.result(runId)))
      await until(async () => (await resultsOf()).every((result) => result?.status === 'failed'))
      for (const runId of runs) await world.sql`insert into trial_steps (run_id, step, attempt, worker) values (${runId}, 'mended', 1, 'somebody')`
      // the newer one is slow at this moment, so the older one gets all of them first
      newer.process.kill('SIGSTOP')
      for (const runId of runs) expect(await older.retryStep({ runId, step: 'entry', by: 'otto', reason: 'It is mended.' })).toBe('started')
      await until(() => notices.filter(({ kind }) => kind === 'program_missing').length === runs.length)
      newer.process.kill('SIGCONT')
      await until(async () => (await resultsOf()).every((result) => result?.status === 'done'), { withinMs: 10_000, what: resultsOf })
    } finally {
      await older.close()
      await newer.end()
    }
  }, 60_000)

  test('what only the newer one can read goes on there within a moment, whoever got it first, and the older one says it once', async () => {
    const runs = ids('read', 20)
    const looks = new Map<string, number>()
    const notices: EngineNotice[] = []
    const older = world.engine({ workerId: 'read-1', onNotice: (notice) => notices.push(notice) })
    older.register('reads@1', readsProgram(null, (runId) => looks.set(runId, (looks.get(runId) ?? 0) + 1)))
    await older.open()
    let newer: ReturnType<World['worker']> | undefined
    try {
      // nobody but the older one is there at first
      for (const runId of runs) await older.start({ runId, program: 'reads@1', input: null })
      const said = () => notices.filter(({ kind }) => kind === 'run_stands_still')
      await until(() => said().length === runs.length)
      const listed = (await older.openRuns({ onlyTrouble: true })).find(({ runId }) => runId === runs[0])
      expect(listed).toMatchObject({ trouble: 'program_missing', workerId: null, waits: [], steps: [{ step: '@version', failures: expect.any(Number), error: 'It has a step that this version does not know.' }] })
      await until(() => runs.every((runId) => looks.get(runId)! > 1))
      newer = world.worker({ workerId: 'read-2', version: '2', answer: false })
      const resultsOf = () => Promise.all(runs.map((runId) => older.result(runId)))
      await until(async () => (await resultsOf()).every((result) => result?.status === 'done' && result.output === 'read-2'), { withinMs: 20_000, what: () => world.counts() })
      expect(said()).toHaveLength(runs.length)
      expect(await world.sql`select 1 from agent_engine.waits where run_id like 'read-%' union all select 1 from agent_engine.steps where run_id like 'read-%' and step_key like '@%'`).toHaveLength(0)
      expect((await older.openRuns({ onlyTrouble: true })).filter(({ runId }) => runs.includes(runId))).toEqual([])
    } finally {
      await older.close()
      await newer?.end()
    }
  }, 60_000)

  test('nobody knows the newer one any more: its runs stand in the list of trouble and can be canceled, and the others go on when it is back', async () => {
    const runs = ids('back', 3)
    const newer = world.worker({ workerId: 'back-2', version: '2', start: { runIds: runs, rounds: 2, stepMs: 5 }, answer: false })
    await until(async () => (await world.sql`select 1 from agent_engine.waits where run_id like 'back-%'`).length === 3)
    await newer.kill()
    const notices: EngineNotice[] = []
    const older = world.engine({ workerId: 'back-1', beatEveryMs: 200, deadAfterMs: 1000, lookEveryMs: 100, onNotice: (notice) => notices.push(notice) })
    older.register('trial@1', here('back-1'))
    await older.open()
    try {
      const missing = () => notices.filter(({ kind }) => kind === 'program_missing')
      await until(() => missing().length === 3)
      const listed = runs.map((runId) => ({ runId, program: 'trial@2', trouble: 'program_missing', workerId: null }))
      await until(async () => Bun.deepMatch(listed, (await older.openRuns({ onlyTrouble: true })).toSorted((one, other) => one.runId.localeCompare(other.runId))))
      await older.cancel('back-0', 'nobody needs it')
      expect(await older.result('back-0')).toEqual({ status: 'canceled', reason: 'nobody needs it' })
      // a signal is taken, and changes nothing before somebody knows the program
      expect(await older.signal({ runId: 'back-1', name: 'go', signalId: 's1', value: 1 })).toBe('taken')
      await Bun.sleep(1500)
      expect(missing()).toHaveLength(3)
      const again = world.worker({ workerId: 'back-3', version: '2' })
      await until(() => ended(['back-1', 'back-2']), { withinMs: 20_000, what: () => world.counts() })
      await again.end()
    } finally {
      await older.close()
    }
    expect(await look(['back-1', 'back-2'])).toMatchObject({ results: [trialResult(2)], ranAgain: [] })
    expect(await world.sql`select 1 from trial_steps where run_id = 'back-0' and worker = 'back-3'`).toHaveLength(0)
  }, 60_000)
})

describe('a database that is there and does not let the engine write', () => {
  test.each([
    ['has no connection left', 'connection limit 0', 'connection limit -1'],
    ['became a read-only copy', 'set default_transaction_read_only = on', 'reset default_transaction_read_only'],
    ['refuses the login', 'nologin', 'login'],
  ])('it %s for a while: the runs wait for it and end', (_, broken, repaired) =>
    withLogin(async (engine, alter) => {
      const runs = ids('refused', 10)
      engine.register('trial@1', here('refused'))
      await engine.open()
      for (const runId of runs) await engine.start({ runId, program: 'trial@1', input: { rounds: 2, stepMs: 100 } })
      await until(async () => (await world.sql`select 1 from trial_steps where run_id like 'refused-%' limit 20`).length === 20)
      await alter(broken)
      await Bun.sleep(1500)
      await alter(repaired)
      await answering(engine, () => until(() => ended(runs), { withinMs: 30_000, what: () => world.counts() }))
      expect(await look(runs)).toMatchObject({ results: [trialResult(2)], ranAgain: [], interrupted: 0 })
      for (const runId of runs) await engine.forget(runId)
    }), 60_000)

  test('another server takes its place, and nobody ends the connections to the old one, which takes no changes: the runs go on at the new one', () =>
    withLogin(async (engine, alter, user) => {
      const runs = ids('moved', 10)
      engine.register('trial@1', here('moved'))
      await engine.open()
      for (const runId of runs) await engine.start({ runId, program: 'trial@1', input: { rounds: 2, stepMs: 100 } })
      await until(async () => (await world.sql`select 1 from trial_steps where run_id like 'moved-%' limit 20`).length === 20)
      await alter('set default_transaction_read_only = on')
      await Bun.sleep(1500)
      const toTheOld = (await world.sql`select pid, backend_start::text as began from pg_stat_activity where usename = ${user}`) as Array<{ pid: number; began: string }>
      expect(toTheOld.length).toBeGreaterThan(0)
      await alter('reset default_transaction_read_only', { ends: false })
      await answering(engine, () => until(() => ended(runs), { withinMs: 30_000, what: () => world.counts() }))
      expect(await look(runs)).toMatchObject({ results: [trialResult(2)], ranAgain: [], interrupted: 0 })
      // none of them is left, also none that only reads or holds a lock there
      const left = async () => ((await world.sql`select pid, backend_start::text as began, query from pg_stat_activity where usename = ${user}`) as typeof toTheOld).filter((one) => toTheOld.some(({ pid, began }) => pid === one.pid && began === one.began))
      await until(async () => (await left()).length === 0, { withinMs: 15_000, what: left })
      for (const runId of runs) await engine.forget(runId)
    }), 60_000)

  /** For a while, every table of the engine and of its library answers a change with this error of PostgreSQL, or only those of the engine. */
  async function refusingFor(ms: number, code: string, message: string, work: (refuse: () => Promise<void>) => Promise<void>, schemas = 'agent_engine, agent_engine_dbos'): Promise<void> {
    await world.sql.unsafe(`
      create table public.trouble (is_there boolean); insert into public.trouble values (false);
      create function public.trouble() returns trigger language plpgsql security definer as $$ begin
        if (select is_there from public.trouble) then raise exception '${message}' using errcode = '${code}'; end if;
        return null;
      end $$;
      do $$ declare place regclass; begin
        for place in select oid from pg_class where relkind = 'r' and relnamespace::regnamespace::text = any(string_to_array('${schemas}', ', ')) loop
          execute format('create trigger trouble before insert or update on %s for each statement execute function public.trouble()', place);
        end loop;
      end $$`)
    try {
      await work(async () => {
        await world.sql`update public.trouble set is_there = true`
        await Bun.sleep(ms)
        await world.sql`update public.trouble set is_there = false`
      })
    } finally {
      await world.sql`drop function public.trouble cascade`
      await world.sql`drop table public.trouble`
    }
  }

  test('has a full disk for a while: the runs wait for it and end, and the operator reads the reason and not a line for each statement', () =>
    refusingFor(3000, '53100', 'could not extend file "base/1/2": No space left on device', async (refuse) => {
      const notices: EngineNotice[] = []
      const engine = world.engine({ workerId: 'full', onNotice: (n) => notices.push(n) })
      try {
        const runs = ids('full', 10)
        engine.register('trial@1', here('full'))
        await engine.open()
        for (const runId of runs) await engine.start({ runId, program: 'trial@1', input: { rounds: 2, stepMs: 100 } })
        await until(async () => (await world.sql`select 1 from trial_steps where run_id like 'full-%' limit 20`).length === 20)
        await refuse()
        await answering(engine, () => until(() => ended(runs), { withinMs: 30_000, what: () => world.counts() }))
        expect(await look(runs)).toMatchObject({ results: [trialResult(2)], ranAgain: [], interrupted: 0 })
        expect(notices.filter((one) => one.kind === 'database_away')).toEqual([{ kind: 'database_away', code: '53100' }])
        expect(notices.filter((one) => one.kind === 'engine_log')).toEqual([])
        for (const runId of runs) await engine.forget(runId)
      } finally {
        await engine.close()
      }
    }), 60_000)

  test('has an error of its own for a while: that is no fault of the runs. They go on later by themselves, and no finished step runs again', () =>
    refusingFor(1500, 'XX000', 'tuple concurrently updated', async (refuse) => {
      const notices: EngineNotice[] = []
      const engine = world.engine({ workerId: 'inside', beatEveryMs: 200, deadAfterMs: 1000, onNotice: (n) => notices.push(n) })
      try {
        const runs = ids('inside', 10)
        engine.register('trial@1', here('inside'))
        await engine.open()
        for (const runId of runs) await engine.start({ runId, program: 'trial@1', input: { rounds: 2, stepMs: 100 } })
        await until(async () => (await world.sql`select 1 from trial_steps where run_id like 'inside-%' limit 20`).length === 20)
        await refuse()
        await answering(engine, () => until(() => ended(runs), { withinMs: 30_000, what: () => world.counts() }))
        expect(await look(runs)).toMatchObject({ results: [trialResult(2)], ranAgain: [] })
        const later = notices.filter((one) => one.kind === 'run_let_go')
        expect(later.length).toBeGreaterThan(0)
        expect(new Set(later.map(({ code }) => code))).toEqual(new Set(['XX000']))
        for (const runId of runs) await engine.forget(runId)
      } finally {
        await engine.close()
      }
    }), 60_000)

  test('has it only where the engine writes about its steps and waits: its library, which can write, must not keep that as their result', () =>
    refusingFor(1500, 'XX000', 'tuple concurrently updated', async (refuse) => {
      const notices: EngineNotice[] = []
      const engine = world.engine({ workerId: 'own', beatEveryMs: 200, deadAfterMs: 5000, onNotice: (n) => notices.push(n) })
      try {
        const runs = ids('own', 10)
        engine.register('trial@1', here('own'))
        await engine.open()
        for (const runId of runs) await engine.start({ runId, program: 'trial@1', input: { rounds: 2, stepMs: 100 } })
        await until(async () => (await world.sql`select 1 from trial_steps where run_id like 'own-%' limit 10`).length === 10)
        await refuse()
        await answering(engine, () => until(() => ended(runs), { withinMs: 30_000, what: () => world.counts() }))
        expect(await look(runs)).toMatchObject({ results: [trialResult(2)], ranAgain: [] })
        expect(new Set(notices.filter((one) => one.kind === 'run_let_go').map(({ code }) => code))).toEqual(new Set(['XX000']))
        for (const runId of runs) await engine.forget(runId)
      } finally {
        await engine.close()
      }
    }, 'agent_engine'), 60_000)

  test('a run whose end could not be written ends later, and does nothing twice', () =>
    withLogin(async (engine, alter) => {
      const did: string[] = []
      engine.register('ends@1', async (ctx, input) => {
        did.push('begins')
        const result = await ctx.step('work', async () => (did.push('works'), 'result'), STEP)
        if (did.length === 2) await alter('set default_transaction_read_only = on')
        if (input === 'fails') throw new Error('no')
        return result
      })
      await engine.open()
      for (const [input, end] of [['ends', { status: 'done', output: 'result' }], ['fails', { status: 'failed', step: null, message: 'no' }]] as const) {
        did.length = 0
        await engine.start({ runId: input, program: 'ends@1', input })
        await until(() => did.length === 2)
        // Nothing holds it any more, and nobody could write it
        await until(async () => (await world.counts()).PENDING === 1)
        await Bun.sleep(500)
        await alter('reset default_transaction_read_only')
        expect(await until(() => engine.result(input))).toEqual(end)
        // the end is written by this attempt when the database lets it in time, and else by the next one, which begins the program again. The step
        // is done once either way
        expect(did.filter((one) => one === 'works')).toHaveLength(1)
      }
    }), 60_000)
})

/** An engine with a login of its own, and a way to change what the login may do from now on. */
async function withLogin(work: (engine: PostgresEngine, alter: (how: string, options?: { ends: boolean }) => Promise<void>, user: string) => Promise<void>): Promise<void> {
  const user = `engine_${crypto.randomUUID().slice(0, 8)}`
  await world.sql.unsafe(`create role ${user} login password 'test' in role ${PROGRAM_ROLE}`)
  const engine = world.engine({ databaseUrl: withCredentials(world.url, { user, password: 'test' }), workerId: user })
  try {
    await work(engine, async (how, { ends } = { ends: true }) => {
      await world.sql.unsafe(`alter role ${user} ${how}`)
      if (ends) await world.sql`select pg_terminate_backend(pid) from pg_stat_activity where usename = ${user}`
    }, user)
  } finally {
    await engine.close()
    await world.sql.unsafe(`drop role ${user}`)
  }
}

test(`the database is away for ${AWAY_MS} ms in the middle of steps, and the clock jumps back an hour: nothing is lost`, async () => {
  const direct = new URL(world.url)
  const proxy = startTcpProxy({ host: direct.hostname, port: Number(direct.port || 5432) })
  const throughProxy = new URL(world.url)
  throughProxy.host = `127.0.0.1:${proxy.port}`
  let jump = 0
  const clock: Clock = { ...systemClock, now: () => new Date(Date.now() + jump) }
  const notices: EngineNotice[] = []
  const engine = world.engine({ databaseUrl: throughProxy.href, workerId: 'away', clock, onNotice: (n) => notices.push(n) })
  const runs = ids('away', 10)
  const times: number[] = []
  engine.register('trial@1', here('away'))
  engine.register('clock@1', async (ctx) => {
    for (let i = 0; i < 20; i++) {
      times.push(ctx.now().getTime())
      await ctx.step(`s${i}`, async () => (i === 10 ? (jump -= 3_600_000) : i), { timeoutMs: 5000, attempts: 1, backoffMs: 1, retryOn: 'never' })
    }
    return 'done'
  })
  await engine.open()
  for (const runId of runs) await engine.start({ runId, program: 'trial@1', input: { rounds: 3, stepMs: 200 } })
  await until(async () => (await world.sql`select 1 from trial_steps where run_id like 'away-%' limit 20`).length === 20)
  proxy.down()
  await Bun.sleep(AWAY_MS)
  proxy.up()
  await answering(engine, () => until(() => ended(runs), { withinMs: AWAY_MS * 2 + 30_000, what: () => world.counts() }))
  expect(notices.some((n) => n.kind === 'database_away')).toBe(true)
  expect(await look(runs)).toMatchObject({ results: [trialResult(3)], ranAgain: [], interrupted: 0 })

  await engine.start({ runId: 'clock', program: 'clock@1', input: null })
  await until(() => engine.result('clock'))
  expect(times).toHaveLength(20)
  expect(times.toSorted((a, b) => a - b)).toEqual(times)
  await engine.close()
  proxy.stop()
}, AWAY_MS * 3 + 60_000)
