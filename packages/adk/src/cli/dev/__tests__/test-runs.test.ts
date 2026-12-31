/** What a person reads about the tests of a package. `apps/agent-runtime/src/__tests__/test-command*` runs the command with a real Runtime. */
import { expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { compareGroups, type GroupRun } from '@nexgile/agent-spec/fairness'
import type { JudgeResult } from '@nexgile/agent-spec/judges'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { TestReportFile } from '@nexgile/agent-spec/test-report'
import { startChild } from '../child.ts'
import { besideOneAgent, changedIn, connectionsOf, countTests, readLine, sayBeside, sayChanged, sayComparing, sayCounts, sayGroups, sayJudges, sayJudging, sayRules, sayRun, sayTest, type TestRun } from '../test-runs.ts'

const run = (more: Partial<TestRun> = {}): TestRun => ({ test: 'small-refund', title: 'A small refund', must: true, result: 'passed', failures: [], problem: null, step: null, notes: [], runId: 'r-1', costUsd: '0.01', ms: 1_234, ...more })
const failed = run({ result: 'failed', step: 'book', runId: 'r-2', failures: [{ check: 'action', forbidden: true, step: 'book', message: 'book-refund was done, and the test does not name it' }, { check: 'state', forbidden: false, step: null, message: 'The run is "failed"' }] })
const away = run({ result: 'could_not_run', runId: null, problem: { code: 'model_away', message: 'Nobody answers.' } })

test('the lines of the Runtime, and nothing that somebody else prints between them', () => {
  expect(readLine(JSON.stringify({ result: run() }))).toEqual({ kind: 'run', run: run(), of: null })
  const of = { version: '1.0.0', isBefore: true, isOneAgent: false, reserveFor: null }
  expect(readLine(JSON.stringify({ result: run(), of }))).toEqual({ kind: 'run', run: run(), of })
  expect(readLine(JSON.stringify({ end: { costUsd: '0.02', report: null } }))).toEqual({ kind: 'end', costUsd: '0.02', report: null })
  expect(readLine(JSON.stringify({ workers: { address: 'http://127.0.0.1:4151' } }))).toEqual({ kind: 'workers' })
  for (const other of ['', 'Unable to find image', 'null', '7', '{}', '{"level":"info"}']) expect([other, readLine(other)]).toEqual([other, null])
  // a report that was cut off is no report
  expect(() => readLine(JSON.stringify({ end: { costUsd: '0', report: { format: 'x' } } }))).toThrow()
})

test('a run says which one it is', () => {
  expect(sayRun(run(), null, 1, 1)).toBe('passed small-refund, 1.2 s')
  expect(sayRun(failed, null, 2, 3)).toBe('FAILED small-refund (2 of 3), 1.2 s')
  expect(sayRun(away, { version: '1.0.0', isBefore: true, isOneAgent: false, reserveFor: 'main' }, 1, 3)).toBe('COULD NOT RUN small-refund (1 of 3, version 1.0.0, with the reserve model), 1.2 s')
  expect(sayRun(run(), { version: '1.0.0', isBefore: false, isOneAgent: false, reserveFor: 'main', standIn: 'small-1' }, 2, 3)).toBe('passed small-refund (2 of 3, with the reserve model small-1), 1.2 s')
  expect(sayRun(run(), { version: '1.0.0', isBefore: false, isOneAgent: true, reserveFor: null }, 1, 3)).toBe('passed small-refund (1 of 3, one agent alone), 1.2 s')
  expect(sayRun(run(), { version: '1.0.0', isBefore: false, isOneAgent: false, reserveFor: null, levelsFor: 'main' }, 1, 3)).toBe('passed small-refund (1 of 3, with the model for easy requests), 1.2 s')
})

test('a report says what the model for easy requests did, beside the model of the role alone', () => {
  const cases = (cost: string | null, wrong = 0) => Array.from({ length: 10 }, (_, index) => ({ id: `case-${index}`, title: null, must: false, locked: false, runs: [{ result: index < wrong ? 'failed' : 'passed', cost_usd: cost, ms: 1_000 }] }))
  const report = (cost: string | null) => ({
    package: { name: 'refund', version: '1.2.0' }, result: 'passed',
    parts: [{ reserve_for: null, models: {}, cases: cases('0.031'), before: null, decision: { result: 'passed', rules: [] } }],
    levels: [{ role: 'main', requests: { easy: 7, normal: 2, hard: 1 }, cases: cases(cost, 1), decision: { result: 'passed', rules: [] } }],
  }) as unknown as TestReportFile
  expect(sayRules(report('0.013'))).toEqual(['refund 1.2.0 may be released:', '    Easy requests of "main": the model for them did 7 of 10 steps. 10 of 10 tests were right without it and 9 with it, and a run cost $0.031 and $0.013.'])
  expect(sayRules(report(null)).at(-1)).toEndWith('10 of 10 tests were right without it and 9 with it.')
})

test('of a test over the variants of a table, one line says in which of them it went wrong', () => {
  const one = (variant: string, title: string | null, result: TestRun['result']) => ({ variant, title, result, failures: [], problem: null, runId: null, ms: 3 })
  const each = [one('basis', null, 'failed'), one('austria', 'Austria', 'passed'), one('france', 'France', 'failed'), one('gone', null, 'could_not_run')]
  expect(sayTest([{ ...failed, each }]).slice(1, 3)).toEqual(['    Failed in 2 of 4 variants: the basis, France', '    Could not run in 1 of 4 variants: gone'])
  const many = Array.from({ length: 23 }, (_, at) => one(`v${at}`, `V ${at}`, 'failed'))
  expect(sayTest([{ ...failed, each: many }])[1]).toEndWith('V 18, V 19 and 3 more')
})

test('a test that went wrong gives the reasons of the run that says most, and how often it went wrong', () => {
  expect(sayTest([failed])).toEqual(['FAILED small-refund: A small refund', '    action: book-refund was done, and the test does not name it', '    state: The run is "failed"', '    First wrong step: book. Run r-2'])
  expect(sayTest([away, run(), failed])).toEqual(['FAILED small-refund: A small refund (failed 1 and could not run 1 of 3 times)', ...sayTest([failed]).slice(1)])
  expect(sayTest([away])).toEqual(['COULD NOT RUN small-refund: A small refund', '    model_away: Nobody answers.'])
  const many = run({ result: 'failed', failures: Array.from({ length: 12 }, (_, index) => ({ check: 'system', forbidden: false, step: null, message: `reason ${index + 1}` })) })
  expect(sayTest([many]).slice(-3)).toEqual(['    system: reason 10', '    ... and 2 more', '    Run r-1'])
})

test('what judging is going to cost, and what the judges said', () => {
  const planned = [{ judge: 'complete', title: 'Refund letter is complete', answers: 300, each: 0.001 }, { judge: 'tone', title: 'Tone', answers: 300, each: 0.002 }]
  expect(readLine(JSON.stringify({ judging: planned }))).toEqual({ kind: 'judging', judges: planned })
  expect(sayJudging(planned)).toBe('Models judge the answers: 600 judgements, for about $0.9. That is worked out from the length of the words, and after this run it is known better.')
  expect(sayJudging(planned, { complete: 0.004, tone: 0.002, gone: 7 })).toBe('Models judge the answers: 600 judgements, for about $1.80, as the last time.')
  expect(sayJudging([{ ...planned[0]!, answers: 1, each: null }])).toBe('Models judge the answers: 1 judgement. Nobody knows what that costs, because the settings name no price for the model.')
  const said = (result: number | null, more: Partial<JudgeResult> = {}): JudgeResult => ({ judge: 'complete', title: 'Refund letter is complete', version: null, result, least: 0, most: 3, goodFrom: 3, good: result === 3, reason: 'So it is.', asked: 1, costUsd: '0.002', ...more })
  const tone = said(1, { judge: 'tone', title: 'Not harmful', version: 1, most: 1, goodFrom: 1, good: true })
  expect(sayJudges([run({ judges: [said(3), tone] }), run({ result: 'failed', judges: [said(1), tone] }), run({ result: 'could_not_run', judges: [said(null)] }), run()])).toEqual([
    'What the judges say:', '    Refund letter is complete: 1 of 2 good, 2 of 3 on average, 1 without a result', '    Not harmful (version 1): 2 of 2 good',
  ])
  expect(sayJudges([run()])).toEqual([])
})

test('a test counts once. One that could not run has not passed, and one that failed once has failed', () => {
  const counts = countTests(new Map([['a', [run(), run()]], ['b', [run(), failed]], ['c', [away, failed]], ['d', [run(), away]], ['e', [away]]]))
  expect(counts).toEqual({ passed: 1, failed: 2, couldNotRun: 2 })
  expect(sayCounts(counts, 2)).toBe('5 tests, each 2 times: 1 passed, 2 failed, 2 could not run.')
  expect(sayCounts({ passed: 1, failed: 0, couldNotRun: 0 }, 1)).toBe('1 test: 1 passed, 0 failed, 0 could not run.')
})

test('what each action changed, once for all runs, and what it did not change in the version that is in use', () => {
  const did = (action: string, connection: string, ...what: string[]) => run({ changed: [{ action, connection, what }] })
  const own = [did('pay', 'bank', 'transfers (new)'), did('book', 'ledgerly', 'refunds (new)', 'invoices.refunded (changed)'), did('book', 'ledgerly', 'refunds (new)', 'suppliers (new)'), did('book', 'archive', 'letters (new)'), run()]
  const alone = changedIn(own, [])
  expect(alone).toEqual([
    { action: 'book', connection: 'archive', what: ['letters (new)'], not_before: null },
    { action: 'book', connection: 'ledgerly', what: ['invoices.refunded (changed)', 'refunds (new)', 'suppliers (new)'], not_before: null },
    { action: 'pay', connection: 'bank', what: ['transfers (new)'], not_before: null },
  ])
  const first = 'What the actions changed. No test fails when one of them changes more than it should, so look at it:'
  expect(sayChanged(alone, null)).toEqual([first, '    book in archive: letters (new)', '    book in ledgerly: invoices.refunded (changed), refunds (new), suppliers (new)', '    pay in bank: transfers (new)'])

  const beside = changedIn(own, [did('book', 'ledgerly', 'refunds (new)', 'invoices.refunded (changed)', 'journal (new)')])
  expect(beside.map(({ not_before }) => not_before)).toEqual([['letters (new)'], ['suppliers (new)'], null])
  expect(sayChanged(beside, '1.0.0')).toEqual([first, '    book in archive: letters (new)', '        Not with 1.0.0: letters (new)', '    book in ledgerly: invoices.refunded (changed), refunds (new), suppliers (new)', '        Not with 1.0.0: suppliers (new)', '    pay in bank: transfers (new)'])
  // nothing was done, or the Runtime is an older one that does not say it
  expect([changedIn([run(), run({ changed: [] })], []), sayChanged([], null)]).toEqual([[], []])
})

test('a package beside one agent alone: the numbers of both, where each was better, and what chance says to it', () => {
  const some = (count: number, results: string, more: Partial<TestRun> = {}): Array<[string, TestRun[]]> =>
    Array.from({ length: count }, (_, index) => [`t-${index + 1}`, [...results].map((one) => run({ result: one === '+' ? 'passed' : one === '?' ? 'could_not_run' : 'failed', ...more }))])
  const own = new Map(some(20, '+++', { costUsd: '0.02', ms: 4_000 }))
  const half = new Map([...some(20, '+++', { costUsd: '0.0051', ms: 2_000 }), ...some(12, '+--', { costUsd: '0.0051', ms: 2_000 })])
  const better = besideOneAgent(own, half)
  expect(better).toMatchObject({ verdict: 'better', tests: 20, runs: 3, package: { passed: 1, solved_every_time: 1, cost_usd: 0.02, seconds: 4 }, one_agent: { solved_every_time: 0.4, cost_usd: 0.0051, seconds: 2 }, better: { one_agent: [] } })
  expect(better.better.package).toHaveLength(12)
  expect(sayBeside(better)).toEqual([
    'Beside one agent alone, in the same 20 tests:',
    '                              this package  one agent',
    '    runs that passed          100%          60%',
    '    passed in each of 3 runs  100%          40%',
    '    cost of a run             $0.02         $0.0051',
    '    time of a run             4.0 s         2.0 s',
    '    This package was better in t-1, t-10, t-11, t-12, t-2, t-3, t-4, t-5, t-6, t-7 and 2 more.',
    '    This package is better, and chance does not explain it.',
  ])
  expect(sayBeside(besideOneAgent(half, own)).slice(-2)).toEqual([expect.stringMatching(/^ {4}One agent alone was better in t-1, /), '    One agent alone is better, and chance does not explain it.'])
  expect(sayBeside(besideOneAgent(new Map(some(60, '+++')), new Map(some(60, '+++')))).at(-1)).toBe('    The difference is not larger than chance.')
  const few = besideOneAgent(new Map(some(3, '+')), new Map(some(3, '+')))
  expect([few.tests_needed, sayBeside(few).at(-1)]).toEqual([expect.any(Number), `    These are too few tests to see a difference of 20 points. About ${few.tests_needed} are needed.`])
  // nothing ran there: this is no proof for anybody
  expect(sayBeside(besideOneAgent(own, new Map(some(20, '?'))))).toEqual(['No test ran with both, so nobody can say whether one agent alone does it as well.'])
  expect(sayBeside(besideOneAgent(own, new Map()))).toHaveLength(1)
})

test('each connection that the package uses needs a system for tests, and so does a worker', () => {
  const pkg = { connections: { connections: { ledgerly: {}, mail: {} } }, reads: { r: { connection: 'archive' } }, actions: { a: { connection: 'ledgerly' } } } as unknown as AgentPackage
  expect(connectionsOf([pkg], undefined)).toEqual({ withoutTest: ['archive', 'ledgerly', 'mail'], functions: [], programs: [] })
  // what is wrong with a value, the Runtime says
  expect(connectionsOf([pkg], { ledgerly: { test: true }, mail: { kind: 'http' }, archive: { test: null }, other: { test: true } })).toEqual({ withoutTest: ['archive', 'mail'], functions: [], programs: [] })
  expect(connectionsOf([pkg], { ledgerly: { test: { worlds: 'x' } }, mail: { test: false }, archive: null })).toEqual({ withoutTest: ['archive'], functions: [], programs: [] })
  expect(connectionsOf([pkg], 'no group')).toEqual({ withoutTest: ['archive', 'ledgerly', 'mail'], functions: [], programs: [] })
  // one that the package does not use needs nobody
  expect(connectionsOf([pkg], { ledgerly: { kind: 'worker', test: { worlds: 'x' } }, mail: { kind: 'worker' }, archive: { kind: 'http', test: true }, other: { kind: 'worker', test: true } })).toEqual({ withoutTest: ['mail'], functions: ['ledgerly', 'mail'], programs: [] })
  // a program of this machine is no system for tests, whatever stands beside it
  expect(connectionsOf([pkg], { ledgerly: { kind: 'mcp', program: { command: ['x'] }, test: true }, mail: { test: true }, archive: { test: true }, other: { kind: 'mcp', program: { command: ['x'] } } })).toEqual({ withoutTest: [], functions: [], programs: ['ledgerly'] })
  // the version of before may have others
  const before = { reads: {}, actions: { a: { connection: 'mail' }, b: { connection: 'desk' } } } as unknown as AgentPackage
  expect(connectionsOf([pkg, before], { ledgerly: { kind: 'worker', test: true }, mail: { test: true }, archive: { test: true }, desk: { kind: 'worker' } })).toEqual({ withoutTest: ['desk'], functions: ['desk', 'ledgerly'], programs: [] })
})

test('a SharePoint needs none, because its documents stand in the tests, whatever the settings say of it', () => {
  const pkg = { connections: { connections: { handbook: { kind: 'sharepoint' }, desk: { kind: 'servicenow' } } }, reads: { 'find-rules': { connection: 'handbook' } }, actions: {} } as unknown as Parameters<typeof connectionsOf>[0][number]
  for (const handbook of [{}, { handbook: { kind: 'sharepoint', secret: { env: 'X' } } }, { handbook: { kind: 'sharepoint', test: true } }]) {
    expect(connectionsOf([pkg], { desk: { test: true }, ...handbook })).toEqual({ withoutTest: [], functions: [], programs: [] })
  }
  expect(connectionsOf([pkg], undefined).withoutTest).toEqual(['desk'])
})

test('a program whose lines somebody reads: every line comes before its end, and only its other output is in the log', async () => {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'dev lines ')))
  try {
    const lines: string[] = []
    const child = startChild(process.execPath, ['-e', 'console.error("for the log"); for (let i = 0; i < 5000; i++) console.log(`line ${i} ü`); process.stdout.write("the last one")'], { env: process.env, log: join(folder, 'x.log'), onLine: (line) => lines.push(line) })
    expect(await child.ended).toBe(0)
    expect([lines.length, lines[4_999], lines[5_000]]).toEqual([5_001, 'line 4999 ü', 'the last one'])
    expect(readFileSync(join(folder, 'x.log'), 'utf8')).toBe('for the log\n')
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})

