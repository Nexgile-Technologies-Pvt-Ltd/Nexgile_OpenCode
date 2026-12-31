/** Whether a review found the known mistake of a made-up pull request, and the numbers of a whole run. */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Case } from './cases.ts'
import type { RuleCase } from './rules.ts'

export const REPOSITORY = join(import.meta.dir, 'repository')

export interface Found {
  path: string
  line: number
  startLine: number | null
  severity: string
  certainty: string
  title: string
  reason: string
  /** The rule of the team that it names (PRQ-2). */
  rule?: { text: string; path: string } | null
}

export interface Result {
  id: string
  /** `completed`, or why there is no review. */
  status: string
  findings: Found[]
  /** From the open pull request to the finished review. */
  seconds: number
  costUsd: number
}

/** The changed files as they are after the pull request. */
export function filesOf(change: Pick<Case, 'id' | 'edits'>, root = REPOSITORY): Record<string, string> {
  const files: Record<string, string> = {}
  for (const edit of change.edits) {
    const text = files[edit.file] ?? readFileSync(join(root, edit.file), 'utf8')
    const parts = text.split(edit.old)
    if (parts.length !== 2) throw new Error(`${change.id}: ${JSON.stringify(edit.old.slice(0, 60))} stands ${parts.length - 1} times in ${edit.file}`)
    files[edit.file] = parts.join(edit.new)
  }
  return files
}

/**
 * The same change, made longer: whole new files beside it, copies of the small programs in its language, until at least
 * `lines` lines are new. It measures how long a review of a usual pull request takes; what is found in the copies says nothing.
 */
export function longerFilesOf(change: Case, lines: number, root = REPOSITORY): Record<string, string> {
  const files = filesOf(change, root)
  // the programs of a language stand in a folder with its name
  const folder = change.language
  const programs = (readdirSync(join(root, folder), { recursive: true }) as string[]).filter((f) => /\.(ts|py|go|java)$/.test(f)).sort()
  let added = 0
  for (let copy = 1; added < lines && programs.length > 0; copy++) {
    for (const program of programs) {
      if (added >= lines) break
      const text = readFileSync(join(root, folder, program), 'utf8')
      files[`${folder}/next${copy}/${program}`] = text
      added += text.split('\n').length - 1
    }
  }
  return files
}

/** The line of the known mistake, counted from 1. */
export function lineOf(change: Case, files = filesOf(change)): number {
  const { file, at } = change.mistake!
  const lines = files[file]!.split('\n').flatMap((text, i) => (text.includes(at) ? [i + 1] : []))
  if (lines.length !== 1) throw new Error(`${change.id}: ${JSON.stringify(at)} stands on ${lines.length} lines of ${file}`)
  return lines[0]!
}

/** Lines between a comment and the mistake at the most: reviewers write beside the head of a function too. */
const NEAR = 6

/** The findings that stand at the place of the known mistake. A person reads their words once more before the number is told to anybody. */
export function atTheMistake(change: Case, result: Pick<Result, 'findings'>): Found[] {
  const { mistake } = change
  if (!mistake) return []
  const line = lineOf(change)
  return result.findings.filter((f) => f.path === mistake.file && line >= (f.startLine ?? f.line) - NEAR && line <= f.line + NEAR)
}

/** The findings that name the rule which the pull request breaks. */
export function namesTheRule(change: RuleCase, result: Pick<Result, 'findings'>): Found[] {
  const { breaks } = change
  return breaks ? result.findings.filter((f) => f.rule?.path === breaks.path && f.rule.text.includes(breaks.words)) : []
}

/** Of the pull requests that break a rule, those whose review names it; and the findings on others, or with another rule. */
export function rulesOf(cases: readonly RuleCase[], results: readonly Result[]): { breaking: number; named: number; keeping: number; onKeeping: number; otherRules: number } {
  const byId = new Map(results.map((r) => [r.id, r]))
  const findings = (c: RuleCase) => byId.get(c.id)?.findings ?? []
  const breaking = cases.filter((c) => c.breaks)
  const keeping = cases.filter((c) => !c.breaks)
  return {
    breaking: breaking.length,
    named: breaking.filter((c) => namesTheRule(c, { findings: findings(c) }).length > 0).length,
    keeping: keeping.length,
    onKeeping: keeping.reduce((n, c) => n + findings(c).length, 0),
    otherRules: cases.reduce((n, c) => n + findings(c).filter((f) => f.rule).length - namesTheRule(c, { findings: findings(c) }).length, 0),
  }
}

export function p95(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.ceil(sorted.length * 0.95) - 1] ?? 0
}

export interface Numbers {
  reviewed: number
  mistakes: number
  found: number
  clean: number
  onClean: number
  p95Seconds: number
  costUsd: number
}

/** A pull request that got no review counts as a mistake that was not found, never as a clean one without findings. */
export function numbersOf(cases: readonly Case[], results: readonly Result[]): Numbers {
  const byId = new Map(results.map((r) => [r.id, r]))
  const done = results.filter((r) => r.status === 'completed')
  const withOne = cases.filter((c) => c.mistake)
  return {
    reviewed: done.length,
    mistakes: withOne.length,
    found: withOne.filter((c) => byId.has(c.id) && atTheMistake(c, byId.get(c.id)!).length > 0).length,
    clean: cases.filter((c) => !c.mistake && byId.get(c.id)?.status === 'completed').length,
    onClean: cases.filter((c) => !c.mistake).reduce((n, c) => n + (byId.get(c.id)?.findings.length ?? 0), 0),
    p95Seconds: p95(done.map((r) => r.seconds)),
    costUsd: results.reduce((sum, r) => sum + r.costUsd, 0),
  }
}
