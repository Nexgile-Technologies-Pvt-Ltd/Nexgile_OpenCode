#!/usr/bin/env bun
/**
 * The weekly regression (OPS-08 step 7): L1 and L2 at 20 percent scale, each result checked against its budget and
 * against the median of the last four earlier runs in the same environment (`check.ts --baseline`, `REGRESSION`).
 *
 *   bun infra/load/weekly.ts --env <staging|local> [--scenarios L1,L2] [--scale 0.2] [--duration <s>] --history <folder> [--ticket <file>]
 *   (bun run load:weekly …)
 *
 * `--scenarios A1 --env local` is the week of the Agent Runtime (SHP-5): it starts its own installation, so it runs on the machine of CI.
 *
 * `--history` holds the earlier weekly results (the workflow downloads the last runs' artifacts into it); the new
 * results are written there too, so the next run compares with them. When a p95 regressed, or a threshold was missed,
 * the body of a ticket is written to `--ticket` (Markdown: what regressed, then both result files: the new one and the
 * earlier ones compared) and the command exits 1; the weekly workflow opens the issue from it.
 *
 * Exit 0: no regression. 1: a regression or a missed threshold (ticket written). 3: the environment cannot run the
 * scenarios yet (staging before #580's load people and generators); nothing to compare, no ticket. 2 or 64: refused.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { runCheck } from './check.ts'
import { readBudgets, refusal, REGRESSION, SCENARIOS, type LoadResult } from './result.ts'
import { runLoad } from './run.ts'

export const WEEKLY_SCENARIOS = ['L1', 'L2'] as const
export const WEEKLY_USAGE = 'Usage: bun infra/load/weekly.ts --env <staging|local> [--scenarios L1,L2] [--scale 0.2] [--duration <s>] --history <folder> [--ticket <file>]'

export interface WeeklyDeps {
  run: (argv: readonly string[]) => Promise<{ code: number; resultFile?: string }>
  check: (argv: readonly string[], out: (line: string) => void) => number
  print: (line: string) => void
  readText: (file: string) => string
  writeText: (file: string, text: string) => void
  listJson: (dir: string) => string[]
}

export const defaultWeeklyDeps: WeeklyDeps = {
  run: (argv) => runLoad(argv),
  check: (argv, out) => runCheck(argv, out),
  print: (line) => console.log(line),
  readText: (file) => readFileSync(file, 'utf8'),
  writeText: (file, text) => writeFileSync(file, text),
  listJson: (dir) => {
    try {
      return readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => join(dir, f))
    } catch {
      return []
    }
  },
}

interface Checked {
  scenario: string
  file: string
  code: number
  lines: string[]
  compared: string[]
}

/** The ticket's Markdown: what regressed, each new result file and the earlier ones it was compared with. */
export function ticketBody(env: string, checked: readonly Checked[], readText: (file: string) => string): string {
  const failed = checked.filter((c) => c.code !== 0)
  const parts = [
    `The weekly load regression in ${env} found ${failed.map((c) => c.scenario).join(' and ')} worse than budget or than the median of the last four runs (OPS-08 step 7, infra/load/weekly.ts).`,
    '',
  ]
  for (const c of failed) {
    parts.push(`## ${c.scenario}`, '', '```', ...c.lines, '```', '')
    parts.push(`<details><summary>New result: ${basename(c.file)}</summary>`, '', '```json', readText(c.file).trim(), '```', '</details>', '')
    for (const earlier of c.compared) parts.push(`<details><summary>Earlier result: ${basename(earlier)}</summary>`, '', '```json', readText(earlier).trim(), '```', '</details>', '')
  }
  return parts.join('\n')
}

/** The result files in the history folder, each with its path; files that are not results are left out. */
function readHistory(deps: WeeklyDeps, dir: string): Array<{ file: string; r: LoadResult }> {
  const out: Array<{ file: string; r: LoadResult }> = []
  for (const file of deps.listJson(dir)) {
    try {
      const r = JSON.parse(deps.readText(file)) as LoadResult
      if (r?.scenario && r.run?.startedAt) out.push({ file, r })
    } catch {
      // not a result file
    }
  }
  return out
}

export async function runWeekly(argv: readonly string[], deps: WeeklyDeps = defaultWeeklyDeps): Promise<number> {
  const values = new Map<string, string>()
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i]!
    const value = argv[i + 1]
    if (!['--env', '--scenarios', '--scale', '--duration', '--history', '--ticket'].includes(flag) || value === undefined) {
      deps.print(`${flag.startsWith('--') ? `unknown option or missing value: ${flag.slice(0, 40)}` : `unexpected ${flag.slice(0, 40)}`}\n${WEEKLY_USAGE}`)
      return 64
    }
    values.set(flag, value)
  }
  const env = values.get('--env')
  const history = values.get('--history')
  if (!env || !history) {
    deps.print(WEEKLY_USAGE)
    return 64
  }
  const scale = values.get('--scale') ?? '0.2'
  const duration = values.get('--duration')
  const scenarios = values.get('--scenarios')?.split(',') ?? WEEKLY_SCENARIOS
  const unknown = scenarios.filter((one) => !(SCENARIOS as readonly string[]).includes(one))
  if (unknown.length > 0) {
    deps.print(`no such scenario: ${unknown.map((one) => one.slice(0, 20)).join(', ')}\n${WEEKLY_USAGE}`)
    return 64
  }
  const budgets = readBudgets()
  const checked: Checked[] = []
  for (const scenario of scenarios) {
    // the earlier runs, read before this run adds its own file to the folder
    const earlier = readHistory(deps, history)
    const run = await deps.run(['--scenario', scenario, '--env', env, '--scale', scale, '--out', history, ...(duration ? ['--duration', duration] : [])])
    if (run.code === 2 || run.code === 64) return run.code
    if (!run.resultFile) {
      if (env === 'staging') {
        deps.print(`weekly: ${scenario} cannot run in staging yet (see above); nothing to compare and no ticket`)
        return 3
      }
      deps.print(`weekly: ${scenario} produced no result (exit ${run.code})`)
      return 1
    }
    const lines: string[] = []
    const code = deps.check([run.resultFile, '--baseline', history], (line) => lines.push(line))
    for (const line of lines) deps.print(line)
    const result = JSON.parse(deps.readText(run.resultFile)) as LoadResult
    // the earlier files regressions() compares with: same scenario and environment, the last four before this run
    const compared = earlier
      .filter(({ r }) => r.scenario === result.scenario && r.env === result.env && refusal(r, budgets) === null && r.run.startedAt < result.run.startedAt)
      .sort((a, b) => a.r.run.startedAt.localeCompare(b.r.run.startedAt))
      .slice(-REGRESSION.runs)
      .map(({ file }) => file)
    checked.push({ scenario, file: run.resultFile, code, lines, compared })
  }
  if (checked.every((c) => c.code === 0)) {
    deps.print(`weekly: ${checked.map((c) => c.scenario).join(' and ')} within budget and within 20 percent of the median of the earlier runs`)
    return 0
  }
  const ticket = values.get('--ticket')
  if (ticket) {
    deps.writeText(ticket, ticketBody(env, checked, deps.readText))
    deps.print(`weekly: regression; the ticket's text is in ${ticket}`)
  } else deps.print('weekly: regression (no --ticket file to write)')
  return 1
}

if (import.meta.main) process.exit(await runWeekly(process.argv.slice(2)))
