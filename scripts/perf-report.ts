/**
 * The desktop app's performance and size trend report (DSK-10, docs/quality.md "Trend report").
 *
 *   bun run scripts/perf-report.ts --current bundle.json [--current performance.json]
 *       [--baseline-dir <folder>] [--no-baseline-reason <why>] [--compare none] [--title <text>]
 *
 * Reads this run's report files and, when given, the same files from the latest `main` run
 * (`--baseline-dir`, the `perf-<os>` artifact of that run), and writes one table: value, budget,
 * % used and change from `main` for every number. The table goes to `$GITHUB_STEP_SUMMARY` when it is
 * set (and always to stdout, so the job log has the numbers too).
 *
 * Files it reads (any mix):
 * - `bundle.json`: `bun run perf:bundle --json` (scripts/check-bundle-budgets.ts), an array of checks;
 * - `performance.json`: `apps/electron/e2e/performance.e2e.ts` (`{ platform, metrics, budgets }`);
 * - `packaged-start.json`: `apps/electron/e2e/installed-package.e2e.ts` (same shape, no budget yet);
 * - `code-index.json`: `apps/platform-api/test/load/code-index-load.ts` (same shape), made by hand and in no run.
 *
 * GitHub annotations on stdout:
 * - `::warning::` for every number above 90% of its budget (or over it). A warning never fails the run:
 *   the budget checks themselves are `perf:bundle` and the e2e tests.
 * - `::notice::` when there is nothing to compare with (no `main` run has the artifact yet, it expired,
 *   or its download failed): the change column says "no baseline from main" and the exit code is 0.
 * - `::error::` and exit 1 when a file of this run is missing or cannot be parsed, naming the file
 *   (the files that could be read are still shown). A missing or unparsable baseline file is never
 *   an error.
 */
import { existsSync, readFileSync, appendFileSync } from 'node:fs'
import { basename, join } from 'node:path'

/** Above this share of its budget a number gets a warning. */
export const WARN_PERCENT = 90

export type NumberGroup = 'bundle' | 'runtime' | 'packaged' | 'service'

export interface PerfNumber {
  /** Stable key: the budget name (rendererInitialCssKb, coldStartToOnboardingMs, ...). */
  id: string
  /** What the table shows. */
  name: string
  value: number
  /** null when the number has no budget (yet). */
  budget: number | null
  unit: string
  group: NumberGroup
}

export interface ReportFile {
  path: string
  /** The file's name (bundle.json, performance.json, packaged-start.json): baselines are matched by it. */
  name: string
  platform?: string
  numbers: PerfNumber[]
}

export class ReportFileError extends Error {
  constructor(readonly path: string, message: string) {
    super(`${path}: ${message}`)
  }
}

/** Readable names of the runtime, packaged-app and service numbers. */
const NAMES: Record<string, string> = {
  coldStartToOnboardingMs: 'Cold start to onboarding',
  warmStartToComposerMs: 'Warm start to composer',
  firstReplyMs: 'Send to first reply',
  editorOpenMs: 'Open the code editor',
  searchPaletteOpenMs: 'Open the search palette',
  keystrokeToPaintMs: 'Keystroke to paint (p95)',
  totalMemoryMb: 'Memory of all app processes',
  packagedColdStartMs: 'Installed app cold start to first window',
  codeIndexSearch200P95Ms: 'Words over 200 repositories (p95)',
  codeIndexNames200P95Ms: 'Names over 200 repositories (p95)',
  codeIndexFirstQuestionP95Ms: 'First question, 40 MB in the storage (p95)',
}

