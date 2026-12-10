#!/usr/bin/env bun
/**
 * Checks load result files against `budgets.json` (OPS-08 step 4):
 *
 *   bun infra/load/check.ts <result.json> [<result.json> ...] [--budgets <file>] [--baseline <earlier.json> ...]
 *   (bun run load:check …)
 *
 * `--baseline` (repeatable; a folder means every result file in it) also compares each file's p95s with the median of
 * the last four earlier runs of its scenario and environment (step 7, the weekly regression): more than 20 percent
 * worse is a regression and exits 1 like a missed threshold, with both values printed.
 *
 * Prints every threshold with its measured value and budget. Exit 0 when every file passes; 1 when a threshold is
 * missed or a metric it needs was not measured; 2 when a file is refused (no release SHA, no link to the run that
 * produced it, an unknown scenario, not JSON); 64 for usage. A server-side threshold that a local run could not collect
 * is shown as "not checked locally" and does not fail a local result; it fails a staging one.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { BUDGETS_FILE, checkLines, checkResult, readBudgets, regressionLines, regressions, type LoadResult } from './result.ts'

export const CHECK_USAGE = 'Usage: bun infra/load/check.ts <result.json> [<result.json> ...] [--budgets <file>] [--baseline <earlier.json or folder> ...]'

/** The result files a `--baseline` names: the file, or every `.json` in the folder; unreadable ones are left out. */
export function readBaselines(paths: readonly string[]): LoadResult[] {
  const files = paths.flatMap((p) => {
    try {
      return statSync(p).isDirectory() ? readdirSync(p).filter((f) => f.endsWith('.json')).map((f) => join(p, f)) : [p]
    } catch {
      return []
    }
  })
  const out: LoadResult[] = []
  for (const f of files) {
    try {
      out.push(JSON.parse(readFileSync(f, 'utf8')) as LoadResult)
    } catch {
      /* not a result file */
    }
  }
  return out
}

export function runCheck(argv: readonly string[], out: (line: string) => void = console.log): number {
  const files: string[] = []
  const baselinePaths: string[] = []
  let budgetsFile = BUDGETS_FILE
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--baseline') {
      const value = argv[++i]
      if (!value) {
        out(`--baseline needs a result file or a folder\n${CHECK_USAGE}`)
        return 64
      }
      baselinePaths.push(value)
    } else if (argv[i] === '--budgets') {
      const value = argv[++i]
      if (!value) {
        out(`--budgets needs a file\n${CHECK_USAGE}`)
        return 64
      }
      budgetsFile = value
    } else if (argv[i]!.startsWith('--')) {
      out(`unknown option ${argv[i]}\n${CHECK_USAGE}`)
      return 64
    } else files.push(argv[i]!)
  }
  if (files.length === 0) {
    out(CHECK_USAGE)
    return 64
  }
  const budgets = readBudgets(budgetsFile)
  const baselines = baselinePaths.length ? readBaselines(baselinePaths) : null
  let code = 0
  for (const file of files) {
    out(`== ${file}`)
    let result: LoadResult
    try {
      result = JSON.parse(readFileSync(file, 'utf8')) as LoadResult
    } catch (error) {
      out(`refused: cannot read it as JSON (${error instanceof Error ? error.message.split('\n')[0] : String(error)})`)
      code = 2
      continue
    }
    const outcome = checkResult(result, budgets)
    for (const line of checkLines(result, outcome)) out(line)
    if (outcome.refused) code = 2
    else if (!outcome.passed && code === 0) code = 1
    if (baselines && !outcome.refused) {
      const compared = regressions(result, baselines, budgets)
      for (const line of regressionLines(result, compared)) out(line)
      if (compared.some((c) => c.regressed) && code === 0) code = 1
    }
  }
  return code
}

if (import.meta.main) process.exit(runCheck(process.argv.slice(2)))
