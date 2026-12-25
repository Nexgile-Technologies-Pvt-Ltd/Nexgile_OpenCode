/** Many runs that wait at once: for a signal, in the memory of one process. By hand with more: `ENGINE_WAITING=10000`. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { trialResult } from './trial.ts'
import { createWorld, until, type World, type Worker } from './world.ts'

const RUNS = Number(process.env.ENGINE_WAITING ?? 1000)
const LIMIT_MB = 500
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
