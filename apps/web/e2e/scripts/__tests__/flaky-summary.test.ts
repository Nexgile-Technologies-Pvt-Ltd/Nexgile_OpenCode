/**
 * WEB-11 step 8: the flaky summary reads Playwright's JUnit file (with `includeRetries`) and counts
 * the `@quarantine` tags. `fixtures/junit-sample.xml` is the real output of Playwright 1.63.0 for
 * eight tests in two projects with `retries: 1` (passing, passing only on its retry with a failed
 * expectation and with an error, failing and throwing on both attempts, skipped, an expected
 * failure, and one whose name and output hold `</testcase>`), with the file paths shortened.
 */
import { afterAll, describe, expect, it } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  countQuarantined,
  FLAKY_BUDGET,
  formatSummary,
  junitFiles,
  parseJunit,
  parseXmlElements,
  QUARANTINE_LIMIT,
  quarantineTagsIn,
  summarize,
  type TestCaseResult,
} from '../flaky-summary.ts'

const SCRIPT = join(import.meta.dir, '..', 'flaky-summary.ts')
const SAMPLE = join(import.meta.dir, 'fixtures', 'junit-sample.xml')
const sample = readFileSync(SAMPLE, 'utf-8')
const temp = mkdtempSync(join(tmpdir(), 'web-e2e-flaky-'))
afterAll(() => rmSync(temp, { recursive: true, force: true }))

const result = (name: string, outcome: TestCaseResult['outcome']): TestCaseResult => ({ name, file: 'a.e2e.ts', outcome, seconds: 1 })

describe('parseJunit on Playwright\'s own output', () => {
  const results = parseJunit(sample)

  it('finds all 16 test cases, the project in each name', () => {
    expect(results).toHaveLength(16)
    expect(results.filter(r => r.name.startsWith('[chromium] '))).toHaveLength(8)
    expect(results.filter(r => r.name.startsWith('[firefox] '))).toHaveLength(8)
    expect(new Set(results.map(r => r.file))).toEqual(new Set(['journey.e2e.ts']))
  })

  it('tells passed, flaky, failed and skipped apart', () => {
    const outcome = (title: string) => results.filter(r => r.name.endsWith(` › ${title}`)).map(r => r.outcome)
    expect(outcome('passes')).toEqual(['passed', 'passed'])
    expect(outcome('passes only on its retry')).toEqual(['flaky', 'flaky'])
    expect(outcome('flaky with an error, @quarantine')).toEqual(['flaky', 'flaky'])
    expect(outcome('fails every time')).toEqual(['failed', 'failed'])
    expect(outcome('throws every time')).toEqual(['failed', 'failed'])
    expect(outcome('is skipped')).toEqual(['skipped', 'skipped'])
    // test.fail() that fails as expected is a pass
    expect(outcome('expected failure, test.fail()')).toEqual(['passed', 'passed'])
  })

  it('decodes entities in names, and a </testcase> in the output does not end the test case', () => {
    const tricky = results.filter(r => r.name.includes('closing tag'))
    expect(tricky.map(r => r.name)).toEqual([
      '[chromium] a journey @smoke › prints a closing tag </testcase> & <failure>',
      '[firefox] a journey @smoke › prints a closing tag </testcase> & <failure>',
    ])
    expect(tricky.map(r => r.outcome)).toEqual(['passed', 'passed'])
  })

  it('reads each test\'s time', () => {
    expect(results.every(r => Number.isFinite(r.seconds) && r.seconds >= 0)).toBe(true)
  })
})

