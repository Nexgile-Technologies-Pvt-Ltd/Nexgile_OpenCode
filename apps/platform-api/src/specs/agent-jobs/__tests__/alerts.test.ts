/**
 * The agent job alert rules (SAG-01 step 11): infra/observability/alerts/specs-agents.yaml reads metrics platform-api
 * registers, both rules are tickets owned by SAG-01, and their runbook names them. OPS-04's checker
 * (scripts/__tests__/runbook-links.test.ts) checks the labels, annotations and the runbook's sections, and runs
 * `promtool check rules` on the file where Docker has the otel image.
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
  annotations: { runbook_url: string; summary: string }
}
const groups = (Bun.YAML.parse(readFileSync(resolve(ROOT, 'infra/observability/alerts/specs-agents.yaml'), 'utf-8')) as { groups: Array<{ name: string; rules: Rule[] }> }).groups
const rules = groups.flatMap((g) => g.rules)
const rule = (name: string) => rules.find((r) => r.alert === name)!

describe('agent job alert rules (SAG-01)', () => {
  test('two tickets owned by SAG-01', () => {
    expect(rules.map((r) => [r.alert, r.labels.severity, r.labels.owner, r.for ?? null])).toEqual([
      ['SpecsAgentJobsFailing', 'ticket', 'SAG-01', null],
      ['SpecsAgentDailyCostReached', 'ticket', 'SAG-01', null],
    ])
  })

  test('failing: more than 20% of the jobs that ended in 30 minutes, runner_unavailable, turn_failed or lost, and at least 10 jobs', () => {
    const expr = rule('SpecsAgentJobsFailing').expr
    expect(expr).toContain('error_code=~"runner_unavailable|turn_failed|lost"')
    expect(expr).toContain('[30m]')
    expect(expr).toContain('> 0.2')
    expect(expr).toContain('>= 10')
  })

  test('cost: more than 3 organisations refused at the daily cost limit in the last hour', () => {
    expect(rule('SpecsAgentDailyCostReached').expr).toContain('specs_agent_daily_cost_orgs{job="nexgile-platform-api"}) > 3')
  })

  test('they read registered metrics and name a runbook that mentions them', () => {
    const registered = new Set([...createHttpMetrics().registry.render().matchAll(/^# TYPE (\S+) /gm)].map((m) => m[1]))
    for (const r of rules) {
      for (const name of r.expr.match(/specs_agent_[a-z_]+/g) ?? []) expect({ metric: name, registered: registered.has(name) }).toEqual({ metric: name, registered: true })
      const runbook = resolve(ROOT, r.annotations.runbook_url.replace(/#.*$/, ''))
      expect(existsSync(runbook)).toBe(true)
      expect(readFileSync(runbook, 'utf-8')).toContain(r.alert)
    }
  })

  test('no rule groups or labels by an organisation, project, person or job', () => {
    for (const r of rules) expect(r.expr).not.toMatch(/org_id|project_id|user_id|job_id|by \(/)
  })
})
