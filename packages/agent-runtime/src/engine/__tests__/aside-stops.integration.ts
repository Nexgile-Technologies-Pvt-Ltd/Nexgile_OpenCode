/** Workers that are stopped hard while runs leave the memory and come back all the time (#1479). By hand with more: `ENGINE_STOPS=100`. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { ranAgain, trialResult } from './trial.ts'
import { createWorld, until, type Worker, type World } from './world.ts'

const STOPS = Number(process.env.ENGINE_STOPS ?? 10)
const RUNS = 30
/** Each takes almost two seconds, because a run waits for its answer and then for the queue of the library. */
const ROUNDS = Math.ceil(1.5 * STOPS)
/**
 * Nobody answers a run before it has left. The answers are spread over more than the second after which a worker asks the queue again:
 * runs that come back at one moment all go to the worker that asks first, and that can be the same one in each round (#1501).
 */
const QUICKLY = { putAsideAfterMs: 20, answerAfterMs: [150, 1350] as [number, number] }
let world: World
beforeAll(async () => {
  world = await createWorld()
})
afterAll(() => world?.drop())

const count = async (where: string): Promise<number> => Number((await world.sql.unsafe(`select count(*)::int as n from agent_engine_dbos.workflow_status where ${where}`))[0].n)

/** Stops a worker hard while one of its steps is at work. Between two steps a stop interrupts nothing, and on a busy machine all the others can fall there. */
async function killInAStep(worker: Worker, workerId: string): Promise<void> {
  await until(async () => {
    worker.process.kill('SIGSTOP')
    // What it has sent already still reaches the database
    await Bun.sleep(20)
    const [atWork] = await world.sql`
      select 1 from trial_steps t where t.worker = ${workerId}
        and not exists (select 1 from agent_engine_dbos.operation_outputs o where o.workflow_uuid = t.run_id and o.function_name = 'step ' || t.step) limit 1`
    if (atWork) return true
    worker.process.kill('SIGCONT')
    await Bun.sleep(50)
    return false
  }, { withinMs: 20_000, what: () => world.counts() })
  await worker.kill()
}

test(`two workers put ${RUNS} runs aside and take them up again, and one of them is stopped hard ${STOPS} times: all runs end, and no finished step runs again`, async () => {
  const runIds = Array.from({ length: RUNS }, (_, i) => `aside-${i}`)
  const steady = world.worker({ workerId: 'steady', ...QUICKLY, start: { runIds, rounds: ROUNDS, stepMs: 150 } })
  await steady.open
  /** How many runs were aside, at each look. */
  let seenAside = 0
  for (let stop = 0; stop < STOPS; stop++) {
    const workerId = `stopped-${stop}`
    const worker = world.worker({ workerId, ...QUICKLY })
    if (stop % 4 > 0) await worker.open
    // A worker takes its first runs one second after its start
    const until = performance.now() + 900 + Math.random() * 1200
    do seenAside += await count("status = 'PENDING' and executor_id = 'put-aside'")
    while (performance.now() < until && (await Bun.sleep(20), true))
    await (stop % 4 === 3 ? killInAStep(worker, workerId) : worker.kill())
  }
  const last = world.worker({ workerId: 'last', ...QUICKLY })
  await until(async () => (await count("status = 'SUCCESS'")) === RUNS, { withinMs: 60_000, what: () => world.counts() })
  await Promise.all([steady.end(), last.end()])

  const rows = (await world.sql`select run_id, step, worker from trial_steps order by seq`) as Array<{ run_id: string; step: string; worker: string }>
  const again = [...Map.groupBy(rows, ({ run_id }) => run_id).values()].flatMap((steps) => ranAgain(steps.map(({ step }) => step)))
  console.log(`[engine] ${STOPS} stops, ${RUNS} runs that were put aside ${ROUNDS} times each: ${rows.length} steps, ${rows.length - RUNS * ROUNDS * 10} of them interrupted and done again, ${again.length} finished steps ran again; by worker ${JSON.stringify(Object.fromEntries([...Map.groupBy(rows, ({ worker }) => worker)].map(([worker, of]) => [worker, of.length])))}`)
  expect(again).toEqual([])
  const outputs = (await world.sql`select distinct output from agent_engine_dbos.workflow_output`) as Array<{ output: string }>
  expect(outputs.map(({ output }) => (JSON.parse(output) as { v: number }).v)).toEqual([trialResult(ROUNDS)])
  expect(await world.sql`select 1 from agent_engine.waits where outcome is null or aside`).toHaveLength(0)
  expect(rows.length).toBeGreaterThan(RUNS * ROUNDS * 10)
  // The runs did leave, and the workers that were stopped had some of them
  expect(seenAside).toBeGreaterThan(RUNS)
  expect(new Set(rows.map(({ worker }) => worker)).size).toBeGreaterThan(2)
}, STOPS * 2000 + 90_000)
