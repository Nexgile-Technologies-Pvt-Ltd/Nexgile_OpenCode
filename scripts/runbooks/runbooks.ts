/**
 * OPS-09 step 5: the runbooks of `docs/runbooks/` and their index. Every runbook starts with front matter:
 *
 *   ---
 *   owner: OPS-04                           # the issue whose developer answers for it (as the alert rules' `owner`)
 *   last_reviewed: 2026-12-03               # the day someone last checked it against the system
 *   alerts: [ApiLatencyP95, ApiLatencyP99]  # the alert rules that name it; [] for a runbook people start
 *   ---
 *
 * `docs/runbooks/README.md` is the index: one row per runbook with its owner, its alerts and its last review.
 * `runbookIndexProblems` compares the files, their front matter, the alert rules of `infra/observability/alerts` and
 * the index (scripts/__tests__/runbook-index.test.ts runs it on the repository); `dueForReview` lists the runbooks
 * whose last review is more than `REVIEW_DAYS` old (review-due.ts, the monthly Runbook review workflow).
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { alertFiles, ISSUE_ID, readAlertFile } from '../../infra/observability/check-alerts.ts'

export const RUNBOOKS_DIR = join('docs', 'runbooks')
export const INDEX_FILE = 'README.md'
/** A runbook is due for review when its last review is more than this many days old. */
export const REVIEW_DAYS = 90

export interface Runbook {
  file: string
  owner: string
  /** YYYY-MM-DD */
  lastReviewed: string
  alerts: string[]
}

const FRONT_MATTER = /^---\n([\s\S]*?)\n---\n/
const DAY = /^\d{4}-\d{2}-\d{2}$/
const KEYS = ['owner', 'last_reviewed', 'alerts']

/** Whether `day` is a real calendar day written YYYY-MM-DD. */
export function isDay(day: string): boolean {
  if (!DAY.test(day)) return false
  const at = Date.parse(`${day}T00:00:00Z`)
  return Number.isFinite(at) && new Date(at).toISOString().slice(0, 10) === day
}

/** Whole days from `from` to `to` (both YYYY-MM-DD). */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)
}

/** A runbook's front matter, or what is wrong with it. */
export function parseRunbook(file: string, markdown: string): { runbook?: Runbook; problems: string[] } {
  const block = FRONT_MATTER.exec(markdown)?.[1]
  if (block === undefined) return { problems: [`${file}: no front matter (owner, last_reviewed, alerts)`] }
  let data: unknown
  try {
    data = Bun.YAML.parse(block)
  } catch (err) {
    return { problems: [`${file}: front matter is not YAML: ${err instanceof Error ? err.message.split('\n')[0] : String(err)}`] }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { problems: [`${file}: front matter is not a mapping`] }
  const meta = data as Record<string, unknown>
  const problems: string[] = []
  for (const key of Object.keys(meta)) if (!KEYS.includes(key)) problems.push(`${file}: unknown front matter key "${key}"`)
  const owner = typeof meta.owner === 'string' ? meta.owner : ''
  if (!ISSUE_ID.test(owner)) problems.push(`${file}: owner "${String(meta.owner ?? '')}" is not an issue id such as OPS-04`)
  const lastReviewed = typeof meta.last_reviewed === 'string' ? meta.last_reviewed : ''
  if (!isDay(lastReviewed)) problems.push(`${file}: last_reviewed "${String(meta.last_reviewed ?? '')}" is not a day (YYYY-MM-DD)`)
  const alerts = meta.alerts
  const alertList = Array.isArray(alerts) && alerts.every((a) => typeof a === 'string' && a !== '') ? (alerts as string[]) : null
  if (!alertList) problems.push(`${file}: alerts is not a list of alert names ([] for a runbook people start)`)
  else if (new Set(alertList).size !== alertList.length) problems.push(`${file}: alerts lists a name twice`)
  if (problems.length > 0) return { problems }
  return { runbook: { file, owner, lastReviewed, alerts: alertList! }, problems }
}

/** The runbooks' file names (every `.md` but the index), sorted. */
export function runbookFiles(root: string): string[] {
  return readdirSync(join(root, RUNBOOKS_DIR)).filter((f) => f.endsWith('.md') && f !== INDEX_FILE).sort()
}

/** Every runbook's front matter, and the problems of those that have none or a wrong one. */
export function readRunbooks(root: string): { runbooks: Runbook[]; problems: string[] } {
  const runbooks: Runbook[] = []
  const problems: string[] = []
  for (const file of runbookFiles(root)) {
    const read = parseRunbook(file, readFileSync(join(root, RUNBOOKS_DIR, file), 'utf8'))
    if (read.runbook) runbooks.push(read.runbook)
    problems.push(...read.problems)
  }
  return { runbooks, problems }
}

export interface IndexRow {
  file: string
  owner: string
  /** The Alerts cell as written. */
  alerts: string
  lastReviewed: string
}

/** Table cells of one Markdown row (`\|` stays inside a cell). */
function cells(line: string): string[] {
  return line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim())
}

