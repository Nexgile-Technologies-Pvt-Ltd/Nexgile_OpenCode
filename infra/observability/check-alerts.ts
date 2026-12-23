#!/usr/bin/env bun
/**
 * Checks the alert rules of `infra/observability/alerts/*.yaml` (OPS-04 step 4, docs/cloud/observability.md "Alerts as
 * code") and the runbooks they name. Every alerting rule must have:
 * - a unique `alert` name across all files;
 * - labels `severity` (`page` or `ticket`) and `owner` (an issue id such as `PLT-01`);
 * - annotations `title`, `summary` and `runbook_url`, a repository path `docs/runbooks/<name>.md` (optionally
 *   `#<heading anchor>`), never an absolute URL;
 * - for a rule that is turned on: an existing runbook with the five sections `RUNBOOK_SECTIONS`, as `## ` headings in
 *   that order (and the anchor, when one is given);
 * - for a rule turned off (`enabled: "false"`): `waits_for`, the issue that turns it on; its runbook may not exist yet;
 * - for an alert another system raises (`delivered_by`: `sentry`, the error tracker, or `cloudwatch`, the cloud
 *   provider's events; OPS-04 M2): turned off, so the ruler never loads it; `waits_for` only while that system's issue is
 *   not on `main`.
 * Every rule, recording rules too, must also not take a range of a selector that picks metrics by a `__name__` regex
 * (`nameRegexRangeProblem`).
 *
 * The files are `infra/observability/alerts/*.yaml` (PromQL, which promtool also checks: `promRuleFiles`) and
 * `infra/observability/alerts/logs/*.yaml` (LogQL rules for the log store's ruler, OPS-04 M2).
 *
 *   bun run infra/observability/check-alerts.ts        prints every problem; exit 1 when there is one
 *
 * scripts/__tests__/runbook-links.test.ts runs it on the repository and on fixtures.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'

export const RUNBOOK_SECTIONS = ['What it means', 'Dashboard', 'First 5 minutes', 'Mitigations', 'When to escalate'] as const
/** The first plan's issues have two digits (`PLT-01`), those of the later plans as many as they need (`SRC-5`). */
export const ISSUE_ID = /^(?:(?:FND|DSK|PLT|RUN|WEB|SPC|SAG|HND|OPS)-\d{2}|(?!FND|DSK|PLT|RUN|WEB|SPC|SAG|HND|OPS)[A-Z]{3}-[1-9]\d?)$/
/** OPS-04 M2: the systems that raise an alert written here but not loaded into the ruler (`delivered_by`). */
export const DELIVERED_BY = ['sentry', 'cloudwatch'] as const
const RUNBOOK_URL = /^docs\/runbooks\/([a-z0-9][a-z0-9-]*)\.md(?:#([a-z0-9-]+))?$/

export interface AlertRule {
  file: string
  group: string
  alert: string
  labels: Record<string, string>
  annotations: Record<string, string>
}

export interface AlertProblem {
  file: string
  alert?: string
  problem: string
}

/**
 * Why `expr` cannot work, when it takes a range of a selector that picks metrics by a `__name__` regex, such as
 * `rate({__name__=~"otelcol_exporter_sent_.*"}[5m])`: every range function but `last_over_time` drops the metric name,
 * so two of the metrics with the same other labels (the collector's spans and log records through one exporter) make
 * the query fail ("vector cannot contain metrics with the same labelset"). A rule then never fires and a panel shows an
 * error, while a test whose series happen to differ passes. Take each metric's range on its own and add them.
 */
export function nameRegexRangeProblem(expr: string): string | undefined {
  const m = /\{[^}]*\b__name__\s*=~[^}]*\}\s*\[/.exec(expr)
  if (!m) return undefined
  const selector = m[0].replace(/\s*\[$/, '')
  if (/\blast_over_time\s*\(\s*$/.test(expr.slice(0, m.index))) return undefined
  return `takes a range of ${selector}, which fails once two of its metrics have the same labels: take each metric's range on its own`
}

/** The alerting rules of one file (recording rules are left out), or the problems that stop it being read. */
export function readAlertFile(path: string): { rules: AlertRule[]; problems: AlertProblem[] } {
  // a log rule file is named with its folder, so `logs/x.yaml` and `x.yaml` stay apart in messages
  const file = basename(dirname(path)) === LOG_RULES_DIR ? `${LOG_RULES_DIR}/${basename(path)}` : basename(path)
  let doc: unknown
  try {
    doc = Bun.YAML.parse(readFileSync(path, 'utf8'))
  } catch (err) {
    return { rules: [], problems: [{ file, problem: `not YAML: ${err instanceof Error ? err.message.split('\n')[0] : String(err)}` }] }
  }
  const groups = (doc as { groups?: unknown } | null)?.groups
  if (!Array.isArray(groups) || groups.length === 0) return { rules: [], problems: [{ file, problem: 'no rule groups' }] }
  const rules: AlertRule[] = []
  const problems: AlertProblem[] = []
  for (const group of groups as Array<{ name?: unknown; rules?: unknown }>) {
    if (!Array.isArray(group.rules)) {
      problems.push({ file, problem: `group ${String(group.name)} has no rules` })
      continue
    }
    for (const rule of group.rules as Array<Record<string, unknown>>) {
      const range = typeof rule.expr === 'string' ? nameRegexRangeProblem(rule.expr) : undefined
      if (range) {
        const name = typeof rule.record === 'string' ? rule.record : typeof rule.alert === 'string' ? rule.alert : undefined
        problems.push({ file, ...(name ? { alert: name } : {}), problem: range })
      }
      if (typeof rule.record === 'string') continue
      if (typeof rule.alert !== 'string' || rule.alert === '') {
        problems.push({ file, problem: `a rule of group ${String(group.name)} is neither a recording nor an alerting rule` })
        continue
      }
      const strings = (value: unknown) => Object.fromEntries(Object.entries((value ?? {}) as Record<string, unknown>).map(([k, v]) => [k, String(v)]))
      rules.push({ file, group: String(group.name), alert: rule.alert, labels: strings(rule.labels), annotations: strings(rule.annotations) })
    }
  }
  return { rules, problems }
}

/** GitHub's anchor of a heading: lower case, spaces to dashes, punctuation dropped. */
export function headingAnchor(heading: string): string {
  return heading.trim().toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, '').replace(/\s/g, '-')
}

/** What is wrong with a runbook's text: a missing section, sections out of order, a missing anchor. */
export function runbookProblems(markdown: string, anchor?: string): string[] {
  const headings = [...markdown.matchAll(/^## (.+)$/gm)].map((m) => m[1]!.trim())
  const problems: string[] = []
  let last = -1
  for (const section of RUNBOOK_SECTIONS) {
    const at = headings.indexOf(section)
    if (at < 0) problems.push(`has no "## ${section}" section`)
    else if (at < last) problems.push(`"## ${section}" is out of order`)
    else last = at
  }
  if (anchor) {
    const anchors = [...markdown.matchAll(/^#{1,6} (.+)$/gm)].map((m) => headingAnchor(m[1]!))
    if (!anchors.includes(anchor)) problems.push(`has no heading for #${anchor}`)
  }
  return problems
}

/** Every problem of the given rule files, the runbooks they name resolved from `repoRoot`. */
export function checkAlerts(files: string[], repoRoot: string): AlertProblem[] {
  const problems: AlertProblem[] = []
  const seen = new Map<string, string>()
  for (const path of files) {
    const { rules, problems: fileProblems } = readAlertFile(path)
    problems.push(...fileProblems)
    for (const rule of rules) {
      const at = (problem: string) => problems.push({ file: rule.file, alert: rule.alert, problem })
      const earlier = seen.get(rule.alert)
      if (earlier) at(`alert name also used in ${earlier}`)
      else seen.set(rule.alert, rule.file)
      const { severity, owner, enabled, waits_for: waitsFor, delivered_by: deliveredBy } = rule.labels
      if (severity !== 'page' && severity !== 'ticket') at(`severity is ${severity === undefined ? 'missing' : JSON.stringify(severity)} (page or ticket)`)
      if (!owner) at('no owner label')
      else if (!ISSUE_ID.test(owner)) at(`owner ${JSON.stringify(owner)} is not an issue id such as PLT-01`)
      for (const key of ['title', 'summary'] as const) if (!rule.annotations[key]) at(`no ${key} annotation`)
      const off = enabled === 'false'
      if (enabled !== undefined && !off) at(`enabled is ${JSON.stringify(enabled)} (only "false" is a value; leave it out for a rule that is on)`)
      if (deliveredBy !== undefined) {
        if (!(DELIVERED_BY as readonly string[]).includes(deliveredBy)) at(`delivered_by is ${JSON.stringify(deliveredBy)} (${DELIVERED_BY.join(' or ')})`)
        if (!off) at('delivered_by another system but not turned off (the ruler would load it)')
      }
      if (waitsFor !== undefined && !ISSUE_ID.test(waitsFor)) at(`waits_for ${JSON.stringify(waitsFor)} is not an issue id such as PLT-01`)
      else if (off && deliveredBy === undefined && !waitsFor) at('turned off without waits_for naming the issue that turns it on')
      const url = rule.annotations.runbook_url
      if (!url) {
        at('no runbook_url')
        continue
      }
      const match = RUNBOOK_URL.exec(url)
      if (!match) {
        at(`runbook_url ${JSON.stringify(url)} is not docs/runbooks/<name>.md`)
        continue
      }
      if (off) continue
      const runbook = join(repoRoot, 'docs', 'runbooks', `${match[1]}.md`)
      if (!existsSync(runbook)) {
        at(`runbook ${url.split('#')[0]} does not exist`)
        continue
      }
      for (const p of runbookProblems(readFileSync(runbook, 'utf8'), match[2])) at(`runbook ${url} ${p}`)
    }
  }
  return problems
}

/** The folder of `infra/observability/alerts/` that holds the log rules (LogQL). */
export const LOG_RULES_DIR = 'logs'

const yamlFilesIn = (dir: string): string[] =>
  existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.yaml') || f.endsWith('.yml')).sort().map((f) => join(dir, f)) : []

/** The PromQL rule files: `infra/observability/alerts/*.yaml`, not the promtool tests (what promtool checks). */
export function promRuleFiles(repoRoot: string): string[] {
  return yamlFilesIn(join(repoRoot, 'infra', 'observability', 'alerts'))
}

/** The log rule files (LogQL): `infra/observability/alerts/logs/*.yaml`. */
export function logRuleFiles(repoRoot: string): string[] {
  return yamlFilesIn(join(repoRoot, 'infra', 'observability', 'alerts', LOG_RULES_DIR))
}

/** Every rule file of the repository, PromQL and LogQL. */
export function alertFiles(repoRoot: string): string[] {
  return [...promRuleFiles(repoRoot), ...logRuleFiles(repoRoot)]
}

if (import.meta.main) {
  const root = resolve(import.meta.dir, '..', '..')
  const files = alertFiles(root)
  const problems = checkAlerts(files, root)
  const rules = files.reduce((n, f) => n + readAlertFile(f).rules.length, 0)
  for (const p of problems) console.log(`${p.file}${p.alert ? ` ${p.alert}` : ''}: ${p.problem}`)
  console.log(`${files.length} files, ${rules} alerting rules, ${problems.length} problems`)
  process.exit(problems.length > 0 ? 1 : 0)
}
