/**
 * The `dependencies` job of .github/workflows/security.yml (OPS-05 step 2): known vulnerabilities in what the
 * cloud deployables run with. Bun 1.3.10's `bun audit` has no flag that leaves out development dependencies,
 * and OSV-Scanner reads the whole `bun.lock`, so both reports are kept to the production dependencies of
 * apps/platform-api, apps/cloud-runner, apps/web, apps/relay, apps/own-machine, apps/agent-runtime and apps/agent-console, found by the dependency walk of
 * scripts/licenses/collect.ts (`productionDependencies`).
 *
 *   bun audit --json --audit-level=high > bun-audit.json
 *   osv-scanner scan source --lockfile bun.lock --format json --output osv.json
 *   bun scripts/security/audit-deployables.ts --bun-audit bun-audit.json --osv osv.json \
 *     [--baseline base-findings.json] [--findings findings.json] [--entries apps/platform-api,apps/cloud-runner,...]
 *     [--root <checkout>]   # another checkout with its own node_modules, such as the pull request's base
 *
 * A finding is a high or critical advisory, with a fixed version, that affects an installed production
 * package. Accepted ones are listed in security/dependency-exceptions.json (owner, reason, Aryan's approval,
 * an expiry at most 90 days ahead; docs/security/vulnerability-management.md, "Exceptions").
 *
 * Exit codes: 0 nothing to fix; 1 findings (with --baseline, only findings that the baseline, the pull
 * request's base, does not have); 2 a report is missing or unreadable, or the exceptions file is invalid, so a
 * tool that did not run never passes.
 */

import { existsSync, readFileSync } from 'fs'
import { join, resolve } from 'path'
import { productionDependencies, type ProductionPackage } from '../licenses/collect'
import { appendSummary, escapeCell, type Finding, readFindings, readReport, ReportError, writeFindings } from './findings'

export const DEFAULT_ENTRIES = ['apps/platform-api', 'apps/cloud-runner', 'apps/web', 'apps/relay', 'apps/own-machine', 'apps/terminal', 'apps/agent-runtime', 'apps/agent-console']
export const EXCEPTIONS_FILE = 'security/dependency-exceptions.json'
export const MAX_EXCEPTION_DAYS = 90

export type Severity = 'critical' | 'high' | 'moderate' | 'low' | 'unknown'
const BLOCKING: Severity[] = ['critical', 'high']

export interface Advisory {
  /** GHSA id when the report has one, else the report's own id. */
  id: string
  package: string
  severity: Severity
  /** bun audit: the vulnerable range of the advisory. */
  vulnerableRange?: string
  /** OSV-Scanner: the installed version it was reported for. */
  version?: string
  /** A version that is not affected exists. */
  hasFix: boolean
  /** The first fixed version, when the report says. */
  fixedIn?: string
  source: 'bun audit' | 'osv-scanner'
}

export interface DependencyFinding {
  id: string
  package: string
  version: string
  severity: Severity
  fixedIn?: string
  sources: Array<Advisory['source']>
  chain: string[]
}

