/** The alarms about questions to databases and to the company map (PRV-4, infra/observability/alerts/company-map.yaml) read numbers that platform-api has, and the page for the night knows each of them. */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { DATA_ACROSS_REASONS, DATA_QUESTION_STATES, DATA_REASONS } from '@nexgile/platform-client'
import { platformMetricCatalogue } from '../../observability/catalogue.ts'

const read = (path: string): string => readFileSync(resolve(import.meta.dir, '../../../../..', path), 'utf8')
const { groups } = Bun.YAML.parse(read('infra/observability/alerts/company-map.yaml')) as { groups: Array<{ rules: Array<{ alert: string; expr: string; labels: { severity: string; owner: string } }> }> }
const rules = groups.flatMap((group) => group.rules)
const registered = new Map(platformMetricCatalogue().map((one) => [one.name, one]))
const page = read('docs/runbooks/company-map.md')

test('two of them call somebody, the others are tickets', () => {
  expect(rules.map(({ alert, labels }) => [alert, labels.severity, labels.owner])).toEqual([
    ['CompanyMapAnswersFail', 'page', 'PRV-4'], ['DataSourcesMostAway', 'page', 'PRV-4'], ['DataSourcesAway', 'ticket', 'PRV-4'], ['DataTogetherWaiting', 'ticket', 'PRV-4'],
    ['CompanyMapTogetherSlow', 'ticket', 'PRV-4'], ['DataQuestionsLost', 'ticket', 'PRV-4'], ['DataClockLate', 'ticket', 'PRV-4'], ['CompanyMapDraftLate', 'ticket', 'PRV-4'],
  ])
})

test('each number that a rule or the page for the night names is there, with labels and values that it has', () => {
  const known: Record<string, ReadonlySet<string>> = { state: new Set([...DATA_QUESTION_STATES, 'ready', 'away', 'refused', 'sent', 'waiting', 'left_out']), reason: new Set([...DATA_ACROSS_REASONS, ...DATA_REASONS, 'none']) }
  const name = /\b(?:data|company_map)_[a-z_]+(?:_total|_seconds|_processes|_waiting|_sources|_open|_drafts|_late_seconds)(?:_bucket|_count|_sum)?\b|\bdata_sources\b|\bcompany_map_drafts\b/g
  for (const text of [...rules.map(({ expr }) => expr), page]) for (const found of text.match(name) ?? []) expect([found, registered.has(found.replace(/_(bucket|count|sum)$/, ''))]).toEqual([found, true])
  for (const { expr } of rules) {
    expect(expr.match(name)).not.toBeNull()
    for (const [, metric, selector] of expr.matchAll(/\b([a-z_]+)\{([^}]*)\}/g)) {
      for (const [, label, value] of selector!.matchAll(/([a-z_]+)=~?"([^"]*)"/g)) {
        if (label === 'job') continue
        expect([metric, label, registered.get(metric!.replace(/_(bucket|count|sum)$/, ''))!.labelNames.includes(label!)]).toEqual([metric, label, true])
        for (const one of value!.split('|')) expect([label, one, known[label!]!.has(one)]).toEqual([label, one, true])
      }
    }
  }
})

test('the page for the night says of every reason of ours what to do', () => {
  for (const reason of ['no_room', 'lost', 'failed'] satisfies Array<(typeof DATA_ACROSS_REASONS)[number]>) expect(page).toContain(`- \`${reason}\`: `)
  for (const { alert } of rules) expect(page).toContain(alert)
})
