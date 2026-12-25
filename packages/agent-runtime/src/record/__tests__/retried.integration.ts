/** "Try this step again" with the real engine and the real record: who and why stand in the record before the step runs again. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { DurableContext, StepOptions } from '../../contracts/index.ts'
import { migrateEngine, PostgresEngine } from '../../engine/index.ts'
import { getRun, moveRun, StoreError } from '../../store/index.ts'
import { NotRecorded, recordRetry, type StepRetry, verifyRecord } from '../index.ts'
import { type RecordWorld, recordWorld } from './db.ts'

const ONCE: StepOptions = { timeoutMs: 10_000, attempts: 1, backoffMs: 1, retryOn: 'never' }
const REASON = 'The bank answers again, said Mia'
let w: RecordWorld
let engine: PostgresEngine
let isBroken = true
let held = Promise.withResolvers<void>()
let onRetry: (retry: StepRetry) => Promise<void>
/** What stood in the row and in the record of the run each time that the step began. */
const seen: Array<{ state: string | undefined; error: unknown; events: string[] }> = []

const read = (runId: string) => w.record.read({ areaId: 'finance', runId, after: 0, limit: 100 })
const row = (runId: string) => w.t.store.inArea('finance', (tx) => getRun(tx, runId))
const write = (retry: StepRetry) => recordRetry({ store: w.t.store, record: w.record, clock: w.clock }, retry)

async function openEngine(): Promise<void> {
  engine = new PostgresEngine({ databaseUrl: w.t.ownerUrl, objects: w.t.store.objects, beatEveryMs: 50, deadAfterMs: 300, lookEveryMs: 50, onRetry: (retry) => onRetry(retry) })
  engine.register('books@1', async (ctx: DurableContext) => {
    try {
      return await ctx.step('book', async () => {
        const run = await row(ctx.runId)
        seen.push({ state: run?.state, error: run?.error, events: (await read(ctx.runId)).map((e) => e.event.type) })
        if (isBroken) throw new Error('the bank does not answer')
        return 'booked'
      }, ONCE)
    } catch (err) {
      await ctx.step(`end ${ctx.retries}`, async () => {
        await w.t.store.inArea('finance', (tx) => moveRun(tx, ctx.runId, { from: ['queued', 'running'], to: 'failed', at: w.clock.now(), error: { code: 'step_failed', message: 'x', step: 'book' } }))
        return null
      }, ONCE)
      throw err
    }
  })
  engine.register('holds@1', async (ctx: DurableContext) => ctx.step('hold', async () => (await held.promise, null), { ...ONCE, timeoutMs: 60_000 }))
  await engine.open()
}

async function over(runId: string) {
  const end = performance.now() + 10_000
  for (;;) {
    const result = await engine.result(runId)
    if (result) return result
    if (performance.now() > end) throw new Error('The run did not end')
    await Bun.sleep(10)
  }
}

async function failedRun(): Promise<string> {
  const { runId } = await w.newRun()
  isBroken = true
  onRetry = write
  await engine.start({ runId, program: 'books@1', input: null })
  expect(await over(runId)).toMatchObject({ status: 'failed', step: 'book' })
  expect((await row(runId))!.state).toBe('failed')
  seen.length = 0
  return runId
}

beforeAll(async () => {
  w = await recordWorld()
  await migrateEngine({ databaseUrl: w.t.ownerUrl })
  await openEngine()
})
afterAll(async () => {
  await engine?.close()
  await w?.drop()
})

