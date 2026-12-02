/**
 * OPS-10: the parts of the launch gate read from the repository: the threat model, the pen test record, runbooks,
 * the drill log, the ADRs, the alert rules and the stage line of docs/launch/<product>.md. A file that does not exist
 * yet answers "unknown", naming the issue that adds it.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { daysBetween, fail, pass, unknown, type GateContext, type GateResult, type Stage, STAGES } from '../types'
import { issuesClosed } from './github'

export function readRepoFile(ctx: Pick<GateContext, 'repoRoot'>, path: string): string | null {
  const full = join(ctx.repoRoot, path)
  return existsSync(full) ? readFileSync(full, 'utf8') : null
}

/** The rows of the first Markdown table after `heading` (or of the whole text), as cells. */
export function tableRows(text: string, header: RegExp): string[][] {
  const lines = text.split(/\r?\n/)
  const start = lines.findIndex((l) => l.startsWith('|') && header.test(l))
  if (start < 0) return []
  const rows: string[][] = []
  for (const line of lines.slice(start + 2)) {
    if (!line.startsWith('|')) break
    rows.push(line.replace(/^\||\|$/g, '').split('|').map((c) => c.trim()))
  }
  return rows
}

const PLAN_ID = /\b([A-Z]{2,4}-\d{2})\b/g

/** G07: every threat-model row marked `blocking`: the issues owning its mitigation are closed. */
export async function threatModelBlocking(ctx: GateContext): Promise<GateResult> {
  const text = readRepoFile(ctx, 'docs/security/threat-model.md')
  if (text === null) return unknown('docs/security/threat-model.md does not exist (OPS-05)')
  const rows = tableRows(text, /\|\s*#\s*\|\s*Threat\s*\|.*\|\s*Launch\s*\|/)
  if (rows.length === 0) return unknown('docs/security/threat-model.md has no threat table with a Launch column')
  const blocking = rows.filter((r) => /blocking/i.test(r[r.length - 1] ?? '') && !/after launch/i.test(r[r.length - 1] ?? ''))
  const owners = new Set<string>()
  for (const row of blocking) for (const m of (row[3] ?? '').matchAll(PLAN_ID)) owners.add(m[1]!)
  if (owners.size === 0) return fail(`${blocking.length} launch-blocking threats name no owning issue`)
  const result = await issuesClosed(ctx, [...owners].sort(), `the owners of ${blocking.length} launch-blocking threats`)
  return result
}

/** `- Key: value` lines of a Markdown summary. */
export function summaryValue(text: string, key: string): string | null {
  const m = new RegExp(`^-\\s+${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:\\s*(.+)$`, 'm').exec(text)
  const value = m?.[1]?.trim() ?? null
  return value && !/^not set$/i.test(value) ? value : null
}

const DAY = /(\d{4}-\d{2}-\d{2})/

/** The current stage of a product: the "Current stage" line of docs/launch/<product>.md. */
export function currentStage(ctx: GateContext): Stage | 'internal' | null {
  const text = readRepoFile(ctx, `docs/launch/${ctx.product}.md`)
  const line = text ? /^Current stage:\s*(.+)$/m.exec(text)?.[1] ?? '' : ''
  const found = STAGES.find((s) => new RegExp(`\\b${s}\\b`, 'i').test(line))
  if (found) return found
  if (/internal/i.test(line)) return 'internal'
  return null
}

/** G08 and S05: the pen test record (OPS-15's docs/security/pentest.md): no open critical or high finding after the retest, and still due. */
export function pentestRecord(ctx: GateContext, product: 'cloud' | 'specs'): GateResult {
  const text = readRepoFile(ctx, 'docs/security/pentest.md')
  if (text === null) return unknown('docs/security/pentest.md does not exist (OPS-15)')
  const letterKey = product === 'specs' ? 'Specs retest letter date' : 'Retest letter date'
  const letter = summaryValue(text, letterKey)
  if (!letter) return fail(`${letterKey}: not set in docs/security/pentest.md (OPS-15)`)
  const letterDay = DAY.exec(letter)?.[1]
  if (!letterDay) return fail(`${letterKey} "${letter}" is not a date`)
  // The findings table's "Open after the retest" row: Critical and High must be 0
  const open = tableRows(text, /\|\s*\|?\s*Critical\s*\|\s*High\s*\|/i).find((r) => /open after the retest/i.test(r[0] ?? ''))
  const critical = Number(open?.[1])
  const high = Number(open?.[2])
  if (!open || !Number.isFinite(critical) || !Number.isFinite(high)) return fail('docs/security/pentest.md: "Open after the retest" has no Critical and High counts')
  if (critical > 0 || high > 0) return fail(`after the retest: ${critical} critical and ${high} high findings open`)
  const stage = currentStage(ctx)
  const beforeBeta = stage === null || stage === 'internal'
  if (beforeBeta) {
    const age = daysBetween(letterDay, ctx.now)
    if (age > 90) return fail(`the retest letter is dated ${letterDay}, ${Math.floor(age)} days ago (at most 90 before the closed beta)`)
    return pass(`retest letter ${letterDay}, 0 critical or high open`, 'docs/security/pentest.md')
  }
  const due = DAY.exec(summaryValue(text, 'Next full test due') ?? '')?.[1]
  if (!due) return fail('docs/security/pentest.md: "Next full test due" is not set')
  if (Date.parse(`${due}T23:59:59Z`) < ctx.now.getTime()) return fail(`the next full test was due on ${due}`)
  return pass(`retest letter ${letterDay}, 0 critical or high open, next test due ${due}`, 'docs/security/pentest.md')
}

/** A file that must exist (and, optionally, must not contain `forbidden`). */
export function fileHolds(ctx: GateContext, path: string, owner: string, forbidden?: RegExp, forbiddenWhy?: string): GateResult {
  const text = readRepoFile(ctx, path)
  if (text === null) return unknown(`${path} does not exist yet (${owner})`)
  if (forbidden && forbidden.test(text)) return fail(`${path}: ${forbiddenWhy ?? `contains ${forbidden}`}`)
  return pass(`${path} is in place`, path)
}

/** G12: every paging alert rule names a runbook that exists. */
export function pagingRunbooks(ctx: GateContext): GateResult {
  const dir = join(ctx.repoRoot, 'infra', 'observability', 'alerts')
  if (!existsSync(dir)) return unknown('infra/observability/alerts does not exist (OPS-04)')
  const problems: string[] = []
  let paging = 0
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.yaml')).sort()) {
    for (const rule of alertRules(readFileSync(join(dir, file), 'utf8'))) {
      if (rule.severity !== 'page') continue
      paging++
      const runbook = rule.runbook
      const path = runbook ? /docs\/runbooks\/[\w./-]+\.md/.exec(runbook)?.[0] : undefined
      if (!path) problems.push(`${rule.name} has no runbook`)
      else if (!existsSync(join(ctx.repoRoot, path))) problems.push(`${rule.name}: ${path} does not exist`)
    }
  }
  if (paging === 0) return fail('no paging alert rule found in infra/observability/alerts')
  return problems.length === 0 ? pass(`${paging} paging alerts, each with its runbook`, 'infra/observability/alerts') : fail(problems.slice(0, 5).join('; '))
}

