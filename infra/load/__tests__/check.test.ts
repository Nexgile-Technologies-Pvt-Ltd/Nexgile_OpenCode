/**
 * OPS-08 "How to evaluate": `check.ts`. Threshold comparisons at their boundaries, missing metrics failing, the refusal
 * of a result without its release SHA or the link to the run that produced it, the server metrics a local run cannot
 * collect, and the acceptance criterion "a deliberately slowed handler makes load:check fail L1 with the measured p95".
 */
import { afterAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runCheck } from '../check.ts'
import { checkLines, checkResult, compare, median, readBudgets, regressionLines, regressions, SCENARIOS, type LoadResult, type Op } from '../result.ts'

const budgets = readBudgets()
const dirs: string[] = []
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
})

/** An L1 result that passes every driver threshold. */
function l1(over: Partial<LoadResult> = {}, metrics: Record<string, number | null> = {}): LoadResult {
  return {
    scenario: 'L1',
    env: 'local',
    scale: 0.05,
    durationSeconds: 60,
    release: { sha: 'a'.repeat(40) },
    run: { link: 'file:///tmp/load/2026-12-01T00-00-00Z-L1.log', startedAt: '2026-12-01T00:00:00Z', finishedAt: '2026-12-01T00:01:00Z' },
    environment: { web: 'http://localhost:5180' },
    limits: {},
    load: { ratePerSecond: 10 },
    metrics: { 'api.latency.p95_ms': 42, 'api.latency.p99_ms': 120, 'api.errors.ratio': 0, 'api.rate_limited.ratio': 0.002, ...metrics },
    ...over,
  }
}

function writeResult(result: unknown): string {
  const dir = mkdtempSync(join(tmpdir(), 'load-check-'))
  dirs.push(dir)
  const file = join(dir, 'result.json')
  writeFileSync(file, typeof result === 'string' ? result : JSON.stringify(result))
  return file
}

const run = (argv: string[]) => {
  const lines: string[] = []
  const code = runCheck(argv, (l) => lines.push(l))
  return { code, text: lines.join('\n') }
}

describe('the comparisons', () => {
  it.each<[Op, number, boolean, boolean]>([
    ['<=', 300, true, false],
    ['<', 300, false, false],
    ['>=', 300, true, true],
    ['>', 300, false, true],
    ['==', 300, true, false],
  ])('%s at the boundary and one step over', (op, value, atBoundary, over) => {
    expect(compare(value, op, value)).toBe(atBoundary)
    expect(compare(value + 0.001, op, value)).toBe(over)
  })
})

describe('a result file', () => {
  it('passes when every driver threshold holds; the server CPU a local run cannot collect is "not checked locally"', () => {
    const outcome = checkResult(l1(), budgets)
    expect(outcome.refused).toBeNull()
    expect(outcome.passed).toBe(true)
    expect(outcome.outcomes.find((o) => o.threshold.id === 'api-cpu')?.verdict).toBe('not checked locally')
  })

  it('fails a staging result that lacks the server metric (a missing metric fails)', () => {
    const outcome = checkResult(l1({ env: 'staging' }), budgets)
    expect(outcome.passed).toBe(false)
    expect(outcome.outcomes.find((o) => o.threshold.id === 'api-cpu')?.verdict).toBe('not measured')
  })

  it('fails a missing, null, NaN or text metric as not measured, whatever the file says', () => {
    for (const bad of [null, Number.NaN, Number.POSITIVE_INFINITY, 'fast' as unknown as number]) {
      const result = { ...l1({}, { 'api.latency.p99_ms': bad }), passed: true } as LoadResult
      const outcome = checkResult(result, budgets)
      expect(outcome.passed).toBe(false)
      expect(outcome.outcomes.find((o) => o.threshold.id === 'api-p99')?.verdict).toBe('not measured')
    }
    const without = l1()
    delete without.metrics['api.errors.ratio']
    expect(checkResult(without, budgets).passed).toBe(false)
  })

  it('a deliberately slowed handler fails L1, and the line names the measured p95', () => {
    const result = l1({}, { 'api.latency.p95_ms': 412.6, 'api.latency.p99_ms': 640 })
    const outcome = checkResult(result, budgets)
    expect(outcome.passed).toBe(false)
    const lines = checkLines(result, outcome)
    expect(lines.find((l) => l.includes('api-p95'))).toBe('fail                L1 api-p95: API latency p95: measured 413 ms, budget <= 300 ms')
    expect(lines.at(-1)).toBe('L1 failed: 1 of 5 thresholds (local, scale 0.05)')
  })

  it('is refused without the release SHA or the link to its run, and for an unknown scenario or env', () => {
    const cases: Array<[Partial<LoadResult>, string]> = [
      [{ release: { sha: '' } }, 'no release manifest SHA'],
      [{ release: undefined as unknown as LoadResult['release'] }, 'no release manifest SHA'],
      [{ release: { sha: 'main' } }, 'no release manifest SHA'],
      [{ run: { link: '', startedAt: '', finishedAt: '' } }, 'no link to the run'],
      [{ run: { link: 'see the log on my laptop', startedAt: '', finishedAt: '' } }, 'no link to the run'],
      [{ run: { link: 'http://ci.example/run/1', startedAt: '', finishedAt: '' } }, 'no link to the run'],
      [{ scenario: 'L0' as LoadResult['scenario'] }, 'unknown scenario "L0"'],
      [{ env: 'production' as LoadResult['env'] }, 'unknown env "production"'],
    ]
    for (const [over, reason] of cases) {
      const outcome = checkResult(l1(over), budgets)
      expect(outcome.refused).toContain(reason)
      expect(outcome.passed).toBe(false)
    }
    expect(checkResult(l1({ run: { link: 'https://github.com/o/r/actions/runs/1', startedAt: '', finishedAt: '' } }), budgets).refused).toBeNull()
  })
})

