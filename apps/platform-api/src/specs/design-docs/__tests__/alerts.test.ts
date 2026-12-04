/**
 * The code link checks' alert rule (SPC-09, Proposed) in infra/observability/alerts/specs.yaml: a failure share above
 * 20 % for 15 minutes (with more than 10 checks in 30 minutes) is a ticket owned by SPC-09, reads metrics platform-api
 * registers, and names a runbook that mentions it and the job kind. OPS-04's checker
 * (scripts/__tests__/runbook-links.test.ts) checks labels, annotations and the runbook's sections.
 */
import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { platformMetricCatalogue } from '../../../observability/catalogue.ts'
import { LINK_CHECK_JOB } from '../jobs.ts'

const ROOT = resolve(import.meta.dir, '../../../../../..')
interface Rule {
  alert: string
  expr: string
  for?: string
  labels: { severity: string; owner: string }
  annotations: { runbook_url: string }
}
const groups = (Bun.YAML.parse(readFileSync(resolve(ROOT, 'infra/observability/alerts/specs.yaml'), 'utf-8')) as { groups: Array<{ name: string; rules: Rule[] }> }).groups
const rules = groups.filter((g) => g.name === 'specs-links').flatMap((g) => g.rules)

describe('code link check alert rule (SPC-09)', () => {
  test('a failure share above 20 % for 15 minutes is a ticket, with a floor of checks', () => {
    expect(rules.map((r) => [r.alert, r.labels.severity, r.labels.owner, r.for ?? null])).toEqual([['SpecsLinkChecksFailing', 'ticket', 'SPC-09', '15m']])
    const expr = rules[0]!.expr
    expect(expr).toContain('specs_link_check_duration_seconds_count{job="nexgile-platform-api",result="failed"}[30m]')
    expect(expr).toContain('> 0.2')
    expect(expr.trim().endsWith('> 10')).toBe(true)
  })

  test('it reads registered metrics and names a runbook that mentions it and the job', () => {
    const catalogue = platformMetricCatalogue()
    const registered = new Set(catalogue.map((m) => m.name))
    for (const name of ['specs_link_check_duration_seconds', 'specs_link_check_github_calls_total', 'specs_link_tree_cache_total', 'specs_links_status_total']) {
      expect({ metric: name, registered: registered.has(name) }).toEqual({ metric: name, registered: true })
    }
    for (const r of rules) {
      // a histogram's _count series is the histogram's
      for (const name of r.expr.match(/\bspecs_[a-z_]+/g) ?? []) {
        const base = name.replace(/_(count|sum|bucket)$/, '')
        expect({ metric: name, registered: registered.has(base) }).toEqual({ metric: name, registered: true })
      }
      const runbook = resolve(ROOT, r.annotations.runbook_url.split('#')[0]!)
      expect(existsSync(runbook)).toBe(true)
      const text = readFileSync(runbook, 'utf-8')
      expect(text).toContain(r.alert)
      expect(text).toContain(LINK_CHECK_JOB)
    }
  })
})
