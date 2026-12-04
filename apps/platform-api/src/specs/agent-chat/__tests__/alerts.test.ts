/**
 * The Ask the agent alert rules (SAG-09 step 11): infra/observability/alerts/specs-agent-chat.yaml reads metrics
 * platform-api registers, both rules are tickets owned by SAG-09, and their runbook names them. OPS-04's checker
 * (scripts/__tests__/runbook-links.test.ts) checks the labels, annotations and the runbook's sections, and runs
 * `promtool check rules` and the unit tests in alerts/tests/specs-agent-chat.test.yaml where Docker has the otel image.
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
const groups = (Bun.YAML.parse(readFileSync(resolve(ROOT, 'infra/observability/alerts/specs-agent-chat.yaml'), 'utf-8')) as { groups: Array<{ name: string; rules: Rule[] }> }).groups
const rules = groups.flatMap((g) => g.rules)
const rule = (name: string) => rules.find((r) => r.alert === name)!

describe('Ask the agent alert rules (SAG-09)', () => {
  test('two tickets owned by SAG-09', () => {
    expect(rules.map((r) => [r.alert, r.labels.severity, r.labels.owner, r.for ?? null])).toEqual([
      ['SpecsAgentChatTurnsFailing', 'ticket', 'SAG-09', null],
      ['SpecsAgentChatToolsUnreachable', 'ticket', 'SAG-09', null],
    ])
  })

  test('failing: more than 20% of the turns that ended in 30 minutes failed, and at least 10 turns', () => {
    const expr = rule('SpecsAgentChatTurnsFailing').expr
    expect(expr).toContain('outcome="failed"')
    expect(expr).toContain('[30m]')
    expect(expr).toContain('> 0.2')
    expect(expr).toContain('>= 10')
  })

  test('tools unreachable: more than 10 turns in 15 minutes', () => {
    expect(rule('SpecsAgentChatToolsUnreachable').expr).toContain('sum(increase(specs_agent_chat_tools_unreachable_total{job="nexgile-platform-api"}[15m])) > 10')
  })

  test('they read registered metrics and name a runbook that mentions them', () => {
    const registered = new Set([...createHttpMetrics().registry.render().matchAll(/^# TYPE (\S+) /gm)].map((m) => m[1]))
    for (const r of rules) {
      for (const name of r.expr.match(/specs_agent_chat_[a-z_]+/g) ?? []) expect({ metric: name, registered: registered.has(name) }).toEqual({ metric: name, registered: true })
      const runbook = resolve(ROOT, r.annotations.runbook_url.replace(/#.*$/, ''))
      expect(existsSync(runbook)).toBe(true)
      expect(readFileSync(runbook, 'utf-8')).toContain(r.alert)
    }
  })

  test('the promtool unit tests cover both rules', () => {
    const tests = readFileSync(resolve(ROOT, 'infra/observability/alerts/tests/specs-agent-chat.test.yaml'), 'utf-8')
    for (const r of rules) expect(tests).toContain(`alertname: ${r.alert}`)
  })

  test('no rule groups or labels by an organisation, project, person, chat or message', () => {
    for (const r of rules) expect(r.expr).not.toMatch(/org_id|project_id|user_id|chat_id|message_id|by \(/)
  })
})