/** The unit of a measurement from its name's suffix (Ms, Mb, Kb). */
export function unitOf(id: string): string {
  if (/Ms$/.test(id)) return 'ms'
  if (/Mb$/.test(id)) return 'MB'
  if (/Kb$/.test(id)) return 'KB'
  return ''
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

/** Sizes, times and counts are never negative: a negative one is a broken file. */
function measurement(value: unknown): value is number {
  return finite(value) && value >= 0
}

/** A bundle check written before checks had an `id`: its name without the file count. */
function legacyBundleId(name: string): string {
  return name.replace(/\s*\(\d+ files?\)$/, '')
}

/** Parses one report file's text. Throws ReportFileError naming `path` when it is not a report. */
export function parseReportFile(text: string, path: string): ReportFile {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch (error) {
    throw new ReportFileError(path, `not valid JSON (${(error as Error).message})`)
  }
  const name = basename(path)
  if (Array.isArray(data)) {
    const numbers = data.map((item, index): PerfNumber => {
      if (!isObject(item) || typeof item.name !== 'string' || !measurement(item.actual) || !measurement(item.budget)) {
        throw new ReportFileError(path, `check ${index} needs name, actual and budget (numbers, not negative)`)
      }
      const id = typeof item.id === 'string' && item.id ? item.id : legacyBundleId(item.name)
      return { id, name: item.name, value: item.actual, budget: item.budget, unit: typeof item.unit === 'string' ? item.unit : '', group: 'bundle' }
    })
    if (numbers.length === 0) throw new ReportFileError(path, 'no bundle checks')
    return { path, name, numbers }
  }
  if (isObject(data) && isObject(data.metrics)) {
    const budgets = isObject(data.budgets) ? data.budgets : {}
    const group: NumberGroup = name.startsWith('packaged') ? 'packaged' : name.startsWith('code-index') ? 'service' : 'runtime'
    const numbers: PerfNumber[] = []
    // In budgets.json's order (the order the docs list them), then any number without a budget
    const metrics = data.metrics
    const ids = [...Object.keys(budgets).filter(id => id in metrics), ...Object.keys(metrics).filter(id => !(id in budgets))]
    for (const [id, value] of ids.map(id => [id, metrics[id]] as const)) {
      if (!measurement(value)) throw new ReportFileError(path, `metrics.${id} is not a number of 0 or more`)
      const budget = budgets[id]
      numbers.push({ id, name: NAMES[id] ?? id, value, budget: measurement(budget) ? budget : null, unit: unitOf(id), group })
    }
    if (numbers.length === 0) throw new ReportFileError(path, 'no metrics')
    return { path, name, platform: typeof data.platform === 'string' ? data.platform : undefined, numbers }
  }
  throw new ReportFileError(path, 'neither a bundle report (an array of checks) nor a performance report ({ metrics })')
}

/** Reads and parses a file of this run. Throws ReportFileError when it is missing or not a report. */
export function readReportFile(path: string): ReportFile {
  if (!existsSync(path)) throw new ReportFileError(path, 'not found')
  return parseReportFile(readFileSync(path, 'utf-8'), path)
}

/** Why a number has nothing to compare with. */
export type Change =
  | { kind: 'delta'; delta: number; base: number }
  | { kind: 'added' }
  | { kind: 'removed'; base: number }
  | { kind: 'no-baseline' }
  | { kind: 'not-compared' }

export interface Row {
  id: string
  name: string
  unit: string
  group: NumberGroup
  /** null for a number only main has. */
  value: number | null
  budget: number | null
  /** Share of the budget used, in percent; null without a (positive) budget or value. */
  percent: number | null
  overBudget: boolean
  change: Change
}

function percentOf(value: number | null, budget: number | null): number | null {
  if (value === null || budget === null || budget <= 0) return null
  return (value / budget) * 100
}

/**
 * One row per number of `current`, compared with `baseline` (null: nothing to compare with, or
 * `'none'`: comparison not wanted), plus a row for each number only the baseline has.
 */
export function compareNumbers(current: PerfNumber[], baseline: PerfNumber[] | null | 'none'): Row[] {
  const rows: Row[] = current.map(n => {
    let change: Change
    if (baseline === 'none') change = { kind: 'not-compared' }
    else if (baseline === null) change = { kind: 'no-baseline' }
    else {
      const base = baseline.find(b => b.id === n.id)
      change = base ? { kind: 'delta', delta: n.value - base.value, base: base.value } : { kind: 'added' }
    }
    return { id: n.id, name: n.name, unit: n.unit, group: n.group, value: n.value, budget: n.budget, percent: percentOf(n.value, n.budget), overBudget: n.budget !== null && n.value > n.budget, change }
  })
  if (Array.isArray(baseline)) {
    for (const base of baseline) {
      if (current.some(n => n.id === base.id)) continue
      rows.push({ id: base.id, name: base.name, unit: base.unit, group: base.group, value: null, budget: base.budget, percent: null, overBudget: false, change: { kind: 'removed', base: base.value } })
    }
  }
  return rows
}

const integer = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })

