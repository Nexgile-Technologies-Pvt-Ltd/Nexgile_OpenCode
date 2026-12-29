/** What a person does with a plan that goes on (FLW-7), through HTTP with the real engine and the real record. `every-route` asks who may. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { modelsOfParts, offerIn, PartsDesk, partsFiles } from './parts-desk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

const desk = new PartsDesk()
let t: TestInstallation
let program: Program
let olga: TestCaller
let ada: TestCaller
beforeAll(async () => {
  t = await createInstallation((text) => desk.world.settings(text)
    .replace(/^( {4}finance: )\{ main: .*$/m, `$1${modelsOfParts('own')}`)
    .replace('      ledgerly: {', `${desk.systems('parts-one')}$&`))
  program = await t.start({ fetch: desk.world.fetch })
  const flow = 'workflows/offer.yaml'
  const files = partsFiles()
  // nobody looks at the plan first
  await offerIn(program, files.set(flow, new TextEncoder().encode(new TextDecoder().decode(files.get(flow)).replace(/^ {4}approval: .*\n/m, ''))))
  olga = await addPerson(program, 'Olga', { finance: ['operator', 'auditor'] })
  ada = await addPerson(program, 'Ada', { sales: ['operator'] })
}, 60_000)
afterAll(async () => {
  await desk.stop()
  await t?.drop()
})

const RUNS = '/api/v1/areas/finance/runs'
const STEP = 'work-out'
/** A worker has two parts, and the ones with these shares wait. */
async function offer(number: string, waits: readonly string[]): Promise<string> {
  desk.hold(number, waits)
  const { status, body } = await call(program, olga, 'POST', '/api/v1/areas/finance/workflows/offer/runs', { input: { number, request: `${number}: 8 parts, 2 for a worker` } })
  if (status >= 300) throw new Error(JSON.stringify(body))
  await until('all four and the one for the stock have begun', async () => (await events(body.runId, 'job.asked')).length === 5)
  return body.runId
}
async function events(runId: string, type: string): Promise<any[]> {
  const { body } = await call(program, olga, 'GET', `${RUNS}/${runId}/events?limit=500`)
  return body.events.map(({ event }: { event: { type: string } }) => event).filter((event: { type: string }) => event.type === type)
}
const isOver = (runId: string) => until('the run ends', async () => !['queued', 'running', 'waiting'].includes((await call(program, olga, 'GET', `${RUNS}/${runId}`)).body.state))
const tell = (runId: string, body: unknown, headers: Record<string, string> = {}, who = olga) => call(program, who, 'POST', `${RUNS}/${runId}/plan/words`, body, headers)
const stop = (runId: string, step: string, who = olga) => call(program, who, 'POST', `${RUNS}/${runId}/plan/stop-worker`, { step })

test('words for the planner: they stand in the record once for each key, change the plan, and need a plan that goes on', async () => {
  const runId = await offer('R-1', ['P-3'])
  const key = { 'idempotency-key': crypto.randomUUID() }
  const words = 'Say how the parts are packed: packing matters.'
  expect((await tell(runId, { step: STEP, words }, key)).status).toBe(204)
  // the answer was lost, and the page asks again
  expect((await tell(runId, { step: STEP, words }, key)).status).toBe(204)
  expect(await events(runId, 'plan.told')).toEqual([expect.objectContaining({ step: STEP, person: olga.id, words })])

  for (const [body, status, reason] of [
    [{ step: STEP, words: '  ' }, 400, 'words_missing'], [{ step: STEP, words: 'x'.repeat(2_001) }, 400, 'too_long'], [{ step: STEP, words: 'a\u0000b' }, 400, undefined],
    [{ step: 'sum', words }, 404, 'no_plan'], [{ step: `${STEP}/workers/1`, words }, 404, 'no_plan'],
  ] as const) {
    const answer = await tell(runId, body)
    expect([answer.status, answer.body.error.reason, answer.body.error.message]).toEqual([status, reason, expect.any(String)] as unknown[])
  }
  expect((await tell(runId, { step: STEP, words, as: 'admin' })).status).toBe(400)
  // an operator of another area does not even hear that there is this run
  expect((await tell(runId, { step: STEP, words }, {}, ada)).status).toBe(404)
  expect((await tell(crypto.randomUUID(), { step: STEP, words })).status).toBe(404)

  desk.hold('R-1', [])
  await isOver(runId)
  expect((await events(runId, 'plan.made')).at(1)).toMatchObject({ version: 2, why: `A person has said: ${words}`, jobs: expect.arrayContaining([expect.objectContaining({ id: 'packing' })]) })
  const late = await tell(runId, { step: STEP, words })
  expect([late.status, late.body.error.reason]).toEqual([409, 'over'])
  expect(await events(runId, 'plan.told')).toHaveLength(1)
}, 60_000)

test('one worker is stopped: the others go on, the offer says what is missing, and nobody stops one that is through', async () => {
  const runId = await offer('R-2', ['P-3'])
  const waiting = (await events(runId, 'job.asked')).find(({ part }) => part === 'P-3 to P-4')!
  await until('the others are through', async () => (await events(runId, 'step.finished')).length >= 4)
  expect((await stop(runId, waiting.step, ada)).status).toBe(404)
  expect((await stop(runId, waiting.step)).status).toBe(204)
  expect(await events(runId, 'job.stopped')).toEqual([expect.objectContaining({ step: waiting.step })])
  const other = (await events(runId, 'step.finished'))[0]!.step
  const through = await stop(runId, other)
  expect([through.status, through.body.error.reason]).toEqual([409, 'over'])
  for (const step of [STEP, `${STEP}/workers/99`, 'sum/workers/1']) expect([step, (await stop(runId, step)).status]).toEqual([step, 404])

  await until('a person is asked about what is missing', async () => (await events(runId, 'question.asked')).length === 1)
  const [end] = await events(runId, 'plan.ended')
  expect(end).toMatchObject({ stopped: 'enough', complete: false })
  expect((await events(runId, 'step.finished')).find(({ step }) => step === waiting.step)).toMatchObject({ result: 'canceled' })
  await program.runtime.engine.cancel(runId, 'end of the test')
}, 60_000)
