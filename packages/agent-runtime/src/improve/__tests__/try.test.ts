/** A change is tried by itself: the cases of the group and all tests, before and after (QUA-5, #2045). */
import { beforeEach, describe, expect, test } from 'bun:test'
import { compareChange, type ImproveOrder, type ImproveReport, type ImproveState, type ProposedEdit, type TriedRun } from '@nexgile/agent-spec/improve'
import type { JudgeResult } from '@nexgile/agent-spec/judges'
import { MemoryBench, type MemoryBenchOptions } from '../../evals/__tests__/memory-bench.ts'
import { modelJudge } from '../../evals/index.ts'
import { RoundMoney } from '../../simulate/money.ts'
import { type Reply, ScriptedModel } from '../../testing/index.ts'
import { goodCase, NoTry, tryChange, type TryOptions } from '../try.ts'
import type { MadeCase } from '../cases.ts'
import { check, find, FIX, forget, GROUP, heard, idOf, lettersFiles, made, order, reply, says, setWays } from './letters.ts'

const files = lettersFiles()
const pkg = check(files)!
const say = (text: string, more: object = {}): ProposedEdit => ({ do: 'say', agent: 'writer', text, ...more })
const writes = (...ways: Array<ProposedEdit[] | 'document'>) => setWays(() => says({ ways: ways.map((edits) => (edits === 'document' ? { why: 'No document has it.', missing: { kind: 'document', what: 'Write it down.' } } : { why: 'The agent was never told.', edits })) as never }))
beforeEach(() => {
  forget()
  writes([say(FIX)])
})

interface Tried {
  report: ImproveReport
  told: ImproveState[]
  bench: MemoryBench
  money: RoundMoney
}
async function tried(more: Partial<ImproveOrder> = {}, options: Partial<Omit<TryOptions, 'order'>> & { bench?: never; model?: Reply; benchOptions?: MemoryBenchOptions } = {}): Promise<Tried> {
  const { model = reply, benchOptions, ...rest } = options
  const all = order(more)
  const money = new RoundMoney(all.usd, all.state?.spentUsd)
  const models = money.around(new ScriptedModel(model))
  const bench = new MemoryBench({ model: () => models, ...benchOptions })
  const told: ImproveState[] = []
  const report = await tryChange({
    bench, judge: modelJudge(models, () => 'a'), pkg, files, check, order: all, money, models, modelOf: () => 'scripted-1', find, group: GROUP, cases: cases(3), others: [],
    onState: (state) => void told.push(state), atOnce: 2, longestMs: 5_000, signal: new AbortController().signal, ...rest,
  })
  expect(bench.openNow).toBe(0)
  return { report, told, bench, money }
}
const cases = (count: number, more: Partial<MadeCase> = {}) => Array.from({ length: count }, (_, at) => ({ id: idOf(at + 1), made: made(at + 1, more) }))
const resultsOf = (runs: ImproveState['before']) => runs.map(({ result }) => result)

