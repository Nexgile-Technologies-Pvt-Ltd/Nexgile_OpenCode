/**
 * The version alert rules (SPC-06) in infra/observability/alerts/specs.yaml: a restore mismatch pages, a dead retention
 * job is a ticket; each reads a metric platform-api or its worker registers and names a runbook that mentions it.
 * OPS-04's checker (scripts/__tests__/runbook-links.test.ts) checks the labels, annotations and the runbook's sections.
 */
import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createHttpMetrics, MetricsRegistry } from '../../../observability/metrics.ts'
import { createJobMetrics } from '../../../jobs/worker.ts'

const ROOT = resolve(import.meta.dir, '../../../../../..')
interface Rule {
  alert: string
  expr: string
  for?: string
  labels: { severity: string; owner: string }
  annotations: { runbook_url: string }
}
const groups = (Bun.YAML.parse(readFileSync(resolve(ROOT, 'infra/observability/alerts/specs.yaml'), 'utf-8')) as { groups: Array<{ name: string; rules: Rule[] }> }).groups
const rules = groups.filter((g) => g.name === 'specs-versions').flatMap((g) => g.rules)

describe('version alert rules (SPC-06)', () => {
  test('a mismatch pages; a dead retention job is a ticket', () => {
    expect(rules.map((r) => [r.alert, r.labels.severity, r.labels.owner, r.for ?? null])).toEqual([
      ['SpecsVersionRestoreMismatch', 'page', 'SPC-06', null],
      ['SpecsVersionsPruneDead', 'ticket', 'SPC-06', null],
    ])
    expect(rules[0]!.expr).toContain('increase(specs_version_restores_total{job="nexgile-platform-api",result="mismatch"}')
    expect(rules[0]!.expr).toContain('> 0')
    expect(rules[1]!.expr).toContain('jobs_dead_total{job="nexgile-platform-api",kind="specs.versions.prune"}')
  })

  test('they read registered metrics and name runbooks that mention them', () => {
    const registry = new MetricsRegistry()
    createJobMetrics(registry)
    const registered = new Set([...`${createHttpMetrics().registry.render()}\n${registry.render()}`.matchAll(/^# TYPE (\S+) /gm)].map((m) => m[1]))
    for (const r of rules) {
      for (const name of r.expr.match(/\b(specs_version_[a-z_]+|jobs_dead_total)\b/g) ?? []) expect({ metric: name, registered: registered.has(name) }).toEqual({ metric: name, registered: true })
      const runbook = resolve(ROOT, r.annotations.runbook_url)
      expect(existsSync(runbook)).toBe(true)
      expect(readFileSync(runbook, 'utf-8')).toContain(r.alert)
    }
  })
})
