/** Many runs that hold a lot at the same time, with little room for them (#1650), on PostgreSQL. */
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { type DurableContext, type Json, NotNow, type StepOptions } from '../../contracts/index.ts'
import { randomFrom } from '../../testing/index.ts'
import type { EngineNotice, PostgresEngine } from '../index.ts'
import { createWorld, until, type World } from './world.ts'

const ONCE: StepOptions = { timeoutMs: 60_000, attempts: 1, backoffMs: 10, retryOn: 'never' }
const MB = 1_000_000
let world: World
let engine: PostgresEngine
/** Each step that did its work, and each time that a program began. */
const did: string[] = []
const contexts: Array<{ runId: string; context: WeakRef<DurableContext>; at: number }> = []
const notices: EngineNotice[] = []
let gates = new Map<string, PromiseWithResolvers<Json>>()
const gate = (name: string) => {
  const known = gates.get(name) ?? Promise.withResolvers<Json>()
  gates.set(name, known)
  return known
}
let isAway = false

type Program = (ctx: DurableContext, input: Json) => Promise<Json>
const programs: Record<string, Program> = {
  /** `list`: how many bytes each of its steps gives. The run holds all of them. */
  async 'holds@1'(ctx, input) {
    contexts.push({ runId: ctx.runId, context: new WeakRef(ctx), at: performance.now() })
    const held: string[] = []
    for (const [index, bytes] of (input as { list: number[] }).list.entries()) held.push(await ctx.step(`s${index}`, async () => (did.push(`${ctx.runId} s${index}`), textOf(ctx.runId, index, bytes)), ONCE))
    return held.map((text, index) => (text === textOf(ctx.runId, index, text.length) ? text.length : -1))
  },
  /** Beside each other: a step that a test ends, and steps that hold more and more. */
  async 'beside@1'(ctx) {
    contexts.push({ runId: ctx.runId, context: new WeakRef(ctx), at: performance.now() })
    const step = (key: string, work: () => Promise<Json>) => ctx.step(key, async () => (did.push(`${ctx.runId} ${key}`), work()), ONCE)
    return ctx.all<Json>([async () => [await step('slow', () => gate(`${ctx.runId} slow`).promise), await step('then', async () => 'then')], async () => {
      for (let index = 0; index < 4; index++) await step(`large-${index}`, async () => textOf(ctx.runId, index, MB))
      return step('last', async () => 'last')
    }], { atOnce: 2 })
  },
  async 'asks@1'(ctx) {
    contexts.push({ runId: ctx.runId, context: new WeakRef(ctx), at: performance.now() })
    const before = await ctx.step('before', async () => (did.push(`${ctx.runId} before`), textOf(ctx.runId, 0, 2 * MB)), ONCE)
    const said = await ctx.waitFor<Json>('go', {})
    return ctx.step('after', async () => (did.push(`${ctx.runId} after`), [before.length, said.kind === 'signal' ? said.value : null]), ONCE)
  },
  async 'away@1'(ctx) {
    contexts.push({ runId: ctx.runId, context: new WeakRef(ctx), at: performance.now() })
    const before = await ctx.step('before', async () => (did.push(`${ctx.runId} before`), textOf(ctx.runId, 0, 2 * MB)), ONCE)
    const there = await ctx.step('there', async () => {
      if (isAway) throw new NotNow('It is away.')
      did.push(`${ctx.runId} there`)
      return 'there'
    }, { ...ONCE, retryOn: 'before_effect' })
    return [before.length, there]
  },
}
/** Another text for each run and step, so that a mistake in them is seen. */
const textOf = (runId: string, index: number, bytes: number): string => `${runId} ${index} `.repeat(Math.ceil(bytes / (runId.length + 3))).slice(0, bytes)

async function open(workerId: string, mostHeldBytes: number): Promise<PostgresEngine> {
  const one = world.engine({ workerId, mostHeldBytes, onNotice: (notice) => notices.push(notice) })
  for (const [name, program] of Object.entries(programs)) one.register(name, program)
  await one.open()
  return one
}

