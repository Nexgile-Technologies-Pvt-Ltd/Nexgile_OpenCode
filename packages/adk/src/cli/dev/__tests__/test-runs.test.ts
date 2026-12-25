/** What a person reads about the tests of a package. `apps/agent-runtime/src/__tests__/test-command*` runs the command with a real Runtime. */
import { expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { startChild } from '../child.ts'
import { connectionsMissing, countTests, readLine, sayCounts, sayRun, sayTest, type TestRun } from '../test-runs.ts'

const run = (more: Partial<TestRun> = {}): TestRun => ({ test: 'small-refund', title: 'A small refund', must: true, result: 'passed', failures: [], problem: null, step: null, notes: [], runId: 'r-1', costUsd: '0.01', ms: 1_234, ...more })
const failed = run({ result: 'failed', step: 'book', runId: 'r-2', failures: [{ check: 'action', forbidden: true, step: 'book', message: 'book-refund was done, and the test does not name it' }, { check: 'state', forbidden: false, step: null, message: 'The run is "failed"' }] })
const away = run({ result: 'could_not_run', runId: null, problem: { code: 'model_away', message: 'Nobody answers.' } })

test('the lines of the Runtime, and nothing that somebody else prints between them', () => {
  expect(readLine(JSON.stringify({ result: run() }))).toEqual({ kind: 'run', run: run(), of: null })
  const of = { version: '1.0.0', isBefore: true, isOneAgent: false, reserveFor: null }
  expect(readLine(JSON.stringify({ result: run(), of }))).toEqual({ kind: 'run', run: run(), of })
  expect(readLine(JSON.stringify({ end: { costUsd: '0.02', report: null } }))).toEqual({ kind: 'end', costUsd: '0.02', report: null })
  for (const other of ['', 'Unable to find image', 'null', '7', '{}', '{"level":"info"}']) expect([other, readLine(other)]).toEqual([other, null])
  // a report that was cut off is no report
  expect(() => readLine(JSON.stringify({ end: { costUsd: '0', report: { format: 'x' } } }))).toThrow()
})

test('a run says which one it is', () => {
  expect(sayRun(run(), null, 1, 1)).toBe('passed small-refund, 1.2 s')
  expect(sayRun(failed, null, 2, 3)).toBe('FAILED small-refund (2 of 3), 1.2 s')
  expect(sayRun(away, { version: '1.0.0', isBefore: true, isOneAgent: false, reserveFor: 'main' }, 1, 3)).toBe('COULD NOT RUN small-refund (1 of 3, version 1.0.0, with the reserve model), 1.2 s')
  expect(sayRun(run(), { version: '1.0.0', isBefore: false, isOneAgent: true, reserveFor: null }, 1, 3)).toBe('passed small-refund (1 of 3, one agent alone), 1.2 s')
})

test('a test that went wrong gives the reasons of the run that says most, and how often it went wrong', () => {
  expect(sayTest([failed])).toEqual(['FAILED small-refund: A small refund', '    action: book-refund was done, and the test does not name it', '    state: The run is "failed"', '    First wrong step: book. Run r-2'])
  expect(sayTest([away, run(), failed])).toEqual(['FAILED small-refund: A small refund (failed 1 and could not run 1 of 3 times)', ...sayTest([failed]).slice(1)])
  expect(sayTest([away])).toEqual(['COULD NOT RUN small-refund: A small refund', '    model_away: Nobody answers.'])
  const many = run({ result: 'failed', failures: Array.from({ length: 12 }, (_, index) => ({ check: 'system', forbidden: false, step: null, message: `reason ${index + 1}` })) })
  expect(sayTest([many]).slice(-3)).toEqual(['    system: reason 10', '    ... and 2 more', '    Run r-1'])
})

test('a test counts once. One that could not run has not passed, and one that failed once has failed', () => {
  const counts = countTests(new Map([['a', [run(), run()]], ['b', [run(), failed]], ['c', [away, failed]], ['d', [run(), away]], ['e', [away]]]))
  expect(counts).toEqual({ passed: 1, failed: 2, couldNotRun: 2 })
  expect(sayCounts(counts, 2)).toBe('5 tests, each 2 times: 1 passed, 2 failed, 2 could not run.')
  expect(sayCounts({ passed: 1, failed: 0, couldNotRun: 0 }, 1)).toBe('1 test: 1 passed, 0 failed, 0 could not run.')
})

test('each connection that the package uses needs a system for tests', () => {
  const pkg = { connections: { connections: { ledgerly: {}, mail: {} } }, reads: { r: { connection: 'archive' } }, actions: { a: { connection: 'ledgerly' } } } as unknown as AgentPackage
  expect(connectionsMissing(pkg, undefined)).toEqual({ withoutTest: ['archive', 'ledgerly', 'mail'], functions: [] })
  // what is wrong with a value, the Runtime says
  expect(connectionsMissing(pkg, { ledgerly: { test: true }, mail: { kind: 'http' }, archive: { test: null }, other: { test: true } })).toEqual({ withoutTest: ['archive', 'mail'], functions: [] })
  expect(connectionsMissing(pkg, { ledgerly: { test: { worlds: 'x' } }, mail: { test: false }, archive: null })).toEqual({ withoutTest: ['archive'], functions: [] })
  expect(connectionsMissing(pkg, 'no group')).toEqual({ withoutTest: ['archive', 'ledgerly', 'mail'], functions: [] })
  // functions of the customer take no such mark: no test can call them, whatever the settings say
  expect(connectionsMissing(pkg, { ledgerly: { test: true }, mail: { kind: 'worker', test: true } })).toEqual({ withoutTest: ['archive'], functions: ['mail'] })
  expect(connectionsMissing({ ...pkg, connections: { connections: { prices: { kind: 'worker', title: 'Prices' } } } } as unknown as AgentPackage, undefined).functions).toEqual(['prices'])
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
