/** Runs of workflows in the running program: the engine knows the interpreter, and what becomes of a run stands in its rows and its record. */
import type { Json } from '@nexgile/agent-runtime/contracts'
import { PROGRAM, type RunStart } from '@nexgile/agent-runtime/interpreter'
import { addRun, getRelease, takeCase } from '@nexgile/agent-runtime/store'
import { addTestRelease } from '@nexgile/agent-runtime/store/testing'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

let t: TestInstallation
let program: Program
let auditor: TestCaller
let releaseId: string
beforeAll(async () => {
  t = await createInstallation()
  program = await t.start()
  auditor = await addPerson(program, 'Ada', { finance: ['auditor'] })
  releaseId = await addTestRelease(program.runtime.store, 'finance')
}, 30_000)
afterAll(() => t?.drop())

/** As the start of runs does it (RTM-7): first the row, then the engine. */
async function start(): Promise<string> {
  const { store, engine, clock } = program.runtime
  const runId = Bun.randomUUIDv7()
  const at = clock.now()
  const { caseId, digest } = await store.inArea('finance', async (tx) => {
    const taken = await takeCase(tx, { package: 'refunds', workflow: 'refund', key: runId, caseId: Bun.randomUUIDv7(), runId, until: at, at })
    await addRun(tx, { id: runId, caseId: taken.caseId, releaseId, package: 'refunds', workflow: 'refund', state: 'queued', startedBy: { kind: 'person', id: 'mia' }, input: { inline: {} }, at })
    return { caseId: taken.caseId, digest: (await getRelease(tx, releaseId))!.digest }
  })
  const input: RunStart = {
    scope: { areaId: 'finance', runId, caseId, releaseDigest: digest }, workflow: 'refund', startedBy: { kind: 'person', id: 'mia' }, forPerson: null, input: {}, content: null, startedAt: at.toISOString(), level: 1, parentRunId: null,
  }
  await engine.start({ runId, program: PROGRAM, input: input as unknown as Json })
  return runId
}
const shown = async (runId: string) => (await call(program, auditor, 'GET', `/api/v1/areas/finance/runs/${runId}`)).body

test('a run that cannot go on says why, in its row and in its record, and the record is whole', async () => {
  const runId = await start()
  await until('the run is over', async () => (await program.runtime.engine.status(runId)) === 'failed')
  expect(await shown(runId)).toMatchObject({ state: 'failed', endedAt: expect.any(String), error: { code: 'cannot_run' } })
  const { body } = await call(program, auditor, 'GET', `/api/v1/areas/finance/runs/${runId}/events`)
  expect((body.events as Array<{ event: { type: string } }>).map(({ event }) => event.type)).toEqual(['run.started', 'run.finished'])
  expect(body.events.at(-1).event.problem).toEqual({ code: 'cannot_run', by: null, message: 'The files of refunds 1.0.0 are missing in the object store.' })
  expect((await call(program, auditor, 'GET', `/api/v1/areas/finance/runs/${runId}/check`)).body).toMatchObject({ problem: null })
  expect(await program.runtime.workflows.cancel({ areaId: 'finance', runId, parentRunId: null, reason: 'Late.' })).toBe(false)
})

test('an event that nobody waits for is heard by nobody', async () => {
  expect(await program.runtime.workflows.events.tell({ areaId: 'finance', event: 'paid', key: 'R-1', value: {}, eventId: 'e-1', by: { kind: 'person', id: 'person-2' } })).toBe(0)
})