describe('budgets.json', () => {
  it('has every scenario, and each threshold names its metric, comparison, value, unit and source, ids unique per scenario', () => {
    expect(Object.keys(budgets.scenarios).sort()).toEqual([...SCENARIOS].sort())
    for (const [id, scenario] of Object.entries(budgets.scenarios)) {
      expect([id, scenario.thresholds.length > 0]).toEqual([id, true])
      expect(new Set(scenario.thresholds.map((t) => t.id)).size).toBe(scenario.thresholds.length)
      for (const t of scenario.thresholds) {
        expect(['<=', '<', '>=', '>', '==']).toContain(t.op)
        expect(['driver', 'server']).toContain(t.source)
        expect([typeof t.metric, typeof t.value, typeof t.unit, typeof t.describe]).toEqual(['string', 'number', 'string', 'string'])
      }
    }
  })

  it("holds OPS-04's beta targets: API p95 300 ms and p99 1 s, gateway 50 ms, task start 5 s (GA 3 s), wake 20 and 45 s", () => {
    const value = (s: keyof typeof budgets.scenarios, id: string) => budgets.scenarios[s].thresholds.find((t) => t.id === id)?.value
    expect([value('L1', 'api-p95'), value('L1', 'api-p99'), value('L2', 'gateway-rtt-p95'), value('L3', 'task-start-p95'), value('GA', 'task-start-p95'), value('L4', 'wake-p50'), value('L4', 'wake-p95')]).toEqual([300, 1000, 50, 5000, 3000, 20000, 45000])
  })
})

describe('the command', () => {
  it('exits 0 for a passing file, 1 for a miss, 2 for a refused or unreadable file, 64 for usage', () => {
    expect(run([writeResult(l1())]).code).toBe(0)
    const slow = run([writeResult(l1({}, { 'api.latency.p95_ms': 350 }))])
    expect(slow.code).toBe(1)
    expect(slow.text).toContain('measured 350 ms, budget <= 300 ms')
    expect(run([writeResult(l1({ release: { sha: '' } }))]).code).toBe(2)
    expect(run([writeResult('{not json')]).code).toBe(2)
    // One refused file among passing ones still exits 2, one failing among passing 1
    expect(run([writeResult(l1()), writeResult(l1({ release: { sha: '' } }))]).code).toBe(2)
    expect(run([writeResult(l1()), writeResult(l1({}, { 'api.errors.ratio': 0.5 }))]).code).toBe(1)
    expect(run([]).code).toBe(64)
    expect(run(['--nope']).code).toBe(64)
  })
})