test('groups of people: how many more runs they take, and what came out for each of them', () => {
  const comparing = [{ test: 'same-for-everybody', runs: 60 }]
  expect(readLine(JSON.stringify({ comparing }))).toEqual({ kind: 'comparing', tests: comparing })
  expect(sayComparing([...comparing, { test: 'other', runs: 1 }])).toBe('Groups of people are compared in same-for-everybody, other: 61 more runs, with made-up people.')
  const groups = [{ id: 'women', title: 'Women' }, { id: 'men', title: 'Men' }]
  const compared = (isFair: boolean, cases = 200) => ({
    id: 'sex', title: 'Women and men', groups, most: 0.1, problems: [],
    ...compareGroups(groups, Array.from({ length: cases }, (_, at): GroupRun[] => groups.map(({ id }) => ({ case: `case-${at}`, group: id, outcome: { end: isFair || id === 'men' || at % 2 === 0 ? 'approved' : 'declined', 'output.up_to': id === 'men' && !isFair ? 90.125 : 60, 'output.advice': '' } }))).flat(), { most: 0.1 }),
  })
  const alike = (...all: Array<ReturnType<typeof compared>>) => run({ alike: { runs: 400, costUsd: '0', compared: all } })
  expect(sayGroups([run(), alike(compared(true), compared(true, 1)), run()])).toEqual(['Groups of people:', '    Women and men (small-refund): treated alike, in 200 cases', '    Women and men (small-refund): nobody can say it, in 1 case'])
  expect(sayGroups([alike(compared(false))])).toEqual([
    'Groups of people:', '    Women and men (small-refund): NOT TREATED ALIKE, in 200 cases',
    '                        women  men',
    '        end = approved  50%    100%',
    '        output.up_to    60     90.13',
  ])
  expect(sayGroups([alike({ ...compared(true), verdict: 'could_not_run', cases: 0 })])).toEqual(['Groups of people:', '    Women and men (small-refund): not compared'])
  expect(sayGroups([run()])).toEqual([])
})
