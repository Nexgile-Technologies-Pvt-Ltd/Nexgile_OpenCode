/**
 * The result file of one run of the tenant-isolation suites (OPS-12 step 9): every case with its outcome, the number of
 * routes tested, and the files that failed to run at all. `scripts/run-isolation-tests.ts` writes it to
 * `infra/tests/isolation/results/<date>.json` (kept out of Git; CI keeps it as an artefact).
 */
import type { CaseLine, RoutesLine } from './cases.ts'

export interface FileRun {
  file: string
  exitCode: number
  seconds: number
}

export interface ResultFile {
  target: string
  commit: string
  startedAt: string
  finishedAt: string
  counts: { passed: number; failed: number; skipped: number }
  /** Distinct routes the suites called (OPS-12 acceptance: each result file records the number of routes tested). */
  routesTested: number
  routes: string[]
  files: FileRun[]
  cases: CaseLine[]
}

/** Reads the JSON lines the cases wrote; a torn or foreign line is skipped. */
export function parseLines(text: string): { cases: CaseLine[]; routes: RoutesLine[] } {
  const cases: CaseLine[] = []
  const routes: RoutesLine[] = []
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    let value: unknown
    try {
      value = JSON.parse(line)
    } catch {
      continue
    }
    if (!value || typeof value !== 'object') continue
    const v = value as Record<string, unknown>
    if (typeof v.suite !== 'string') continue
    if (Array.isArray(v.routes)) routes.push({ suite: v.suite, routes: v.routes.filter((r): r is string => typeof r === 'string') })
    else if (typeof v.case === 'string' && (v.outcome === 'passed' || v.outcome === 'failed' || v.outcome === 'skipped')) {
      cases.push({ suite: v.suite, case: v.case, outcome: v.outcome, ms: typeof v.ms === 'number' ? v.ms : 0, ...(typeof v.reason === 'string' ? { reason: v.reason } : {}) })
    }
  }
  return { cases, routes }
}

export function buildResultFile(meta: { target: string; commit: string; startedAt: string; finishedAt: string; files: FileRun[] }, lines: string): ResultFile {
  const { cases, routes } = parseLines(lines)
  const counts = { passed: 0, failed: 0, skipped: 0 }
  for (const c of cases) counts[c.outcome]++
  const all = [...new Set(routes.flatMap((r) => r.routes))].sort()
  return { ...meta, counts, routesTested: all.length, routes: all, cases }
}

/** The run fails when a case failed or a file did not run to the end (a crash, a timeout, a test outside the cases). */
export function runFailed(result: ResultFile): boolean {
  return result.counts.failed > 0 || result.files.some((f) => f.exitCode !== 0)
}

/** One line per case, for the console: `passed  gateway: …`. */
export function summaryLines(result: ResultFile): string[] {
  const out = result.cases.map((c) => `${c.outcome.padEnd(7)} ${c.suite}: ${c.case}${c.reason ? ` (${c.reason})` : ''}`)
  for (const f of result.files) if (f.exitCode !== 0) out.push(`file    ${f.file} exited ${f.exitCode}`)
  out.push(`${result.counts.passed} passed, ${result.counts.failed} failed, ${result.counts.skipped} skipped; ${result.routesTested} routes tested; target ${result.target}`)
  return out
}
