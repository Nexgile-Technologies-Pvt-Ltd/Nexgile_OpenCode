/**
 * The cloud run alert rules (HND-02 step 14): infra/observability/alerts/handoff.yaml reads metrics platform-api
 * registers, both rules are tickets owned by HND-02, and their runbook names them. OPS-04's checker
 * (scripts/__tests__/runbook-links.test.ts) checks the labels, annotations and the runbook's sections, and runs
 * `promtool check rules` and the promtool tests in tests/handoff.test.yaml where Docker has the otel image.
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
const groups = (Bun.YAML.parse(readFileSync(resolve(ROOT, 'infra/observability/alerts/handoff.yaml'), 'utf-8')) as { groups: Array<{ name: string; rules: Rule[] }> }).groups
const rules = groups.flatMap((g) => g.rules)
const rule = (name: string) => rules.find((r) => r.alert === name)!

describe('cloud run alert rules (HND-02)', () => {
  test('two tickets owned by HND-02', () => {
    expect(rules.map((r) => [r.alert, r.labels.severity, r.labels.owner, r.for ?? null])).toEqual([
      ['HandoffCloudRunsFailing', 'ticket', 'HND-02', null],
      ['HandoffRunnerUnavailable', 'ticket', 'HND-02', null],
    ])
  })

  test('failing: failed plus refused other than quota_exceeded above 25% of the runs that ended in an hour, with at least 10 runs', () => {
    const expr = rule('HandoffCloudRunsFailing').expr
    expect(expr).toContain('outcome=~"failed|refused"')
    expect(expr).toContain('outcome="refused",error_code="quota_exceeded"')
    expect(expr).toContain('[1h]')
    expect(expr).toContain('> 0.25')
    expect(expr).toContain('>= 10')
  })

  test('runner unavailable: more than 5 runs in 15 minutes', () => {
    const expr = rule('HandoffRunnerUnavailable').expr
    expect(expr).toContain('error_code="runner_unavailable"}[15m]')
    expect(expr).toContain('> 5')
  })

  test('they read registered metrics (with the labels they select) and name a runbook that mentions them', () => {
    const metrics = createHttpMetrics()
    metrics.handoffCloudRuns.inc({ outcome: 'failed', source: 'person', error_code: 'runner_unavailable' })
    const text = metrics.registry.render()
    const registered = new Set([...text.matchAll(/^# TYPE (\S+) /gm)].map((m) => m[1]))
    for (const r of rules) {
      for (const name of r.expr.match(/handoff_[a-z_]+/g) ?? []) expect({ metric: name, registered: registered.has(name) }).toEqual({ metric: name, registered: true })
      const runbook = resolve(ROOT, r.annotations.runbook_url.replace(/#.*$/, ''))
      expect(existsSync(runbook)).toBe(true)
      expect(readFileSync(runbook, 'utf-8')).toContain(r.alert)
    }
    expect(text).toContain('handoff_cloud_runs_total{outcome="failed",source="person",error_code="runner_unavailable"} 1')
  })

  test('no rule groups or labels by an organisation, project, person, item, workspace or run', () => {
    for (const r of rules) expect(r.expr).not.toMatch(/org_id|project_id|user_id|item|workspace_id|run_id|by \(/)
  })

  test('the promtool tests cover both rules firing and staying quiet', () => {
    const tests = Bun.YAML.parse(readFileSync(resolve(ROOT, 'infra/observability/alerts/tests/handoff.test.yaml'), 'utf-8')) as {
      rule_files: string[]
      tests: Array<{ alert_rule_test: Array<{ alertname: string; exp_alerts: unknown[] }> }>
    }
    expect(tests.rule_files).toEqual(['../handoff.yaml'])
    const cases = tests.tests.flatMap((t) => t.alert_rule_test)
    for (const name of ['HandoffCloudRunsFailing', 'HandoffRunnerUnavailable']) {
      expect(cases.some((c) => c.alertname === name && c.exp_alerts.length === 1)).toBe(true)
      expect(cases.some((c) => c.alertname === name && c.exp_alerts.length === 0)).toBe(true)
    }
  })
})
