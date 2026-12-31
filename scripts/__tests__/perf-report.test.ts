import { afterEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  budgetWarnings,
  buildReport,
  compareNumbers,
  formatChange,
  parseArgs,
  parseReportFile,
  readReportFile,
  renderTable,
  ReportFileError,
  unitOf,
  type PerfNumber,
  type ReportArgs,
} from '../perf-report'

const FIXTURES = join(import.meta.dir, 'fixtures', 'perf-report')
const CURRENT = join(FIXTURES, 'current')
const BASELINE = join(FIXTURES, 'baseline')
const SCRIPT = join(import.meta.dir, '..', 'perf-report.ts')

const args = (overrides: Partial<ReportArgs>): ReportArgs => ({
  current: [join(CURRENT, 'bundle.json'), join(CURRENT, 'performance.json')],
  baselineDir: BASELINE,
  noBaselineReason: null,
  compare: true,
  title: 'Performance and size budgets',
  ...overrides,
})

const number = (id: string, value: number, budget: number | null = 100): PerfNumber => ({ id, name: id, value, budget, unit: unitOf(id), group: 'bundle' })

let tmp: string | null = null
afterEach(() => { if (tmp) rmSync(tmp, { recursive: true, force: true }); tmp = null })
function tempDir(): string {
  tmp = mkdtempSync(join(tmpdir(), 'perf-report-'))
  return tmp
}

/** The table row of the number called `name`. */
function rowOf(markdown: string, name: string): string {
  const row = markdown.split('\n').find(line => line.startsWith(`| ${name} |`))
  if (!row) throw new Error(`no row for ${name} in\n${markdown}`)
  return row
}

describe('parseReportFile', () => {
  it('reads a perf:bundle --json report, keyed by the budget names', () => {
    const file = readReportFile(join(CURRENT, 'bundle.json'))
    expect(file.name).toBe('bundle.json')
    expect(file.numbers.map(n => n.id)).toEqual(['rendererInitialJsKb', 'rendererInitialJsGzipKb', 'rendererInitialCssKb', 'mainProcessKb', 'preloadKb', 'lazyOnly:MonacoEnvironment'])
    expect(file.numbers[2]).toEqual({ id: 'rendererInitialCssKb', name: 'Renderer initial CSS (1 files)', value: 298, budget: 300, unit: 'KB', group: 'bundle' })
  })

  it('keys a report written before checks had ids by the name without its file count', () => {
    const file = readReportFile(join(FIXTURES, 'legacy-bundle.json'))
    expect(file.numbers.map(n => n.id)).toEqual(['Renderer initial JS', 'Main process (main.cjs)'])
  })

  it('reads performance.json with readable names, units and the budgets that applied', () => {
    const file = readReportFile(join(CURRENT, 'performance.json'))
    expect(file.platform).toBe('linux')
    expect(file.numbers).toHaveLength(7)
    expect(file.numbers[0]).toEqual({ id: 'coldStartToOnboardingMs', name: 'Cold start to onboarding', value: 2410, budget: 10000, unit: 'ms', group: 'runtime' })
    expect(file.numbers.find(n => n.id === 'totalMemoryMb')).toMatchObject({ unit: 'MB', budget: 1400 })
  })

  it('reads code-index.json as numbers of the service, with their budgets', () => {
    const file = parseReportFile(JSON.stringify({ platform: 'linux', metrics: { codeIndexSearch200P95Ms: 121 }, budgets: { codeIndexSearch200P95Ms: 1500 } }), '/tmp/code-index.json')
    expect(file.numbers).toEqual([{ id: 'codeIndexSearch200P95Ms', name: 'Words over 200 repositories (p95)', value: 121, budget: 1500, unit: 'ms', group: 'service' }])
  })

  it('reads packaged-start.json as the installed-app group, with no budget', () => {
    const file = readReportFile(join(FIXTURES, 'packaged-start.json'))
    expect(file.numbers).toEqual([{ id: 'packagedColdStartMs', name: 'Installed app cold start to first window', value: 3120, budget: null, unit: 'ms', group: 'packaged' }])
  })

  it('names the file when it is not valid JSON', () => {
    const path = join(FIXTURES, 'broken', 'bundle.json')
    expect(() => readReportFile(path)).toThrow(ReportFileError)
    expect(() => readReportFile(path)).toThrow(`${path}: not valid JSON`)
  })

  it('names the file when it is missing', () => {
    expect(() => readReportFile('/no/such/bundle.json')).toThrow('/no/such/bundle.json: not found')
  })

  it('rejects JSON that is not a report, a check without numbers and a metric that is not a number', () => {
    expect(() => parseReportFile('{"hello": 1}', 'x.json')).toThrow('x.json: neither a bundle report')
    expect(() => parseReportFile('[]', 'x.json')).toThrow('x.json: no bundle checks')
    expect(() => parseReportFile('[{"name": "a", "actual": "1", "budget": 2}]', 'x.json')).toThrow('x.json: check 0 needs name, actual and budget')
    expect(() => parseReportFile('[{"name": "a", "actual": -1, "budget": 2}]', 'x.json')).toThrow('x.json: check 0 needs name, actual and budget (numbers, not negative)')
    expect(() => parseReportFile('{"metrics": {"firstReplyMs": -3}}', 'x.json')).toThrow('x.json: metrics.firstReplyMs is not a number of 0 or more')
    expect(() => parseReportFile('{"metrics": {"firstReplyMs": null}}', 'x.json')).toThrow('x.json: metrics.firstReplyMs is not a number of 0 or more')
    expect(() => parseReportFile('{"metrics": {}}', 'x.json')).toThrow('x.json: no metrics')
  })

  it('gives a metric without a budget a null budget', () => {
    const file = parseReportFile('{"metrics": {"newThingMs": 5}, "budgets": {"newThingMs": "fast"}}', 'performance.json')
    expect(file.numbers[0]).toMatchObject({ id: 'newThingMs', name: 'newThingMs', budget: null, unit: 'ms' })
  })
})

