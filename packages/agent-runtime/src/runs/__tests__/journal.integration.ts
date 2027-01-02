/** What the journal keeps when a call comes twice, late or in another order than one thinks. */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { type Json, MOST_OBSERVATIONS, type RunScope, UnknownRun } from '../../contracts/index.ts'
import { flow } from '../../interpreter/__tests__/made-up.ts'
import type { RunEnding, StepEnding, StepName } from '../../interpreter/index.ts'
import { addRun, getRun, sha256, takeCase } from '../../store/index.ts'
import { addTestRelease } from '../../store/testing/index.ts'
import { innerRunId, RunIsOver, StoredEventWaits } from '../index.ts'
import { KEYS, RunsWorld } from './world.ts'

let w: RunsWorld
let scope: RunScope
let releaseId: string
const digest = sha256('refunds 9.0.0')

beforeAll(async () => {
  w = await RunsWorld.open()
  releaseId = await addTestRelease(w.t.store, 'finance', '9.0.0')
}, 30_000)
afterAll(() => w?.drop())

/** A run whose row stands there as RTM-7 writes it, and that no engine knows. */
beforeEach(async () => {
  const runId = Bun.randomUUIDv7()
  const at = w.clock.now()
  const caseId = await w.t.store.inArea('finance', async tx => {
    const taken = await takeCase(tx, { package: 'refunds', workflow: 'flow', key: runId, caseId: Bun.randomUUIDv7(), runId, until: new Date(at.getTime() + 1_000_000), at })
    await addRun(tx, { id: runId, caseId: taken.caseId, releaseId, package: 'refunds', workflow: 'flow', state: 'queued', startedBy: { kind: 'person', id: 'mia' }, input: { inline: {} }, at })
    return taken.caseId
  })
  scope = { areaId: 'finance', runId, caseId, releaseDigest: digest }
})

const begin = () => w.journal.runBegins({ scope, workflow: 'flow', startedBy: { kind: 'person', id: 'mia' }, forPerson: null, input: {}, content: null, startedAt: w.clock.now().toISOString(), level: 1, parentRunId: null })
const name = (key: string, retries = 0): StepName => ({ key, id: key.split('/')[0]!, kind: 'read', retries })
const stepBegins = (key: string, input: Json = null, retries = 0) => w.journal.stepBegins(scope, { ...name(key, retries), input })
const ending = (key: string, more: Partial<StepEnding> = {}): StepEnding => ({ ...name(key), result: 'done', output: null, problem: null, observationIds: [], ...more })
const runEnding = (more: Partial<RunEnding> = {}): RunEnding => ({ result: 'done', output: null, problem: null, observationIds: [], retries: 0, ...more })
/** An agent of the step has called a model. */
const pays = (step: string, costUsd: string, eventKey = `${step}/model-1/event/model.called`) =>
  w.record.append({ scope, eventKey, actor: { kind: 'agent', id: 'reader' }, event: { type: 'model.called', v: 1, step, role: 'main', model: { connection: 'm', model: 'm', version: null }, usage: null, costUsd, failure: null } })
const types = async () => (await w.events(scope.runId)).map(event => ('step' in event ? `${event.type} ${event.step}` : event.type))
const state = async () => (await w.row(scope.runId)).state

test('each call twice writes once, and the first end of a step counts', async () => {
  await begin()
  await begin()
  await stepBegins('look', { a: 1 })
  await stepBegins('look', { a: 1 })
  await pays('look', '0.5')
  await pays('look', '0.5')
  const first = await w.journal.stepEnds(scope, ending('look', { output: { from: 'first' }, observationIds: ['o-1'] }))
  // After a stop the read gave something else. What was written counts, for the steps after it too
  const second = await w.journal.stepEnds(scope, ending('look', { result: 'failed', output: { from: 'second' }, problem: { code: 'x', message: 'x' }, observationIds: ['o-2'] }))
  expect(first).toEqual({ output: { from: 'first' }, observationIds: ['o-1'] })
  expect(second).toEqual(first)
  expect(await w.journal.runEnds(scope, runEnding({ output: { it: 'is done' }, observationIds: ['o-1', 'of-another-run'] }))).toEqual({ result: 'done', output: { it: 'is done' }, problem: null })
  expect(await w.journal.runEnds(scope, runEnding({ result: 'failed', problem: { code: 'x', message: 'x' } }))).toMatchObject({ result: 'done', output: { it: 'is done' }, problem: null })
  expect(await types()).toEqual(['run.started', 'step.started look', 'model.called look', 'step.finished look', 'run.finished'])
  expect((await w.steps(scope.runId)).map(({ key, state, costUsd }) => ({ key, state, cost: Number(costUsd) }))).toEqual([{ key: 'look', state: 'done', cost: 0.5 }])
  expect(Number((await w.row(scope.runId)).costUsd)).toBe(0.5)
  expect(await w.journal.resultOf('finance', scope.runId)).toEqual({ result: 'done', output: { it: 'is done' }, problem: null, observationIds: ['o-1', 'of-another-run'] })
})

