/**
 * The drift check alert rules (SAG-06 step 12): infra/observability/alerts/specs-drift.yaml reads metrics platform-api
 * registers, both rules are tickets owned by SAG-06, and their runbook names them; `outcomeOf` sorts each completed
 * check into the outcome the "could not run" rule counts. OPS-04's checker (scripts/__tests__/runbook-links.test.ts)
 * checks the labels, annotations and the runbook's sections, and runs promtool on the file and its unit tests where
 * Docker has the otel image.
 */
import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createHttpMetrics } from '../../observability/metrics.ts'
import { outcomeOf } from '../output.ts'

const ROOT = resolve(import.meta.dir, '../../../../..')
interface Rule {
  alert: string
  expr: string
  for?: string
  labels: { severity: string; owner: string }
  annotations: { runbook_url: string; summary: string }
}
const groups = (Bun.YAML.parse(readFileSync(resolve(ROOT, 'infra/observability/alerts/specs-drift.yaml'), 'utf-8')) as { groups: Array<{ name: string; rules: Rule[] }> }).groups
const rules = groups.flatMap((g) => g.rules)
const rule = (name: string) => rules.find((r) => r.alert === name)!

describe('drift check alert rules (SAG-06)', () => {
  test('two tickets owned by SAG-06', () => {
    expect(rules.map((r) => [r.alert, r.labels.severity, r.labels.owner, r.for ?? null])).toEqual([
      ['SpecsDriftChecksCouldNotRun', 'ticket', 'SAG-06', null],
      ['SpecsDriftGitHubErrors', 'ticket', 'SAG-06', null],
    ])
  })

  test('could not run: more than 10% of the checks completed in an hour, with at least 10 checks', () => {
    const expr = rule('SpecsDriftChecksCouldNotRun').expr
    expect(expr).toContain('outcome="could_not_run"')
    expect(expr).toContain('[1h]')
    expect(expr).toContain('> 0.1')
    expect(expr).toContain('>= 10')
  })

  test('GitHub: 5xx above 20% of the calls over 30 minutes', () => {
    const expr = rule('SpecsDriftGitHubErrors').expr
    expect(expr).toContain('drift_github_requests_total{job="nexgile-platform-api",status=~"5.."}[30m]')
    expect(expr).toContain('> 0.2')
  })

  test('they read registered metrics with the labels they use, and name a runbook that mentions them', () => {
    const rendered = createHttpMetrics().registry.render()
    const registered = new Set([...rendered.matchAll(/^# TYPE (\S+) /gm)].map((m) => m[1]))
    for (const r of rules) {
      for (const name of r.expr.match(/drift_[a-z_]+_total/g) ?? []) expect({ metric: name, registered: registered.has(name) }).toEqual({ metric: name, registered: true })
      const runbook = resolve(ROOT, r.annotations.runbook_url.replace(/#.*$/, ''))
      expect(existsSync(runbook)).toBe(true)
      expect(readFileSync(runbook, 'utf-8')).toContain(r.alert)
    }
    const metrics = createHttpMetrics()
    metrics.driftChecks.inc({ conclusion: 'neutral', outcome: 'could_not_run' })
    expect(metrics.registry.render()).toContain('drift_checks_total{conclusion="neutral",outcome="could_not_run"} 1')
  })

  test('no rule groups or labels by an organisation, project, repository or person', () => {
    for (const r of rules) expect(r.expr).not.toMatch(/org_id|project_id|repository|user_id|pr_number|by \(/)
  })
})

describe('outcomeOf', () => {
  test('a verdict, the could-not-run codes, the limits, turned off or nobody responsible, and a cancel', () => {
    expect(outcomeOf(null, false)).toBe('verdict')
    expect(outcomeOf('could_not_run:turn_failed', false)).toBe('could_not_run')
    expect(outcomeOf('could_not_run:no_verdict', false)).toBe('could_not_run')
    expect(outcomeOf('feature_disabled', false)).toBe('could_not_run')
    expect(outcomeOf('hourly_limit', false)).toBe('limited')
    expect(outcomeOf('cost_limit', false)).toBe('limited')
    expect(outcomeOf('jobs_limit', false)).toBe('limited')
    expect(outcomeOf('turned_off', false)).toBe('off')
    expect(outcomeOf('responsible_missing', false)).toBe('off')
    expect(outcomeOf(null, true)).toBe('cancelled')
    expect(outcomeOf('could_not_run:turn_failed', true)).toBe('cancelled')
  })
})