beforeAll(async () => {
  world = await createWorld()
  engine = await open('first', 5 * MB)
}, 60_000)
afterEach(() => {
  did.length = 0
  contexts.length = 0
  notices.length = 0
  gates = new Map()
  isAway = false
})
afterAll(async () => {
  await engine?.close()
  await world?.drop()
}, 60_000)

const over = (runId: string, withinMs = 20_000) => until(() => engine.result(runId), { withinMs, what: () => [did, notices] })
const begins = (runId: string) => contexts.filter((one) => one.runId === runId).length
/** How many steps of these runs have a result that is written down. */
const kept = async (runIds: string) => ((await world.sql`select count(*)::int as steps from agent_engine_dbos.operation_outputs where workflow_uuid like ${runIds} and function_name like 'step %'`) as Array<{ steps: number }>)[0]!.steps
const once = (list: readonly string[]) => expect([...list].sort()).toEqual([...new Set(list)].sort())

test('twenty runs of 3 MB with room for 5: each comes to its end, and no step is done twice', async () => {
  const runs = Array.from({ length: 20 }, (_, index) => `many-${index}`)
  for (const runId of runs) await engine.start({ runId, program: 'holds@1', input: { list: [MB, MB, MB] } })
  for (const runId of runs) expect(await over(runId)).toEqual({ status: 'done', output: [MB, MB, MB] })
  expect(did).toHaveLength(60)
  once(did)
  // some had to leave, and the first one never
  expect(contexts.length).toBeGreaterThan(20)
  expect(begins('many-0')).toBe(1)
  // told once, however often it happens
  expect(notices).toEqual([{ kind: 'runs_wait_for_room', runs: expect.any(Number) }])
}, 60_000)

test('runs that hold little are not held up by it', async () => {
  await engine.start({ runId: 'much', program: 'beside@1', input: null })
  await until(() => did.includes('much last'))
  for (const runId of ['little-1', 'little-2']) await engine.start({ runId, program: 'holds@1', input: { list: [10, 100_000, 10] } })
  await engine.start({ runId: 'much-too', program: 'holds@1', input: { list: [2 * MB, 10] } })
  for (const runId of ['little-1', 'little-2']) expect(await over(runId)).toEqual({ status: 'done', output: [10, 100_000, 10] })
  expect(await engine.result('much-too')).toBeNull()
  expect(await engine.status('much-too')).toBe('running')
  gate('much slow').resolve('slow')
  expect(await over('much')).toEqual({ status: 'done', output: [['slow', 'then'], 'last'] })
  expect(await over('much-too')).toEqual({ status: 'done', output: [2 * MB, 10] })
  once(did)
}, 30_000)

test('it leaves only when no step of it is at work, and nothing of it stays in the memory', async () => {
  await engine.start({ runId: 'a-first', program: 'beside@1', input: null })
  await until(() => did.includes('a-first last'))
  // the second one has a step at work beside those that make it large
  await engine.start({ runId: 'b-second', program: 'beside@1', input: null })
  await until(() => did.includes('b-second large-0'))
  await Bun.sleep(300)
  expect(did).not.toContain('b-second large-1')
  expect(begins('b-second')).toBe(1)
  gate('b-second slow').resolve('ready')
  // what the step gave is kept, and the next one does not begin
  await until(async () => (await kept('b-second')) === 2)
  await Bun.sleep(100)
  expect(did).not.toContain('b-second then')
  await until(() => {
    Bun.gc(true)
    return contexts.find(({ runId }) => runId === 'b-second')!.context.deref() === undefined
  })
  gate('a-first slow').resolve('ready')
  expect(await over('a-first')).toEqual({ status: 'done', output: [['ready', 'then'], 'last'] })
  expect(await over('b-second')).toEqual({ status: 'done', output: [['ready', 'then'], 'last'] })
  expect(begins('b-second')).toBeGreaterThan(1)
  once(did)
}, 30_000)

