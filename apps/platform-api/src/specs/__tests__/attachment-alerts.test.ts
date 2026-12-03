/**
 * The attachment alert rule (SPC-17) in infra/observability/alerts/specs.yaml: a dead inspection or sweep is a ticket;
 * it reads a metric the worker registers and names a runbook that mentions it. OPS-04's checker
 * (scripts/__tests__/runbook-links.test.ts) checks the labels, annotations and the runbook's sections.
 */
import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createJobMetrics } from '../../jobs/worker.ts'
import { MetricsRegistry } from '../../observability/metrics.ts'
import { INSPECT_JOB, SWEEP_JOB } from '../attachments.ts'

const ROOT = resolve(import.meta.dir, '../../../../..')
interface Rule {
  alert: string
  expr: string
  for?: string
  labels: { severity: string; owner: string }
  annotations: { runbook_url: string }
}
const groups = (Bun.YAML.parse(readFileSync(resolve(ROOT, 'infra/observability/alerts/specs.yaml'), 'utf-8')) as { groups: Array<{ name: string; rules: Rule[] }> }).groups
const rules = groups.filter((g) => g.name === 'specs-attachments').flatMap((g) => g.rules)

describe('attachment alert rules (SPC-17)', () => {
  test('a dead inspection or sweep is a ticket, at once', () => {
    expect(rules.map((r) => [r.alert, r.labels.severity, r.labels.owner, r.for ?? null])).toEqual([['SpecsAttachmentJobsDead', 'ticket', 'SPC-17', null]])
    const kinds = /kind=~"([^"]+)"/.exec(rules[0]!.expr)![1]!.replaceAll('\\\\', '\\')
    const matches = new RegExp(`^(?:${kinds})$`)
    expect([INSPECT_JOB, SWEEP_JOB].map((k) => matches.test(k))).toEqual([true, true])
    expect(['specs.attachments', 'specs.attachments.other', 'specs.versions.prune', 'specsXattachmentsXinspect'].map((k) => matches.test(k))).toEqual([false, false, false, false])
    expect(rules[0]!.expr).toContain('jobs_dead_total{job="nexgile-platform-api"')
    expect(rules[0]!.expr).toContain('> 0')
  })

  test('it reads a registered metric and names a runbook that mentions it', () => {
    const registry = new MetricsRegistry()
    createJobMetrics(registry)
    const registered = new Set([...registry.render().matchAll(/^# TYPE (\S+) /gm)].map((m) => m[1]))
    expect(registered.has('jobs_dead_total')).toBe(true)
    const runbook = resolve(ROOT, rules[0]!.annotations.runbook_url)
    expect(existsSync(runbook)).toBe(true)
    const text = readFileSync(runbook, 'utf-8')
    expect(text).toContain('SpecsAttachmentJobsDead')
    for (const kind of [INSPECT_JOB, SWEEP_JOB]) expect(text).toContain(kind)
  })
})