describe('compareNumbers', () => {
  it('gives the change from main for numbers both runs have', () => {
    const [row] = compareNumbers([number('aKb', 120)], [number('aKb', 100)])
    expect(row).toMatchObject({ value: 120, budget: 100, percent: 120, overBudget: true, change: { kind: 'delta', delta: 20, base: 100 } })
  })

  it('shows a number only this run has as added, and one only main has as removed, without a crash', () => {
    const rows = compareNumbers([number('kept', 1), number('new', 2)], [number('kept', 1), number('gone', 3)])
    expect(rows.map(r => [r.id, r.change.kind])).toEqual([['kept', 'delta'], ['new', 'added'], ['gone', 'removed']])
    expect(rows[2]).toMatchObject({ value: null, percent: null, overBudget: false, change: { kind: 'removed', base: 3 } })
  })

  it('marks every number "no baseline" without one, and "not compared" when comparing is off', () => {
    expect(compareNumbers([number('a', 1)], null)[0]!.change).toEqual({ kind: 'no-baseline' })
    expect(compareNumbers([number('a', 1)], 'none')[0]!.change).toEqual({ kind: 'not-compared' })
  })

  it('has no percentage without a positive budget', () => {
    expect(compareNumbers([number('a', 1, null)], null)[0]!.percent).toBeNull()
    expect(compareNumbers([number('a', 0, 0)], null)[0]).toMatchObject({ percent: null, overBudget: false })
    expect(compareNumbers([number('a', 1, 0)], null)[0]).toMatchObject({ percent: null, overBudget: true })
  })
})

describe('formatChange', () => {
  it('writes increases, decreases and no change with the unit and the share of main', () => {
    expect(formatChange({ kind: 'delta', delta: 50, base: 248 }, 'KB')).toBe('+50 KB (+20.2%)')
    expect(formatChange({ kind: 'delta', delta: -90, base: 2500 }, 'ms')).toBe('−90 ms (−3.6%)')
    expect(formatChange({ kind: 'delta', delta: 0, base: 5 }, 'ms')).toBe('0')
    expect(formatChange({ kind: 'delta', delta: 2, base: 0 }, 'files')).toBe('+2 files')
    expect(formatChange({ kind: 'delta', delta: 1200, base: 49000 }, 'KB')).toBe('+1,200 KB (+2.4%)')
  })

  it('writes the other cases in words', () => {
    expect(formatChange({ kind: 'no-baseline' }, 'KB')).toBe('no baseline from main')
    expect(formatChange({ kind: 'not-compared' }, 'KB')).toBe('not compared')
    expect(formatChange({ kind: 'added' }, 'KB')).toBe('added (not in main)')
    expect(formatChange({ kind: 'removed', base: 120 }, 'KB')).toBe('removed (main: 120 KB)')
  })
})