/**
 * The rows of the index's table `| Runbook | Owner | Alerts | Severity | Last reviewed |`: each row's first cell is a
 * link to the runbook (`[name.md](name.md)`).
 */
export function indexRows(readme: string): IndexRow[] {
  const rows: IndexRow[] = []
  for (const line of readme.split('\n')) {
    const row = cells(line)
    const file = /^\[([a-z0-9-]+\.md)\]\(\1\)$/.exec(row[0] ?? '')?.[1]
    if (!line.trim().startsWith('|') || !file) continue
    rows.push({ file, owner: row[1] ?? '', alerts: row[2] ?? '', lastReviewed: row[4] ?? '' })
  }
  return rows
}

/** The alert names written in backticks in an index cell (CamelCase words, as alert rules are named). */
export function alertNamesIn(cell: string): string[] {
  return [...cell.matchAll(/`([A-Z][A-Za-z0-9]+)`/g)].map((m) => m[1]!)
}

/** Each runbook's alert names, from the rules of `infra/observability/alerts/*.yaml` that name it. */
export function alertsByRunbook(root: string): Map<string, string[]> {
  const named = new Map<string, string[]>()
  for (const rule of alertFiles(root).flatMap((f) => readAlertFile(f).rules)) {
    const file = /^docs\/runbooks\/([a-z0-9-]+\.md)/.exec(rule.annotations.runbook_url ?? '')?.[1]
    if (file) named.set(file, [...(named.get(file) ?? []), rule.alert])
  }
  return named
}

/**
 * Everything that does not agree: a runbook without valid front matter, front matter whose alerts are not the rules
 * that name the runbook, a review dated after `today`, and an index whose rows are not one per runbook with the same
 * owner, alerts and last review.
 */
export function runbookIndexProblems(root: string, today: string = new Date().toISOString().slice(0, 10)): string[] {
  const { runbooks, problems } = readRunbooks(root)
  const named = alertsByRunbook(root)
  for (const r of runbooks) {
    const rules = named.get(r.file) ?? []
    for (const a of r.alerts) if (!rules.includes(a)) problems.push(`${r.file}: front matter lists ${a}, which no alert rule names this runbook for`)
    for (const a of rules) if (!r.alerts.includes(a)) problems.push(`${r.file}: alert rule ${a} names this runbook; its front matter does not list it`)
    if (daysBetween(today, r.lastReviewed) > 0) problems.push(`${r.file}: last_reviewed ${r.lastReviewed} is after today (${today})`)
  }

  const rows = indexRows(readFileSync(join(root, RUNBOOKS_DIR, INDEX_FILE), 'utf8'))
  const files = new Set(runbookFiles(root))
  for (const row of rows) if (!files.has(row.file)) problems.push(`${INDEX_FILE}: a row for ${row.file}, which does not exist`)
  for (const r of runbooks) {
    const mine = rows.filter((row) => row.file === r.file)
    if (mine.length !== 1) {
      problems.push(`${INDEX_FILE}: ${mine.length === 0 ? 'no row' : `${mine.length} rows`} for ${r.file}`)
      continue
    }
    const row = mine[0]!
    if (row.owner !== r.owner) problems.push(`${INDEX_FILE}: ${r.file}'s owner is ${r.owner}, the index says "${row.owner}"`)
    if (row.lastReviewed !== r.lastReviewed) problems.push(`${INDEX_FILE}: ${r.file} was last reviewed ${r.lastReviewed}, the index says "${row.lastReviewed}"`)
    const listed = alertNamesIn(row.alerts)
    for (const a of r.alerts) if (!listed.includes(a)) problems.push(`${INDEX_FILE}: ${r.file}'s row does not list ${a}`)
    for (const a of listed) if (!r.alerts.includes(a)) problems.push(`${INDEX_FILE}: ${r.file}'s row lists ${a}, which its front matter does not`)
  }
  return problems
}

/** The runbooks whose last review is more than `days` days before `today`, the oldest first. */
export function dueForReview(runbooks: readonly Runbook[], today: string, days: number = REVIEW_DAYS): Runbook[] {
  return runbooks
    .filter((r) => daysBetween(r.lastReviewed, today) > days)
    .sort((a, b) => a.lastReviewed.localeCompare(b.lastReviewed) || a.file.localeCompare(b.file))
}
