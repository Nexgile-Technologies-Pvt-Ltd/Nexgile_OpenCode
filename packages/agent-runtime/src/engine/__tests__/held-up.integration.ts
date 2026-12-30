/**
 * A computer that is held up: a run that this worker took is not at work yet when the worker looks for the runs that nobody works on (#1979).
 * It begins in one of the worst moments, and does each step once all the same.
 */
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { DBOS } from '@dbos-inc/dbos-sdk'
import { DBOSExecutor } from '@dbos-inc/dbos-sdk/internal/dbos-executor'
import type { StepOptions } from '../../contracts/index.ts'
import type { EngineNotice, PostgresEngine } from '../index.ts'
import { createWorld, QUICK, until, type World } from './world.ts'

const ONCE: StepOptions = { timeoutMs: 60_000, attempts: 1, backoffMs: 10, retryOn: 'never' }
/** The parts of the engine and of the library that are held up here. */
interface Inside {
  tables: { heldBut(workerId: string, runIds: string[], quietForMs: number): Promise<string[]> }
  outside: <T>(work: () => T) => T
  run(input: unknown): Promise<unknown>
}
interface Library {
  /** Begins a run that was taken from a queue. */
  executeDequeuedWorkflow(status: { workflowUUID: string }, holder: string): Promise<unknown>
}

let world: World
let engine: PostgresEngine
let inside: Inside
let library: Library
let real: { heldBut: Inside['tables']['heldBut']; outside: Inside['outside']; run: Inside['run']; begin: Library['executeDequeuedWorkflow'] }
const notices: EngineNotice[] = []
const did: string[] = []

beforeAll(async () => {
  world = await createWorld()
  engine = world.engine({ workerId: 'first', onNotice: (notice) => notices.push(notice) })
  engine.register('pays@1', async (ctx) => {
    await ctx.step('pay', async () => (did.push(`${ctx.runId} pay`), await Bun.sleep(400), null), ONCE)
    return ctx.step('tell', async () => (did.push(`${ctx.runId} tell`), 'paid'), ONCE)
  })
  await engine.open()
  inside = engine as unknown as Inside
  library = DBOSExecutor.globalInstance as unknown as Library
  real = { heldBut: inside.tables.heldBut, outside: inside.outside, run: inside.run, begin: library.executeDequeuedWorkflow }
}, 60_000)
afterEach(() => {
  inside.tables.heldBut = real.heldBut
  inside.outside = real.outside
  inside.run = real.run
  library.executeDequeuedWorkflow = real.begin
  did.length = 0
  notices.length = 0
})
afterAll(async () => {
  await engine?.close()
  await world?.drop()
}, 60_000)

const over = (runId: string) => until(() => engine.result(runId), { withinMs: 15_000, what: () => engine.openRuns() })

/** Starts a run that comes back into the queue at once, and holds it between the moment it is taken from there and the moment it begins. */
const heldUp = async (runId: string): Promise<() => void> => {
  const { promise, resolve } = Promise.withResolvers<void>()
  let isFirst = true
  library.executeDequeuedWorkflow = async function (status, holder) {
    if (status.workflowUUID === runId && isFirst) {
      isFirst = false
      // the others of the same round do not wait for it
      void promise.then(() => real.begin.call(library, status, holder))
      return
    }
    return real.begin.call(library, status, holder)
  }
  inside.run = () => {
    inside.run = real.run
    DBOSExecutor.globalInstance!.systemDatabase.forgetRunningWorkflows([runId])
    void real.outside.call(engine, () => DBOS.resumeWorkflow(runId))
    return new Promise<never>(() => {})
  }
  await engine.start({ runId, program: 'pays@1', input: null })
  return resolve
}

test('it begins just after the worker looked: nothing is given back', async () => {
  let looked = 0
  inside.tables.heldBut = async (...args) => {
    const found = await real.heldBut.apply(inside.tables, args)
    if (found.includes('looked') && looked++ === 0) {
      goOn()
      await until(async () => did.includes('looked pay'))
    }
    return found
  }
  const goOn = await heldUp('looked')
  expect(await over('looked')).toEqual({ status: 'done', output: 'paid' })
  expect(looked).toBeGreaterThan(0)
  expect(did).toEqual(['looked pay', 'looked tell'])
}, 30_000)

test('it begins while it is given back: only the one that holds it goes on', async () => {
  let given = 0
  inside.tables.heldBut = async (...args) => {
    const found = await real.heldBut.apply(inside.tables, args)
    if (found.includes('given') && given++ === 0)
      inside.outside = <T>(work: () => T): T => {
        inside.outside = real.outside
        goOn()
        return Bun.sleep(150).then(() => real.outside.call(engine, work)) as T
      }
    return found
  }
  const goOn = await heldUp('given')
  expect(await over('given')).toEqual({ status: 'done', output: 'paid' })
  expect(given).toBeGreaterThan(0)
  expect(did).toEqual(['given pay', 'given tell'])
}, 30_000)

test('it never begins: it is given back, and somebody does it', async () => {
  await heldUp('lost')
  expect(await over('lost')).toEqual({ status: 'done', output: 'paid' })
  expect(did).toEqual(['lost pay', 'lost tell'])
}, 30_000)

test('each start takes longer than a worker may be silent: it begins once, and comes to its end', async () => {
  let began = 0
  inside.run = async function (input) {
    began++
    await Bun.sleep(3 * QUICK.deadAfterMs)
    return real.run.call(engine, input)
  }
  await engine.start({ runId: 'slow', program: 'pays@1', input: null })
  expect(await over('slow')).toEqual({ status: 'done', output: 'paid' })
  expect(began).toBe(1)
  expect(did).toEqual(['slow pay', 'slow tell'])
}, 30_000)
