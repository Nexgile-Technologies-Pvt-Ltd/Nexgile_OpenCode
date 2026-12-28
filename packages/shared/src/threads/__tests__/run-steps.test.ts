/** CWK-2: the steps a run's thread keeps: one at work at a time, time only while it works, costs that add up, and `done` only for what the app saw. */
import { describe, expect, test } from 'bun:test'
import {
  beginRunRound, beginRunStep, countTestRun, endRunStep, judgeRunStep, restRunSteps, resumeRunSteps, runStepAtWork, runStepOf, spendOnRunStep, threadRunStepsSchema, workItemThreadSteps, workItemThreadStepsKey,
  type RunStepFacts, type RunTests, type ThreadRunSteps,
} from '../run-steps.ts'

const at = (seconds: number) => new Date(Date.UTC(2026, 11, 28, 10, 0, seconds)).toISOString()
const first = (o: Partial<Parameters<typeof beginRunRound>[0]> = {}) => beginRunRound({ round: 1, at: at(0), opensPullRequest: true, ...o })
const states = (r: ThreadRunSteps) => Object.fromEntries(r.steps.map(s => [s.step, s.state]))
const facts = (o: Partial<RunStepFacts> = {}): RunStepFacts => ({ readers: 2, changes: { files: 6, added: 200, removed: 12 }, tests: { at: at(9), command: 'a', passed: 22, failed: 0, skipped: 0, total: 22 }, changedSinceTests: false, newTests: 5, pr: true, pushed: true, pushRefused: false, ...o })

describe('a round', () => {
  test('begins with the plan at work; a later one has none and begins with the build', () => {
    expect(states(first())).toEqual({ plan: 'running', build: 'waits', tests: 'waits', pull_request: 'waits' })
    const second = beginRunRound({ round: 2, at: at(0), opensPullRequest: true, spentUsd: 2.5, fromTree: 'abc' })
    expect(states(second)).toEqual({ build: 'running', tests: 'waits', pull_request: 'waits' })
    expect([second.spentUsd, second.fromTree]).toEqual([2.5, 'abc'])
    expect(threadRunStepsSchema.parse(JSON.parse(JSON.stringify(second)))).toEqual(JSON.parse(JSON.stringify(second)))
  })

  test('that opens no pull request says so, and the step never begins or ends', () => {
    const r = first({ opensPullRequest: false })
    beginRunStep(r, 'pull_request', at(3))
    endRunStep(r, 'pull_request', { state: 'done' }, at(4))
    expect(runStepOf(r, 'pull_request')).toMatchObject({ state: 'not_possible', reason: 'not_wanted' })
    expect(runStepAtWork(r)?.step).toBe('plan')
  })
})

describe('time and cost', () => {
  test('one step at a time; its time does not run while the thread waits for a person', () => {
    const r = first()
    endRunStep(r, 'plan', { state: 'done', summary: 'A form.' }, at(10))
    beginRunStep(r, 'build', at(10))
    expect(restRunSteps(r, at(30))).toBe(true)
    expect(restRunSteps(r, at(35))).toBe(false)
    expect(resumeRunSteps(r, at(100))).toBe(true)
    expect(resumeRunSteps(r, at(105))).toBe(false)
    endRunStep(r, 'build', { state: 'done' }, at(110))
    expect([runStepOf(r, 'plan')!.ms, runStepOf(r, 'build')!.ms]).toEqual([10_000, 30_000])
    expect(runStepOf(r, 'build')).toMatchObject({ startedAt: at(10), endedAt: at(110), state: 'done' })
    expect(runStepAtWork(r)).toBeUndefined()
  })

  test('a step that is begun while another is at work: the other ends, and is not done by that', () => {
    const r = first()
    beginRunStep(r, 'tests', at(5))
    expect(states(r)).toMatchObject({ plan: 'stopped', tests: 'running' })
    expect(r.steps.filter(s => s.state === 'running')).toHaveLength(1)
  })

  test('what is spent goes to the step at work, else to the one that ended last; together it is what the thread spent', () => {
    const r = first()
    expect(spendOnRunStep(r, 0.3)).toBe(true)
    endRunStep(r, 'plan', { state: 'done' }, at(10))
    beginRunStep(r, 'build', at(10))
    spendOnRunStep(r, 0.7001)
    spendOnRunStep(r, 1.1)
    endRunStep(r, 'build', { state: 'done' }, at(20))
    spendOnRunStep(r, 1.25)
    expect(spendOnRunStep(r, 1.25)).toBe(false)
    expect(spendOnRunStep(r, 1)).toBe(false)
    expect(r.steps.map(s => s.costUsd)).toEqual([0.3, 0.95, 0, 0])
    expect(r.steps.reduce((sum, s) => sum + s.costUsd, 0)).toBeCloseTo(r.spentUsd, 9)
  })

  test('a thread that reported and is given more to do builds again, with the time and cost it had; one that writes its report does not', () => {
    const r = first()
    endRunStep(r, 'plan', { state: 'done' }, at(1))
    beginRunStep(r, 'build', at(1))
    endRunStep(r, 'build', { state: 'done', numbers: { files: 2 } }, at(5))
    expect(resumeRunSteps(r, at(6))).toBe(false)
    expect(runStepAtWork(r)).toBeUndefined()
    r.ended = true
    expect(resumeRunSteps(r, at(60))).toBe(true)
    expect(resumeRunSteps(r, at(61))).toBe(false)
    expect(runStepAtWork(r)).toMatchObject({ step: 'build', ms: 4_000, activeSince: at(60), numbers: { files: 2 } })
    expect(runStepAtWork(r)?.endedAt).toBeUndefined()
  })
})