export interface AlertRule {
  name: string
  expr: string
  severity: string | null
  runbook: string | null
}

/** The alert rules of a Prometheus rule file (only what the gate reads: name, expression, severity, runbook). */
export function alertRules(yaml: string): AlertRule[] {
  const rules: AlertRule[] = []
  let current: AlertRule | null = null
  let inExpr = false
  for (const line of yaml.split(/\r?\n/)) {
    const alert = /^\s*-\s+alert:\s*(\S+)/.exec(line)
    if (alert) {
      current = { name: alert[1]!, expr: '', severity: null, runbook: null }
      rules.push(current)
      inExpr = false
      continue
    }
    if (!current) continue
    const expr = /^\s+expr:\s*(.*)$/.exec(line)
    if (expr) {
      current.expr = expr[1]!.replace(/^[|>]-?\s*$/, '')
      inExpr = /^[|>]/.test(expr[1]!.trim())
      continue
    }
    // `severity: page` on its own line, or in a flow map (`labels: { severity: page, owner: OPS-04 }`)
    const severity = /(?:^\s+|[{,]\s*)severity:\s*["']?(\w+)/.exec(line)
    if (severity) {
      current.severity = severity[1]!
      inExpr = false
      if (!/runbook/.test(line)) continue
    }
    const runbook = /(?:^\s+|[{,]\s*)runbook(?:_url)?:\s*["']?([^"'\s,}]+)/.exec(line)
    if (runbook) {
      current.runbook = runbook[1]!
      inExpr = false
      continue
    }
    if (inExpr && /^\s{8,}\S/.test(line)) current.expr += ` ${line.trim()}`
    else if (/^\s+\w+:/.test(line)) inExpr = false
  }
  return rules
}

/** G22: alert rules whose expressions read each of `metrics` exist. */
export function alertsOn(ctx: GateContext, wanted: Array<{ label: string; metric: RegExp }>, owner: string): GateResult {
  const dir = join(ctx.repoRoot, 'infra', 'observability', 'alerts')
  if (!existsSync(dir)) return unknown(`infra/observability/alerts does not exist (${owner})`)
  const rules = readdirSync(dir).filter((f) => f.endsWith('.yaml')).flatMap((f) => alertRules(readFileSync(join(dir, f), 'utf8')))
  const missing = wanted.filter((w) => !rules.some((r) => w.metric.test(r.expr))).map((w) => w.label)
  return missing.length === 0 ? pass(`alert rules for ${wanted.map((w) => w.label).join(' and ')} exist`) : fail(`no alert rule for ${missing.join(' or ')} (${owner})`)
}

/** Dated entries (`YYYY-MM-DD` anywhere on a line matching `filter`) of a log file; the newest within `days`? */
export function loggedWithin(ctx: GateContext, path: string, owner: string, filter: RegExp, days: number, label: string): GateResult {
  const text = readRepoFile(ctx, path)
  if (text === null) return unknown(`${path} does not exist yet (${owner})`)
  const dates = text
    .split(/\r?\n/)
    .filter((l) => l.startsWith('|') && filter.test(l))
    .map((l) => DAY.exec(l)?.[1])
    .filter((d): d is string => Boolean(d))
    .sort()
  const newest = dates[dates.length - 1]
  if (!newest) return fail(`${path} logs no ${label}`)
  const age = daysBetween(newest, ctx.now)
  return age <= days ? pass(`${label} on ${newest}`, path) : fail(`the last ${label} was on ${newest}, ${Math.floor(age)} days ago (at most ${days}, ${owner})`)
}

/** G14: drill log rows of `scenario` within `days` that met their target (RPO and RTO columns say "met" or give times within target). */
export function drillWithin(ctx: GateContext, scenario: RegExp, label: string, days: number): GateResult {
  const path = 'docs/runbooks/dr-drill-log.md'
  const text = readRepoFile(ctx, path)
  if (text === null) return unknown(`${path} does not exist yet (OPS-06 M3)`)
  const rows = tableRows(text, /\|\s*Date\s*\|/i)
  const header = text.split(/\r?\n/).find((l) => l.startsWith('|') && /\|\s*Date\s*\|/i.test(l))!
  const cols = header.replace(/^\||\|$/g, '').split('|').map((c) => c.trim().toLowerCase())
  const at = (name: RegExp) => cols.findIndex((c) => name.test(c))
  const [dateCol, scenarioCol, resultCol] = [at(/^date/), at(/scenario|drill/), at(/met|result|target/)]
  if (dateCol < 0 || scenarioCol < 0) return fail(`${path}: the table needs Date and Scenario columns`)
  const matching = rows.filter((r) => scenario.test(r[scenarioCol] ?? '') && DAY.test(r[dateCol] ?? '')).sort((a, b) => (a[dateCol]! < b[dateCol]! ? 1 : -1))
  const newest = matching[0]
  if (!newest) return fail(`${path} logs no ${label} (OPS-06)`)
  const day = DAY.exec(newest[dateCol]!)![1]!
  const age = daysBetween(day, ctx.now)
  if (age > days) return fail(`the last ${label} was on ${day}, ${Math.floor(age)} days ago (at most ${days}, OPS-06)`)
  if (resultCol >= 0 && !/\b(met|yes|pass(ed)?)\b/i.test(newest[resultCol] ?? '')) return fail(`the ${label} of ${day} did not meet its target: ${newest[resultCol]}`)
  return pass(`${label} on ${day}`, path)
}

/** G20: each decision's ADR has `Status: Accepted`. */
export function adrsAccepted(ctx: GateContext, decisions: string[]): GateResult {
  const dir = join(ctx.repoRoot, 'docs', 'adr')
  if (!existsSync(dir)) return unknown('docs/adr does not exist (FND-01)')
  const status = new Map<string, string>()
  for (const file of readdirSync(dir).filter((f) => /^\d{4}-.+\.md$/.test(f))) {
    const text = readFileSync(join(dir, file), 'utf8')
    const decision = /^-\s+Decision:\s*(D\d+)\s*$/m.exec(text)?.[1]
    const st = /^-\s+Status:\s*(.+)$/m.exec(text)?.[1]?.trim()
    if (decision && st) status.set(decision, st)
  }
  const notAccepted = decisions.filter((d) => !/^Accepted\b/.test(status.get(d) ?? '')).map((d) => `${d} ${status.get(d) ?? 'has no ADR'}`)
  return notAccepted.length === 0 ? pass(`ADRs of ${decisions.join(', ')} accepted`, 'docs/adr') : fail(`not accepted: ${notAccepted.join(', ')}`)
}