describe('before and after', () => {
  test('the cases of the group, all tests, cost and time stand side by side', async () => {
    const { report, told, bench } = await tried()
    expect(report).toMatchObject({ end: 'all', models: { judge: 'scripted-1', main: 'scripted-1' }, state: { cases: [idOf(1), idOf(2), idOf(3)], best: 0, testsOf: 3 } })
    expect(resultsOf(report.state.before)).toEqual(['not_good', 'not_good', 'not_good'])
    const compared = compareChange(report.state)
    expect(compared).toMatchObject({ verdict: 'better', isComplete: true, fell: [], repaired: [], cases: { before: { good: 0, of: 3 }, after: { good: 3, of: 3 } }, tests: { before: { good: 3, of: 3 }, after: { good: 3, of: 3 } } })
    expect(compared.usd!.before).toBeGreaterThan(0)
    // three cases and three tests, on both sides, and nothing else
    expect(bench.rooms).toHaveLength(12)
    // whoever goes on has everything that was over
    expect(told.map(({ before, ways, tests }) => [before.length, ways?.[0]?.runs.length ?? null, tests.length]).filter((one, at, all) => at === 0 || String(one) !== String(all[at - 1]))).toEqual([[1, null, 0], [2, null, 0], [3, null, 0], [3, 0, 0], [3, 1, 0], [3, 2, 0], [3, 3, 0], [3, 3, 1], [3, 3, 2], [3, 3, 3]])
    expect(Number(report.state.spentUsd)).toBeGreaterThan(0)
  })

  test('a test that is not good any more comes first, with why', async () => {
    writes([say(`Never thank anybody. ${FIX}`)])
    const { report } = await tried()
    const compared = compareChange(report.state)
    expect(compared).toMatchObject({ verdict: 'worse', isComplete: true, cases: { after: { good: 3, of: 3 } }, tests: { before: { good: 3, of: 3 }, after: { good: 2, of: 3 } } })
    expect(compared.fell).toMatchObject([{ id: 'thanks', of: 'package', why: expect.stringContaining('is not true') }])
    // it ran three times on both sides, because a model answers differently each time
    expect([compared.fell[0]!.before.length, compared.fell[0]!.after.length]).toEqual([3, 3])
  })

  test('a test that fails once by chance does not count against the change', async () => {
    let lamps = 0
    const model: Reply = (request, place) => (/lamps/.test(JSON.stringify(request.messages)) && ++lamps === 2 ? says({ answer: 'No.' }) : reply(request, place))
    const { report } = await tried({}, { model, atOnce: 1 })
    expect(compareChange(report.state)).toMatchObject({ verdict: 'better', fell: [] })
    expect(report.state.tests.find(({ id }) => id === 'lamp')).toMatchObject({ before: [{ result: 'good' }, { result: 'good' }, { result: 'good' }], after: [{ result: 'not_good' }, { result: 'good' }, { result: 'good' }] })
  })

  test('a case of a group that an earlier change repaired is a test too, so the opposite change says so', async () => {
    const other = made(9, { mistake: 'Is not polite' })
    writes([say(`Never thank anybody. ${FIX}`)])
    const judge: Reply = (request, place) => (/Is not polite/.test(JSON.stringify(request.messages)) ? says({ good: 'It is polite.', work: 'x', fact: null, stands: null, result: /Thank you/.test(JSON.stringify(request.messages)) ? 'good' : 'mistake' }) : reply(request, place))
    const { report } = await tried({}, { others: [{ title: 'Is not polite', made: other }], model: judge })
    expect(compareChange(report.state)).toMatchObject({ verdict: 'worse', others: { before: { good: 1, of: 1 }, after: { good: 0, of: 1 } } })
    // of a case nobody says why
    expect(report.state.tests.find(({ of }) => of === 'other')).toMatchObject({ id: idOf(9), title: 'Is not polite', why: null })
  })

  test('a test of the package that failed is a case, and runs only once on each side', async () => {
    const failing = lettersFiles({ 'tests/day.yaml': `id: day\ntitle: Names the day\nworkflow: letter\ninput: { letter: "My invoice?" }\nexpect: { result: answered, output: ["contains(\${output.answer}, '14th')"] }\n` })
    const itsPackage = check(failing)!
    const one: MadeCase = made(1, { kind: 'test', mistake: null, test: itsPackage.tests.day!, said: null, values: [] })
    const { report, bench } = await tried({}, { files: failing, pkg: itsPackage, cases: [{ id: idOf(1), made: one }] })
    expect(compareChange(report.state)).toMatchObject({ verdict: 'better', repaired: [{ id: 'day' }], cases: { before: { good: 0, of: 1 }, after: { good: 1, of: 1 } } })
    // three other tests and this one, and twice more for it, because the two sides differ
    expect(bench.rooms).toHaveLength(8 + 4)
  })
})

describe('several ways', () => {
  test('are all tried with the cases, and the one that did best with all tests', async () => {
    writes([say('Speak of the lovely weather.')], [say(FIX)], [say('Use long words.')])
    const { report } = await tried()
    expect(report.state.best).toBe(1)
    expect(report.state.ways!.map(({ runs }) => resultsOf(runs))).toEqual([['not_good', 'not_good', 'not_good'], ['good', 'good', 'good'], ['not_good', 'not_good', 'not_good']])
    expect(compareChange(report.state)).toMatchObject({ verdict: 'better' })
  })
  test('of two that are as good, the first one is proposed', async () => {
    writes([say(FIX)], [say('Tell the customer by which day we expect the money.')])
    expect((await tried()).report.state.best).toBe(0)
  })
  test('when no text helps and something is missing, that is the proposal', async () => {
    writes([say('Speak of the lovely weather.')], 'document')
    const { report } = await tried()
    expect(report).toMatchObject({ end: 'all', state: { best: 1, tests: [], testsOf: 0 } })
    writes('document', [say(FIX)])
    expect((await tried()).report.state.best).toBe(1)
  })
  test('that people have refused leave no way, and nothing is tried', async () => {
    const { report, bench } = await tried({ refused: [{ edits: [say(FIX)], why: 'No.' }] })
    expect(report).toMatchObject({ end: 'no_way', state: { best: null, ways: [{ left: 'refused_before' }, { left: 'refused_before' }] } })
    expect(bench.rooms).toHaveLength(3)
  })
  test('what a person has written is tried as it is, and no model is asked for ways', async () => {
    const { report } = await tried({ own: [say(FIX)] })
    expect(heard.ways).toHaveLength(0)
    expect(compareChange(report.state)).toMatchObject({ verdict: 'better' })
    expect((await tried({ own: [say(FIX, { insteadOf: 'not there' })] })).report).toMatchObject({ end: 'no_way', state: { ways: [{ left: 'does_not_fit' }] } })
  })
})

