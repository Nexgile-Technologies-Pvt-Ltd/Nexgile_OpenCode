/**
 * The result file of one load run (OPS-08 step 4) and the budgets it is checked against (`budgets.json`).
 *
 * A result holds the scenario, the release it ran against (`release.sha`: the release manifest's commit in staging, the
 * checked-out commit locally), the run that produced it (`run.link`: the workflow run, or the operator's `run.ts` log as
 * a `file://` URL), the environment and the limits in force, the planned load and every measured metric. Nothing in it
 * is typed by hand: `check.ts` refuses a file without the SHA or the link, and recomputes every threshold from the
 * metrics instead of trusting a recorded verdict.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export const SCENARIOS = ['L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'L7', 'L8', 'L9', 'GA', 'A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'S1', 'C1', 'M1'] as const
export type ScenarioId = (typeof SCENARIOS)[number]

export type Op = '<=' | '<' | '>=' | '>' | '=='
export type Source = 'driver' | 'server'

export interface Threshold {
  id: string
  metric: string
  op: Op
  value: number
  unit: string
  source: Source
  describe: string
}

export interface ScenarioBudget {
  title: string
  thresholds: Threshold[]
  /** Metrics recorded without a threshold (sizes, counts). */
  record?: string[]
}

export interface Budgets {
  version: number
  scenarios: Record<ScenarioId, ScenarioBudget>
}

export interface LoadResult {
  scenario: ScenarioId
  env: 'local' | 'staging'
  /** Share of the beta load (1 = beta scale, 5 = GA scale). */
  scale: number
  durationSeconds: number
  /** `localChanges`: tracked files that differed from `sha` when a local run started. */
  release: { sha: string; manifest?: string; localChanges?: string[] }
  run: { link: string; startedAt: string; finishedAt: string }
  /** Target and sizes (`web`, instances, hosts) as found at the start. */
  environment: Record<string, unknown>
  /** The limits in force (gateway, per organisation, cap), so a number is read with what bounded it. */
  limits: Record<string, number | string | null>
  /** The planned load at this scale (rates, counts). */
  load: Record<string, number>
  /** Measured values; null when not measured. */
  metrics: Record<string, number | null>
  /** Server-side metrics this run did not collect (a local run has no OPS-04 store), with why. */
  notCollected?: Record<string, string>
  /** What the driver saw go wrong, for the reader (first few of each kind). */
  notes?: string[]
}

export const LOAD_DIR = import.meta.dir
export const BUDGETS_FILE = join(LOAD_DIR, 'budgets.json')

export function readBudgets(file = BUDGETS_FILE): Budgets {
  return JSON.parse(readFileSync(file, 'utf8')) as Budgets
}

export function compare(measured: number, op: Op, value: number): boolean {
  switch (op) {
    case '<=': return measured <= value
    case '<': return measured < value
    case '>=': return measured >= value
    case '>': return measured > value
    case '==': return measured === value
  }
}

export type Verdict = 'pass' | 'fail' | 'not measured' | 'not checked locally'

export interface ThresholdOutcome {
  threshold: Threshold
  measured: number | null
  verdict: Verdict
}

export interface CheckOutcome {
  /** Why the file was refused before any threshold (no SHA, no link, unknown scenario), else null. */
  refused: string | null
  outcomes: ThresholdOutcome[]
  passed: boolean
}

const SHA = /^[0-9a-f]{7,64}$/

/** Why `result` cannot be checked at all, or null. */
export function refusal(result: Partial<LoadResult>, budgets: Budgets): string | null {
  if (!result || typeof result !== 'object') return 'not a result file'
  if (!result.scenario || !(SCENARIOS as readonly string[]).includes(result.scenario) || !budgets.scenarios[result.scenario]) return `unknown scenario ${JSON.stringify(result.scenario ?? null)}`
  const sha = result.release?.sha
  if (typeof sha !== 'string' || !SHA.test(sha)) return 'no release manifest SHA (release.sha): a result must name the release it ran against'
  const link = result.run?.link
  if (typeof link !== 'string' || !/^(https:\/\/\S+|file:\/\/\/\S+)$/.test(link)) return 'no link to the run that produced it (run.link: the workflow run, or file:// of the run.ts log)'
  if (result.env !== 'local' && result.env !== 'staging') return `unknown env ${JSON.stringify(result.env ?? null)}`
  if (!result.metrics || typeof result.metrics !== 'object') return 'no metrics'
  return null
}

/** Every threshold of the result's scenario, recomputed from its metrics. */
export function checkResult(result: LoadResult, budgets: Budgets): CheckOutcome {
  const refused = refusal(result, budgets)
  if (refused) return { refused, outcomes: [], passed: false }
  const outcomes = budgets.scenarios[result.scenario].thresholds.map((threshold): ThresholdOutcome => {
    const raw = result.metrics[threshold.metric]
    const measured = typeof raw === 'number' && Number.isFinite(raw) ? raw : null
    if (measured === null) {
      // A local run has no metrics store: a server metric it did not collect is not checked there, and is in staging
      if (threshold.source === 'server' && result.env === 'local') return { threshold, measured, verdict: 'not checked locally' }
      return { threshold, measured, verdict: 'not measured' }
    }
    return { threshold, measured, verdict: compare(measured, threshold.op, threshold.value) ? 'pass' : 'fail' }
  })
  return { refused: null, outcomes, passed: outcomes.every((o) => o.verdict === 'pass' || o.verdict === 'not checked locally') }
}

