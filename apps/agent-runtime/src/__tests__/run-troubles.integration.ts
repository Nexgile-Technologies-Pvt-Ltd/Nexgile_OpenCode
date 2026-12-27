/** Runs that hang, and "try this step again", through HTTP with the real engine and the real record. `every-route` asks who may. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { getRelease, getRun } from '@nexgile/agent-runtime/store'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { bank, failedTestRun, startTestRun, until } from './test-runs.ts'

let t: TestInstallation
let program: Program
let operator: TestCaller
let other: TestCaller
beforeAll(async () => {
  t = await createInstallation()
  program = await t.start()
  operator = await addPerson(program, 'Mia', { finance: ['operator'] })
  other = await addPerson(program, 'Ada', { sales: ['operator'] })
}, 30_000)
afterAll(() => t?.drop())

const list = (who: TestCaller, area: string) => call(program, who, 'GET', `/api/v1/areas/${area}/runs/in-trouble`)
const retry = (who: TestCaller, runId: string, body: unknown = { step: 'book', reason: 'The bank answers again' }, area = 'finance') => call(program, who, 'POST', `/api/v1/areas/${area}/runs/${runId}/retry-step`, body)
const status = (runId: string) => program.runtime.engine.status(runId)
const events = (runId: string) => program.runtime.record.read({ areaId: 'finance', runId, after: 0, limit: 10 })

test('a run that hangs is shown in its area and in no other one, with the step that fails and why', async () => {
  bank.answers = false
  const ours = await startTestRun(program, 'finance', 'tries@test')
  const theirs = await startTestRun(program, 'sales', 'tries@test')
  await until('both steps failed once', async () => (await program.runtime.engine.openRuns({ onlyTrouble: true })).filter((run) => run.trouble === 'step_fails').length === 2)
  for (const [who, area, runId] of [[operator, 'finance', ours], [other, 'sales', theirs]] as const) {
    expect((await list(who, area)).body).toEqual({
      runs: [
        {
          id: runId,
          caseKey: runId,
          subject: null,
          package: 'refunds',
          workflow: 'refund',
          workflowTitle: null,
          startedAt: expect.stringMatching(/^\d{4}-.*Z$/),
          trouble: 'step_fails',
          steps: [{ step: 'book', attempt: 1, failures: 1, since: expect.any(String), error: 'the bank does not answer' }],
        },
      ],
      more: false,
    })
  }
  await Promise.all([ours, theirs].map((id) => program.runtime.engine.cancel(id, 'end of the test')))
  expect((await list(operator, 'finance')).body).toEqual({ runs: [], more: false })
  bank.answers = true
}, 30_000)

test('an operator lets the failed step run again: the run goes on, and the record names the person and the reason', async () => {
  const runId = await failedTestRun(program)
  expect((await retry(operator, runId)).status).toBe(204)
  await until('the run ends', async () => (await status(runId)) === 'done')
  const { store } = program.runtime
  expect(await store.inArea('finance', (tx) => getRun(tx, runId))).toMatchObject({ state: 'running', error: null })
  const recorded = await events(runId)
  expect(recorded).toMatchObject([{ actor: { kind: 'person', id: operator.id }, event: { type: 'step.retried', step: 'book', person: operator.id, reason: 'The bank answers again' } }])
  const release = await store.inArea('finance', async (tx) => getRelease(tx, (await getRun(tx, runId))!.releaseId))
  expect(recorded[0]!.releaseDigest).toBe(release!.digest)

  expect(await retry(operator, runId)).toMatchObject({ status: 409, body: { error: { code: 'conflict' } } })
  expect(t.lines.filter((line) => line.event === 'step_runs_again')).toMatchObject([{ run: runId, step: 'book', by: operator.id }])
  expect(JSON.stringify(t.lines)).not.toContain('The bank answers again')
}, 30_000)

test('a step that failed after an approval goes again by the name that the page of the run shows', async () => {
  const runId = await failedTestRun(program, 'finance', 'approves@test')
  expect((await retry(operator, runId, { step: 'boo', reason: 'x' })).status).toBe(409)
  expect((await retry(operator, runId)).status).toBe(204)
  await until('the run ends', async () => (await status(runId)) === 'done')
}, 30_000)

test('no other run and no other step is touched, a reason is needed, and one of two people is first', async () => {
  const runId = await failedTestRun(program)
  // Their own area, but a run of another one
  expect((await retry(other, runId, undefined, 'sales')).status).toBe(404)
  expect((await retry(operator, 'no-such-run')).status).toBe(404)
  expect((await retry(operator, runId, { step: 'another', reason: 'x' })).status).toBe(409)
  for (const body of [{ step: 'book' }, { step: 'book', reason: '  ' }, { step: '', reason: 'x' }, { step: 'book', reason: 'x'.repeat(2001) }, { step: 'book', reason: 'x', person: 'ada' }]) {
    expect((await retry(operator, runId, body)).status).toBe(400)
  }
  expect(await status(runId)).toBe('failed')
  expect(await events(runId)).toEqual([])

  const second = await addPerson(program, 'Bo', { finance: ['operator'] })
  const reason = 'مرحبا 你好 🙂 '.repeat(130).trim()
  const both = await Promise.all([operator, second].map((who) => retry(who, runId, { step: 'book', reason })))
  expect(both.map((answer) => answer.status).toSorted()).toEqual([204, 409])
  await until('the run ends', async () => (await status(runId)) === 'done')
  expect(await events(runId)).toMatchObject([{ event: { reason } }])
}, 30_000)