test('a failure whose words the database does not take is written all the same, and the run is over', async () => {
  await begin()
  await stepBegins('look')
  const problem = { code: 'bad_request', message: 'The vendor said: "a\0b" and half of \ud83d' }
  await w.journal.stepEnds(scope, ending('look', { result: 'failed', problem }))
  expect(await w.journal.runEnds(scope, runEnding({ result: 'failed', problem }))).toMatchObject({ result: 'failed' })
  const kept = { code: 'bad_request', message: 'The vendor said: "a\ufffdb" and half of \ufffd' }
  expect((await w.steps(scope.runId)).map(({ state, error }) => ({ state, error }))).toEqual([{ state: 'failed', error: kept }])
  expect(await w.row(scope.runId)).toMatchObject({ state: 'failed', error: kept })
  expect(await types()).toEqual(['run.started', 'step.started look', 'step.finished look', 'run.finished'])
})

test('a large result that was written before a stop comes back whole from the second end', async () => {
  await begin()
  await stepBegins('look')
  const output = { text: 'ü'.repeat(300_000) }
  const observationIds = Array.from({ length: 5_000 }, (_, at) => `observation-${at}-${'x'.repeat(20)}`)
  await w.journal.stepEnds(scope, ending('look', { output, observationIds }))
  expect(await w.journal.stepEnds(scope, ending('look', { output: 'other' }))).toEqual({ output, observationIds })
})

test('a step that rests on as many reads as the longest "each" has items is written, and comes back whole (#1722)', async () => {
  await begin()
  await stepBegins('look')
  const observationIds = Array.from({ length: MOST_OBSERVATIONS }, () => Bun.randomUUIDv7())
  expect(await w.journal.stepEnds(scope, ending('look', { observationIds }))).toMatchObject({ observationIds })
  expect(await w.journal.stepEnds(scope, ending('look', { output: 'other' }))).toEqual({ output: null, observationIds })
  await w.journal.runEnds(scope, runEnding({ observationIds }))
  expect((await w.journal.resultOf('finance', scope.runId))!.observationIds).toHaveLength(MOST_OBSERVATIONS)
})

test('two that end the same step at once: one is written, and both are given it', async () => {
  await begin()
  await stepBegins('look')
  const [one, two] = await Promise.all([1, 2].map(from => w.journal.stepEnds(scope, ending('look', { output: { from } }))))
  expect(one).toEqual(two!)
  expect(await types()).toEqual(['run.started', 'step.started look', 'step.finished look'])
})

test('after the end of the run nothing begins, waits or ends any more, and it is not canceled', async () => {
  await begin()
  await stepBegins('open')
  await w.waits.expect({ scope, step: 'open', event: 'paid', key: 'R-8', isHidden: false, takes: { type: 'object', properties: {} }, until: w.clock.now() })
  await w.journal.runEnds(scope, runEnding({ result: 'failed', problem: { code: 'refused', message: 'No.', details: { step: 'open' } } }))
  const before = await types()
  for (const late of [() => stepBegins('late'), () => w.journal.stepWaits(scope, name('open')), () => w.journal.stepEnds(scope, ending('open')), () => begin()]) await expect(late()).rejects.toBeInstanceOf(RunIsOver)
  expect(await w.journal.runIsCanceled('finance', scope.runId, { code: 'canceled', message: 'Late.' })).toBe(false)
  expect(await types()).toEqual(before)
  expect(await w.sql`select * from event_waits where run_id = ${scope.runId}`).toHaveLength(0)
  expect(await w.journal.resultOf('finance', scope.runId)).toEqual({ result: 'failed', output: null, problem: { code: 'refused', message: 'No.', details: { step: 'open' } }, observationIds: [] })
})