describe('parseJunit corner cases', () => {
  it('reads a single <testsuite>, self-closing elements and single quotes', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<!-- made by hand -->\n<testsuite name='x'><testcase name='a &#x41;&#66;' classname='f' time='0.5'/><testcase name="b"><skipped/></testcase></testsuite>`
    expect(parseJunit(xml)).toEqual([
      { name: 'a AB', file: 'f', outcome: 'passed', seconds: 0.5 },
      { name: 'b', file: '', outcome: 'skipped', seconds: 0 },
    ])
  })

  it('an empty run has no test cases', () => {
    expect(parseJunit('<testsuites id="" name="" tests="0" failures="0" skipped="0" errors="0" time="0"></testsuites>')).toEqual([])
  })

  it('refuses a file that is not JUnit XML, or is cut off', () => {
    expect(() => parseJunit('<html><body>report</body></html>')).toThrow('not a JUnit file')
    expect(() => parseJunit('{"suites": []}')).toThrow('not a JUnit file')
    expect(() => parseJunit('<testsuites><testsuite name="a"><testcase name="t">')).toThrow('never closed')
    expect(() => parseXmlElements('<a></b>')).toThrow('closes no open element')
  })

  it('a > inside an attribute value does not end the tag', () => {
    expect(parseJunit('<testsuites><testcase name="a > b" classname="c"></testcase></testsuites>')[0]!.name).toBe('a > b')
  })
})

describe('summarize and formatSummary', () => {
  it('on the sample: 4 flaky of the 14 that ran is over the 2% budget, and both failures are listed', () => {
    const summary = summarize(parseJunit(sample), 0)
    expect(summary).toMatchObject({ total: 16, passed: 6, flaky: 4, failed: 4, skipped: 2, quarantined: 0, overFlakyBudget: true, overQuarantineLimit: false })
    expect(summary.flakyShare).toBeCloseTo(4 / 14, 5)
    const text = formatSummary(summary)
    expect(text).toContain('16 tests: 6 passed, 4 flaky (passed on retry), 4 failed, 2 skipped.')
    expect(text).toContain('| Flaky share of the tests that ran | 28.6% (4) | under 2% ❌ over |')
    expect(text).toContain('| Tests in @quarantine | 0 | at most 5 ✅ |')
    expect(text).toContain('- [firefox] a journey @smoke › passes only on its retry (journey.e2e.ts)')
    expect(text).toContain('**Failed:**')
    expect(text).toContain('Over budget: stop adding journeys')
  })

  it('1 flaky test in 100 is under the budget; 2 in 100 is not (the budget is "fewer than 2%")', () => {
    const run = (flaky: number) => summarize([...Array.from({ length: 100 - flaky }, (_, i) => result(`t${i}`, 'passed')), ...Array.from({ length: flaky }, (_, i) => result(`f${i}`, 'flaky'))], 0)
    expect(FLAKY_BUDGET).toBe(0.02)
    expect(run(1).overFlakyBudget).toBe(false)
    expect(run(2).overFlakyBudget).toBe(true)
    expect(run(0).flakyShare).toBe(0)
  })

  it('skipped tests are not part of the share; a run of skipped tests only has share 0', () => {
    expect(summarize([result('a', 'flaky'), ...Array.from({ length: 99 }, (_, i) => result(`s${i}`, 'skipped'))], 0).flakyShare).toBe(1)
    expect(summarize([result('a', 'skipped')], 0)).toMatchObject({ flakyShare: 0, overFlakyBudget: false })
  })

  it('5 quarantined tests are allowed, 6 are over', () => {
    expect(QUARANTINE_LIMIT).toBe(5)
    expect(summarize([], 5).overQuarantineLimit).toBe(false)
    expect(summarize([], 6).overQuarantineLimit).toBe(true)
    expect(formatSummary(summarize([], 6))).toContain('| Tests in @quarantine | 6 | at most 5 ❌ over |')
  })

  it('a | or a line break in a test name cannot break the Markdown', () => {
    const text = formatSummary(summarize([{ name: 'a | b\nc', file: 'x|y.e2e.ts', outcome: 'flaky', seconds: 1 }], 0))
    expect(text).toContain('- a \\| b c (x\\|y.e2e.ts)')
  })
})

describe('the @quarantine count', () => {
  it('counts tags in titles and tag options, once per test or describe, never in comments', () => {
    const source = [
      "// test('old @quarantine', ...) is gone",
      '/* test.describe("@quarantine") */',
      "test('a flaky journey @quarantine #612', async () => {})",
      "test('b', { tag: ['@slow', '@quarantine'] }, async () => {})",
      'test.describe(`group @quarantine`, () => { test("x", () => {}); test("y", () => {}) })',
      "test('@quarantined is another word', () => {})",
      "test('see https://example.test//@quarantine', () => {})",
    ].join('\n')
    expect(quarantineTagsIn(source)).toBe(3)
  })

  it('reads every *.e2e.ts file under the folder', () => {
    const dir = join(temp, 'suite')
    mkdirSync(join(dir, 'specs'), { recursive: true })
    writeFileSync(join(dir, 'a.e2e.ts'), "test('a @quarantine', () => {})\n")
    writeFileSync(join(dir, 'specs', 'b.e2e.ts'), "test('b', { tag: '@quarantine' }, () => {})\n")
    writeFileSync(join(dir, 'helper.ts'), "const tag = '@quarantine'\n")
    expect(countQuarantined(dir)).toBe(2)
  })

  it('the suite has no test in @quarantine today', () => {
    expect(countQuarantined(join(import.meta.dir, '..', '..'))).toBe(0)
  })
})

describe('the command', () => {
  const run = (args: string[], env: Record<string, string> = {}) => {
    const r = spawnSync('bun', [SCRIPT, ...args], { encoding: 'utf-8', env: { ...process.env, GITHUB_STEP_SUMMARY: '', ...env } })
    return { code: r.status, out: r.stdout, err: r.stderr }
  }

  it('finds junit*.xml in folders, prints the summary, and appends it to the job summary with warnings', () => {
    const dir = join(temp, 'results')
    mkdirSync(join(dir, 'smoke'), { recursive: true })
    writeFileSync(join(dir, 'smoke', 'junit.xml'), sample)
    writeFileSync(join(dir, 'report.xml'), '<html></html>')
    expect(junitFiles([dir, join(temp, 'missing')])).toEqual([join(dir, 'smoke', 'junit.xml')])
    const summaryFile = join(temp, 'step-summary.md')
    const r = run([dir], { GITHUB_STEP_SUMMARY: summaryFile })
    expect(r.code).toBe(0)
    expect(r.out).toContain('16 tests: 6 passed, 4 flaky')
    expect(r.out).toContain('::warning title=Flaky tests::4 of the run')
    expect(readFileSync(summaryFile, 'utf-8')).toContain('### Web end-to-end: flaky summary')
  })

  it('says so when no JUnit file was written, and exits 0', () => {
    const r = run([join(temp, 'nothing-here')])
    expect(r.code).toBe(0)
    expect(r.out).toContain('No JUnit file was written')
  })

  it('exits 2 with no argument, or on a file that is not JUnit', () => {
    expect(run([]).code).toBe(2)
    const bad = join(temp, 'junit-bad.xml')
    writeFileSync(bad, '<html></html>')
    const r = run([bad])
    expect(r.code).toBe(2)
    expect(r.err).toContain('not a JUnit file')
  })
})