test('those that wait for a person or for a system that is away make room first, and lose nothing', async () => {
  isAway = true
  await engine.start({ runId: 'asks', program: 'asks@1', input: null })
  await engine.start({ runId: 'away', program: 'away@1', input: null })
  await until(async () => (await engine.status('asks')) === 'waiting' && ((await world.sql`select 1 from agent_engine.steps where run_id = 'away' and step_key = 'there' and away >= 2`) as unknown[]).length > 0)
  // both began before, and neither can go on. That is known after a second
  await Bun.sleep(1_200)
  await engine.start({ runId: 'works', program: 'holds@1', input: { list: [2 * MB, 2 * MB, 2 * MB] } })
  expect(await over('works')).toEqual({ status: 'done', output: [2 * MB, 2 * MB, 2 * MB] })
  expect(begins('works')).toBe(1)
  isAway = false
  await engine.signal({ runId: 'asks', name: 'go', signalId: '1', value: 'yes' })
  expect(await over('asks')).toEqual({ status: 'done', output: [2 * MB, 'yes'] })
  expect(await over('away')).toEqual({ status: 'done', output: [2 * MB, 'there'] })
  once(did)
  expect(((await world.sql`select failures from agent_engine.steps where run_id = 'away' and step_key = 'there'`) as Array<{ failures: number }>)[0]!.failures).toBe(0)
}, 40_000)

test('canceled while it waits for room: it is over at once, and is not begun once more', async () => {
  await engine.start({ runId: 'stays', program: 'beside@1', input: null })
  await until(() => did.includes('stays last'))
  await engine.start({ runId: 'goes', program: 'holds@1', input: { list: [2 * MB, 2 * MB] } })
  await until(() => did.includes('goes s0'))
  await Bun.sleep(300)
  await engine.cancel('goes', 'not needed')
  expect(await engine.result('goes')).toEqual({ status: 'canceled', reason: 'not needed' })
  expect(await engine.forget('goes')).toBe(true)
  gate('stays slow').resolve('ready')
  expect(await over('stays')).toMatchObject({ status: 'done' })
  await Bun.sleep(1_300)
  expect(begins('goes')).toBe(1)
  // its id can be used again
  await engine.start({ runId: 'goes', program: 'holds@1', input: { list: [3] } })
  expect(await over('goes')).toEqual({ status: 'done', output: [3] })
  expect(notices).toEqual([])
}, 30_000)

test('all of them come back after a restart: a few at a time, and each with what it had', async () => {
  const runs = Array.from({ length: 12 }, (_, index) => `again-${index}`)
  for (const runId of runs) await engine.start({ runId, program: 'asks@1', input: null })
  await until(async () => (await kept('again-%')) === 12)
  await engine.close()
  const before = contexts.length
  engine = await open('second', 5 * MB)
  await until(() => contexts.length - before >= 3)
  // two of them fit. After a second, when it is known that they only wait, the next two get their turn
  const [first, , third] = contexts.slice(before)
  expect(third!.at - first!.at).toBeGreaterThan(900)
  for (const runId of runs) await engine.signal({ runId, name: 'go', signalId: '1', value: runId })
  for (const runId of runs) expect(await over(runId, 30_000)).toEqual({ status: 'done', output: [2 * MB, runId] })
  once(did)
}, 60_000)

test('a program that stops while runs wait for room leaves them to the others', async () => {
  const runs = Array.from({ length: 6 }, (_, index) => `left-${index}`)
  for (const runId of runs) await engine.start({ runId, program: 'holds@1', input: { list: [2 * MB, 2 * MB] } })
  await until(() => did.length >= 3)
  await engine.close({ graceMs: 1_000 })
  engine = await open('third', 5 * MB)
  for (const runId of runs) expect(await over(runId)).toEqual({ status: 'done', output: [2 * MB, 2 * MB] })
  once(did)
}, 60_000)

test('60 made-up runs side by side end as each of them would alone', async () => {
  const random = randomFrom(1650)
  const sizes = Array.from({ length: 60 }, () => Array.from({ length: 1 + random.below(6) }, () => random.pick([5, 60_000, 300_000, 900_000, 2_500_000])))
  await Promise.all(sizes.map((list, index) => engine.start({ runId: `made-up-${index}`, program: 'holds@1', input: { list } })))
  for (const [index, list] of sizes.entries()) expect(await over(`made-up-${index}`, 60_000)).toEqual({ status: 'done', output: list })
  expect(did).toHaveLength(sizes.flat().length)
  once(did)
}, 120_000)
