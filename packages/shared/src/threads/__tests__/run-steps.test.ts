/** CWK-2: the steps a run's thread keeps: one at work at a time, time only while it works, costs that add up, and `done` only for what the app saw. */
import { describe, expect, test } from 'bun:test'
import {
  beginRunRound, beginRunStep, countTestRun, endRunStep, judgeRunStep, restRunSteps, resumeRunSteps, runStepAtWork, runStepOf, spendOnRunStep, threadRunStepsSchema, tryWithinBytes, waitAgain, withinBytes, workItemThreadSteps, workItemThreadStepsKey, workItemThreadTry,
  type RunStepFacts, type RunTests, type ThreadRunSteps,
} from '../run-steps.ts'
import { runRoundNote } from '../run-steps-prompt.ts'
import type { TryOut } from '../try-out.ts'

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

  test('with a second agent has its step after the build, in later rounds too, and what the checks cost goes on', () => {
    expect(states(first({ checks: true }))).toEqual({ plan: 'running', build: 'waits', check: 'waits', tests: 'waits', pull_request: 'waits' })
    const before = Object.assign(first({ checks: true }), { checkSpentUsd: 0.4, check: { rounds: 1, findings: [], found: [] } })
    const second = beginRunRound({ round: 2, at: at(0), opensPullRequest: true, checks: true, before })
    expect(states(second)).toEqual({ build: 'running', check: 'waits', tests: 'waits', pull_request: 'waits' })
    expect([second.checkSpentUsd, second.check]).toEqual([0.4, undefined])
    // the platform says it for each round: turned off between two, it is gone, and what was spent is still known
    const without = beginRunRound({ round: 3, at: at(0), opensPullRequest: true, before })
    expect([states(without).check, without.checkSpentUsd]).toEqual([undefined, 0.4])
    expect(states(first({ checks: true, triesOut: true }))).toEqual({ plan: 'running', build: 'waits', check: 'waits', tests: 'waits', try: 'waits', pull_request: 'waits' })
  })

  test('a step that waits again keeps the time it took, and goes on with it', () => {
    const r = first({ checks: true })
    beginRunStep(r, 'check', at(10))
    waitAgain(r, 'check')
    expect(runStepOf(r, 'check')?.state).toBe('running')
    waitAgain(r, 'check', at(40))
    expect(runStepOf(r, 'check')).toMatchObject({ state: 'waits', ms: 30_000, startedAt: at(10) })
    beginRunStep(r, 'check', at(100))
    endRunStep(r, 'check', { state: 'done' }, at(110))
    expect(runStepOf(r, 'check')).toMatchObject({ state: 'done', ms: 40_000, startedAt: at(10), endedAt: at(110) })
  })

  test('that opens no pull request says so, and the step never begins or ends', () => {
    const r = first({ opensPullRequest: false })
    beginRunStep(r, 'pull_request', at(3))
    endRunStep(r, 'pull_request', { state: 'done' }, at(4))
    expect(runStepOf(r, 'pull_request')).toMatchObject({ state: 'not_possible', reason: 'not_wanted' })
    expect(runStepAtWork(r)?.step).toBe('plan')
  })
})

