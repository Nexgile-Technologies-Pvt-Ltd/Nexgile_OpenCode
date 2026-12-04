/**
 * The automation alert rules (SAG-04 step 13): infra/observability/alerts/specs-automations.yaml reads metrics
 * platform-api registers, both rules are tickets owned by SAG-04, and their runbook names them. OPS-04's checker
 * (scripts/__tests__/runbook-links.test.ts) checks the labels, annotations and the runbook's sections, and runs
 * `promtool check rules` and the unit tests in alerts/tests/specs-automations.test.yaml where Docker has the otel image.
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
const groups = (Bun.YAML.parse(readFileSync(resolve(ROOT, 'infra/observability/alerts/specs-automations.yaml'), 'utf-8')) as { groups: Array<{ name: string; rules: Rule[] }> }).groups
const rules = groups.flatMap((g) => g.rules)
const rule = (name: string) => rules.find((r) => r.alert === name)!

describe('automation alert rules (SAG-04)', () => {
  test('two tickets owned by SAG-04', () => {
    expect(rules.map((r) => [r.alert, r.labels.severity, r.labels.owner, r.for ?? null])).toEqual([
      ['SpecsAutomationsSchedulerLag', 'ticket', 'SAG-04', '15m'],
      ['SpecsAutomationRunsFailing', 'ticket', 'SAG-04', null],
    ])
  })

  test('schedules: the p99 of the lag above 300 seconds, for 15 minutes', () => {
    const expr = rule('SpecsAutomationsSchedulerLag').expr
    expect(expr).toContain('histogram_quantile(0.99, sum by (le) (rate(automation_scheduler_lag_seconds_bucket{job="nexgile-platform-api"}[5m])))')
    expect(expr).toContain('> 300')
  })

  test('runs: failed above half of the runs that finished in an hour (succeeded, failed, canceled), with at least 20', () => {
    const expr = rule('SpecsAutomationRunsFailing').expr
    expect(expr).toContain('status="failed"}[1h]')
    expect(expr.match(/status=~"succeeded\|failed\|canceled"\}\[1h\]/g)).toHaveLength(2)
    expect(expr).not.toContain('skipped')
    expect(expr).toContain('> 0.5')
    expect(expr).toContain('>= 20')
  })

  test('they read registered metrics with the labels they use, and name a runbook that mentions them', () => {
    const metrics = createHttpMetrics()
    const registered = new Set([...metrics.registry.render().matchAll(/^# TYPE (\S+) /gm)].map((m) => m[1]))
    for (const r of rules) {
      for (const name of r.expr.match(/automation_[a-z_]+?(?=_bucket|\{)/g) ?? []) expect({ metric: name, registered: registered.has(name) }).toEqual({ metric: name, registered: true })
      const runbook = resolve(ROOT, r.annotations.runbook_url.replace(/#.*$/, ''))
      expect(existsSync(runbook)).toBe(true)
      expect(readFileSync(runbook, 'utf-8')).toContain(r.alert)
    }
    metrics.automationRuns.inc({ trigger: 'schedule', action: 'webhook', status: 'failed' })
    metrics.automationSchedulerLag.observe(undefined, 400)
    const text = metrics.registry.render()
    expect(text).toContain('automation_runs_total{trigger="schedule",action="webhook",status="failed"} 1')
    expect(text).toContain('automation_scheduler_lag_seconds_bucket{le="300"} 0')
    expect(text).toContain('automation_scheduler_lag_seconds_bucket{le="600"} 1')
  })

  test('the promtool unit tests cover both rules', () => {
    const tests = readFileSync(resolve(ROOT, 'infra/observability/alerts/tests/specs-automations.test.yaml'), 'utf-8')
    for (const r of rules) expect(tests).toContain(`alertname: ${r.alert}`)
  })

  test('no rule groups or labels by an organisation, project, automation, run or person', () => {
    for (const r of rules) expect(r.expr).not.toMatch(/org_id|project_id|automation_id|run_id|user_id|by \((?!le\))/)
  })
})
