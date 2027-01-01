/** One run that begins beside hundreds of others does not wait behind all of them (END-5), on PostgreSQL. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { forWhom } from '../../clock/index.ts'
import type { DurableContext, Json, StepOptions } from '../../contracts/index.ts'
import type { PostgresEngine } from '../index.ts'
import { createWorld, until, type World } from './world.ts'

const ONCE: StepOptions = { timeoutMs: 60_000, attempts: 1, backoffMs: 10, retryOn: 'never' }
const STEPS = 30
let world: World
let engine: PostgresEngine
/** How many steps were done for each of them. */
const did = new Map<string, number>()
const ended = new Set<string>()
const whom: string[] = []

/** Small steps, as a run has them that reads, decides and writes. */
const steps = async (ctx: DurableContext): Promise<Json> => {
  for (let n = 0; n < STEPS; n++) await ctx.step(`s${n}`, async () => (did.set(forWhom(), (did.get(forWhom()) ?? 0) + 1), n), ONCE)
  ended.add(ctx.runId)
  return STEPS
}
const open = async (): Promise<PostgresEngine> => {
  // two connections for the runs and one for the beat
  const opened = world.engine({ poolSize: 3, workerId: 'worker-1' })
  opened.register('steps@1', steps)
  opened.register('says@1', async (ctx) => {
    await ctx.step('first', async () => (whom.push(forWhom()), null), ONCE)
    await ctx.waitFor('go', {})
    await ctx.step('second', async () => (whom.push(forWhom()), null), ONCE)
    return null
  })
  await opened.open()
  return opened
}

beforeAll(async () => {
  world = await createWorld()
  engine = await open()
}, 60_000)
afterAll(async () => {
  await engine?.close()
  await world?.drop()
})

test('a run for somebody else does its steps while hundreds are at work, and those with its own name share their turns', async () => {
  const MANY = 300
  await Promise.all(Array.from({ length: MANY }, (_, n) => engine.start({ runId: `many-${n}`, program: 'steps@1', input: null, forWhom: 'finance/invoices' })))
  await until(() => (did.get('finance/invoices') ?? 0) >= MANY)
  const before = did.get('finance/invoices')!
  await engine.start({ runId: 'one', program: 'steps@1', input: null, forWhom: 'support/answer' })
  await until(() => ended.has('one'))
  const meanwhile = did.get('finance/invoices')! - before
  expect(did.get('support/answer')).toBe(STEPS)
  // when all stood in one line, they did nearly all of their 9,000 steps before the one was over
  expect(meanwhile).toBeLessThan(MANY * 5)
  await until(() => ended.size === MANY + 1, { withinMs: 60_000 })
  expect(did.get('finance/invoices')).toBe(MANY * STEPS)
}, 120_000)

test('a run keeps its name when another program goes on with it, and what it starts itself shares its turns', async () => {
  await engine.start({ runId: 'says', program: 'says@1', input: null, forWhom: 'support/answer' })
  await engine.start({ runId: 'nobody', program: 'says@1', input: null })
  await until(() => whom.length === 2)
  expect(whom.splice(0).sort()).toEqual(['', 'support/answer'])
  await engine.close()
  engine = await open()
  for (const runId of ['says', 'nobody']) await engine.signal({ runId, name: 'go', signalId: 'go', value: null })
  await until(() => whom.length === 2)
  expect(whom.splice(0).sort()).toEqual(['', 'support/answer'])
}, 60_000)

test('with so many runs in the memory there is no room for new ones, and runs that only wait make some after a few seconds', async () => {
  const small = world.engine({ workerId: 'small', mostRuns: 12 })
  await engine.close()
  const { promise, resolve } = Promise.withResolvers<void>()
  small.register('waits@1', async (ctx) => (await ctx.waitFor('go', {}), null))
  small.register('works@1', async (ctx) => (await ctx.step('long', async () => (await promise, null), ONCE), null))
  await small.open()
  engine = small
  const start = (name: string, program: string, count: number) => Promise.all(Array.from({ length: count }, (_, n) => small.start({ runId: `${name}-${n}`, program, input: null, forWhom: name })))
  expect(small.freeRoom).toBe(12)
  await start('finance/waits', 'waits@1', 5)
  await until(() => small.runsFor('finance/waits') === 5)
  expect(small.freeRoom).toBe(7)
  await start('finance/works', 'works@1', 9)
  await until(() => small.runsFor('finance/works') === 9)
  expect([small.freeRoom, small.runsFor('support/answer')]).toEqual([0, 0])
  // usually they stay for a minute
  await until(() => small.runsFor('finance/waits') === 0, { withinMs: 15_000 })
  expect(small.freeRoom).toBe(3)
  // one that was put aside comes back
  await small.signal({ runId: 'finance/waits-0', name: 'go', signalId: 's-0', value: null })
  await until(async () => (await small.status('finance/waits-0')) === 'done')
  resolve()
  await until(() => small.freeRoom === 12)
  expect(small.runsFor('finance/works')).toBe(0)
}, 60_000)
