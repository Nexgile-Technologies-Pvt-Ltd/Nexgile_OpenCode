/**
 * The Skills Library alert rule (SAG-03 step 11): infra/observability/alerts/specs-skills-library.yaml reads a metric
 * platform-api registers, it is a ticket owned by SAG-03, and its runbook names it. OPS-04's checker
 * (scripts/__tests__/runbook-links.test.ts) checks the labels, annotations and the runbook's sections, and runs
 * `promtool check rules` and the unit tests in alerts/tests/specs-skills-library.test.yaml where Docker has the otel image.
 */
import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createHttpMetrics } from '../../observability/metrics.ts'

const ROOT = resolve(import.meta.dir, '../../../../..')
interface Rule {
  alert: string
  expr: string
  for?: string
  labels: { severity: string; owner: string }
  annotations: { runbook_url: string; summary: string }
}
const groups = (Bun.YAML.parse(readFileSync(resolve(ROOT, 'infra/observability/alerts/specs-skills-library.yaml'), 'utf-8')) as { groups: Array<{ name: string; rules: Rule[] }> }).groups
const rules = groups.flatMap((g) => g.rules)

describe('Skills Library alert rule (SAG-03)', () => {
  test('one ticket owned by SAG-03', () => {
    expect(rules.map((r) => [r.alert, r.labels.severity, r.labels.owner, r.for ?? null])).toEqual([
      ['SpecsSkillsLibraryRunnerBundlesFailing', 'ticket', 'SAG-03', null],
    ])
  })

  test('the runner bundle route answering 5xx for more than 5% of requests over 30 minutes, with at least 20 requests', () => {
    const expr = rules[0]!.expr
    expect(expr).toContain('skills_library_internal_requests_total{job="nexgile-platform-api",route="bundle",status=~"5.."}[30m]')
    expect(expr).toContain('skills_library_internal_requests_total{job="nexgile-platform-api",route="bundle"}[30m]')
    expect(expr).toContain('> 0.05')
    expect(expr).toContain('>= 20')
  })

  test('it reads a registered metric and names a runbook that mentions it', () => {
    const registered = new Set([...createHttpMetrics().registry.render().matchAll(/^# TYPE (\S+) /gm)].map((m) => m[1]))
    for (const r of rules) {
      for (const name of r.expr.match(/\bskills_library_[a-z_]+/g) ?? []) expect({ metric: name, registered: registered.has(name) }).toEqual({ metric: name, registered: true })
      const runbook = resolve(ROOT, r.annotations.runbook_url.replace(/#.*$/, ''))
      expect(existsSync(runbook)).toBe(true)
      expect(readFileSync(runbook, 'utf-8')).toContain(r.alert)
    }
  })

  test('no rule groups or labels by an organisation, workspace, person or skill', () => {
    for (const r of rules) expect(r.expr).not.toMatch(/org_id|workspace_id|user_id|skill_id|by \(/)
  })
})
