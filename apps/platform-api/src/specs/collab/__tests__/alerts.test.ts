/**
 * The co-editing alert rules (SPC-02): every rule of infra/observability/alerts/specs.yaml reads metrics that
 * platform-api registers and names a runbook that mentions it, and the five rules the issue asks for are there.
 * OPS-04's checker (scripts/__tests__/runbook-links.test.ts) checks the labels, annotations and runbook sections.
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
  annotations: { summary: string; runbook_url: string }
}
// the co-editing group (SPC-04's suggestion rules are checked by src/specs/__tests__/suggestion-alerts.test.ts)
const rules = (Bun.YAML.parse(readFileSync(resolve(ROOT, 'infra/observability/alerts/specs.yaml'), 'utf-8')) as { groups: Array<{ name: string; rules: Rule[] }> }).groups
  .filter((g) => g.name === 'specs-collab')
  .flatMap((g) => g.rules)

describe('co-editing alert rules (SPC-02)', () => {
  test('the five rules, with their severity, owner and wait', () => {
    expect(rules.map((r) => [r.alert, r.labels.severity, r.labels.owner, r.for ?? null])).toEqual([
      ['SpecsCollabPersistSlow', 'page', 'SPC-02', '5m'],
      ['SpecsCollabBufferHigh', 'page', 'SPC-02', '2m'],
      ['SpecsCollabFanoutDisconnected', 'page', 'SPC-02', '30s'],
      ['SpecsCollabMaterializeFailing', 'ticket', 'SPC-02', null],
      ['SpecsCollabSchemaRejections', 'ticket', 'SPC-02', null],
    ])
  })

  test('each reads metrics platform-api registers and names a runbook that mentions it', () => {
    const registered = new Set([...createHttpMetrics().registry.render().matchAll(/^# TYPE (\S+) /gm)].map((m) => m[1]))
    for (const r of rules) {
      const names = r.expr.match(/specs_collab_[a-z_]+/g) ?? []
      expect(names.length).toBeGreaterThan(0)
      for (const name of names) expect({ alert: r.alert, metric: name, registered: registered.has(name.replace(/_bucket$/, '')) }).toEqual({ alert: r.alert, metric: name, registered: true })
      const runbook = resolve(ROOT, r.annotations.runbook_url.split('#')[0]!)
      expect({ alert: r.alert, runbook: r.annotations.runbook_url, exists: existsSync(runbook) }).toEqual({ alert: r.alert, runbook: r.annotations.runbook_url, exists: true })
      expect(readFileSync(runbook, 'utf-8')).toContain(r.alert)
    }
  })
})
