/**
 * CWK-3: measures the checker of a cloud run with the planted mistakes (`run-check-cases.ts`): how many of the twelve it finds, how often
 * it stops one of the six changes that have none, and what a check costs. `scripts/run-check-eval.ts` gives it a real model.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { stops, type RunFinding } from '@nexgile/shared/threads/run-check'
import { runCheckOfChange, type RunCheckAsk, type RunCheckResult } from '../run-check'
import { itemOfCase, linesOfMistake, RUN_CHECK_CASES, withMistakes, type PlantedMistake, type RunCheckCase } from './run-check-cases'

/** What the plan asks for. */
export const RUN_CHECK_TARGETS = { found: 9, falseStops: 2 } as const

export interface Measured {
  change: RunCheckCase
  planted: boolean
  result: RunCheckResult
  /** The mistakes of the change that a finding names; empty for one without mistakes. */
  found: PlantedMistake[]
  /** Findings that stop a change without mistakes. */
  falseStops: RunFinding[]
  costUsd: number
  /** What it asked, and what came back. */
  requests: number
}

const AS = { GIT_AUTHOR_NAME: 'Dev', GIT_AUTHOR_EMAIL: 'dev@example.com', GIT_COMMITTER_NAME: 'Dev', GIT_COMMITTER_EMAIL: 'dev@example.com' }

/** The change in a repository of its own, on a branch, as a builder has it before its commit. */
export function checkoutOf(change: RunCheckCase, text: string): string {
  const folder = mkdtempSync(join(tmpdir(), 'cwk3-check-'))
  const git = (...args: string[]) => execFileSync('git', ['-c', 'core.autocrlf=false', ...args], { cwd: folder, stdio: 'ignore', env: { ...process.env, ...AS } })
  const put = (files: Readonly<Record<string, string>>) => {
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(folder, path)), { recursive: true })
      writeFileSync(join(folder, path), content)
    }
  }
  git('init', '-q', '-b', 'main')
  put(change.before)
  git('add', '.')
  git('commit', '-qm', 'The shop')
  git('checkout', '-qb', 'nexgile/run')
  put({ ...change.others, [change.file]: text })
  return folder
}

/** Whether `finding` names the mistake: in its file, on its lines or close to them, or the "Done when" line that it breaks. */
export function names(finding: RunFinding, mistake: PlantedMistake, file: string, text: string): boolean {
  if (finding.weight === 'note' || (finding.file && finding.file !== file)) return false
  const { from, to } = linesOfMistake(text, mistake)
  return finding.criterion === mistake.criterion || (finding.line !== undefined && finding.line >= from - 3 && finding.line <= to + 3)
}

/** One change, with its mistakes or without, checked in a repository of its own. */
async function measureOne(ask: RunCheckAsk, change: RunCheckCase, planted: boolean): Promise<Measured> {
  const text = planted ? withMistakes(change) : change.right
  const folder = checkoutOf(change, text)
  let costUsd = 0
  let requests = 0
  try {
    const result = await runCheckOfChange({
      ask: ({ onCost, ...request }) => {
        requests++
        return ask({ ...request, onCost: usd => { costUsd += usd; onCost(usd) } })
      },
      folder, base: 'main', wanted: { item: itemOfCase(change), criteria: change.criteria, documents: [] }, room: () => undefined,
    })
    const findings = result.state === 'checked' ? result.findings : []
    return {
      change, planted, result, costUsd, requests,
      found: planted ? change.mistakes.filter(mistake => findings.some(finding => names(finding, mistake, change.file, text))) : [],
      falseStops: planted ? [] : findings.filter(stops),
    }
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

/** Checks each change with its mistakes and without them, `atOnce` at the same time. */
export async function measureRunCheck({ ask, changes = RUN_CHECK_CASES, atOnce = 4, tell }: { ask: RunCheckAsk; changes?: readonly RunCheckCase[]; atOnce?: number; tell?: (one: Measured) => void }): Promise<Measured[]> {
  const todo = changes.flatMap(change => [true, false].map(planted => ({ change, planted })))
  const measured: Measured[] = []
  let next = 0
  await Promise.all(Array.from({ length: Math.min(atOnce, todo.length) }, async () => {
    while (next < todo.length) {
      const place = next++
      const one = await measureOne(ask, todo[place]!.change, todo[place]!.planted)
      measured[place] = one
      tell?.(one)
    }
  }))
  return measured
}

export function sumOf(measured: readonly Measured[]) {
  const planted = measured.filter(one => one.planted)
  return {
    planted: planted.reduce((sum, one) => sum + one.change.mistakes.length, 0),
    found: planted.reduce((sum, one) => sum + one.found.length, 0),
    falseStops: measured.filter(one => one.falseStops.length > 0).length,
    notChecked: measured.filter(one => one.result.state !== 'checked').length,
    costUsd: measured.reduce((sum, one) => sum + one.costUsd, 0),
    requests: measured.reduce((sum, one) => sum + one.requests, 0),
  }
}

export const isMet = (measured: readonly Measured[]): boolean => {
  const sum = sumOf(measured)
  return sum.notChecked === 0 && sum.falseStops <= RUN_CHECK_TARGETS.falseStops && sum.found >= Math.ceil((sum.planted * RUN_CHECK_TARGETS.found) / 12)
}

/** The table for the issue, as Markdown. */
export function sayMeasurement(measured: readonly Measured[], model: string): string {
  const sum = sumOf(measured)
  return [
    `| Change | Mistake | Found by ${model} |`, '|---|---|---|',
    ...measured.filter(one => one.planted).flatMap(one => one.change.mistakes.map(mistake => `| ${one.change.key} | ${mistake.what} | ${one.found.includes(mistake) ? 'yes' : one.result.state === 'checked' ? 'no' : `not checked: ${one.result.why}`} |`)),
    '',
    `Found ${sum.found} of ${sum.planted}. ${sum.falseStops} of ${measured.filter(one => !one.planted).length} correct changes were stopped. ${sum.requests} requests, US$ ${sum.costUsd.toFixed(4)}, US$ ${(sum.costUsd / Math.max(1, measured.length)).toFixed(4)} for one check.`,
  ].join('\n')
}