describe('budgetWarnings', () => {
  it('warns above 90% and over the budget, not at exactly 90%', () => {
    const rows = compareNumbers([number('atNinety', 90), number('above', 91), number('over', 101), number('fine', 50), number('none', 5, null)], null)
    const warnings = budgetWarnings(rows)
    expect(warnings).toHaveLength(2)
    expect(warnings[0]).toStartWith('::warning title=Budget above 90%::above uses 91% of its budget')
    expect(warnings[0]).toContain('docs/quality.md "Changing a budget"')
    expect(warnings[1]).toStartWith('::warning title=Over budget::over is 101, over its budget of 100')
  })
})

describe('buildReport', () => {
  it('compares with main: the table has value, budget, % used and change for every number', () => {
    const result = buildReport(args({}))
    expect(result.exitCode).toBe(0)
    expect(result.markdown).toContain('### Performance and size budgets (linux)')
    expect(result.markdown).toContain('| Number | Value | Budget | Used | Change from main |')
    expect(rowOf(result.markdown, 'Renderer initial JS (23 files)')).toBe('| Renderer initial JS (23 files) | 6,996 KB | 9,800 KB | 71% | +6 KB (+0.1%) |')
    expect(rowOf(result.markdown, 'Cold start to onboarding')).toBe('| Cold start to onboarding | 2,410 ms | 10,000 ms | 24% | −90 ms (−3.6%) |')
    expect(rowOf(result.markdown, 'Monaco editor stays out of startup code')).toBe('| Monaco editor stays out of startup code | 0 files | 0 files | ok | 0 |')
    expect(result.markdown).toContain('| **Bundle (perf:bundle)** |')
    expect(result.markdown).toContain('| **Runtime (performance.e2e.ts)** |')
  })

  it('shows a 50 KB larger renderer CSS as a change and a warning', () => {
    const result = buildReport(args({}))
    expect(rowOf(result.markdown, 'Renderer initial CSS (1 files)')).toBe('| Renderer initial CSS (1 files) | 298 KB | 300 KB | ⚠ 99% | +50 KB (+20.2%) |')
    expect(result.stdout).toContain('::warning title=Budget above 90%::Renderer initial CSS (1 files) uses 99% of its budget (298 KB of 300 KB; rendererInitialCssKb). Reduce it or raise the budget with a reason (docs/quality.md "Changing a budget").')
  })

  it('warns for the main process at 95% and fails nothing for the preload over its budget', () => {
    const result = buildReport(args({}))
    expect(result.exitCode).toBe(0)
    expect(result.stdout.some(l => l.startsWith('::warning title=Budget above 90%::Main process (main.cjs) uses 95%'))).toBe(true)
    expect(result.stdout.some(l => l.startsWith('::warning title=Over budget::Preload (bootstrap-preload.cjs) is 715 KB'))).toBe(true)
    expect(rowOf(result.markdown, 'Preload (bootstrap-preload.cjs)')).toBe('| Preload (bootstrap-preload.cjs) | 715 KB | 700 KB | **102%, over** | added (not in main) |')
  })

  it('lists a number only main has as removed', () => {
    const result = buildReport(args({}))
    expect(rowOf(result.markdown, 'Legacy worker')).toBe('| Legacy worker | – | 200 KB | – | removed (main: 120 KB) |')
  })

  it('without a baseline still prints value, budget and % used, says "no baseline from main" and exits 0', () => {
    const result = buildReport(args({ baselineDir: null }))
    expect(result.exitCode).toBe(0)
    expect(rowOf(result.markdown, 'Renderer initial CSS (1 files)')).toBe('| Renderer initial CSS (1 files) | 298 KB | 300 KB | ⚠ 99% | no baseline from main |')
    expect(result.stdout).toContain('::notice title=No baseline from main::no main run to compare with was given')
    expect(result.markdown).toContain('> No baseline from main: no main run to compare with was given')
  })

  it('passes on the reason the workflow gives (no main run yet, expired artifact, failed download)', () => {
    const result = buildReport(args({ noBaselineReason: 'every perf-ubuntu-latest artifact has expired (they are kept 14 days)' }))
    expect(result.exitCode).toBe(0)
    expect(result.stdout.filter(l => l.startsWith('::notice'))).toEqual(['::notice title=No baseline from main::every perf-ubuntu-latest artifact has expired (they are kept 14 days)'])
  })

  it('says why when the baseline folder or a file in it is missing', () => {
    const missingDir = buildReport(args({ baselineDir: '/no/such/baseline' }))
    expect(missingDir.exitCode).toBe(0)
    expect(missingDir.stdout[missingDir.stdout.length - 2]).toContain('the baseline folder /no/such/baseline does not exist')

    const dir = tempDir()
    writeFileSync(join(dir, 'performance.json'), readFileSync(join(BASELINE, 'performance.json')))
    const onlyRuntime = buildReport(args({ baselineDir: dir }))
    expect(onlyRuntime.exitCode).toBe(0)
    expect(onlyRuntime.stdout).toContain("::notice title=No baseline from main::main's artifact has no bundle.json")
    expect(rowOf(onlyRuntime.markdown, 'Main process (main.cjs)')).toContain('no baseline from main')
    expect(rowOf(onlyRuntime.markdown, 'Send to first reply')).toContain('−30 ms (−3.2%)')
  })

  it('treats an unparsable baseline as no baseline, not as a failure', () => {
    const dir = tempDir()
    writeFileSync(join(dir, 'bundle.json'), '{ cut off')
    writeFileSync(join(dir, 'performance.json'), readFileSync(join(BASELINE, 'performance.json')))
    const result = buildReport(args({ baselineDir: dir }))
    expect(result.exitCode).toBe(0)
    expect(result.stdout.find(l => l.startsWith('::notice'))).toContain(`main's bundle.json could not be read (${join(dir, 'bundle.json')}: not valid JSON`)
  })

  it("does not compare with a baseline from another OS (numbers compare within one CI job only)", () => {
    const dir = tempDir()
    const mac = JSON.parse(readFileSync(join(BASELINE, 'performance.json'), 'utf-8'))
    writeFileSync(join(dir, 'performance.json'), JSON.stringify({ ...mac, platform: 'darwin' }))
    const result = buildReport(args({ current: [join(CURRENT, 'performance.json')], baselineDir: dir }))
    expect(result.exitCode).toBe(0)
    expect(result.stdout).toContain("::notice title=No baseline from main::main's performance.json is from darwin, this run's from linux")
    expect(rowOf(result.markdown, 'Send to first reply')).toContain('no baseline from main')
  })

  it('reads files from folders with spaces and non-ASCII names', () => {
    const dir = join(tempDir(), 'Nexgile Code – perf ü')
    const baseline = join(dir, 'main run')
    for (const d of [dir, baseline]) mkdirSync(d, { recursive: true })
    writeFileSync(join(dir, 'bundle.json'), readFileSync(join(CURRENT, 'bundle.json')))
    writeFileSync(join(baseline, 'bundle.json'), readFileSync(join(BASELINE, 'bundle.json')))
    const result = buildReport(args({ current: [join(dir, 'bundle.json')], baselineDir: baseline }))
    expect(result.exitCode).toBe(0)
    expect(rowOf(result.markdown, 'Renderer initial CSS (1 files)')).toContain('+50 KB (+20.2%)')
  })

  it('fails with the path when a file of this run cannot be parsed, and still shows the other file', () => {
    const broken = join(FIXTURES, 'broken', 'bundle.json')
    const result = buildReport(args({ current: [broken, join(CURRENT, 'performance.json')] }))
    expect(result.exitCode).toBe(1)
    expect(result.stdout[0]).toStartWith(`::error title=Performance report::${broken}: not valid JSON`)
    expect(result.stdout[0]).toEndWith('(a file of this run)')
    expect(rowOf(result.markdown, 'Send to first reply')).toBe('| Send to first reply | 920 ms | 6,000 ms | 15% | −30 ms (−3.2%) |')
    expect(result.markdown).toContain(`> **Not measured in this run:** ${broken}: not valid JSON`)
    expect(result.markdown).not.toContain('Bundle (perf:bundle)')
  })

  it('fails with the path when a file of this run is missing (a shard that ran out of time)', () => {
    const result = buildReport(args({ current: [join(CURRENT, 'bundle.json'), '/no/such/performance.json'] }))
    expect(result.exitCode).toBe(1)
    expect(result.stdout[0]).toBe('::error title=Performance report::/no/such/performance.json: not found (a file of this run)')
    expect(rowOf(result.markdown, 'Renderer initial CSS (1 files)')).toContain('+50 KB (+20.2%)')
    expect(result.markdown).toContain('> **Not measured in this run:** /no/such/performance.json: not found')
  })

  it('fails with an empty summary when no file of this run can be read', () => {
    const result = buildReport(args({ current: ['/no/such/bundle.json', '/no/such/performance.json'] }))
    expect(result.exitCode).toBe(1)
    expect(result.markdown).toBe('')
    expect(result.stdout).toEqual([
      '::error title=Performance report::/no/such/bundle.json: not found (a file of this run)',
      '::error title=Performance report::/no/such/performance.json: not found (a file of this run)',
    ])
  })

  it('shows the installed app start without a budget and without comparing', () => {
    const result = buildReport(args({ current: [join(FIXTURES, 'packaged-start.json')], compare: false, title: 'Installed app start' }))
    expect(result.exitCode).toBe(0)
    expect(result.markdown).toContain('| **Installed app (installed-package.e2e.ts)** |')
    expect(rowOf(result.markdown, 'Installed app cold start to first window')).toBe('| Installed app cold start to first window | 3,120 ms | no budget | – | not compared |')
    expect(result.stdout.filter(l => l.startsWith('::'))).toEqual([])
  })
})