test('the record names the person and the reason before the step runs again, and the engine keeps the reason no longer', async () => {
  const runId = await failedRun()
  expect(await engine.retryStep({ runId, step: 'book', by: 'mia', reason: REASON })).toBe('started')
  expect(await over(runId)).toMatchObject({ status: 'failed' })
  isBroken = false
  expect(await engine.retryStep({ runId, step: 'book', by: 'ada', reason: 'once more' })).toBe('started')
  expect(await over(runId)).toEqual({ status: 'done', output: 'booked' })

  expect(seen).toEqual([
    { state: 'running', error: null, events: ['step.retried'] },
    { state: 'running', error: null, events: ['step.retried', 'step.retried'] },
  ])
  const events = await read(runId)
  expect(events.map(({ actor, event }) => ({ actor, event }))).toEqual([
    { actor: { kind: 'person', id: 'mia' }, event: { type: 'step.retried', v: 1, step: 'book', person: 'mia', reason: REASON } },
    { actor: { kind: 'person', id: 'ada' }, event: { type: 'step.retried', v: 1, step: 'book', person: 'ada', reason: 'once more' } },
  ])
  expect((await verifyRecord({ store: w.t.store }, { areaId: 'finance', runId })).problem).toBeNull()
  const [kept] = await w.sql`select string_agg(r::text, ' ') as rows from agent_engine.retries r where run_id = ${runId}`
  expect(kept.rows).toContain('mia')
  expect(kept.rows).not.toContain('bank')
}, 30_000)

test('the same retry a second time writes nothing and moves nothing', async () => {
  const runId = await failedRun()
  const retry: StepRetry = { runId, step: 'book', by: 'mia', reason: REASON, number: 1 }
  await write(retry)
  await write({ ...retry, reason: 'another text' })
  expect((await read(runId)).map(({ event }) => event)).toMatchObject([{ reason: REASON }])
  await w.t.store.inArea('finance', (tx) => moveRun(tx, runId, { from: ['running'], to: 'canceled', at: w.clock.now() }))
  await write(retry)
  expect((await row(runId))!.state).toBe('canceled')
})

test('nothing runs again without the record: the run fails at the same step, says why, and can be tried again', async () => {
  const runId = await failedRun()
  isBroken = false
  onRetry = async () => {
    throw new TypeError('a text with a value of the run')
  }
  expect(await engine.retryStep({ runId, step: 'book', by: 'mia', reason: REASON })).toBe('started')
  const failed = await over(runId)
  expect(failed).toEqual({ status: 'failed', step: 'book', message: 'Step "book" failed: The record of the run did not take that somebody lets it run again: TypeError' })
  expect(seen).toEqual([])
  expect((await row(runId))!.state).toBe('failed')

  onRetry = write
  expect(await engine.retryStep({ runId, step: 'book', by: 'mia', reason: REASON })).toBe('started')
  expect(await over(runId)).toEqual({ status: 'done', output: 'booked' })
  expect((await read(runId)).map(({ event }) => event)).toMatchObject([{ type: 'step.retried', person: 'mia', reason: REASON }])
}, 30_000)

test('the program stops while the record cannot be reached: the run did not fail, and the next program goes on with it', async () => {
  const runId = await failedRun()
  isBroken = false
  let asked = 0
  onRetry = async () => {
    asked++
    throw new StoreError('unreachable', 'the database is away')
  }
  const askedAgain = async () => {
    const before = asked
    while (asked === before) await Bun.sleep(5)
  }
  // Another run has a step at work, so the engine closes slowly
  held = Promise.withResolvers()
  const other = (await w.newRun()).runId
  await engine.start({ runId: other, program: 'holds@1', input: null })
  expect(await engine.retryStep({ runId, step: 'book', by: 'mia', reason: REASON })).toBe('started')
  await askedAgain()
  expect(await engine.status(runId)).toBe('running')
  const closed = engine.close({ graceMs: 20_000 })
  await askedAgain()
  // Time enough for a wrong end to be written
  await Bun.sleep(200)
  held.resolve()
  await closed
  const [kept] = await w.sql`select status from agent_engine_dbos.workflow_status where workflow_uuid = ${runId}`
  expect(['PENDING', 'ENQUEUED']).toContain(kept.status)
  expect(seen).toEqual([])

  onRetry = write
  await openEngine()
  expect(await over(runId)).toEqual({ status: 'done', output: 'booked' })
  expect(seen).toEqual([{ state: 'running', error: null, events: ['step.retried'] }])
}, 30_000)

test('a run that the store does not know is refused', async () => {
  expect(write({ runId: 'nobody', step: 'book', by: 'mia', reason: 'x', number: 1 })).rejects.toBeInstanceOf(NotRecorded)
})
