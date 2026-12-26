/** Steps that find a large answer when there is no room for it (#1650), on the real engine: they are done once more when there is, and that is no failure. */
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import type { DurableContext, Json, StepOptions } from '../../contracts/index.ts'
import type { EngineNotice, PostgresEngine } from '../index.ts'
import { onlyReads, roomForLarge } from '../large.ts'
import { attemptAtWork } from '../step-at-work.ts'
import { createWorld, until, type World } from './world.ts'

/** One failure would end the step, and so would half a second. */
const ONCE: StepOptions = { timeoutMs: 500, attempts: 1, backoffMs: 10, retryOn: 'before_effect' }
let world: World
let engine: PostgresEngine
const notices: EngineNotice[] = []
/** Each attempt that asked the system, by its run, and those whose answer is in the memory now. */
let asked: string[] = []
const inside = new Set<string>()
let mostInside = 0
/** Steps that have their answer do not end while this is closed. */
let open = Promise.withResolvers<void>()

async function answer(name: string): Promise<Json> {
  asked.push(name)
  roomForLarge()
  inside.add(name)
  mostInside = Math.max(mostInside, inside.size)
  attemptAtWork()!.whenOver(() => inside.delete(name))
  await Promise.race([open.promise, Bun.sleep(400)])
  return `the answer for ${name}`
}
const programs: Record<string, (ctx: DurableContext) => Promise<Json>> = {
  'reads@1': async (ctx) => [await ctx.step('read', () => (onlyReads(), answer(ctx.runId)), ONCE), await ctx.step('after', async () => 'after', ONCE)],
  // it may have changed something, so it is never given up
  'acts@1': async (ctx) => ctx.step('act', () => answer(ctx.runId), ONCE),
}
async function start(workerId: string): Promise<PostgresEngine> {
  const one = world.engine({ workerId, onNotice: (notice) => notices.push(notice) })
  for (const [name, program] of Object.entries(programs)) one.register(name, program)
  await one.open()
  return one
}
beforeAll(async () => {
  world = await createWorld()
  engine = await start('first')
}, 60_000)
afterEach(() => {
  asked = []
  notices.length = 0
  mostInside = 0
  open = Promise.withResolvers()
  // whoever had room has given it back, however it ended
  expect([...inside]).toEqual([])
})
afterAll(async () => {
  await engine?.close()
  await world?.drop()
}, 60_000)

const over = (runId: string) => until(() => engine.result(runId), { what: () => [asked, notices] })
const howOften = (runId: string) => asked.filter((name) => name === runId).length
const names = (kind: string, count: number) => Array.from({ length: count }, (_, index) => `${kind}-${index}`)
const steps = (runs: string) => world.sql`select run_id, attempt, failures, done from agent_engine.steps where run_id like ${runs} and step_key <> 'after' order by run_id` as unknown as Promise<Array<{ run_id: string; attempt: number; failures: number; done: boolean }>>

test('twelve at the same moment: three at a time, all of them end well, and none is asked more than twice', async () => {
  const runs = names('reads', 12)
  await Promise.all(runs.map((runId) => engine.start({ runId, program: 'reads@1', input: null })))
  // three have their room, and all others stand in the line, for longer than a step of them may take
  await until(() => new Set(asked).size === 12, { what: () => asked })
  for (const runId of runs) expect(await over(runId)).toEqual({ status: 'done', output: [`the answer for ${runId}`, 'after'] })
  expect(mostInside).toBe(3)
  expect(asked.length).toBe(12 + 9)
  expect(Math.max(...runs.map(howOften))).toBe(2)
  // an operator sees that they were tried again, and nothing counts as a failure
  for (const step of await steps('reads-%')) expect(step).toMatchObject({ attempt: howOften(step.run_id), failures: 0, done: true })
}, 30_000)

test('what may have changed something is never done twice: it takes its answer as it comes', async () => {
  const runs = names('acts', 6)
  await Promise.all(runs.map((runId) => engine.start({ runId, program: 'acts@1', input: null })))
  await until(() => inside.size === 6)
  open.resolve()
  for (const runId of runs) expect(await over(runId)).toEqual({ status: 'done', output: `the answer for ${runId}` })
  expect(asked.length).toBe(6)
})

test('canceled while it stands in the line: it is over at once, and whoever comes after it takes its turn', async () => {
  const first = names('first', 3)
  await Promise.all(first.map((runId) => engine.start({ runId, program: 'reads@1', input: null })))
  await until(() => inside.size === 3)
  await engine.start({ runId: 'unwanted', program: 'reads@1', input: null })
  await until(() => howOften('unwanted') === 1)
  await engine.start({ runId: 'next', program: 'reads@1', input: null })
  await until(() => howOften('next') === 1)
  const begun = performance.now()
  await engine.cancel('unwanted', 'Nobody wants it.')
  expect(await over('unwanted')).toEqual({ status: 'canceled', reason: 'Nobody wants it.' })
  expect(performance.now() - begun).toBeLessThan(300)
  open.resolve()
  for (const runId of [...first, 'next']) expect(await over(runId)).toMatchObject({ status: 'done' })
  expect(howOften('unwanted')).toBe(1)
  expect(howOften('next')).toBe(2)
})

test('the program stops while some stand in the line: they do not hold it up, and another program does them', async () => {
  const runs = names('stops', 8)
  await Promise.all(runs.map((runId) => engine.start({ runId, program: 'reads@1', input: null })))
  await until(() => new Set(asked).size === 8)
  const begun = performance.now()
  open.resolve()
  await engine.close({ graceMs: 5_000 })
  expect(performance.now() - begun).toBeLessThan(2_000)
  expect([...inside]).toEqual([])
  engine = await start('second')
  for (const runId of runs) expect(await over(runId)).toEqual({ status: 'done', output: [`the answer for ${runId}`, 'after'] })
  for (const step of await steps('stops-%')) expect(step).toMatchObject({ failures: 0, done: true })
}, 30_000)
