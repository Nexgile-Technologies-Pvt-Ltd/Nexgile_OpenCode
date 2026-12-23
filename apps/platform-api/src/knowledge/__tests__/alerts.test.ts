/**
 * The knowledge alert rules (SAG-02 step 14, SRC-5 step 9): infra/observability/alerts/specs-knowledge.yaml reads metrics
 * platform-api registers, every rule is a ticket owned by SAG-02 or SRC-5, and its runbook names it. The gauge the
 * lateness rule reads is tested against a database by `knowledge-sync-waits.integration.ts` (a late source, a paused one). OPS-04's checker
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

describe('knowledge alert rules (SAG-02, SRC-5)', () => {
  test('tickets owned by SAG-02 and SRC-5', () => {
    expect(rules.map((r) => [r.alert, r.labels.severity, r.labels.owner, r.for ?? null])).toEqual([
      ['SpecsKnowledgeIngestFailing', 'ticket', 'SAG-02', null],
      ['SpecsKnowledgeExtractUnavailable', 'ticket', 'SAG-02', null],
      ['SpecsKnowledgeJobsDead', 'ticket', 'SAG-02', null],
      ['SpecsKnowledgeSyncLate', 'ticket', 'SRC-5', '15m'],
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
    expect(rule('SpecsKnowledgeJobsDead').expr).toContain('kind=~"knowledge\\\\.(ingest|purge|document_index|reconvert|recognise|transcribe)"')
  })

  test('SRC-5: a source more than 24 hours late fires; one that is less late, on time or paused does not', () => {
    const threshold = /^max\(knowledge_sync_late_seconds\{job="nexgile-platform-api"\}\) > (\d+)$/.exec(rule('SpecsKnowledgeSyncLate').expr.trim())
    expect(Number(threshold?.[1])).toBe(24 * 60 * 60)
    const fires = (late: number) => late > Number(threshold![1])
    // platform-api answers 0 for a paused source (`latestSource`)
    expect([fires(24 * 3600 + 60), fires(24 * 3600 - 60), fires(0)]).toEqual([true, false, false])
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
