/**
 * The search's alert rules (SPC-14, Proposed) in infra/observability/alerts/specs.yaml: a lag over 30 s at the 95th
 * percentile, or a dead indexing job, for 15 minutes; the search route over 1 s at the 95th percentile for 15 minutes.
 * Both are tickets owned by SPC-14, read metrics platform-api registers and name a runbook that mentions them. OPS-04's
 * checker (scripts/__tests__/runbook-links.test.ts) checks labels, annotations and the runbooks' sections.
 */
import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { platformMetricCatalogue } from '../../../observability/catalogue.ts'
import { specsActivityJobKind } from '../../activity.ts'
import { SEARCH_HANDLER } from '../index.ts'
import { SEARCH_VERIFY_JOB } from '../jobs.ts'

const ROOT = resolve(import.meta.dir, '../../../../../..')
interface Rule {
  alert: string
  expr: string
  for?: string
  labels: { severity: string; owner: string }
  annotations: { runbook_url: string }
}
const groups = (Bun.YAML.parse(readFileSync(resolve(ROOT, 'infra/observability/alerts/specs.yaml'), 'utf-8')) as { groups: Array<{ name: string; rules: Rule[] }> }).groups
const rules = groups.filter((g) => g.name === 'specs-search').flatMap((g) => g.rules)

const rule = (name: string) => rules.find((r) => r.alert === name)!

describe('search alert rules (SPC-14)', () => {
  test('a lag over 30 s at the 95th percentile, or a dead indexing job, for 15 minutes is a ticket', () => {
    expect(rules.map((r) => [r.alert, r.labels.severity, r.labels.owner, r.for ?? null])).toEqual([
      ['SpecsSearchIndexBehind', 'ticket', 'SPC-14', '15m'],
      ['SpecsSearchSlow', 'ticket', 'SPC-14', '15m'],
    ])
    const expr = rule('SpecsSearchIndexBehind').expr
    expect(expr).toContain('histogram_quantile(0.95, sum by (le) (rate(specs_search_index_lag_seconds_bucket{job="nexgile-platform-api"}[15m]))) > 30')
    expect(expr).toContain('jobs_dead_total{job="nexgile-platform-api",kind=~"specs\\\\.activity\\\\.search\\\\.index|specs\\\\.search\\\\.verify"}')
    // the regex names exactly the two kinds
    const kinds = new RegExp(`^(?:${expr.match(/kind=~"([^"]+)"/)![1]!.replaceAll('\\\\', '\\')})$`)
    expect([specsActivityJobKind(SEARCH_HANDLER), SEARCH_VERIFY_JOB].every((k) => kinds.test(k))).toBe(true)
    expect(kinds.test('specs.activity.search_index')).toBe(false)
  })

  test('the search route over 1 s at the 95th percentile for 15 minutes is a ticket', () => {
    expect(rule('SpecsSearchSlow').expr).toContain('rate(http_request_duration_seconds_bucket{job="nexgile-platform-api",route="specs.search.query"}[5m])')
    expect(rule('SpecsSearchSlow').expr).toMatch(/\) > 1\s*$/)
  })

  test('they read registered metrics and name runbooks that mention them (and both jobs, for the index)', () => {
    const registered = new Set(platformMetricCatalogue().map((m) => m.name))
    for (const name of ['specs_search_index_lag_seconds', 'specs_search_chunks', 'jobs_dead_total', 'specs_search_timeouts_total', 'specs_search_results_empty_total', 'http_request_duration_seconds']) {
      expect({ metric: name, registered: registered.has(name) }).toEqual({ metric: name, registered: true })
    }
    for (const r of rules) {
      for (const name of r.expr.match(/\b(?:specs|jobs|http)_[a-z_]+/g) ?? []) {
        const base = name.replace(/_(count|sum|bucket)$/, '')
        expect({ metric: name, registered: registered.has(base) }).toEqual({ metric: name, registered: true })
      }
      const runbook = resolve(ROOT, r.annotations.runbook_url.split('#')[0]!)
      expect(existsSync(runbook)).toBe(true)
      const text = readFileSync(runbook, 'utf-8')
      expect(text).toContain(r.alert)
      if (r.alert === 'SpecsSearchIndexBehind') {
        expect(text).toContain(specsActivityJobKind(SEARCH_HANDLER))
        expect(text).toContain(SEARCH_VERIFY_JOB)
      } else {
        expect(text).toContain('specs_search_timeouts_total')
        expect(text).toContain('specs.search.timeout')
      }
    }
  })
})
