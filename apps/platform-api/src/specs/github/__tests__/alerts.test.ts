/**
 * The pull request sync's alert rules (SPC-12, Proposed) in infra/observability/alerts/specs.yaml: more than 20
 * reconciliation corrections in a run, a GraphQL error share above 10 % for 15 minutes, and any dead job of the sync
 * are tickets owned by SPC-12, read metrics platform-api registers, match the job kinds the sync registers, and name a
 * runbook that mentions them. OPS-04's checker (scripts/__tests__/runbook-links.test.ts) checks labels, annotations and
 * the runbook's sections.
 */
import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { JobRegistry } from '../../../jobs/registry.ts'
import { platformMetricCatalogue } from '../../../observability/catalogue.ts'
import { specsActivityJobKind } from '../../activity.ts'
import { registerPrSyncJobs } from '../pr-sync.ts'

const ROOT = resolve(import.meta.dir, '../../../../../..')
interface Rule {
  alert: string
  expr: string
  for?: string
  labels: { severity: string; owner: string }
  annotations: { runbook_url: string }
}
const groups = (Bun.YAML.parse(readFileSync(resolve(ROOT, 'infra/observability/alerts/specs.yaml'), 'utf-8')) as { groups: Array<{ name: string; rules: Rule[] }> }).groups
const rules = groups.filter((g) => g.name === 'specs-pr-sync').flatMap((g) => g.rules)

describe('pull request sync alert rules (SPC-12)', () => {
  test('lost deliveries, GraphQL errors and dead jobs are tickets', () => {
    expect(rules.map((r) => [r.alert, r.labels.severity, r.labels.owner, r.for ?? null])).toEqual([
      ['SpecsPrSyncDeliveriesLost', 'ticket', 'SPC-12', null],
      ['SpecsPrSyncGraphqlErrors', 'ticket', 'SPC-12', '15m'],
      ['SpecsPrSyncJobsDead', 'ticket', 'SPC-12', null],
    ])
    expect(rules[0]!.expr).toContain('increase(specs_pr_sync_reconcile_corrections_total{job="nexgile-platform-api"}[1h])) > 20')
    expect(rules[1]!.expr).toContain('status=~"error|rate_limited"')
    expect(rules[1]!.expr.trim().endsWith('> 0.1')).toBe(true)
  })

  test("the dead-job rule matches every job kind of the sync and its activity subscribers, and no other specs kind", () => {
    const pattern = /kind=~"([^"]+)"/.exec(rules[2]!.expr)![1]!.replaceAll('\\\\', '\\')
    const re = new RegExp(`^(?:${pattern})$`)
    const registry = new JobRegistry()
    registerPrSyncJobs(registry)
    const kinds = [...registry.names, ...['pr-sync.link', 'pr-sync.unlink', 'pr-sync.backfill'].map(specsActivityJobKind)]
    expect(kinds).toHaveLength(11)
    for (const kind of kinds) expect({ kind, matched: re.test(kind) }).toEqual({ kind, matched: true })
    for (const kind of ['specs.work_items.reconcile', specsActivityJobKind('work-items.generate'), 'specs.versions.prune', 'github.webhook']) expect({ kind, matched: re.test(kind) }).toEqual({ kind, matched: false })
  })

  test('they read registered metrics and name a runbook that mentions them', () => {
    const registered = new Set(platformMetricCatalogue().map((m) => m.name))
    for (const name of ['specs_pr_sync_deliveries_total', 'specs_pr_sync_latency_seconds', 'specs_pr_sync_graphql_calls_total', 'specs_pr_sync_reconcile_corrections_total']) {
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
