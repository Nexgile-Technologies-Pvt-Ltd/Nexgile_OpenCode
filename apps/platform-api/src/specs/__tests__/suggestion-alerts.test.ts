/**
 * The suggestion alert rule (SPC-04): `SpecsSuggestionsApplyFailing` in infra/observability/alerts/specs.yaml reads a
 * metric platform-api registers, is a ticket owned by SPC-04, and names a runbook that mentions it. OPS-04's checker
 * (scripts/__tests__/runbook-links.test.ts) checks the labels, annotations and the runbook's sections.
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
  annotations: { runbook_url: string }
}
const groups = (Bun.YAML.parse(readFileSync(resolve(ROOT, 'infra/observability/alerts/specs.yaml'), 'utf-8')) as { groups: Array<{ name: string; rules: Rule[] }> }).groups
const rules = groups.filter((g) => g.name === 'specs-suggestions').flatMap((g) => g.rules)

describe('suggestion alert rules (SPC-04)', () => {
  test('any failed apply in 10 minutes is a ticket', () => {
    expect(rules.map((r) => [r.alert, r.labels.severity, r.labels.owner, r.for ?? null])).toEqual([['SpecsSuggestionsApplyFailing', 'ticket', 'SPC-04', null]])
    expect(rules[0]!.expr).toContain('increase(specs_suggestions_apply_failures_total')
    expect(rules[0]!.expr).toContain('[10m])) > 0')
  })

  test('it reads a registered metric and names a runbook that mentions it', () => {
    const registered = new Set([...createHttpMetrics().registry.render().matchAll(/^# TYPE (\S+) /gm)].map((m) => m[1]))
    for (const r of rules) {
      for (const name of r.expr.match(/specs_suggestions_[a-z_]+/g) ?? []) expect({ metric: name, registered: registered.has(name) }).toEqual({ metric: name, registered: true })
      const runbook = resolve(ROOT, r.annotations.runbook_url)
      expect(existsSync(runbook)).toBe(true)
      expect(readFileSync(runbook, 'utf-8')).toContain(r.alert)
    }
  })
})
