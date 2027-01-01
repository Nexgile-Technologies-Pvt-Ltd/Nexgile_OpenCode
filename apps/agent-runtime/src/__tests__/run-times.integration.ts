/** Where the time of a run went, and how long the models take (SEE-1, #2194), through HTTP with the real store. `every-route` asks who may. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { recordedRun } from './recorded-run.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'
import { calledAt, refundWithAnswer, TIMED_KINDS, type TimedKind, timedRun, timedStory } from './timed-runs.ts'

let t: TestInstallation
let program: Program
let operator: TestCaller
let abroad: TestCaller
let release: { id: string; package: string }
const stories = {} as Record<TimedKind, string>
/** A day with 23 hours in Berlin comes in between. */
const BEGAN = new Date('2026-03-30T09:00:00Z')

beforeAll(async () => {
  t = await createInstallation(withFeatures('runs', 'models'))
  program = await t.start({ parts: () => [] })
  operator = await addPerson(program, 'operator', { finance: ['operator'] })
  abroad = await addPerson(program, 'abroad', { sales: ['operator', 'administrator'] })
  release = await refundWithAnswer(program, 'finance')
  for (const kind of TIMED_KINDS) stories[kind] = await timedStory(program, t.owner, { area: 'finance', kind, release, began: BEGAN })
}, 60_000)
afterAll(() => t?.drop())

const get = (path: string, caller = operator, area = 'finance') => call(program, caller, 'GET', `/api/v1/areas/${area}/${path}`)
const timesOf = async (kind: TimedKind) => {
  const { status, body } = await get(`runs/${stories[kind]}/times`)
  expect(status).toBe(200)
  return body
}
const sum = (parts: Record<string, number>): number => Object.values(parts).reduce((a, b) => a + b, 0)

describe('the time of a run', () => {
  test('is that of the picture: every moment has its part, each step its line, and each call its numbers', async () => {
    const body = await timesOf('letter')
    expect(body).toMatchObject({ ms: 14_200, isOver: true, isCut: false, firstWord: { ms: 900, of: 'model' }, models: { calls: 2, notMeasured: 0 }, moreRows: 0, moreCalls: 0, inner: [] })
    expect(body.parts).toEqual({ model: 7400, tool: 1290, person: 5400, queue: 100, wait: 0, rule: 10, rest: 0 })
    expect(body.rows.map(({ part, step, name, spans }: any) => [part, step, name, spans])).toEqual([
      ['queue', '', null, [[0, 100]]], ['model', 'read-letter', null, [[100, 4500]]], ['tool', 'invoice', 'get-invoice', [[4500, 4950]]], ['rule', 'decide', 'refund-allowed', [[4950, 4960]]],
      ['person', 'book', 'finance-head', [[4960, 10_360]]], ['tool', 'book', 'book-refund', [[10_360, 11_200]]], ['model', 'write-answer', null, [[11_200, 14_200]]],
    ])
    expect(body.calls).toMatchObject([
      { step: 'read-letter', firstWordMs: 780, wordsInSecond: 62.2, tokens: { input: 2104, cached: 1820, output: 188, thinking: 412 }, thinkingUsd: '0.0041', costUsd: '0.0123', stopped: 'end_turn', passedOver: [] },
      { step: 'write-answer', model: { connection: 'own', model: 'made-up-reserve' }, tokens: { thinking: null }, thinkingUsd: null, tries: [{ model: 'made-up', failure: 'rate_limited' }, { model: 'made-up-reserve', failure: null }], passedOver: [{ connection: 'own', model: 'made-up', reason: 'limit' }] },
    ])
  })

  test('is the whole time in every story, and what nobody has measured says so', async () => {
    for (const kind of TIMED_KINDS) {
      const { ms, parts } = await timesOf(kind)
      expect([kind, Math.abs(sum(parts) - ms) < 1]).toEqual([kind, true])
    }
    expect(await timesOf('before')).toMatchObject({ firstWord: null, models: { calls: 2, notMeasured: 2 }, parts: { model: 0, rest: 14_100 }, calls: [{ isMeasured: false, ms: null, firstWordMs: null, tokens: { input: 900, cached: null, thinking: null } }, {}] })
    expect(await timesOf('both')).toMatchObject({ models: { calls: 2, notMeasured: 1 }, parts: { model: 9000 } })
  })

  test('has the runs that its steps have started, by their names', async () => {
    const body = await timesOf('inside')
    const [inner] = body.inner
    expect(inner).toEqual({ id: expect.any(String), package: 'refund', workflow: 'refund' })
    expect(body.parts).toMatchObject({ model: 4400 + 8000, tool: 0 })
    expect(body.calls.map(({ run, fromMs }: any) => [run, fromMs])).toEqual([[stories.inside, 100], [inner.id, 4600]])
  })

  test('goes on while the run does, and is cut to what a page can show', async () => {
    const open = await timesOf('open')
    expect([open.isOver, open.ms > 19_000, open.parts.tool > 15_000]).toEqual([false, true, true])
    const many = await timesOf('many')
    expect([many.rows.length, many.calls.length, many.moreCalls, many.parts.model]).toEqual([152, 1000, 0, 60_000])
    expect(JSON.stringify(many).length).toBeLessThan(700_000)
  })

  test('is there for whoever sees the run, in its own area, where the part is switched on', async () => {
    const [mine, other] = [await recordedRun(program), await recordedRun(program, { area: 'sales' })]
    // from before, and without any model
    expect(await get(`runs/${mine}/times`)).toMatchObject({ status: 200, body: { models: { calls: 0, notMeasured: 0 }, firstWord: null, calls: [] } })
    for (const [path, caller, area] of [[`runs/${mine}/times`, abroad, 'sales'], [`runs/${other}/times`, operator, 'finance'], ['runs/nobody/times', operator, 'finance']] as const) expect((await get(path, caller, area)).status).toBe(404)
    const without = await t.start({ parts: () => [] }, t.settings((text) => text.replaceAll('[runs, models]', '[runs]'), ['models']))
    try {
      for (const path of [`runs/${mine}/times`, 'models/times']) expect((await call(without, operator, 'GET', `/api/v1/areas/finance/${path}`)).status).toBe(404)
    } finally {
      await without.stop()
    }
  })
})

describe('how long the models take', () => {
  test('is told for each one, for all days and for each day of the area', async () => {
    const began = new Date()
    // so that the end of the calls is not in the future
    const at = (ms: number) => new Date(began.getTime() - 60_000 + ms)
    await timedRun(program, t.owner, { area: 'finance', caseKey: 'today', release, began: at(0), endMs: 20_000, events: [calledAt(at(0), { step: 'read-letter', from: 0, ms: 1000, firstWord: 300 }), calledAt(at(0), { step: 'read-letter', from: 2000, ms: 3000, firstWord: 500, thinking: null })] })
    const { status, body } = await get('models/times')
    expect(status).toBe(200)
    expect(body.timeZone).toBe('Europe/Berlin')
    const mine = body.models.filter(({ model }: any) => model === 'made-up')
    expect(mine.map(({ day }: any) => day).slice(0, 2)).toEqual([null, body.today])
    expect(mine[1]).toMatchObject({ connection: 'own', firstWord: { half: expect.any(Number) }, whole: { half: expect.any(Number) } })
    // the calls of the open run are of today as well
    expect(mine[0].calls).toBeGreaterThanOrEqual(2)
    expect((await get('models/times', abroad, 'sales')).body.models).toEqual([])
    for (const days of ['0', '31', 'x']) expect((await get(`models/times?days=${days}`)).status).toBe(400)
  })
})