function amount(value: number, unit: string): string {
  return `${integer.format(value)}${unit ? ` ${unit}` : ''}`
}

export function formatChange(change: Change, unit: string): string {
  switch (change.kind) {
    case 'no-baseline':
      return 'no baseline from main'
    case 'not-compared':
      return 'not compared'
    case 'added':
      return 'added (not in main)'
    case 'removed':
      return `removed (main: ${amount(change.base, unit)})`
    case 'delta': {
      if (change.delta === 0) return '0'
      const sign = change.delta > 0 ? '+' : '−'
      const pct = change.base !== 0 ? ` (${sign}${(Math.abs(change.delta / change.base) * 100).toFixed(1)}%)` : ''
      return `${sign}${amount(Math.abs(change.delta), unit)}${pct}`
    }
  }
}

function used(row: Row): string {
  if (row.percent === null) {
    // A "must be 0" check (lazyOnly markers) has no percentage, only pass or fail.
    if (row.budget === 0 && row.value !== null) return row.value === 0 ? 'ok' : '**over**'
    return '–'
  }
  const pct = `${Math.round(row.percent)}%`
  if (row.overBudget) return `**${pct}, over**`
  if (row.percent > WARN_PERCENT) return `⚠ ${pct}`
  return pct
}

const GROUP_TITLES: Record<NumberGroup, string> = {
  bundle: 'Bundle (perf:bundle)',
  runtime: 'Runtime (performance.e2e.ts)',
  packaged: 'Installed app (installed-package.e2e.ts)',
  service: 'Code index of the platform (code-index-load.ts)',
}

/** A table cell's text: a `|` in a name would end the cell. */
function cell(text: string): string {
  return text.replace(/\|/g, '\\|').replace(/[\r\n]+/g, ' ')
}

/** The Markdown table of `rows`, grouped by kind of number. */
export function renderTable(title: string, rows: Row[]): string {
  const out = [`### ${title}`, '', '| Number | Value | Budget | Used | Change from main |', '|---|---:|---:|---:|---|']
  for (const group of ['bundle', 'runtime', 'packaged', 'service'] as const) {
    const inGroup = rows.filter(r => r.group === group)
    if (inGroup.length === 0) continue
    out.push(`| **${GROUP_TITLES[group]}** | | | | |`)
    for (const row of inGroup) {
      const value = row.value === null ? '–' : amount(row.value, row.unit)
      const budget = row.budget === null ? 'no budget' : amount(row.budget, row.unit)
      out.push(`| ${cell(row.name)} | ${value} | ${budget} | ${used(row)} | ${formatChange(row.change, row.unit)} |`)
    }
  }
  out.push('', `⚠ marks a number above ${WARN_PERCENT}% of its budget. Budgets: \`apps/electron/quality/budgets.json\`; changing one: docs/quality.md.`, '')
  return out.join('\n')
}

/** GitHub workflow commands for the rows: a warning per number above 90% of (or over) its budget. */
export function budgetWarnings(rows: Row[]): string[] {
  const out: string[] = []
  for (const row of rows) {
    if (row.value === null || row.budget === null) continue
    if (row.overBudget) {
      out.push(`::warning title=Over budget::${row.name} is ${amount(row.value, row.unit)}, over its budget of ${amount(row.budget, row.unit)} (${row.id} in apps/electron/quality/budgets.json)`)
    } else if (row.percent !== null && row.percent > WARN_PERCENT) {
      out.push(`::warning title=Budget above ${WARN_PERCENT}%::${row.name} uses ${Math.round(row.percent)}% of its budget (${amount(row.value, row.unit)} of ${amount(row.budget, row.unit)}; ${row.id}). Reduce it or raise the budget with a reason (docs/quality.md "Changing a budget").`)
    }
  }
  return out
}

/** A workflow command's message must stay on one line. */
function oneLine(text: string): string {
  return text.replace(/[\r\n]+/g, ' ').trim()
}

export interface ReportArgs {
  current: string[]
  baselineDir: string | null
  noBaselineReason: string | null
  compare: boolean
  title: string
}