describe('renderTable', () => {
  it('escapes a | in a name so the row keeps its columns', () => {
    const markdown = renderTable('T', compareNumbers([{ ...number('aKb', 1), name: 'Chunk a|b' }], null))
    expect(markdown).toContain('| Chunk a\\|b | 1 KB | 100 KB | 1% | no baseline from main |')
  })

  it('leaves out empty groups', () => {
    const markdown = renderTable('T', compareNumbers([number('aKb', 1)], null))
    expect(markdown).toContain('| **Bundle (perf:bundle)** |')
    expect(markdown).not.toContain('Runtime (performance.e2e.ts)')
  })
})

describe('parseArgs', () => {
  it('takes repeated --current, = and space forms, and --compare none', () => {
    expect(parseArgs(['--current', 'a.json', '--current=b.json', '--baseline-dir', 'base', '--compare=none', '--title', 'X'])).toEqual({ current: ['a.json', 'b.json'], baselineDir: 'base', noBaselineReason: null, compare: false, title: 'X' })
  })

  it('treats an empty --no-baseline-reason or --baseline-dir as not given', () => {
    expect(parseArgs(['--current', 'a.json', '--no-baseline-reason', '', '--baseline-dir='])).toMatchObject({ baselineDir: null, noBaselineReason: null })
  })

  it('rejects unknown flags, a missing value and no --current', () => {
    expect(() => parseArgs(['--current', 'a.json', '--verbose'])).toThrow('unknown argument --verbose')
    expect(() => parseArgs(['--current'])).toThrow('--current needs a value')
    expect(() => parseArgs([])).toThrow('give at least one --current <file>')
    expect(() => parseArgs(['--current', 'a', '--compare', 'yesterday'])).toThrow('--compare is main or none')
  })
})

