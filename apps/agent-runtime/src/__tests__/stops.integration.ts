/** The switches that stop runs, in the running program. */
import { getRun } from '@nexgile/agent-runtime/store'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { Program } from '../program.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { bank, startTestRun, until } from './test-runs.ts'

let t: TestInstallation
let program: Program
beforeAll(async () => {
  t = await createInstallation()
  program = await t.start()
}, 30_000)
afterAll(() => t?.drop())

const mia = { kind: 'person', id: 'mia' } as const
const row = (runId: string) => program.runtime.store.inArea('finance', async (tx) => (await getRun(tx, runId))!)

test('the program ends the runs of a stop at once, whoever set it, and the record says who and why', async () => {
  bank.answers = false
  const runs = [await startTestRun(program, 'finance', 'tries@test'), await startTestRun(program, 'finance', 'tries@test')]
  const { switches, engine } = program.runtime
  const begin = performance.now()
  expect(await switches.set('finance', { covers: 'run', id: runs[0]!, form: 'end', reason: 'Wrong customer.' }, mia)).toMatchObject({ kind: 'set', isNew: true })
  await until('the run is over', async () => (await row(runs[0]!)).state === 'canceled')
  expect(performance.now() - begin).toBeLessThan(5_000)
  expect(await engine.status(runs[0]!)).toBe('canceled')
  expect((await row(runs[0]!)).error).toEqual({ code: 'canceled', message: 'A person stopped it: Wrong customer.' })
  const events = await program.runtime.record.read({ areaId: 'finance', runId: runs[0]!, after: 0, limit: 10 })
  expect(events.map(({ event }) => event)).toMatchObject([{ type: 'run.stopped', person: 'mia', reason: 'Wrong customer.' }, { type: 'run.finished', result: 'canceled' }])

  // The other one works on
  expect((await row(runs[1]!)).state).toBe('running')
  await switches.setForAll({ form: 'end', reason: 'An attack.' }, 'root')
  await until('the other run is over', async () => (await row(runs[1]!)).state === 'canceled')
  for (const { stopId } of await switches.list('finance')) expect(await switches.liftForAll(stopId, 'Over.', 'root')).toBe(true)
}, 30_000)
