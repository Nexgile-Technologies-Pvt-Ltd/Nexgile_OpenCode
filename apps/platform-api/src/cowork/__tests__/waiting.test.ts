/** The alarm for work from outside that lies still (LST-4): infra/observability/alerts/cowork.yaml reads a number that platform-api has, and its runbook names every part. */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createHttpMetrics } from '../../observability/metrics.ts'
import { WAITING } from '../waiting.ts'

const read = (path: string) => readFileSync(resolve(import.meta.dir, '../../../../..', path), 'utf-8')

test('the alarm reads a number that is there, and rings after twenty minutes', () => {
  const { groups } = Bun.YAML.parse(read('infra/observability/alerts/cowork.yaml')) as { groups: Array<{ rules: Array<{ alert: string; expr: string; for: string }> }> }
  const rules = groups.flatMap((group) => group.rules)
  expect(rules.map((rule) => [rule.alert, rule.for])).toEqual([['CoworkWorkLiesStill', '5m']])
  expect(rules[0]!.expr).toBe('max by (what) (cowork_waiting_seconds{job="nexgile-platform-api"}) > 900')
  const metrics = createHttpMetrics()
  metrics.coworkWaitingSeconds.set(5, { what: 'task' })
  expect(metrics.registry.render()).toContain('cowork_waiting_seconds{what="task"} 5')
})

test('the runbook says how to find each part', () => {
  const section = read('docs/runbooks/platform-tickets.md').split('### Work from outside lies still')[1]!.split('\n### ')[0]!
  for (const what of WAITING) expect(section).toContain(`\`${what}\`: \`select `)
})
