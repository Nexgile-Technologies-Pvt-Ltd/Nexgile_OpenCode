/**
 * The alert rules of work items and tickets that are kept in step (JSY-2, #1090, #1091): infra/observability/alerts/specs-trackers.yaml reads
 * metrics platform-api registers, each rule is a ticket of JSY-2, and its runbook names it. That a failed look at a webhook
 * is counted is tested against a database by `webhooks.integration.ts`, a failed sending by `../../send/__tests__/sending.integration.ts`. OPS-04's checker
 * (scripts/__tests__/runbook-links.test.ts) checks the labels, annotations and the runbook's sections, and runs
 * `promtool check rules` and the unit tests in alerts/tests/specs-trackers.test.yaml where Docker has the otel image.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createJobMetrics } from '../../../jobs/worker.ts'
import { createHttpMetrics, MetricsRegistry } from '../../../observability/metrics.ts'
import { TRACKER_DUE_JOB, TRACKER_READ_JOB, TRACKER_REMOVE_JOB } from '../../queue.ts'
import { TRACKER_SEND_DUE_JOB, TRACKER_SEND_JOB } from '../../send/queue.ts'
import { TRACKER_APPLY_JOB, TRACKER_HEAR_JOB, TRACKER_WEBHOOKS_JOB } from '../queue.ts'

const ROOT = resolve(import.meta.dir, '../../../../../..')
interface Rule {
  alert: string
  expr: string
  for?: string
  labels: { severity: string; owner: string }
  annotations: { runbook_url: string }
}
const rules = (Bun.YAML.parse(readFileSync(resolve(ROOT, 'infra/observability/alerts/specs-trackers.yaml'), 'utf-8')) as { groups: Array<{ rules: Rule[] }> }).groups.flatMap((g) => g.rules)
const rule = (name: string) => rules.find((r) => r.alert === name)!

describe('alert rules of Jira projects (JSY-2)', () => {
  test('tickets owned by JSY-2', () => {
    expect(rules.map((r) => [r.alert, r.labels.severity, r.labels.owner, r.for ?? null])).toEqual([
      ['SpecsTrackerWebhooksNotRenewed', 'ticket', 'JSY-2', '2h'],
      ['SpecsTrackerChangesNotSent', 'ticket', 'JSY-2', '1h'],
      ['SpecsTrackerJobsDead', 'ticket', 'JSY-2', null],
    ])
  })

  test('a webhook that cannot be renewed counts, one that a Jira administrator turned off or refuses does not', () => {
    expect(rule('SpecsTrackerWebhooksNotRenewed').expr.trim()).toBe('sum(increase(tracker_webhook_checks_total{job="nexgile-platform-api",result="failed"}[2h])) > 0')
  })

  test('a change that this service could not send counts, one that Jira refused does not', () => {
    expect(rule('SpecsTrackerChangesNotSent').expr.trim()).toBe('sum(increase(tracker_sends_total{job="nexgile-platform-api",result="failed"}[30m])) > 0')
  })

  test('dead jobs: every kind of job of a Jira project', () => {
    const kinds = new RegExp(`^${/kind=~"([^"]+)"/.exec(rule('SpecsTrackerJobsDead').expr)![1]!.replaceAll('\\\\', '\\')}$`)
    expect([TRACKER_READ_JOB, TRACKER_DUE_JOB, TRACKER_REMOVE_JOB, TRACKER_APPLY_JOB, TRACKER_HEAR_JOB, TRACKER_WEBHOOKS_JOB, TRACKER_SEND_JOB, TRACKER_SEND_DUE_JOB].filter((kind) => !kinds.test(kind))).toEqual([])
    expect(kinds.test('knowledge.ingest')).toBe(false)
  })

  test('they read registered metrics, name a runbook that mentions them, and group by nobody', () => {
    const jobs = new MetricsRegistry()
    createJobMetrics(jobs)
    const registered = new Set([...`${createHttpMetrics().registry.render()}\n${jobs.render()}`.matchAll(/^# TYPE (\S+) /gm)].map((m) => m[1]))
    for (const r of rules) {
      for (const name of r.expr.match(/\b(tracker|jobs)_[a-z_]+/g) ?? []) expect({ metric: name, registered: registered.has(name) }).toEqual({ metric: name, registered: true })
      expect(readFileSync(resolve(ROOT, r.annotations.runbook_url.replace(/#.*$/, '')), 'utf-8')).toContain(r.alert)
      expect(r.expr).not.toMatch(/org_id|project_id|user_id|by \(/)
    }
  })
})