export function parseArgs(argv: string[]): ReportArgs {
  const args: ReportArgs = { current: [], baselineDir: null, noBaselineReason: null, compare: true, title: 'Performance and size budgets' }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!
    const [flag, inline] = arg.includes('=') ? [arg.slice(0, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)] : [arg, undefined]
    const value = (): string => {
      const v = inline ?? argv[++i]
      if (v === undefined) throw new Error(`${flag} needs a value`)
      return v
    }
    switch (flag) {
      case '--current': args.current.push(value()); break
      case '--baseline-dir': args.baselineDir = value() || null; break
      case '--no-baseline-reason': args.noBaselineReason = value() || null; break
      case '--compare': {
        const v = value()
        if (v !== 'main' && v !== 'none') throw new Error('--compare is main or none')
        args.compare = v === 'main'
        break
      }
      case '--title': args.title = value(); break
      default: throw new Error(`unknown argument ${arg}`)
    }
  }
  if (args.current.length === 0) throw new Error('give at least one --current <file>')
  return args
}

export interface ReportResult {
  exitCode: number
  /** What goes to the step summary (empty when no file of this run could be read). */
  markdown: string
  /** Lines for stdout: annotations, then the table. */
  stdout: string[]
}

/**
 * The whole report: reads the files, compares, renders. Never throws. A file of this run that is
 * missing or unreadable is an error (exit code 1) naming it; the files that could be read are still
 * shown, so a shard that ran out of time does not hide the numbers that were measured.
 */
export function buildReport(args: ReportArgs): ReportResult {
  const files: ReportFile[] = []
  const errors: string[] = []
  for (const path of args.current) {
    try {
      files.push(readReportFile(path))
    } catch (error) {
      errors.push(oneLine(error instanceof ReportFileError ? error.message : `${path}: ${(error as Error).message}`))
    }
  }
  const errorLines = errors.map(message => `::error title=Performance report::${message} (a file of this run)`)
  if (files.length === 0) return { exitCode: 1, markdown: '', stdout: errorLines }

  const notices: string[] = []
  const rows: Row[] = []
  for (const file of files) {
    let baseline: PerfNumber[] | null | 'none' = 'none'
    if (args.compare) {
      const reason = baselineMissing(args, file.name)
      if (reason) {
        baseline = null
        notices.push(reason)
      } else {
        try {
          const base = parseReportFile(readFileSync(join(args.baselineDir!, file.name), 'utf-8'), join(args.baselineDir!, file.name))
          if (base.platform && file.platform && base.platform !== file.platform) {
            // Numbers only compare within the same CI job (docs/quality.md "Trend report")
            baseline = null
            notices.push(`main's ${file.name} is from ${base.platform}, this run's from ${file.platform}`)
          } else {
            baseline = base.numbers
          }
        } catch (error) {
          baseline = null
          notices.push(`main's ${file.name} could not be read (${(error as Error).message})`)
        }
      }
    }
    rows.push(...compareNumbers(file.numbers, baseline))
  }

  const platform = files.find(f => f.platform)?.platform
  const title = platform ? `${args.title} (${platform})` : args.title
  let markdown = renderTable(title, rows)
  const stdout = [...errorLines, ...budgetWarnings(rows)]
  for (const message of errors) markdown += `\n> **Not measured in this run:** ${message}\n`
  for (const notice of [...new Set(notices)]) {
    stdout.push(`::notice title=No baseline from main::${oneLine(notice)}`)
    markdown += `\n> No baseline from main: ${oneLine(notice)}\n`
  }
  stdout.push(markdown)
  return { exitCode: errors.length > 0 ? 1 : 0, markdown, stdout }
}

/** Why there is no baseline file for `name`, or null when there is one to read. */
function baselineMissing(args: ReportArgs, name: string): string | null {
  if (args.noBaselineReason) return args.noBaselineReason
  if (!args.baselineDir) return 'no main run to compare with was given'
  if (!existsSync(args.baselineDir)) return `the baseline folder ${args.baselineDir} does not exist (the download from main did not happen or failed)`
  if (!existsSync(join(args.baselineDir, name))) return `main's artifact has no ${name}`
  return null
}

function main(): void {
  let args: ReportArgs
  try {
    args = parseArgs(process.argv.slice(2))
  } catch (error) {
    console.error(`perf-report: ${(error as Error).message}`)
    process.exit(2)
  }
  const result = buildReport(args)
  for (const line of result.stdout) console.log(line)
  const summary = process.env.GITHUB_STEP_SUMMARY
  if (summary && result.markdown) appendFileSync(summary, `${result.markdown}\n`)
  process.exit(result.exitCode)
}

if (import.meta.main) main()