describe('done only for what the app saw', () => {
  const how = (step: Parameters<typeof judgeRunStep>[0], o: Partial<RunStepFacts> = {}) => { const { state, reason } = judgeRunStep(step, facts(o)); return [state, reason] }
  test('plan: two agents that read have answered', () => {
    expect(how('plan')).toEqual(['done', undefined])
    for (const readers of [0, 1]) expect(how('plan', { readers })).toEqual(['not_possible', 'no_plan'])
    expect(judgeRunStep('plan', facts({ read: { filesRead: 38, meetings: 1 } })).numbers).toEqual({ filesRead: 38, meetings: 1, readers: 2 })
  })
  test('build: a file is changed', () => {
    expect(how('build')).toEqual(['done', undefined])
    expect(how('build', { changes: { files: 0, added: 0, removed: 0 } })).toEqual(['not_possible', 'nothing_changed'])
    // a later round, whose branch has the changes of the first
    expect(how('build', { changedInRound: false })).toEqual(['not_possible', 'nothing_changed'])
    expect(how('build', { changedInRound: true })).toEqual(['done', undefined])
  })
  test('tests: the last run passed, and nothing changed after it', () => {
    const tests = (o: Partial<RunTests>): Partial<RunStepFacts> => ({ tests: { at: at(9), command: 'a', passed: 14, failed: 8, skipped: 0, total: 22, ...o } })
    expect(judgeRunStep('tests', facts())).toEqual({ state: 'done', numbers: { passed: 22, failed: 0, skipped: 0, total: 22, newTests: 5 } })
    expect(how('tests', { tests: undefined })).toEqual(['not_possible', 'no_tests'])
    expect(how('tests', tests({}))).toEqual(['failed', 'tests_failed'])
    expect(how('tests', { ...tests({}), changedSinceTests: true })).toEqual(['failed', 'tests_failed'])
    expect(how('tests', { changedSinceTests: true })).toEqual(['not_possible', 'tests_outdated'])
    expect(how('tests', tests({ passed: 0, failed: 0, skipped: 3, total: 3 }))).toEqual(['not_possible', 'no_tests'])
    expect(how('tests', { tests: { at: at(9), command: 'a' } })).toEqual(['not_possible', 'tests_unread'])
  })
  test('pull request: it is there with the last commit, and the host took the branch', () => {
    expect(how('pull_request')).toEqual(['done', undefined])
    expect(how('pull_request', { pushed: false })).toEqual(['failed', 'not_pushed'])
    expect(how('pull_request', { pr: false })).toEqual(['running', undefined])
    expect(how('pull_request', { pr: false, pushRefused: true })).toEqual(['failed', 'push_refused'])
  })
  test('a step that does not exist here is not possible, whatever is said', () => {
    for (const step of ['check', 'try'] as const) expect(how(step)).toEqual(['not_possible', 'not_set_up'])
  })
})

describe('the run of the tests that counts', () => {
  const run = (command: string, passed: number, failed = 0): RunTests => ({ at: at(1), command, passed, failed, skipped: 0, total: passed + failed })
  test('a few of them that pass do not stand for all of them', () => {
    const all = run('npm test', 14, 8)
    expect(countTestRun(all, run('npm test cart', 8))).toBe(all)
    expect(countTestRun(run('npm test', 22), run('npm test cart', 8)).total).toBe(22)
    // the same command again counts, also when there are fewer now; and so does another one that runs as many
    expect(countTestRun(all, run('npm test', 20))).toMatchObject({ passed: 20, failed: 0 })
    expect(countTestRun(all, run('npx vitest run', 22))).toMatchObject({ passed: 22 })
    expect(countTestRun(run('npm test cart', 8), all)).toBe(all)
    expect(countTestRun(undefined, run('a', 1))).toMatchObject({ total: 1 })
  })
  test('one whose numbers could not be read does not hide failures of another command, but the same command does count', () => {
    const all = run('npm test', 14, 8)
    const unread: RunTests = { at: at(2), command: 'make test' }
    expect(countTestRun(all, unread)).toBe(all)
    expect(countTestRun(all, { ...unread, command: 'npm test' }).total).toBeUndefined()
    expect(countTestRun(unread, all)).toBe(all)
  })
})

describe('what the platform is told', () => {
  test('the steps of a work item\'s thread with its plan; nothing for another thread', () => {
    const r = first()
    r.plan = '1. A form'
    endRunStep(r, 'plan', { state: 'done', summary: 'A form.', numbers: { readers: 2, meetings: undefined } }, at(10))
    beginRunStep(r, 'build', at(10))
    const thread = { id: 'thr_1', workItem: { runId: 'run_1' }, runSteps: r }
    const told = workItemThreadSteps(thread, new Date(at(12)))!
    expect(told).toMatchObject({ runId: 'run_1', threadId: 'thr_1', round: 1, plan: '1. A form', spentUsd: 0, at: at(12) })
    expect(told.steps[0]).toEqual({ step: 'plan', state: 'done', startedAt: at(0), endedAt: at(10), seconds: 10, summary: 'A form.', numbers: { readers: 2 }, costUsd: 0 })
    expect(told.steps[1]).toEqual({ step: 'build', state: 'running', startedAt: at(10), activeSince: at(10), seconds: 0, costUsd: 0 })
    // only what it costs changed: the same key
    spendOnRunStep(r, 0.5)
    expect(workItemThreadStepsKey(workItemThreadSteps(thread, new Date(at(13)))!)).toBe(workItemThreadStepsKey(told))
    expect(workItemThreadSteps({ id: 'thr_1', runSteps: r }, new Date())).toBeNull()
    expect(workItemThreadSteps({ id: 'thr_1', workItem: { runId: 'run_1' } }, new Date())).toBeNull()
  })
})