describe('the money', () => {
  test('is never more than the limit, whatever it is, and what was not tried is said', async () => {
    const { report: whole } = await tried()
    const all = Number(whole.state.spentUsd)
    for (const part of [0.05, 0.2, 0.4, 0.6, 0.8]) {
      const usd = (all * part + 0.02).toFixed(6)
      const { report } = await tried({ usd })
      expect(Number(report.state.spentUsd)).toBeLessThanOrEqual(Number(usd))
      if (report.end === 'money') expect([part, compareChange(report.state).isComplete]).toEqual([part, false])
      else expect(report.end).toBe('all')
    }
  })
  test('that is enough for one way and the tests, but not for a second way, tries only the first one', async () => {
    // the double counts no cost of a run, so this says one: nine more of them do not fit
    const change: MemoryBenchOptions['change'] = (room) => {
      const { facts } = room
      room.facts = async (runId) => ({ ...(await facts.call(room, runId)), costUsd: '0.05' })
    }
    writes([say(FIX)], [say('Tell the customer by which day we expect the money.')], [say('Use long words.')])
    const { report } = await tried({ usd: '0.4' }, { benchOptions: { change } })
    expect(report.state.ways!.map(({ runs }) => runs.length)).toEqual([3, 0, 0])
    expect(report).toMatchObject({ end: 'all', state: { best: 0 } })
    expect((await tried({ usd: '1' }, { benchOptions: { change } })).report.state.ways!.map(({ runs }) => runs.length)).toEqual([3, 3, 3])
  })
})

describe('whoever goes on after a stop', () => {
  test('pays for nothing twice, wherever it stopped', async () => {
    writes([say('Use long words.')], [say(FIX)])
    const { report: whole, told } = await tried({}, { atOnce: 1 })
    const end = JSON.stringify({ ...whole.state, spentUsd: '' }).replace(/"ms":\d+/g, '')
    const runs = (state: ImproveState) => state.before.length + (state.ways ?? []).reduce((sum, { runs }) => sum + runs.length, 0) + state.tests.reduce((sum, { before, after }) => sum + before.length + after.length, 0)
    for (const state of told) {
      forget()
      const { report, bench } = await tried({ state }, { atOnce: 1 })
      expect(JSON.stringify({ ...report.state, spentUsd: '' }).replace(/"ms":\d+/g, '')).toBe(end)
      expect(bench.rooms.length).toBe(runs(whole.state) - runs(state))
      expect(heard.ways).toHaveLength(state.ways === null ? 1 : 0)
      expect(Number(report.state.spentUsd)).toBeCloseTo(Number(whole.state.spentUsd), 6)
    }
  })
  test('when somebody stops it, every room is closed, and it ends with the reason', async () => {
    const stopped = new AbortController()
    let letters = 0
    const model: Reply = (request, place) => {
      if (++letters === 4) stopped.abort(new Error('enough'))
      return reply(request, place)
    }
    const money = new RoundMoney('5')
    const models = money.around(new ScriptedModel(model))
    const bench = new MemoryBench({ model: () => models })
    await expect(tryChange({ bench, judge: modelJudge(models, () => 'a'), pkg, files, check, order: order(), money, models, modelOf: () => 'x', find, group: GROUP, cases: cases(3), others: [], signal: stopped.signal })).rejects.toThrow('enough')
    expect(bench.openNow).toBe(0)
  })
})

describe('without an answer', () => {
  test('of the one who writes changes, there is none, and what is known stays', async () => {
    for (const code of ['no_connection', 'rate_limited'] as const) {
      setWays(() => ({ fails: code }))
      expect((await tried()).report).toMatchObject({ end: 'no_model', state: { ways: null, before: [{ result: 'not_good' }, { result: 'not_good' }, { result: 'not_good' }] } })
    }
  })
  test('of the judge, nobody knows whether a case is good, and it is no case that got better', async () => {
    const away: Reply = (request, place) => (request.instructions.startsWith('You look for one mistake') ? { fails: 'rate_limited' } : reply(request, place))
    const { report } = await tried({}, { model: away })
    expect(resultsOf(report.state.before)).toEqual(['unknown', 'unknown', 'unknown'])
    expect(compareChange(report.state)).toMatchObject({ verdict: 'unknown', unjudged: 3, cases: { before: { good: 0, of: 0 }, after: { good: 0, of: 0 } } })
  })
  test('without a model for the role, it does not begin', async () => {
    await expect(tried({}, { modelOf: () => null })).rejects.toBeInstanceOf(NoTry)
  })
  test('a case that nobody can try again is said, and without any there is nothing to try', async () => {
    const { report } = await tried({}, { cases: [{ id: idOf(1), made: null }, ...cases(3).slice(1)] })
    expect(resultsOf(report.state.before)).toEqual(['not_there', 'not_good', 'not_good'])
    expect(compareChange(report.state)).toMatchObject({ verdict: 'better', isComplete: true, cases: { after: { good: 2, of: 2 } } })
    const none = await tried({}, { cases: [{ id: idOf(1), made: null }] })
    expect(none.report.end).toBe('no_cases')
    expect(none.bench.rooms).toHaveLength(0)
  })
})

