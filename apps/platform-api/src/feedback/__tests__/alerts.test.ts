/**
 * The public feedback form's alert rules (SAG-05 step 10): infra/observability/alerts/specs-feedback.yaml reads
 * metrics platform-api registers, both rules are tickets owned by SAG-05, their runbook names them, and no rule or
 * metric label carries an organisation, project, form or person. OPS-04's checker (scripts/__tests__/runbook-links.test.ts)
 * checks the labels, annotations and the runbook's sections, and runs promtool on the file and its unit tests where
 * Docker has the otel image.
 */
import { describe, expect, test } from 'bun:test'
import { SPECS_FEEDBACK_ROUTES } from '@nexgile/platform-client'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createHttpMetrics } from '../../observability/metrics.ts'

const ROOT = resolve(import.meta.dir, '../../../../..')
interface Rule {
  alert: string
  expr: string
  for?: string
  labels: { severity: string; owner: string }
  annotations: { runbook_url: string; summary: string }
}
const file = (path: string) => readFileSync(resolve(ROOT, path), 'utf-8')
const groups = (Bun.YAML.parse(file('infra/observability/alerts/specs-feedback.yaml')) as { groups: Array<{ name: string; rules: Rule[] }> }).groups
const rules = groups.flatMap((g) => g.rules)
const rule = (name: string) => rules.find((r) => r.alert === name)!

describe('public feedback form alert rules (SAG-05)', () => {
  test('two tickets owned by SAG-05', () => {
    expect(rules.map((r) => [r.alert, r.labels.severity, r.labels.owner, r.for ?? null])).toEqual([
      ['SpecsFeedbackFormSpam', 'ticket', 'SAG-05', null],
      ['SpecsFeedbackFormErrors', 'ticket', 'SAG-05', null],
    ])
  })

  test('spam: more than 1,000 posts refused at a rate limit in an hour, across all forms', () => {
    const expr = rule('SpecsFeedbackFormSpam').expr
    expect(expr).toContain('feedback_form_rejected_total{job="nexgile-platform-api",reason="rate_limited"}[1h]')
    expect(expr).toContain('> 1000')
  })

  test('errors: 5xx above 2% of the two public routes over 30 minutes, with at least 50 requests', () => {
    const expr = rule('SpecsFeedbackFormErrors').expr
    expect(expr).toContain('route=~"specs.feedback.public(Form|Submit)"')
    expect(expr).toContain('status=~"5.."')
    expect(expr).toContain('[30m]')
    expect(expr).toContain('> 0.02')
    expect(expr).toContain('>= 50')
    // the route ids the rule matches are the two public routes, and only those
    const pattern = new RegExp(`^${'specs.feedback.public(Form|Submit)'}$`)
    expect(Object.keys(SPECS_FEEDBACK_ROUTES).filter((id) => pattern.test(id)).sort()).toEqual(['specs.feedback.publicForm', 'specs.feedback.publicSubmit'])
    for (const id of ['specs.feedback.publicForm', 'specs.feedback.publicSubmit'] as const) expect(SPECS_FEEDBACK_ROUTES[id].auth).toBe('public')
  })

  test('they read registered metrics with the labels they use, and name a runbook that mentions them', () => {
    const rendered = createHttpMetrics().registry.render()
    const registered = new Set([...rendered.matchAll(/^# TYPE (\S+) /gm)].map((m) => m[1]))
    for (const r of rules) {
      for (const name of r.expr.match(/(feedback|http)_[a-z_]+_total/g) ?? []) expect({ metric: name, registered: registered.has(name) }).toEqual({ metric: name, registered: true })
      const runbook = resolve(ROOT, r.annotations.runbook_url.replace(/#.*$/, ''))
      expect(existsSync(runbook)).toBe(true)
      expect(readFileSync(runbook, 'utf-8')).toContain(r.alert)
    }
    const metrics = createHttpMetrics()
    metrics.feedbackFormRejected.inc({ reason: 'rate_limited' })
    metrics.feedbackItems.inc({ source: 'web_form' })
    metrics.feedbackFormSeconds.observe({ route: 'post' }, 0.05)
    const out = metrics.registry.render()
    expect(out).toContain('feedback_form_rejected_total{reason="rate_limited"} 1')
    expect(out).toContain('feedback_items_total{source="web_form"} 1')
    expect(out).toContain('feedback_form_request_seconds_count{route="post"} 1')
  })

  test('the runbook anchor exists', () => {
    const runbook = file('docs/runbooks/specs-feedback.md')
    expect(runbook).toContain('### Form failing')
    expect(rule('SpecsFeedbackFormErrors').annotations.runbook_url).toBe('docs/runbooks/specs-feedback.md#form-failing')
  })

  test('no rule groups or labels by an organisation, project, form or person', () => {
    for (const r of rules) expect(r.expr).not.toMatch(/org_id|project_id|form_id|token|user_id|client_ip|by \(/)
    const source = file('apps/platform-api/src/observability/metrics.ts')
    for (const line of source.split('\n').filter((l) => /registry\.(counter|histogram)\('feedback_/.test(l))) {
      expect(line).not.toMatch(/'(org|org_id|project|project_id|form|token|user|user_id|ip)'/)
    }
  })
})