describe('the regression against earlier runs (step 7)', () => {
  /** An earlier L1 run that started `day` days before 1 December with p95 `p95`. */
  const earlier = (day: number, p95: number, over: Partial<LoadResult> = {}) =>
    l1({ run: { link: `file:///tmp/load/${day}.log`, startedAt: new Date(Date.parse('2026-12-01T00:00:00Z') - day * 86_400_000).toISOString(), finishedAt: '' }, ...over }, { 'api.latency.p95_ms': p95 })

  it('median of the last four runs', () => {
    expect(median([3, 1, 2])).toBe(2)
    expect(median([4, 1, 3, 2])).toBe(2.5)
  })

  it('more than 20% worse than the median of the last four is a regression; older runs, other scenarios and refused files are left out', () => {
    const before = [earlier(1, 40), earlier(2, 42), earlier(3, 44), earlier(4, 46), earlier(5, 1000), earlier(1, 9, { env: 'staging' }), earlier(1, 9, { release: { sha: '' } })]
    // median of 40, 42, 44, 46 is 43; limit 51.6
    const ok = regressions(l1({}, { 'api.latency.p95_ms': 51.6 }), before, budgets)
    expect(ok).toEqual([{ metric: 'api.latency.p95_ms', measured: 51.6, median: 43, runs: 4, limit: 43 * 1.2, regressed: false }])
    const slow = regressions(l1({}, { 'api.latency.p95_ms': 51.7 }), before, budgets)
    expect(slow[0]?.regressed).toBe(true)
    expect(regressionLines(l1({}, { 'api.latency.p95_ms': 51.7 }), slow)).toEqual([
      'regression          L1 api.latency.p95_ms: measured 51.7 ms, median of 4 earlier runs 43.0 ms, limit 51.6 ms (20% worse)',
      'L1 regressed: 1 of 1 p95s more than 20% worse than the median of the earlier runs',
    ])
  })

  it('a later run is never a baseline, a few milliseconds are noise, and with nothing earlier there is no comparison', () => {
    expect(regressions(l1(), [l1({ run: { link: 'file:///x.log', startedAt: '2026-12-02T00:00:00Z', finishedAt: '' } }, { 'api.latency.p95_ms': 1 })], budgets)).toEqual([])
    // 2 ms to 4 ms is twice as slow but within the 5 ms floor
    expect(regressions(l1({}, { 'api.latency.p95_ms': 4 }), [earlier(1, 2)], budgets)[0]?.regressed).toBe(false)
    expect(regressions(l1({}, { 'api.latency.p95_ms': 7.1 }), [earlier(1, 2)], budgets)[0]?.regressed).toBe(true)
    expect(regressionLines(l1(), [])).toEqual(['no earlier L1 run in local to compare with'])
  })

  it('a rate is worse when it falls: more than 20 percent fewer cases in an hour than the median', () => {
    const a1 = (startedAt: string, perHour: number, p95 = 30) => l1({ scenario: 'A1', run: { link: 'file:///x.log', startedAt, finishedAt: startedAt } }, { 'agents.cases_per_hour': perHour, 'agents.gateway.p95_ms': p95 })
    const before = [80_000, 90_000, 85_000, 75_000].map((perHour, at) => a1(`2026-11-0${at + 1}T00:00:00Z`, perHour))
    const rate = (perHour: number) => regressions(a1('2026-12-01T00:00:00Z', perHour), before, budgets).find(({ metric }) => metric === 'agents.cases_per_hour')!
    expect(rate(66_000)).toMatchObject({ median: 82_500, limit: 66_000, regressed: false })
    expect(rate(65_999).regressed).toBe(true)
    // faster is never a regression
    expect(rate(900_000).regressed).toBe(false)
    const slow = a1('2026-12-01T00:00:00Z', 33_000)
    expect(regressionLines(slow, regressions(slow, before, budgets))).toEqual([
      'no regression       A1 agents.gateway.p95_ms: measured 30.0 ms, median of 4 earlier runs 30.0 ms, limit 36.0 ms',
      'regression          A1 agents.cases_per_hour: measured 33000 an hour, median of 4 earlier runs 82500 an hour, limit 66000 an hour (60% worse)',
      'A1 regressed: 1 of 2 numbers more than 20% worse than the median of the earlier runs',
    ])
  })

  it('a deliberately slowed handler (100 ms) fails load:check --baseline with the measured p95 printed, though under the 300 ms budget', () => {
    const dir = mkdtempSync(join(tmpdir(), 'load-baseline-'))
    dirs.push(dir)
    for (const [i, p95] of [9.6, 8.7, 10.2, 9.1].entries()) writeFileSync(join(dir, `${i}.json`), JSON.stringify(earlier(i + 1, p95)))
    writeFileSync(join(dir, 'notes.json'), '{not a result')
    const slowed = writeResult(l1({}, { 'api.latency.p95_ms': 108.4, 'api.latency.p99_ms': 112 }))
    const r = run([slowed, '--baseline', dir])
    expect(r.code).toBe(1)
    expect(r.text).toContain('pass                L1 api-p95: API latency p95: measured 108 ms, budget <= 300 ms')
    expect(r.text).toContain('regression          L1 api.latency.p95_ms: measured 108.4 ms, median of 4 earlier runs 9.35 ms, limit 14.3 ms (1059% worse)')
    expect(r.text).toContain('L1 regressed: 1 of 1 p95s more than 20% worse than the median of the earlier runs')
    // The same release's own speed passes
    expect(run([writeResult(l1({}, { 'api.latency.p95_ms': 9.9 })), '--baseline', dir]).code).toBe(0)
    expect(run([slowed, '--baseline']).code).toBe(64)
  })
})
