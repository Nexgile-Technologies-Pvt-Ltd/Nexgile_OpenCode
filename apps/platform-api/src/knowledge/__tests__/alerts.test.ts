/**
 * The knowledge alert rules (SAG-02 step 14): infra/observability/alerts/specs-knowledge.yaml reads metrics platform-api
 * registers, every rule is a ticket owned by SAG-02, and its runbook names it. OPS-04's checker
 * (scripts/__tests__/runbook-links.test.ts) checks the labels, annotations and the runbook's sections, and runs
 * `promtool check rules` and the unit tests in alerts/tests/specs-knowledge.test.yaml where Docker has the otel image.
 */
import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createJobMetrics } from '../../jobs/worker.ts'
import { createHttpMetrics, MetricsRegistry } from '../../observability/metrics.ts'

const ROOT = resolve(import.meta.dir, '../../../../..')
interface Rule {
  alert: string
  expr: string
  for?: string
  labels: { severity: string; owner: string }
  annotations: { runbook_url: string; summary: string }
}
const groups = (Bun.YAML.parse(readFileSync(resolve(ROOT, 'infra/observability/alerts/specs-knowledge.yaml'), 'utf-8')) as { groups: Array<{ name: string; rules: Rule[] }> }).groups
const rules = groups.flatMap((g) => g.rules)
const rule = (name: string) => rules.find((r) => r.alert === name)!

describe('knowledge alert rules (SAG-02)', () => {
  test('three tickets owned by SAG-02', () => {
    expect(rules.map((r) => [r.alert, r.labels.severity, r.labels.owner, r.for ?? null])).toEqual([
      ['SpecsKnowledgeIngestFailing', 'ticket', 'SAG-02', null],
      ['SpecsKnowledgeExtractUnavailable', 'ticket', 'SAG-02', null],
      ['SpecsKnowledgeJobsDead', 'ticket', 'SAG-02', null],
    ])
  })

  test('ingest: failed more than 20% of the finished ingests over 1 hour, with at least 10 ingests', () => {
    const expr = rule('SpecsKnowledgeIngestFailing').expr
    expect(expr).toContain('knowledge_ingest_total{job="nexgile-platform-api",status="failed"}[1h]')
    expect(expr).toContain('> 0.2')
    expect(expr).toContain('>= 10')
  })

  test('extract service: errors for more than 5% of the files over 30 minutes', () => {
    const expr = rule('SpecsKnowledgeExtractUnavailable').expr
    expect(expr).toContain('knowledge_extract_requests_total{job="nexgile-platform-api",result="error"}[30m]')
    expect(expr).toContain('> 0.05')
  })

  test('dead jobs: every kind of knowledge job', () => {
    expect(rule('SpecsKnowledgeJobsDead').expr).toContain('kind=~"knowledge\\\\.(ingest|purge|document_index|reconvert|recognise)"')
  })

  test('they read registered metrics and name a runbook that mentions them', () => {
    const jobs = new MetricsRegistry()
    createJobMetrics(jobs)
    const registered = new Set([...`${createHttpMetrics().registry.render()}\n${jobs.render()}`.matchAll(/^# TYPE (\S+) /gm)].map((m) => m[1]))
    for (const r of rules) {
      for (const name of r.expr.match(/\b(knowledge|jobs)_[a-z_]+/g) ?? []) expect({ metric: name, registered: registered.has(name) }).toEqual({ metric: name, registered: true })
      const runbook = resolve(ROOT, r.annotations.runbook_url.replace(/#.*$/, ''))
      expect(existsSync(runbook)).toBe(true)
      expect(readFileSync(runbook, 'utf-8')).toContain(r.alert)
    }
  })

  test('no rule groups or labels by an organisation, project, person or file', () => {
    for (const r of rules) expect(r.expr).not.toMatch(/org_id|project_id|user_id|file_id|by \(/)
  })
})
