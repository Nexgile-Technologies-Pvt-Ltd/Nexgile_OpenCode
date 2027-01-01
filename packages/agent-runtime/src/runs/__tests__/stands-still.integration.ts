/**
 * Runs whose release this program cannot open, although they are on their way: somebody went back to an older version of the Runtime, or the
 * object store has lost the file. They stand still with their questions, approvals and events, and go on by themselves (#1979).
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { flow } from '../../interpreter/__tests__/made-up.ts'
import { CannotRun, OnlyAnotherVersion } from '../../interpreter/index.ts'
import { verifyRecord } from '../../record/index.ts'
import { MemoryGateway } from '../../testing/index.ts'
import { RunsWorld } from './world.ts'

setDefaultTimeout(60_000)

let w: RunsWorld
beforeAll(async () => {
  w = await RunsWorld.open({ putAsideAfterMs: 100 })
})
afterAll(() => w?.drop())

const sent: string[] = []
beforeEach(() => {
  sent.length = 0
  w.notices.length = 0
  w.outside.gateway = new MemoryGateway({
    reads: {},
    actions: { 'book-refund': { key: ['invoiceId'], run: async ({ invoiceId }) => (sent.push(String(invoiceId)), { refundId: `G-${String(invoiceId)}` }) } },
  })
})

const ask = (id: string) => `{ id: ${id}, title: Why, kind: ask, to: role:finance-lead, question: Why?, form: [{ id: why, label: Why, kind: text }], deadline: 1d }`
const event = (id: string) => `{ id: ${id}, title: Paid, kind: wait, event: paid, key: "\${input.invoiceId}", deadline: 2d, output: { type: object, properties: { amount: { type: string } } } }`
const book = '- { id: pay, title: Pay, kind: action, action: book-refund, with: { invoiceId: inv-1, amount: "40.00" } }'
const ofLater = () => new OnlyAnotherVersion('refunds 1.1.0 cannot be opened: The kind of a step is one of "agent" and "ask".')
const lost = () => new CannotRun('The files of refunds 1.1.0 are missing in the object store.', 'release')

/** From now on the release cannot be opened, for this reason. Without one it can be opened again. */
function cannot(pkg: AgentPackage, why?: CannotRun): void {
  for (const one of w.packages.values()) if (one.pkg === pkg) one.cannot = why
}
const answer = async (runId: string) =>
  expect(await w.questions.answer({ areaId: 'finance', questionId: (await w.question(runId)).questionId, person: 'lea', answer: { why: 'Broken.' } })).toMatchObject({ kind: 'taken' })
const troubleOf = async (runId: string) => (await w.engine.openRuns({ onlyTrouble: true })).find((run) => run.runId === runId)
const stands = (runId: string) => w.until(async () => /_missing$/.test((await troubleOf(runId))?.trouble ?? ''), `${runId} to stand still`)
const isSound = async (runId: string) => expect((await verifyRecord({ store: w.t.store }, { areaId: 'finance', runId })).problem).toBeNull()

test.each([
  ['another version can read it', ofLater, 'program_missing', '@version'],
  ['its file is missing', lost, 'release_missing', '@release'],
])('%s: a case stands still with its question and its event, takes both meanwhile, and goes on to its end', async (_name, why, trouble, step) => {
  const pkg = flow(`- { id: both, title: B, kind: parallel, branches: [{ id: one, title: One, steps: [${ask('why')}] }, { id: two, title: Two, steps: [${event('paid')}] }] }\n${book}`)
  const runId = await w.start(pkg, { invoiceId: trouble })
  await w.question(runId)
  // both, and nothing under way any more: a program that stops while it still notes that it has asked leaves that step open too
  await w.until(async () => (await w.states(runId)).paid === 'waiting' && (await w.engine.openRuns()).find((run) => run.runId === runId)?.steps.length === 0, 'the question and the wait for the event')
  cannot(pkg, why())
  await w.restart()
  // it only waits, so nobody asks for its release before something comes
  await answer(runId)
  await stands(runId)
  expect(await troubleOf(runId)).toMatchObject({ trouble, workerId: null, steps: [{ step, error: why().message }] })
  expect((await w.row(runId)).state).toBe('waiting')
  expect(await w.waits.tell({ areaId: 'finance', event: 'paid', key: trouble, value: { amount: '1.00' }, eventId: `e-${trouble}`, by: { kind: 'person', id: 'person-2' } })).toBe(1)
  await Bun.sleep(1500)
  expect(await w.engine.result(runId)).toBeNull()
  expect(w.notices.filter(({ kind }) => kind === 'run_stands_still')).toEqual([{ kind: 'run_stands_still', runId, needs: step === '@version' ? 'version' : 'release', says: why().message }])
  expect(sent).toEqual([])

  cannot(pkg)
  // a program that starts looks at once
  await w.restart()
  expect(await w.over(runId)).toMatchObject({ result: 'done' })
  expect(sent).toEqual(['inv-1'])
  expect(await troubleOf(runId)).toBeUndefined()
  await isSound(runId)
})

test('it goes on without a new start of the program too, and one that nobody needs any more can be canceled meanwhile', async () => {
  const pkg = flow(`- ${ask('why')}\n${book}`)
  const [goes, ends] = [await w.start(pkg), await w.start(pkg)]
  for (const runId of [goes, ends]) await w.question(runId)
  cannot(pkg, lost())
  await w.restart()
  for (const runId of [goes, ends]) {
    await answer(runId)
    await stands(runId)
  }
  expect(await w.cancel(ends)).toBe(true)
  expect(await w.over(ends)).toMatchObject({ result: 'canceled' })
  cannot(pkg)
  expect(await w.over(goes)).toMatchObject({ result: 'done' })
  expect(await w.over(ends)).toMatchObject({ result: 'canceled' })
  expect(sent).toEqual(['inv-1'])
  for (const runId of [goes, ends]) await isSound(runId)
})

test('one that has just begun fails when its file is missing, and stands still when another version can read it', async () => {
  const pkg = flow(book)
  // the world knows the package once a run has begun with it
  expect(await w.over(await w.start(pkg))).toMatchObject({ result: 'done' })
  cannot(pkg, lost())
  expect(await w.over(await w.start(pkg))).toEqual({ result: 'failed', output: null, problem: { code: 'cannot_run', message: lost().message } })
  cannot(pkg, ofLater())
  const runId = await w.start(pkg)
  await stands(runId)
  cannot(pkg)
  expect(await w.over(runId)).toMatchObject({ result: 'done' })
  await isSound(runId)
})

test('a try of a draft in an area that is not for tests any more fails: nothing brings that back', async () => {
  const pkg = flow(`- ${ask('why')}\n${book}`)
  const runId = await w.start(pkg)
  const { questionId } = await w.question(runId)
  cannot(pkg, new CannotRun('This is a draft, and the area is not marked for tests any more.', null))
  await w.restart()
  await w.questions.answer({ areaId: 'finance', questionId, person: 'lea', answer: { why: 'Broken.' } })
  expect(await w.over(runId)).toMatchObject({ result: 'failed', problem: { code: 'cannot_run' } })
  await isSound(runId)
})