test('a case out of real work is good when its judges say so and nothing new was done', () => {
  const of = { did: ['book-refund'], mayFail: false, mistake: 'x', test: { expect: {} } }
  const failure = (check: 'action' | 'state' | 'judge' | 'answer' | 'other_change', message = '', forbidden = false) => ({ failures: [{ check, message, forbidden, step: null }], problem: null })
  const fine = { failures: [], problem: null }
  expect(goodCase(fine, of, false)).toBe(true)
  expect(goodCase(fine, of, true)).toBe(false)
  expect(goodCase(fine, of, null)).toBe(null)
  expect(goodCase(fine, { ...of, mistake: null }, null)).toBe(true)
  expect(goodCase(failure('judge'), { ...of, mistake: null }, null)).toBe(false)
  expect(goodCase({ failures: [], problem: { code: 'x', message: '' } }, of, false)).toBe(null)
  // what it did in real work may be done again, and nothing else
  expect(goodCase(failure('action', 'book-refund was done, and the test does not name it', true), of, false)).toBe(true)
  expect(goodCase(failure('action', 'book-refund-twice was done, and the test does not name it', true), of, false)).toBe(false)
  expect(goodCase(failure('action', 'send-money was done, and the test does not name it', true), of, false)).toBe(false)
  // a person was not asked any more, and what the systems changed belongs to an action
  expect(goodCase(failure('answer'), of, false)).toBe(true)
  expect(goodCase(failure('other_change', '', true), of, false)).toBe(true)
  expect(goodCase(failure('state'), of, false)).toBe(false)
  expect(goodCase(failure('state'), { ...of, mayFail: true }, false)).toBe(true)
})

test('a judge of every test that did not find the case wrong counts only when it says worse than before', () => {
  const its = { did: [], mayFail: false, mistake: null, test: { expect: { judges: [{ judge: 'dates', of: '${steps.read.output}' }] } } }
  const said = (judge: string, result: number | null, good: boolean | null = result === null ? null : result === 1): JudgeResult => ({ judge, title: judge, version: null, result, least: 0, most: 1, goodFrom: 1, good, reason: '', asked: 0, costUsd: '0' })
  const of = (...judges: JudgeResult[]) => ({
    failures: judges.filter(({ good }) => good === false).map(({ title }) => ({ check: 'judge' as const, message: title, forbidden: false, step: null })), judges, problem: judges.some(({ result }) => result === null) ? { code: 'program_failed', message: 'x' } : null,
  })
  const before = (value: number): TriedRun => ({ result: 'not_good', usd: '0', ms: 1, scores: [{ judge: 'dates', value: 0 }, { judge: 'sums', value }] })
  expect(goodCase(of(said('dates', 1), said('sums', 1)), its, null)).toBe(true)
  expect(goodCase(of(said('dates', 0), said('sums', 1)), its, null)).toBe(false)
  // it can judge nothing in the end of this workflow, and that says nothing about the case
  expect(goodCase(of(said('dates', 1), said('sums', null)), its, null)).toBe(true)
  expect(goodCase(of(said('dates', 0), said('sums', null)), its, null)).toBe(false)
  expect(goodCase(of(said('dates', null), said('sums', null)), its, null)).toBeNull()
  expect(goodCase(of(said('dates', null), said('sums', 1)), its, null)).toBeNull()
  // it was as bad without the change
  expect(goodCase(of(said('dates', 1), said('sums', 0)), its, null)).toBe(true)
  expect(goodCase(of(said('dates', 1), said('sums', 0)), its, null, before(0))).toBe(true)
  expect(goodCase(of(said('dates', 1), said('sums', 0)), its, null, before(100))).toBe(false)
  // the run did not come to its end, and no judge has looked
  expect(goodCase({ failures: [], problem: { code: 'over_time', message: 'x' } }, its, null)).toBeNull()
})
