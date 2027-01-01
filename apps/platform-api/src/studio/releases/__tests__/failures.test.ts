import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { readPackage } from '@nexgile/agent-spec/files'
import { readReport, type TestReportFile } from '@nexgile/agent-spec/test-report'
import { failuresOf as failuresIn } from '../failures.ts'
import { runReleaseTask } from '../tasks.ts'

const FIXTURES = join(import.meta.dir, '../../../../../../packages/agent-spec/fixtures/test-reports')
const EMPTY = readPackage(new Map()).package.model
const failuresOf = (report: TestReportFile) => failuresIn(report, EMPTY)
const bytesOf = (name: string): Uint8Array => readFileSync(join(FIXTURES, `${name}.json`))
const report = (name: string): TestReportFile => {
  const read = readReport(bytesOf(name))
  if (!read.ok) throw new Error(read.message)
  return read.report
}

describe('what a report says about the tests that did not pass (#1767)', () => {
  test('names each open case with what went wrong, the same runs once, and counts the locked ones', () => {
    const failures = failuresOf(report('failed'))!
    expect(failures.notPassed.map(({ id, must, runs, passed }) => [id, must, runs, passed])).toEqual([['no-refund-twice', true, 3, 2], ['letter-in-arabic', true, 3, 2], ['limit-exactly', true, 3, 1]])
    expect(failures.notPassed[0]!.failed).toEqual([{ times: 1, couldNotRun: null, failures: [{ check: 'action', isForbidden: true, step: 'book', message: expect.stringContaining('book-refund was done') }] }])
    expect(failures.notPassed[1]!.failed).toEqual([{ times: 1, couldNotRun: expect.stringContaining('the system does not answer'), failures: [] }])
    expect(failures.notPassed[2]!.failed).toEqual([{ times: 2, couldNotRun: null, failures: [expect.objectContaining({ check: 'state', step: 'book' })] }])
    expect([failures.cases, failures.locked]).toEqual([14, 1])
  })

  test('has no word about a locked case, not even its number', () => {
    const failures = failuresOf(report('failed'))!
    expect(JSON.stringify(failures)).not.toMatch(/#\d/)
    // the rules that broke for other reasons are there
    expect(failures.broken).toEqual([expect.stringContaining('must pass'), expect.stringContaining('must not be done'), expect.stringContaining('at least 3 times')])
  })

  test('a release can pass with a case that failed once: it is named, and no rule is broken. A file that is no report says nothing', async () => {
    expect(failuresOf(report('passed'))).toMatchObject({ notPassed: [{ id: 'rude-letter', must: false, passed: 2 }], locked: 0, broken: [] })
    expect(await runReleaseTask({ task: 'failures', files: [], report: new TextEncoder().encode('{}') })).toBeNull()
    expect(await runReleaseTask({ task: 'failures', files: [], report: bytesOf('passed') })).toEqual(failuresOf(report('passed')))
  })

  test('names the files that an open case goes through, each once, and none for a case that the project does not have', () => {
    const folder = join(FIXTURES, '../v1/refund')
    const files = new Map(readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter((path) => statSync(join(folder, path)).isFile()).map((path) => [path.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(folder, path)))]))
    files.set('tests/limit-exactly.yaml', new TextEncoder().encode(readFileSync(join(folder, 'tests/small-refund.yaml'), 'utf8').replace('id: small-refund', 'id: limit-exactly')))
    const { model } = readPackage(files).package
    expect(failuresIn(report('failed'), model)!.about).toEqual(['workflows/refund.yaml', 'ontology/actions/book-refund.yaml', 'agents/letter-reader.yaml', 'ontology/rules/refund-allowed.yaml', 'skills/refund-letters/SKILL.md'])
    expect(failuresOf(report('failed'))!.about).toEqual([])
  })
})