test('a cancel ends every open step, and no step that is over', async () => {
  await begin()
  await stepBegins('done')
  await w.journal.stepEnds(scope, ending('done'))
  await stepBegins('at-work')
  await stepBegins('waits')
  await w.journal.stepWaits(scope, name('waits'))
  expect(await w.journal.runIsCanceled('finance', scope.runId, { code: 'canceled', message: 'The customer has called.' })).toBe(true)
  expect(await w.states(scope.runId)).toEqual({ 'done': 'done', 'at-work': 'canceled', 'waits': 'canceled' })
  // The step that was at work comes to its end afterwards: it is told that it was canceled, and nothing is written
  expect(await w.journal.stepEnds(scope, ending('at-work', { output: 'late' }))).toEqual({ output: null, observationIds: [] })
  expect((await types()).slice(-3).sort()).toEqual(['run.finished', 'step.finished at-work', 'step.finished waits'])
  expect((await types()).at(-1)).toBe('run.finished')
  expect(await w.journal.resultOf('finance', scope.runId)).toEqual({ result: 'canceled', output: null, problem: { code: 'canceled', message: 'The customer has called.' }, observationIds: [] })
})

test('a run that never began is canceled too', async () => {
  expect(await w.journal.runIsCanceled('finance', scope.runId, { code: 'canceled', message: 'Not needed.' })).toBe(true)
  await expect(begin()).rejects.toBeInstanceOf(RunIsOver)
  expect(await types()).toEqual(['run.finished'])
})

test('a run waits as long as every step waits that has none inside', async () => {
  await begin()
  expect(await state()).toBe('running')
  await w.journal.stepBegins(scope, { ...name('both'), kind: 'parallel', input: null })
  await stepBegins('left')
  await stepBegins('right')
  await w.journal.stepWaits(scope, name('left'))
  expect(await state()).toBe('running')
  await w.journal.stepWaits(scope, name('right'))
  expect(await state()).toBe('waiting')
  await w.journal.stepEnds(scope, ending('left'))
  expect(await state()).toBe('waiting')
  await stepBegins('after-left')
  expect(await state()).toBe('running')
  await w.journal.stepEnds(scope, ending('after-left'))
  expect(await state()).toBe('waiting')
  await w.journal.stepEnds(scope, ending('right'))
  expect(await state()).toBe('running')
  // A step that was skipped changes nothing, and has a row without a start
  await w.journal.stepEnds(scope, ending('never', { result: 'skipped' }))
  expect((await w.states(scope.runId)).never).toBe('skipped')
  expect(await types()).not.toContain('step.started never')
})

test('after a retry by a person the step has a second row and the record a second end', async () => {
  await begin()
  await stepBegins('look')
  await pays('look', '0.25')
  await w.journal.stepEnds(scope, ending('look', { result: 'failed', problem: { code: 'closed', message: 'Closed.' } }))
  await w.journal.runEnds(scope, runEnding({ result: 'failed', problem: { code: 'closed', message: 'Closed.' } }))
  await w.journal.runGoesOn(scope)
  await w.journal.runGoesOn(scope)
  expect(await state()).toBe('running')
  expect((await w.row(scope.runId)).error).toBeNull()
  await stepBegins('look', null, 1)
  await pays('look/attempt-2/clerk/1', '0.5')
  await w.journal.stepEnds(scope, ending('look', { retries: 1, output: 'now' }))
  expect(await w.journal.runEnds(scope, runEnding({ retries: 1 }))).toEqual({ result: 'done', output: null, problem: null })
  expect((await w.steps(scope.runId)).map(({ attempt, state, costUsd }) => [attempt, state, costUsd])).toEqual([[1, 'failed', '0.25'], [2, 'done', '0.5']])
  expect((await types()).filter(type => type === 'run.finished' || type === 'step.finished look')).toHaveLength(4)
  expect(Number((await w.row(scope.runId)).costUsd)).toBe(0.75)
})

test('another area sees nothing of it and changes nothing', async () => {
  await begin()
  const other = { ...scope, areaId: 'sales' }
  expect(await w.journal.resultOf('sales', scope.runId)).toBeNull()
  await expect(w.journal.runIsCanceled('sales', scope.runId, { code: 'canceled', message: 'Mine.' })).rejects.toThrow('There is no run')
  await expect(w.journal.stepBegins(other, { ...name('look'), input: null })).rejects.toThrow('There is no run')
  expect(await state()).toBe('running')
  expect(await types()).toEqual(['run.started'])
})