const fmt = (n: number, unit: string) => (unit === 'ratio' ? `${(n * 100).toFixed(n < 0.01 ? 3 : 2)}%` : unit === 'ms' ? `${n.toFixed(n < 10 ? 2 : 0)} ms` : `${n} ${unit}`)

/** One line per threshold, then the verdict. */
export function checkLines(result: LoadResult, outcome: CheckOutcome): string[] {
  if (outcome.refused) return [`refused: ${outcome.refused}`]
  const lines = outcome.outcomes.map(({ threshold: t, measured, verdict }) => {
    const want = `${t.op} ${fmt(t.value, t.unit)}`
    const got = measured === null ? '-' : fmt(measured, t.unit)
    return `${verdict.padEnd(19)} ${result.scenario} ${t.id}: ${t.describe}: measured ${got}, budget ${want}`
  })
  const failed = outcome.outcomes.filter((o) => o.verdict === 'fail' || o.verdict === 'not measured').length
  lines.push(outcome.passed ? `${result.scenario} passed (${result.env}, scale ${result.scale}, release ${result.release.sha.slice(0, 12)})` : `${result.scenario} failed: ${failed} of ${outcome.outcomes.length} thresholds (${result.env}, scale ${result.scale})`)
  return lines
}

/**
 * The weekly regression rule (OPS-08 step 7): a p95 more than 20 percent worse than the median of the last four
 * runs of the same scenario in the same environment. Every threshold metric named `*.p95_ms` is compared, driver and
 * server alike. A difference under `minDeltaMs` (Proposed: 5 ms) is not a regression however large the ratio, since a
 * 1 ms p95 becoming 1.3 ms is noise, not a slower release.
 *
 * A threshold metric named `*_per_hour` (SHP-5: the cases that the Agent Runtime does in an hour) is compared the other way round: more
 * than 20 percent fewer than the median is a regression.
 */
export const REGRESSION = { factor: 1.2, runs: 4, minDeltaMs: 5 } as const

/** More is better: a fall is what makes it worse. */
const isRate = (metric: string): boolean => metric.endsWith('_per_hour')

export interface RegressionOutcome {
  metric: string
  measured: number
  /** The median of the earlier runs' values. */
  median: number
  /** The earlier runs compared (at most REGRESSION.runs). */
  runs: number
  limit: number
  regressed: boolean
}

export function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2
}

/**
 * `result`'s p95 metrics and hourly rates against the median of the last `runs` of `earlier` (same scenario and environment, readable,
 * started before it). Empty when there is no earlier run to compare with.
 */
export function regressions(result: LoadResult, earlier: readonly LoadResult[], budgets: Budgets, rule: { factor: number; runs: number; minDeltaMs: number } = REGRESSION): RegressionOutcome[] {
  const before = earlier
    .filter((r) => r.scenario === result.scenario && r.env === result.env && refusal(r, budgets) === null && r.run.startedAt < result.run.startedAt)
    .sort((a, b) => a.run.startedAt.localeCompare(b.run.startedAt))
    .slice(-rule.runs)
  if (before.length === 0) return []
  const out: RegressionOutcome[] = []
  for (const t of budgets.scenarios[result.scenario].thresholds.filter((x) => x.metric.endsWith('.p95_ms') || isRate(x.metric))) {
    const measured = result.metrics[t.metric]
    const values = before.map((r) => r.metrics[t.metric]).filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
    if (typeof measured !== 'number' || !Number.isFinite(measured) || values.length === 0) continue
    const m = median(values)
    const limit = isRate(t.metric) ? m * (2 - rule.factor) : Math.max(m * rule.factor, m + rule.minDeltaMs)
    out.push({ metric: t.metric, measured, median: m, runs: values.length, limit, regressed: isRate(t.metric) ? measured < limit : measured > limit })
  }
  return out
}

/** One line per compared metric. */
export function regressionLines(result: LoadResult, outcomes: readonly RegressionOutcome[]): string[] {
  if (outcomes.length === 0) return [`no earlier ${result.scenario} run in ${result.env} to compare with`]
  const say = (metric: string, n: number) => (isRate(metric) ? `${Math.round(n)} an hour` : `${n.toFixed(n < 10 ? 2 : 1)} ms`)
  const lines = outcomes.map((o) =>
    `${(o.regressed ? 'regression' : 'no regression').padEnd(19)} ${result.scenario} ${o.metric}: measured ${say(o.metric, o.measured)}, median of ${o.runs} earlier run${o.runs === 1 ? '' : 's'} ${say(o.metric, o.median)}, limit ${say(o.metric, o.limit)}${o.regressed ? ` (${Math.round(Math.abs(o.measured / o.median - 1) * 100)}% worse)` : ''}`,
  )
  const regressed = outcomes.filter((o) => o.regressed).length
  if (regressed) lines.push(`${result.scenario} regressed: ${regressed} of ${outcomes.length} ${outcomes.some(({ metric }) => isRate(metric)) ? 'numbers' : 'p95s'} more than ${Math.round((REGRESSION.factor - 1) * 100)}% worse than the median of the earlier runs`)
  return lines
}
