/**
 * Findings of the security scans (.github/workflows/security.yml, OPS-05 step 2), reduced to what may be
 * shown anywhere: the job, the rule and the file. Never a secret, a matched line, a payload or a message
 * from the tool. Each job writes its findings with this script; the nightly `report` job reads them all
 * (scripts/security/scan-report.ts) and keeps the "Security scan findings" issue up to date.
 *
 *   bun scripts/security/findings.ts <semgrep|gitleaks|trivy> <job> <tool-report.json> <findings.json>
 *
 * It writes <findings.json> (a sorted list of { job, rule, file }) and, when GITHUB_STEP_SUMMARY is set,
 * a table in the job summary. It exits 2 when the tool's report is missing or not the expected JSON, so a
 * tool that did not run cannot look like a clean result.
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { dirname } from 'path'

export const JOBS = ['sast', 'custom-rules', 'dependencies', 'secrets', 'workflows', 'iac'] as const
export type Job = (typeof JOBS)[number]

export interface Finding {
  job: Job
  rule: string
  file: string
}

export class ReportError extends Error {}

const MAX_FIELD = 200

/** One line of plain text, at most 200 characters, with nothing that can break a Markdown table or comment. */
export function clean(value: unknown): string {
  const text = typeof value === 'string' ? value : value === undefined || value === null ? '' : String(value)
  const line = text.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()
  return line.length > MAX_FIELD ? `${line.slice(0, MAX_FIELD - 1)}…` : line
}

export function isJob(value: string): value is Job {
  return (JOBS as readonly string[]).includes(value)
}

export function findingKey(finding: Finding): string {
  return `${finding.job}|${finding.rule}|${finding.file}`
}

/** Sorted and without duplicates (two hits of one rule in one file are one finding). */
export function normalise(findings: Finding[]): Finding[] {
  const byKey = new Map<string, Finding>()
  for (const f of findings) {
    const finding = { job: f.job, rule: clean(f.rule) || '(no rule)', file: clean(f.file) || '(no file)' }
    byKey.set(findingKey(finding), finding)
  }
  return [...byKey.values()].sort((a, b) => findingKey(a).localeCompare(findingKey(b)))
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Semgrep's `--json-output`: `results[].check_id` and `.path`. Custom rules drop the folder prefix of their id. */
export function fromSemgrep(report: unknown, job: Job): Finding[] {
  if (!isObject(report) || !Array.isArray(report.results)) throw new ReportError('not a Semgrep JSON report (no results list)')
  return normalise(
    report.results.filter(isObject).map(result => ({
      job,
      rule: String(result.check_id ?? '').replace(/^security\.semgrep\./, ''),
      file: String(result.path ?? ''),
    })),
  )
}

/** gitleaks' `--report-format json`: a list with `RuleID` and `File`. `Secret`, `Match` and `Line` are never read. */
export function fromGitleaks(report: unknown, job: Job = 'secrets'): Finding[] {
  if (!Array.isArray(report)) throw new ReportError('not a gitleaks JSON report (expected a list)')
  return normalise(report.filter(isObject).map(entry => ({ job, rule: String(entry.RuleID ?? ''), file: String(entry.File ?? '') })))
}

/** Trivy's `--format json` for `trivy config`: failed misconfigurations of `Results[]`. */
export function fromTrivy(report: unknown, job: Job = 'iac'): Finding[] {
  if (!isObject(report)) throw new ReportError('not a Trivy JSON report')
  const results = Array.isArray(report.Results) ? report.Results.filter(isObject) : []
  const findings: Finding[] = []
  for (const result of results) {
    const misconfigurations = Array.isArray(result.Misconfigurations) ? result.Misconfigurations.filter(isObject) : []
    for (const m of misconfigurations) {
      if (m.Status !== undefined && m.Status !== 'FAIL') continue
      findings.push({ job, rule: String(m.ID ?? m.AVDID ?? ''), file: String(result.Target ?? '') })
    }
  }
  return normalise(findings)
}

export function escapeCell(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/`/g, "'")
}

/** A Markdown table of at most `limit` rows. */
export function findingsTable(findings: Finding[], limit = 100): string {
  if (findings.length === 0) return 'No findings.'
  const rows = findings.slice(0, limit).map(f => `| ${f.job} | \`${escapeCell(f.rule)}\` | \`${escapeCell(f.file)}\` |`)
  const more = findings.length > limit ? `\n\n…and ${findings.length - limit} more (see the job's findings file).` : ''
  return ['| Job | Rule | File |', '|---|---|---|', ...rows].join('\n') + more
}

export function readReport(path: string): unknown {
  if (!existsSync(path)) throw new ReportError(`${path} does not exist: the tool did not write its report`)
  const text = readFileSync(path, 'utf-8')
  try {
    return JSON.parse(text)
  } catch {
    throw new ReportError(`${path} is not JSON`)
  }
}

export function writeFindings(path: string, findings: Finding[]): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${JSON.stringify(normalise(findings), null, 2)}\n`)
}

/** Reads a findings file written by writeFindings, checking its shape. */
export function readFindings(path: string): Finding[] {
  const data = readReport(path)
  if (!Array.isArray(data)) throw new ReportError(`${path} is not a findings list`)
  return normalise(
    data.map(entry => {
      if (!isObject(entry) || typeof entry.job !== 'string' || !isJob(entry.job)) throw new ReportError(`${path} has an entry without a known job`)
      return { job: entry.job, rule: String(entry.rule ?? ''), file: String(entry.file ?? '') }
    }),
  )
}

export function summarise(job: Job, findings: Finding[]): string {
  return `### ${job}: ${findings.length} finding${findings.length === 1 ? '' : 's'}\n\n${findingsTable(findings)}\n`
}

export function appendSummary(text: string): void {
  const file = process.env.GITHUB_STEP_SUMMARY
  if (file) appendFileSync(file, `${text}\n`)
}

const PARSERS: Record<string, (report: unknown, job: Job) => Finding[]> = {
  semgrep: fromSemgrep,
  gitleaks: fromGitleaks,
  trivy: fromTrivy,
}

if (import.meta.main) {
  const [format, job, input, output] = process.argv.slice(2)
  const parse = format ? PARSERS[format] : undefined
  if (!parse || !job || !isJob(job) || !input || !output) {
    console.error('usage: bun scripts/security/findings.ts <semgrep|gitleaks|trivy> <job> <tool-report.json> <findings.json>')
    process.exit(64)
  }
  try {
    const findings = parse(readReport(input), job)
    writeFindings(output, findings)
    appendSummary(summarise(job, findings))
    console.log(`${job}: ${findings.length} finding(s) written to ${output}`)
  } catch (error) {
    console.error(`::error::${job}: ${(error as Error).message}`)
    process.exit(2)
  }
}
