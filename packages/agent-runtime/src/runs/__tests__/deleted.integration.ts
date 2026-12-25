/** The data of a run was deleted after it had failed (#1563): nothing lets it go on, and nothing about it is written any more. */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { flow, packageWith, workflowFile } from '../../interpreter/__tests__/made-up.ts'
import { CaseIsOpen, cleanUp, deletePersonalData, NotRecorded, recordRetry, verifyRecord } from '../../record/index.ts'
import { forgetCase, markRecordsDeleted } from '../../store/index.ts'
import { MemoryGateway } from '../../testing/index.ts'
import { innerRunId } from '../index.ts'
import { KEYS, RunsWorld } from './world.ts'

let w: RunsWorld
beforeAll(async () => {
  w = await RunsWorld.open()
}, 30_000)
afterAll(() => w?.drop())

const NAME = 'Ada Example'
let isAway = true
let asked = 0
beforeEach(() => {
  isAway = true
  asked = 0
  w.outside.gateway = new MemoryGateway({
    reads: { 'get-invoice': { run: async ({ invoiceId }) => {
      asked++
      if (isAway) throw new Error('away')
      return { invoiceId: String(invoiceId), amount: '40.00', status: NAME }
    } } },
  })
})

const LOOK = '- { id: look, title: Look, kind: read, read: get-invoice, with: { invoiceId: "of Ada Example" } }'
const looking = flow(LOOK)
const forget = (caseId: string) => deletePersonalData({ store: w.t.store, clock: w.clock, keys: KEYS }, 'finance', caseId, { actor: { kind: 'system' }, reason: 'Request 17' })
const letGoOn = (runId: string, step = 'look') => w.engine.retryStep({ runId, step, by: 'otto', reason: `${NAME} called` })
const caseOf = async (runId: string) => (await w.row(runId)).caseId
/** All that the database says about a run, as text. */
const written = async (runId: string) => JSON.stringify([await w.row(runId), await w.steps(runId), await w.kept(runId)])
async function failed(): Promise<string> {
  const runId = await w.start(looking)
  expect(await w.over(runId)).toMatchObject({ result: 'failed' })
  return runId
}

test('the personal data of its case: it fails at the same place without asking anybody, and stays as the deletion has left it', async () => {
  const runId = await failed()
  const caseId = await caseOf(runId)
  expect(await forget(caseId)).toEqual([runId])
  const before = await written(runId)
  expect(before).not.toContain(NAME)
  isAway = false
  asked = 0
  for (let time = 0; time < 2; time++) {
    expect(await letGoOn(runId)).toBe('started')
    await w.until(async () => (await w.engine.result(runId))?.status === 'failed', 'the end')
    expect(await w.engine.result(runId)).toMatchObject({ step: 'look', message: expect.stringContaining('NotRecorded') })
  }
  expect(asked).toBe(0)
  expect(await written(runId)).toBe(before)
  expect((await verifyRecord({ store: w.t.store }, { areaId: 'finance', runId })).problem).toBeNull()
  // a version from before let such a run go on, and what it wrote then goes with a second deletion
  await w.sql`update run_steps set output = ${JSON.stringify({ of: NAME })}::text::jsonb where run_id = ${runId}`
  expect(await written(runId)).toContain(NAME)
  expect(await forget(caseId)).toEqual([runId])
  expect(await written(runId)).toBe(before)
  // the clean-up takes the rest, with the reason of the person who tried
  expect(await cleanUp({ store: w.t.store, clock: w.clock, engine: w.engine }, 'finance')).toBe(1)
  expect(await w.engine.status(runId)).toBeNull()
  expect(await w.sql`select * from agent_engine.retries where run_id = ${runId}`).toHaveLength(0)
})

test('its record, because the time was over', async () => {
  const runId = await failed()
  await w.t.store.inArea('finance', (tx) => markRecordsDeleted(tx, [runId], 1))
  const before = await written(runId)
  asked = 0
  expect(await letGoOn(runId)).toBe('started')
  await w.until(async () => (await w.engine.result(runId))?.status === 'failed', 'the end')
  expect([asked, await written(runId)]).toEqual([0, before])
})

test('a run inside of another one belongs to the same case', async () => {
  const runId = await w.start(packageWith(workflowFile('flow', '- { id: more, title: More, kind: workflow, workflow: inner }'), workflowFile('inner', LOOK)))
  const inside = innerRunId(runId, 'more')
  expect(await w.over(runId)).toMatchObject({ result: 'failed' })
  expect((await forget(await caseOf(runId)))!.sort()).toEqual([runId, inside].sort())
  isAway = false
  asked = 0
  for (const id of [inside, runId]) {
    const before = await written(id)
    const ended = await w.engine.result(id)
    expect(await letGoOn(id, ended?.status === 'failed' ? ended.step! : '')).toBe('started')
    await w.until(async () => (await w.engine.result(id))?.status === 'failed', 'the end')
    expect(await written(id)).toBe(before)
  }
  expect(asked).toBe(0)
})

test('it waits for a deletion that is at work, and then it does not go on', async () => {
  const runId = await failed()
  const caseId = await caseOf(runId)
  const { promise: held, resolve: letEnd } = Promise.withResolvers<void>()
  const begun = Promise.withResolvers<void>()
  const deletion = w.t.store.inArea('finance', async (tx) => {
    await forgetCase(tx, caseId)
    begun.resolve()
    await held
  })
  await begun.promise
  const retry = recordRetry({ store: w.t.store, record: w.record, clock: w.clock }, { runId, step: 'look', by: 'otto', reason: 'x', number: 1, again: ['look'] }).then(() => 'went on', (error) => error as Error)
  expect(await Promise.race([retry, Bun.sleep(200).then(() => 'waits')])).toBe('waits')
  letEnd()
  await deletion
  expect(await retry).toBeInstanceOf(NotRecorded)
  expect((await w.row(runId)).state).toBe('failed')
})

test('in the same moment: it goes on and the deletion says that it is open, or it is deleted and stays over', async () => {
  isAway = true
  const ends = { open: 0, deleted: 0 }
  const runs = await Promise.all(Array.from({ length: 40 }, failed))
  // the engine takes such a run about a second later
  await Promise.all(runs.map(async (runId, at) => {
    const caseId = await caseOf(runId)
    const [, result] = await Promise.all([letGoOn(runId), Bun.sleep(at * 40).then(() => forget(caseId)).catch((error) => error as Error)])
    await w.until(async () => (await w.engine.result(runId)) !== null && (await w.row(runId)).endedAt !== null, 'the end')
    if (result instanceof CaseIsOpen) {
      ends.open++
      expect(await w.events(runId, 'step.retried')).toMatchObject([{ reason: `${NAME} called` }])
    } else {
      expect(result).toEqual([runId])
      ends.deleted++
      // it did not go on at all, or it had come to its end once more before the deletion
      expect(await written(runId)).not.toContain(NAME)
    }
  }))
  console.log('[deleted] in the same moment', ends)
  expect(ends.deleted).toBeGreaterThan(0)
}, 60_000)