test('an event goes to every step that waits, also when the engine has forgotten one of the runs or one is just over', async () => {
  const told: string[] = []
  const engine = {
    signal: async ({ name }: { name: string }) => {
      if (name === 'event:forgotten') throw new UnknownRun(scope.runId)
      if (name === 'event:over') return 'run_over' as const
      told.push(name)
      return 'taken' as const
    },
  }
  const waits = new StoredEventWaits({ store: w.t.store, engine, clock: w.clock, content: w.services.content, keys: KEYS })
  const wait = { scope, event: 'paid', key: 'R-7', isHidden: false, takes: { type: 'object', properties: {} } as const, until: new Date(w.clock.now().getTime() + 1_000) }
  for (const step of ['forgotten', 'over', 'one', 'two', 'one']) await waits.expect({ ...wait, step })
  const event = { areaId: 'finance', event: 'paid', key: 'R-7', value: null, eventId: 'e-1', by: { kind: 'person', id: 'person-2' } as const }
  expect(await waits.tell(event)).toBe(2)
  expect(told.sort()).toEqual(['event:one', 'event:two'])
  // the same number with a space more, or with a sign that nobody sees, and other numbers
  for (const key of ['R-7 ', '\u00a0R-7', 'R-\u200b7']) expect([key, await waits.tell({ ...event, key })]).toEqual([key, 2])
  for (const key of ['r-7', 'R7', 'R- 7', ' ']) expect([key, await waits.tell({ ...event, key })]).toEqual([key, 0])
  await waits.forget({ scope, step: 'one' })
  expect(await waits.tell({ ...event, eventId: 'e-2' })).toBe(1)
  // the same event once more: both have heard it, whether they still wait or not, and no other step hears it
  await waits.expect({ ...wait, step: 'later' })
  told.length = 0
  expect(await waits.tell(event)).toBe(2)
  expect(told).toEqual(['event:two'])
  // a key out of the data of another system, with signs that no text in the database can have
  for (const [n, key] of ['R\0-8', 'R-8\ud83d'].entries()) {
    await waits.expect({ ...wait, step: `odd-${n}`, key })
    expect([key, await waits.tell({ ...event, key })]).toEqual([key, 1])
  }
  expect(await waits.tell({ ...event, key: 'R-8' })).toBe(0)
  // Any other error is no answer: whoever has the event brings it again
  const away = new StoredEventWaits({ store: w.t.store, engine: { signal: () => Promise.reject(new Error('The database is away')) }, clock: w.clock, content: w.services.content, keys: KEYS })
  await expect(away.tell(event)).rejects.toThrow('away')
  await w.journal.runIsCanceled('finance', scope.runId, { code: 'canceled', message: 'Over.' })
  expect(await waits.tell({ ...event, eventId: 'e-3' })).toBe(0)
})

test('the id of an inner run is the same each time, another one for every step, and has the form of a UUID', () => {
  const ids = [innerRunId('a', 'bc'), innerRunId('ab', 'c'), innerRunId('a', 'bc/1'), innerRunId('b', 'bc')]
  expect(new Set(ids).size).toBe(4)
  expect(innerRunId('a', 'bc')).toBe(ids[0]!)
  for (const id of ids) expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/)
})

test('the same step starts the same inner run once, on the release and in the case of its parent, one level deeper', async () => {
  const pkg = flow('- { id: it, title: It, kind: ask, to: role:finance-lead, question: Why?, form: [{ id: why, label: Why, kind: text }], deadline: 1d }')
  const parentId = await w.start(pkg)
  await w.question(parentId)
  const { caseId, releaseId: ofParent } = await w.row(parentId)
  const [releaseDigest] = [...w.packages].find(([, known]) => known.pkg === pkg)!
  const parent = {
    scope: { areaId: 'finance', runId: parentId, caseId, releaseDigest }, workflow: 'flow', startedBy: { kind: 'person' as const, id: 'mia' }, forPerson: 'mia', input: {}, content: null,
    startedAt: w.clock.now().toISOString(), level: 2, parentRunId: null,
  }
  const start = () => w.inner.start({ parent, key: 'more/1', workflow: 'flow', input: { a: 1 }, rests: { input: ['o-1'], because: [] }, subject: null })
  const [one, two] = await Promise.all([start(), start()])
  expect(one).toBe(innerRunId(parentId, 'more/1'))
  expect(two).toBe(one!)
  await w.question(one!)
  expect(await start()).toBe(one!)
  expect(await w.row(one!)).toMatchObject({ caseId, releaseId: ofParent, parentRunId: parentId, deadlineAt: expect.any(Date) })
  expect(await w.events(one!, 'question.asked')).toHaveLength(1)
  expect(await w.inner.resultOf('finance', one!)).toBeNull()
  await w.inner.cancelAll('finance', parentId, 'Over.')
  expect(await w.inner.resultOf('finance', one!)).toMatchObject({ result: 'canceled' })
  expect(await w.t.store.inArea('sales', tx => getRun(tx, one!))).toBeNull()
  await w.cancel(parentId)
}, 30_000)
