/** Many runs that wait at once, and one run with many steps. By hand with more: `ENGINE_WAITING=10000 ENGINE_STEPS=10000`. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { PostgresEngine } from '../index.ts'
import { trialResult } from './trial.ts'
import { createWorld, until, type World, type Worker } from './world.ts'

const RUNS = Number(process.env.ENGINE_WAITING ?? 1000)
const LIMIT_MB = 500
const STEPS = Number(process.env.ENGINE_STEPS ?? 1000)
let world: World
beforeAll(async () => {
  world = await createWorld()
})
afterAll(() => world?.drop())

const runIds = Array.from({ length: RUNS }, (_, i) => `waiting-${i}`)
const waiting = async (): Promise<number> => Number((await world.sql`select count(*)::int as n from agent_engine.waits where outcome is null and signal_name = 'go'`)[0].n)
const count = async (status: string): Promise<number> => (await world.counts())[status] ?? 0
/** The most memory that a worker had since `from`, in MB. */
const mostMemory = (worker: Worker, from = 0): number => Math.max(...worker.lines.slice(from).flatMap((l) => (l.includes('rssMb') ? [(JSON.parse(l) as { rssMb: number }).rssMb] : [])))

test(`${RUNS} runs wait for a signal in less than ${LIMIT_MB} MB, also after a restart, and all of them end`, async () => {
  const first = world.worker({ workerId: 'first', memory: true, answer: false, start: { runIds, rounds: 1, stepMs: 1 } })
  await until(async () => (await waiting()) === RUNS, { withinMs: 90_000, what: waiting })
  const seen = first.lines.length
  await until(() => first.lines.length > seen + 5)
  const firstMb = mostMemory(first)
  await first.kill()

  const second = world.worker({ workerId: 'second', memory: true, answer: false })
  await second.open
  // Each of them is back in the memory once the new process has read its history: it answers a signal at once
  await until(() => second.lines.some((l) => l.includes('worker_gone')))
  await until(async () => (await world.sql`select count(*)::int as n from agent_engine_dbos.workflow_status where status = 'PENDING' and executor_id = 'second'`)[0].n === RUNS, { withinMs: 60_000 })
  const from = second.lines.length
  await until(() => second.lines.length > from + 10)
  const secondMb = mostMemory(second)

  const third = world.worker({ workerId: 'third', answer: true })
  await until(async () => (await count('SUCCESS')) === RUNS, { withinMs: 90_000, what: () => world.counts() })
  await Promise.all([second.end(), third.end()])
  console.log(`[engine] ${RUNS} runs that wait: ${firstMb} MB at most while they began, ${secondMb} MB after a restart`)
  expect(firstMb).toBeLessThan(LIMIT_MB)
  expect(secondMb).toBeLessThan(LIMIT_MB)
  const results = (await world.sql`select distinct output from agent_engine_dbos.workflow_output`) as Array<{ output: string }>
  expect(results.map((r) => (JSON.parse(r.output) as { v: number }).v)).toEqual([trialResult(1)])
}, 300_000)

test(`one run with ${STEPS} steps goes on after a restart, and does none of them again`, async () => {
  let did = 0
  const begin = async (): Promise<PostgresEngine> => {
    const engine = world.engine({ workerId: `long-${did}` })
    engine.register('long@1', async (ctx) => {
      const items = await ctx.all(
        Array.from({ length: STEPS }, (_, i) => () => ctx.step(`item-${i}`, async () => (did++, { item: i, text: 'x'.repeat(200) }), { timeoutMs: 10_000, attempts: 1, backoffMs: 1, retryOn: 'never' })),
        { atOnce: 10 },
      )
      await ctx.waitFor('go', {})
      return items.length
    })
    await engine.open()
    return engine
  }
  const first = await begin()
  const began = performance.now()
  await first.start({ runId: 'long', program: 'long@1', input: null })
  await until(async () => (await first.status('long')) === 'waiting', { withinMs: 240_000, what: () => did })
  const work = performance.now() - began
  await first.close()

  const again = performance.now()
  const second = await begin()
  await second.signal({ runId: 'long', name: 'go', signalId: 'g', value: null })
  expect(await until(() => second.result('long'), { withinMs: 60_000 })).toEqual({ status: 'done', output: STEPS })
  console.log(`[engine] one run with ${STEPS} steps, ten at once: ${Math.round(work)} ms, and ${Math.round(performance.now() - again)} ms from a restart to its end`)
  await second.close()
  expect(did).toBe(STEPS)
}, 300_000)