describe('the command', () => {
  const run = (argv: string[], env: Record<string, string> = {}) => {
    const proc = Bun.spawnSync([process.execPath, SCRIPT, ...argv], { env: { ...process.env, GITHUB_STEP_SUMMARY: '', ...env } })
    return { code: proc.exitCode, stdout: proc.stdout.toString(), stderr: proc.stderr.toString() }
  }

  it('exits 0 with the notice and writes the step summary when there is no baseline', () => {
    const summary = join(tempDir(), 'summary.md')
    const result = run(['--current', join(CURRENT, 'bundle.json'), '--no-baseline-reason', 'no main run has uploaded perf-ubuntu-latest yet'], { GITHUB_STEP_SUMMARY: summary })
    expect(result.code).toBe(0)
    expect(result.stdout).toContain('::notice title=No baseline from main::no main run has uploaded perf-ubuntu-latest yet')
    expect(readFileSync(summary, 'utf-8')).toContain('| Renderer initial CSS (1 files) | 298 KB | 300 KB | ⚠ 99% | no baseline from main |')
  })

  it('exits 1 naming the file of this run that cannot be parsed', () => {
    const broken = join(FIXTURES, 'broken', 'bundle.json')
    const result = run(['--current', broken])
    expect(result.code).toBe(1)
    expect(result.stdout).toContain(`::error title=Performance report::${broken}: not valid JSON`)
  })

  it('exits 2 on a wrong command line', () => {
    const result = run(['--nope'])
    expect(result.code).toBe(2)
    expect(result.stderr).toContain('perf-report: unknown argument --nope')
  })
})