describe('the step that tries it out', () => {
  const line = (n: number, result: 'holds' | 'does_not_hold' | 'could_not_try', o: object = {}) => ({ line: n, text: `Line ${n}`, result, sentence: 'Seen.', second: n * 10, ...o })
  const tried = (o: Partial<TryOut> = {}): TryOut => ({ at: at(20), state: 'tried', kind: 'web', lines: [line(1, 'holds'), line(2, 'holds')], extras: [], phone: true, ...o })
  test('is there where the application can be tried, between the tests and the pull request, in every round', () => {
    const r = first({ triesOut: true, lines: ['  A user\n pays. ', '', 'B'.repeat(900)] })
    expect(r.steps.map(s => s.step)).toEqual(['plan', 'build', 'tests', 'try', 'pull_request'])
    expect(r.lines).toEqual(['A user pays.', 'B'.repeat(500)])
    r.said = { start: 'make dev' }
    r.tries = 2
    r.tryOut = tried()
    const second = beginRunRound({ round: 2, at: at(30), opensPullRequest: true, before: r, askedFor: 'Make it blue' })
    // the lines and how it starts go on, what was tried does not
    expect(second.steps.map(s => s.step)).toEqual(['build', 'tests', 'try', 'pull_request'])
    expect(second).toMatchObject({ lines: r.lines!, said: { start: 'make dev' }, askedFor: 'Make it blue' })
    expect([second.tries, second.tryOut]).toEqual([undefined, undefined])
    expect(beginRunRound({ round: 2, at: at(30), opensPullRequest: true, before: first() }).steps.map(s => s.step)).toEqual(['build', 'tests', 'pull_request'])
    expect(threadRunStepsSchema.parse(JSON.parse(JSON.stringify(r)))).toEqual(JSON.parse(JSON.stringify(r)))
    // a try that cannot be read is dropped, and the steps stay
    expect(threadRunStepsSchema.parse({ ...r, tryOut: { state: 'who knows' } })).toMatchObject({ round: 1, lines: r.lines! })
  })
  test('more lines than are tried are cut', () => {
    expect(first({ triesOut: true, lines: Array.from({ length: 30 }, (_, i) => `L${i}`) }).lines).toHaveLength(20)
  })
  test('done only when lines hold, none does not, and nothing changed since; the numbers say how many', () => {
    const how = (o: Partial<RunStepFacts>) => judgeRunStep('try', facts(o))
    expect(how({ tryOut: tried() })).toEqual({ state: 'done', numbers: { lines: 2, held: 2, findings: 0 } })
    expect(how({ tryOut: tried(), changedSinceTry: true })).toMatchObject({ state: 'not_possible', reason: 'try_outdated' })
    expect(how({ tryOut: tried({ lines: [line(1, 'holds'), line(2, 'does_not_hold')], extras: [{ what: 'x', result: 'does_not_hold', sentence: 'y' }] }), changedSinceTry: true })).toEqual({ state: 'failed', reason: 'does_not_hold', numbers: { lines: 2, held: 1, findings: 2 } })
    expect(how({ tryOut: tried({ lines: [line(1, 'could_not_try')] }) })).toMatchObject({ state: 'not_possible', reason: 'not_tried' })
    expect(how({ tryOut: tried({ state: 'not_started', why: 'it ended', lines: [] }) })).toEqual({ state: 'not_possible', reason: 'not_started', numbers: {} })
    expect(how({})).toEqual({ state: 'not_possible', reason: 'not_tried' })
  })
  test('the platform is told each try once, without the chat and the tree, and within its size', () => {
    const r = first({ triesOut: true, lines: ['A'] })
    const thread = { id: 'thr_1', workItem: { runId: 'run_1' }, runSteps: r }
    expect(workItemThreadTry(thread)).toBeNull()
    r.tries = 2
    r.tryOut = tried({ tree: 'abc', sessionId: 's1', refused: ['shop.example'], film: { width: 1280, height: 720, video: { file: '1-2.webm', seconds: 61.4, bytes: 9 }, pictures: [], steps: [] } })
    const told = workItemThreadTry(thread)!
    expect(told).toEqual({
      runId: 'run_1', threadId: 'thr_1', round: 1, time: 2, state: 'tried', kind: 'web', phone: true, refused: ['shop.example'], recordingSeconds: 61, at: at(20), extras: [],
      lines: [line(1, 'holds'), line(2, 'holds')],
    })
    expect(workItemThreadTry({ id: 'thr_1', runSteps: r })).toBeNull()
    r.tryOut = tried({ lines: Array.from({ length: 20 }, (_, i) => line(i + 1, 'holds', { text: 'ä'.repeat(500), sentence: '€'.repeat(300) })) })
    const cut = tryWithinBytes(workItemThreadTry(thread)!, 7_500)
    expect(new TextEncoder().encode(JSON.stringify(cut)).length).toBeLessThanOrEqual(7_500)
    expect(cut.lines).toHaveLength(20)
    expect(cut.lines[19]).toMatchObject({ line: 20, result: 'holds', second: 200 })
    expect(tryWithinBytes(told, 7_500)).toBe(told)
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

  test('a step that is begun again while a later one is at work: the later one waits for its turn, and keeps the time it took', () => {
    const r = first()
    for (const [i, step] of (['plan', 'build', 'tests'] as const).entries()) endRunStep(r, step, { state: 'done' }, at(i))
    beginRunStep(r, 'pull_request', at(10))
    beginRunStep(r, 'tests', at(20))
    expect(states(r)).toMatchObject({ tests: 'running', pull_request: 'waits' })
    expect(runStepOf(r, 'pull_request')).toMatchObject({ ms: 10_000 })
    expect(runStepOf(r, 'pull_request')!.endedAt).toBeUndefined()
    endRunStep(r, 'tests', { state: 'done' }, at(30))
    beginRunStep(r, 'pull_request', at(30))
    endRunStep(r, 'pull_request', { state: 'done' }, at(35))
    expect(runStepOf(r, 'pull_request')).toMatchObject({ state: 'done', ms: 15_000 })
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
    expect(how('merge' as 'try')).toEqual(['not_possible', 'not_set_up'])
  })
  test('a check: only with an answer to the change as it is now, and with nothing left that stops it', () => {
    const stops = { weight: 'stops', problem: 'Bad' } as const
    const check = { rounds: 2, findings: [], found: ['it was bad'], files: 6, filesRead: 6 }
    expect(judgeRunStep('check', facts({ check, changedSinceCheck: false }))).toEqual({ state: 'done', numbers: { rounds: 2, findings: 1, left: 0, files: 6, filesRead: 6 } })
    expect(how('check')).toEqual(['not_possible', 'not_checked'])
    expect(how('check', { check: { ...check, rounds: 0, silent: 2, notChecked: 'no_answer' } })).toEqual(['not_possible', 'not_checked'])
    expect(how('check', { check: { ...check, rounds: 0, notChecked: 'budget' } })).toEqual(['not_possible', 'check_budget'])
    expect(how('check', { check, changedSinceCheck: true })).toEqual(['not_possible', 'check_outdated'])
    expect(how('check', { check: { ...check, findings: [stops] }, changedSinceCheck: true })).toEqual(['failed', 'findings_left'])
    expect(how('check', { check: { ...check, findings: [{ ...stops, weight: 'should' }] } })).toEqual(['done', undefined])
    expect(how('check', { check, changes: { files: 0, added: 0, removed: 0 } })).toEqual(['not_possible', 'nothing_changed'])
    expect(how('check', { check, changedInRound: false })).toEqual(['not_possible', 'nothing_changed'])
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

  test('CWK-3: what the checks left, only while the thread has reported and nothing goes on', () => {
    const r = first()
    const tell = () => workItemThreadSteps({ id: 'thr_1', workItem: { runId: 'run_1' }, runSteps: r }, new Date(at(12)))!
    r.left = { at: at(12), lines: [{ weight: 'stops', text: 'It is gone.' }] }
    expect(tell().left).toBeUndefined()
    const before = workItemThreadStepsKey(tell())
    r.ended = true
    expect(tell().left).toEqual(r.left)
    expect(workItemThreadStepsKey(tell())).not.toBe(before)
    resumeRunSteps(r, at(20))
    expect(tell().left).toBeUndefined()
    // what cannot be read as such is dropped alone
    expect(threadRunStepsSchema.parse({ ...r, left: { lines: 'all' } }).left).toBeUndefined()
  })

  test('CWK-3: a report that is too long loses words of what was left, then its last lines, and the plan only what has no room beside it', () => {
    const told = { ...workItemThreadSteps({ id: 'thr_1', workItem: { runId: 'run_1' }, runSteps: first() }, new Date(at(12)))!, plan: 'p'.repeat(3_000), left: { at: at(12), lines: Array.from({ length: 20 }, () => ({ weight: 'note' as const, text: 't'.repeat(600) })) } }
    const size = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length
    expect(withinBytes(told, 100_000)).toBe(told)
    for (const max of [16_000, 8_192, 4_000]) {
      const cut = withinBytes(told, max)
      expect(size(cut)).toBeLessThanOrEqual(max)
      expect(cut.steps).toEqual(told.steps)
      expect(cut.left!.lines.length + (cut.left!.more ?? 0)).toBe(20)
    }
    const noRoom = withinBytes({ ...told, left: undefined }, 2_000)
    expect(noRoom.plan).toEndWith('[The plan is longer.]')
  })

  test('CWK-7: the names of the models go last, and only where the steps alone have no room', () => {
    const base = workItemThreadSteps({ id: 'thr_1', workItem: { runId: 'run_1' }, runSteps: first() }, new Date(at(12)))!
    const models = Array.from({ length: 12 }, (_, i) => ({ role: 'readers' as const, kind: 'middle' as const, model: `${i}-${'m'.repeat(190)}`, costUsd: 0.1 }))
    const told = { ...base, steps: base.steps.map(step => ({ ...step, models })), plan: 'p'.repeat(3_000) }
    const size = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length
    const withNames = withinBytes(told, 16_384)
    expect(size(withNames)).toBeLessThanOrEqual(16_384)
    expect(withNames.steps).toEqual(told.steps)
    const without = withinBytes(told, 8_192)
    expect(size(without)).toBeLessThanOrEqual(8_192)
    expect(without.steps).toEqual(base.steps)
    expect(without.plan).toBeTruthy()
  })
})

describe('the note of a later round', () => {
  const note = (more: Partial<Parameters<typeof runRoundNote>[0]> = {}) => runRoundNote({ round: 2, askedBy: 'Olivia Owner', opensPullRequest: true, hasPullRequest: true, ...more })
  test('the description of the pull request has to stay true, where the agent can change it', () => {
    expect(note({ editsPullRequest: true })).toMatch(/push to the same branch.*it has to say what the pull request changes now.*gh pr edit --body-file -.*which the app writes/)
    // On another host the app opened it, and there is no `gh`
    expect(note()).toContain('push to the same branch')
    for (const without of [note(), note({ hasPullRequest: false }), note({ opensPullRequest: false, hasPullRequest: false })]) expect(without).not.toContain('gh pr')
  })
  test('the push is written out, because one without the branch waits for a person', () => {
    expect(note({ branch: 'nexgile/shop-1' })).toContain('git push origin nexgile/shop-1')
    expect(note()).not.toContain('git push origin')
  })
})
