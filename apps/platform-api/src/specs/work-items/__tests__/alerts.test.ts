/**
 * The work items alert rules (SPC-10, Proposed): `SpecsWorkItemsGenerateDead` (any dead generation job in 15 minutes)
 * and `SpecsWorkItemsSyncFailing` (more than 5 failed syncs in 15 minutes) in infra/observability/alerts/specs.yaml are
 * tickets owned by SPC-10, read metrics platform-api registers, and name a runbook that mentions them. OPS-04's checker
 * (scripts/__tests__/runbook-links.test.ts) checks the labels, annotations and the runbook's sections.
 */
import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { platformMetricCatalogue } from '../../../observability/catalogue.ts'
import { specsActivityJobKind } from '../../activity.ts'

const ROOT = resolve(import.meta.dir, '../../../../../..')
interface Rule {
  alert: string
  expr: string
  for?: string
  labels: { severity: string; owner: string }
  annotations: { runbook_url: string }
}
const groups = (Bun.YAML.parse(readFileSync(resolve(ROOT, 'infra/observability/alerts/specs.yaml'), 'utf-8')) as { groups: Array<{ name: string; rules: Rule[] }> }).groups
const rules = groups.filter((g) => g.name === 'specs-work-items').flatMap((g) => g.rules)

describe('work items alert rules (SPC-10)', () => {
  test('a dead generation job and more than 5 failed syncs in 15 minutes are tickets', () => {
    expect(rules.map((r) => [r.alert, r.labels.severity, r.labels.owner, r.for ?? null])).toEqual([
      ['SpecsWorkItemsGenerateDead', 'ticket', 'SPC-10', null],
      ['SpecsWorkItemsSyncFailing', 'ticket', 'SPC-10', null],
    ])
    // the kind is the one the activity handler's jobs get
    expect(rules[0]!.expr).toContain(`increase(jobs_dead_total{job="nexgile-platform-api",kind="${specsActivityJobKind('work-items.generate')}"}[15m])) > 0`)
    expect(rules[1]!.expr).toContain('increase(specs_work_items_sync_failures_total{job="nexgile-platform-api"}[15m])) > 5')
  })

  test('they read registered metrics and name a runbook that mentions them', () => {
    const registered = new Set(platformMetricCatalogue().map((m) => m.name))
    for (const name of ['jobs_dead_total', 'specs_work_items', 'specs_work_items_sync_seconds', 'specs_work_items_sync_failures_total', 'specs_work_items_sync_conflicts_total', 'specs_work_items_generated_total']) {
      expect({ metric: name, registered: registered.has(name) }).toEqual({ metric: name, registered: true })
    }
    for (const r of rules) {
      for (const name of r.expr.match(/\b(?:jobs|specs)_[a-z_]+/g) ?? []) expect({ metric: name, registered: registered.has(name) }).toEqual({ metric: name, registered: true })
      const runbook = resolve(ROOT, r.annotations.runbook_url.split('#')[0]!)
      expect(existsSync(runbook)).toBe(true)
      expect(readFileSync(runbook, 'utf-8')).toContain(r.alert)
    }
  })
})
