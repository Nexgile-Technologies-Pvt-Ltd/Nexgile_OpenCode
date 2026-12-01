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
import { checkLines, checkResult, compare, readBudgets, SCENARIOS, type LoadResult, type Op } from '../result.ts'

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
