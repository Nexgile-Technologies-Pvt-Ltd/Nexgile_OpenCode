/**
 * The checks alert rule (SPC-08): `SpecsChecksStopped` in infra/observability/alerts/specs.yaml fires on more than 10
 * stopped runs in 15 minutes, reads a metric platform-api registers, is a ticket owned by SPC-08, and names a runbook
 * that mentions it. OPS-04's checker (scripts/__tests__/runbook-links.test.ts) checks the labels, annotations and the
 * runbook's sections.
 */
import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createHttpMetrics } from '../../../observability/metrics.ts'

const ROOT = resolve(import.meta.dir, '../../../../../..')
interface Rule {
  alert: string
  expr: string
  for?: string
  labels: { severity: string; owner: string }
  annotations: { runbook_url: string }
}
const groups = (Bun.YAML.parse(readFileSync(resolve(ROOT, 'infra/observability/alerts/specs.yaml'), 'utf-8')) as { groups: Array<{ name: string; rules: Rule[] }> }).groups
const rules = groups.filter((g) => g.name === 'specs-checks').flatMap((g) => g.rules)

describe('checks alert rules (SPC-08)', () => {
  test('more than 10 stopped runs in 15 minutes is a ticket', () => {
    expect(rules.map((r) => [r.alert, r.labels.severity, r.labels.owner, r.for ?? null])).toEqual([['SpecsChecksStopped', 'ticket', 'SPC-08', null]])
    expect(rules[0]!.expr).toContain('increase(specs_checks_runs_stopped_total')
    expect(rules[0]!.expr).toContain('[15m])) > 10')
  })

  test('it reads a registered metric and names a runbook that mentions it', () => {
    const registered = new Set([...createHttpMetrics().registry.render().matchAll(/^# TYPE (\S+) /gm)].map((m) => m[1]))
    for (const name of ['specs_checks_runs_stopped_total', 'specs_checks_cache_total', 'specs_checks_findings_total']) expect({ metric: name, registered: registered.has(name) }).toEqual({ metric: name, registered: true })
    for (const r of rules) {
      for (const name of r.expr.match(/specs_checks_[a-z_]+/g) ?? []) expect({ metric: name, registered: registered.has(name) }).toEqual({ metric: name, registered: true })
      const runbook = resolve(ROOT, r.annotations.runbook_url)
      expect(existsSync(runbook)).toBe(true)
      expect(readFileSync(runbook, 'utf-8')).toContain(r.alert)
    }
  })
})
