/**
 * The code index alert rule (SAG-07 step 7a): infra/observability/alerts/code-index.yaml reads metrics platform-api
 * registers, is a ticket owned by SAG-07, and its runbook names it. OPS-04's checker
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
  annotations: { runbook_url: string; summary: string }
}
const groups = (Bun.YAML.parse(readFileSync(resolve(ROOT, 'infra/observability/alerts/code-index.yaml'), 'utf-8')) as { groups: Array<{ name: string; rules: Rule[] }> }).groups
const rules = groups.flatMap((g) => g.rules)

describe('code index alert rule (SAG-07)', () => {
  test('one ticket owned by SAG-07: errors above 10% of at least 50 searches in an hour', () => {
    expect(rules.map((r) => [r.alert, r.labels.severity, r.labels.owner, r.for ?? null])).toEqual([['CodeIndexSearchesFailing', 'ticket', 'SAG-07', null]])
    const expr = rules[0]!.expr
    expect(expr).toContain('result="error"')
    expect(expr).toContain('[1h]')
    expect(expr).toContain('> 0.1')
    expect(expr).toContain('>= 50')
  })

  test('it reads registered metrics and names a runbook that mentions it', () => {
    const registered = new Set([...createHttpMetrics().registry.render().matchAll(/^# TYPE (\S+) /gm)].map((m) => m[1]))
    for (const r of rules) {
      for (const name of r.expr.match(/code_index_[a-z_]+/g) ?? []) expect({ metric: name, registered: registered.has(name) }).toEqual({ metric: name, registered: true })
      const runbook = resolve(ROOT, r.annotations.runbook_url)
      expect(existsSync(runbook)).toBe(true)
      expect(readFileSync(runbook, 'utf-8')).toContain(r.alert)
    }
  })
})