export interface DependencyException {
  advisory: string
  package: string
  owner: string
  reason: string
  approved_by: string
  expires: string
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function severityOf(value: unknown): Severity {
  const text = String(value ?? '').toLowerCase()
  if (text === 'critical' || text === 'high' || text === 'moderate' || text === 'low') return text
  if (text === 'medium') return 'moderate'
  return 'unknown'
}

/** CVSS base score to severity (CVSS 3.1 and 4.0 use the same bands). */
export function severityOfScore(score: number): Severity {
  if (!(score > 0)) return 'unknown'
  if (score >= 9) return 'critical'
  if (score >= 7) return 'high'
  if (score >= 4) return 'moderate'
  return 'low'
}

function ghsaFrom(...candidates: unknown[]): string | undefined {
  for (const candidate of candidates.flat()) {
    const match = String(candidate ?? '').match(/GHSA(?:-[23456789cfghjmpqrvwx]{4}){3}/)
    if (match) return match[0]
  }
  return undefined
}

/** A range that a very high version still satisfies has no fixed version yet. */
export function rangeHasFix(range: string): boolean {
  try {
    return !Bun.semver.satisfies('999999.0.0', range)
  } catch {
    return false
  }
}

/** `bun audit --json`: `{ "<package>": [{ id, url, title, severity, vulnerable_versions, cvss }] }`. */
export function parseBunAudit(report: unknown): Advisory[] {
  if (!isObject(report)) throw new ReportError('the bun audit report is not a JSON object')
  const advisories: Advisory[] = []
  for (const [name, list] of Object.entries(report)) {
    if (!Array.isArray(list)) throw new ReportError(`the bun audit report's entry for ${name} is not a list`)
    for (const entry of list.filter(isObject)) {
      const range = String(entry.vulnerable_versions ?? '')
      advisories.push({
        id: ghsaFrom(entry.url, entry.github_advisory_id) ?? String(entry.id ?? 'unknown'),
        package: name,
        severity: severityOf(entry.severity),
        vulnerableRange: range,
        hasFix: range !== '' && rangeHasFix(range),
        source: 'bun audit',
      })
    }
  }
  return advisories
}

function semverOrder(a: string, b: string): number {
  try {
    return Bun.semver.order(a, b)
  } catch {
    return a.localeCompare(b)
  }
}

interface OsvEvent {
  introduced?: string
  fixed?: string
}

/** OSV-Scanner's `--format json`: `results[].packages[]` with `package`, `vulnerabilities` and `groups`. */
export function parseOsv(report: unknown): Advisory[] {
  if (!isObject(report) || !Array.isArray(report.results)) throw new ReportError('the OSV-Scanner report has no results list')
  const advisories: Advisory[] = []
  for (const result of report.results.filter(isObject)) {
    for (const pkg of (Array.isArray(result.packages) ? result.packages : []).filter(isObject)) {
      const info = isObject(pkg.package) ? pkg.package : {}
      if (info.ecosystem !== undefined && info.ecosystem !== 'npm') continue
      const name = String(info.name ?? '')
      const version = String(info.version ?? '')
      const groups = (Array.isArray(pkg.groups) ? pkg.groups : []).filter(isObject)
      for (const vuln of (Array.isArray(pkg.vulnerabilities) ? pkg.vulnerabilities : []).filter(isObject)) {
        const id = String(vuln.id ?? '')
        const aliases = Array.isArray(vuln.aliases) ? vuln.aliases : []
        const group = groups.find(g => Array.isArray(g.ids) && g.ids.includes(id))
        const databaseSeverity = isObject(vuln.database_specific) ? severityOf(vuln.database_specific.severity) : 'unknown'
        const severity = databaseSeverity !== 'unknown' ? databaseSeverity : severityOfScore(Number(group?.max_severity))
        const fixes: string[] = []
        for (const affected of (Array.isArray(vuln.affected) ? vuln.affected : []).filter(isObject)) {
          const affectedPackage = isObject(affected.package) ? affected.package : {}
          if (affectedPackage.name !== undefined && affectedPackage.name !== name) continue
          for (const range of (Array.isArray(affected.ranges) ? affected.ranges : []).filter(isObject)) {
            for (const event of (Array.isArray(range.events) ? range.events : []).filter(isObject) as OsvEvent[]) {
              if (typeof event.fixed === 'string' && event.fixed) fixes.push(event.fixed)
            }
          }
        }
        const later = fixes.filter(f => semverOrder(f, version) > 0).sort(semverOrder)
        advisories.push({
          id: ghsaFrom(id, aliases, group?.ids, group?.aliases) ?? id,
          package: name,
          severity,
          version,
          hasFix: later.length > 0,
          fixedIn: later[0],
          source: 'osv-scanner',
        })
      }
    }
  }
  return advisories
}

/** The blocking advisories (high or critical, with a fix) that affect an installed production package. */
export function findDependencyFindings(advisories: Advisory[], packages: ProductionPackage[]): DependencyFinding[] {
  const byName = new Map<string, ProductionPackage[]>()
  for (const pkg of packages) byName.set(pkg.name, [...(byName.get(pkg.name) ?? []), pkg])
  const found = new Map<string, DependencyFinding>()
  for (const advisory of advisories) {
    if (!BLOCKING.includes(advisory.severity) || !advisory.hasFix) continue
    for (const pkg of byName.get(advisory.package) ?? []) {
      const affected = advisory.version !== undefined
        ? advisory.version === pkg.version
        : (() => {
            try {
              return Bun.semver.satisfies(pkg.version, advisory.vulnerableRange ?? '')
            } catch {
              return false
            }
          })()
      if (!affected) continue
      const key = `${advisory.id}|${pkg.name}|${pkg.version}`
      const existing = found.get(key)
      if (existing) {
        if (!existing.sources.includes(advisory.source)) existing.sources.push(advisory.source)
        if (BLOCKING.indexOf(advisory.severity) < BLOCKING.indexOf(existing.severity)) existing.severity = advisory.severity
        existing.fixedIn ??= advisory.fixedIn
        if (pkg.chain.length < existing.chain.length) existing.chain = pkg.chain
      } else {
        found.set(key, { id: advisory.id, package: pkg.name, version: pkg.version, severity: advisory.severity, fixedIn: advisory.fixedIn, sources: [advisory.source], chain: pkg.chain })
      }
    }
  }
  return [...found.values()].sort((a, b) => a.package.localeCompare(b.package) || a.version.localeCompare(b.version) || a.id.localeCompare(b.id))
}

const DAY_MS = 24 * 60 * 60 * 1000

/** Problems with the exceptions file: each entry needs every field and an expiry at most 90 days ahead. */
export function exceptionProblems(exceptions: unknown, now: Date): string[] {
  if (!Array.isArray(exceptions)) return [`${EXCEPTIONS_FILE} must be a JSON list`]
  const problems: string[] = []
  exceptions.forEach((entry, index) => {
    const at = `${EXCEPTIONS_FILE} entry ${index + 1}`
    if (!isObject(entry)) return problems.push(`${at} is not an object`)
    for (const field of ['advisory', 'package', 'owner', 'reason', 'approved_by', 'expires'] as const) {
      if (typeof entry[field] !== 'string' || !String(entry[field]).trim()) problems.push(`${at} has no ${field}`)
    }
    const expires = typeof entry.expires === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(entry.expires) ? new Date(`${entry.expires}T23:59:59Z`) : undefined
    if (typeof entry.expires === 'string' && !expires) problems.push(`${at}: expires must be a date such as 2027-01-31`)
    if (expires && expires.getTime() - now.getTime() > MAX_EXCEPTION_DAYS * DAY_MS) problems.push(`${at}: expires is more than ${MAX_EXCEPTION_DAYS} days ahead`)
  })
  return problems
}

/** Splits findings into the ones an unexpired exception covers and the rest. */
export function applyExceptions(findings: DependencyFinding[], exceptions: DependencyException[], now: Date) {
  const active = exceptions.filter(e => new Date(`${e.expires}T23:59:59Z`).getTime() >= now.getTime())
  const excepted: DependencyFinding[] = []
  const open: DependencyFinding[] = []
  for (const finding of findings) {
    if (active.some(e => e.advisory === finding.id && e.package === finding.package)) excepted.push(finding)
    else open.push(finding)
  }
  const expired = exceptions.filter(e => !active.includes(e)).map(e => `${e.advisory} (${e.package}) expired on ${e.expires}`)
  return { open, excepted, expired }
}

export function toFindings(findings: DependencyFinding[]): Finding[] {
  return findings.map(f => ({ job: 'dependencies', rule: f.id, file: `bun.lock (${f.package}@${f.version})` }))
}

/** The advisory and the package, without the version: a change that only moves to another affected version adds nothing. */
export function baselineKey(finding: Finding): string {
  return `${finding.rule}|${finding.file.replace(/@[^@()]*\)$/, ')')}`
}

export function report(findings: DependencyFinding[], options: { excepted: number; expired: string[]; baselineKnown: number; skippedEntries: string[] }): string {
  const lines = [`### dependencies: ${findings.length} finding${findings.length === 1 ? '' : 's'}`, '']
  if (findings.length > 0) {
    lines.push('| Package | Advisory | Severity | Fixed in | Found by | Pulled in by |', '|---|---|---|---|---|---|')
    for (const f of findings) {
      lines.push(`| \`${escapeCell(f.package)}@${escapeCell(f.version)}\` | ${escapeCell(f.id)} | ${f.severity} | ${escapeCell(f.fixedIn ?? 'a later version')} | ${f.sources.join(', ')} | ${escapeCell(f.chain.join(' > '))} |`)
    }
    lines.push('')
  }
  if (options.baselineKnown > 0) lines.push(`${options.baselineKnown} more on the base branch already (not caused by this change; the nightly issue tracks them).`)
  if (options.excepted > 0) lines.push(`${options.excepted} covered by an exception in ${EXCEPTIONS_FILE}.`)
  for (const expired of options.expired) lines.push(`Exception ${expired}: renew it with a new row or fix the finding.`)
  for (const entry of options.skippedEntries) lines.push(`${entry} does not exist yet; nothing of it was checked.`)
  return lines.join('\n')
}

function argument(args: string[], name: string): string | undefined {
  const index = args.indexOf(name)
  return index >= 0 ? args[index + 1] : undefined
}

export interface RunOptions {
  root: string
  bunAudit?: string
  osv?: string
  baseline?: string
  findingsOut?: string
  entries: string[]
  now: Date
  print: (line: string) => void
}

/** The CLI without process.exit: returns the exit code. */
export function run(options: RunOptions): number {
  try {
    if (!options.bunAudit && !options.osv) throw new ReportError('give --bun-audit, --osv or both')
    const advisories = [
      ...(options.bunAudit ? parseBunAudit(readReport(options.bunAudit)) : []),
      ...(options.osv ? parseOsv(readReport(options.osv)) : []),
    ]
    const exceptionsPath = join(options.root, EXCEPTIONS_FILE)
    const exceptions = existsSync(exceptionsPath) ? (JSON.parse(readFileSync(exceptionsPath, 'utf-8')) as unknown) : []
    const problems = exceptionProblems(exceptions, options.now)
    if (problems.length > 0) throw new ReportError(problems.join('; '))

    const present = options.entries.filter(entry => existsSync(join(options.root, entry, 'package.json')))
    const skippedEntries = options.entries.filter(entry => !present.includes(entry))
    const packages = productionDependencies(options.root, present.map(entry => join(options.root, entry)))
    const { open, excepted, expired } = applyExceptions(findDependencyFindings(advisories, packages), exceptions as DependencyException[], options.now)

    const known = options.baseline ? new Set(readFindings(options.baseline).map(baselineKey)) : new Set<string>()
    const fresh = open.filter(f => !known.has(baselineKey(toFindings([f])[0]!)))
    if (options.findingsOut) writeFindings(options.findingsOut, toFindings(open))
    const text = report(fresh, { excepted: excepted.length, expired, baselineKnown: open.length - fresh.length, skippedEntries })
    appendSummary(text)
    options.print(text)
    options.print(`Checked ${packages.length} production packages of ${present.join(', ') || 'no entry'} against ${advisories.length} advisories.`)
    return fresh.length > 0 ? 1 : 0
  } catch (error) {
    options.print(`::error::dependencies: ${(error as Error).message}`)
    return 2
  }
}

if (import.meta.main) {
  const args = process.argv.slice(2)
  const entries = argument(args, '--entries')
  const root = argument(args, '--root')
  process.exit(
    run({
      root: root ? resolve(root) : resolve(import.meta.dir, '..', '..'),
      bunAudit: argument(args, '--bun-audit'),
      osv: argument(args, '--osv'),
      baseline: argument(args, '--baseline'),
      findingsOut: argument(args, '--findings'),
      entries: entries ? entries.split(',').filter(Boolean) : DEFAULT_ENTRIES,
      now: new Date(),
      print: line => console.log(line),
    }),
  )
}
