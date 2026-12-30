/** ORG-3: what a Runtime is told of the rules of the units, worked out from what is known of the organisation. */
import { describe, expect, test } from 'bun:test'
import { StudioLinkRules } from '@nexgile/agent-spec/studio-link'
import { STUDIO_UNIT_LIMITS, type StudioUnitRuleSet } from '@nexgile/platform-client'
import { type Known, NO_RULES, rulesIn } from '../for-runtimes.ts'
import type { RuleSetRow } from '../rules-store.ts'

const idOf = (n: number) => `019b6000-0000-7000-8000-${String(n).padStart(12, '0')}`
/** Europe with Service and Finance below it, and Asia beside. */
const [EUROPE, SERVICE, FINANCE, ASIA] = [1, 2, 3, 4].map(idOf) as [string, string, string, string]
const NAMES: Record<string, string> = { [EUROPE]: 'Europe', [SERVICE]: 'Service', [FINANCE]: 'Finance', [ASIA]: 'Asia' }
const units = [
  { id: EUROPE, name: 'Europe', path: [EUROPE] },
  { id: SERVICE, name: 'Service', path: [EUROPE, SERVICE] },
  { id: FINANCE, name: 'Finance', path: [EUROPE, FINANCE] },
  { id: ASIA, name: 'Asia', path: [ASIA] },
]
const NOTHING: StudioUnitRuleSet = { models: null, connections: null, monthUsd: null, approverOfUnit: false, content: [], limits: [] }
const said = (unit: string | null, rules: Partial<StudioUnitRuleSet>, layer: RuleSetRow['layer'] = 'own'): RuleSetRow => ({ unit: unit && { id: unit, name: NAMES[unit]! }, layer, number: 1, rules: { ...NOTHING, ...rules }, by: null, byName: null, at: new Date(0) }) as RuleSetRow
const packages = new Map([['refunds', SERVICE], ['invoices', FINANCE], ['travel', ASIA], ['welcome', EUROPE]])
const told = (sets: RuleSetRow[], over: Partial<Known> = {}, unitId: string | null = null, active: string[] = []) => {
  const rules = rulesIn({ sets, units, packages, runtime: { id: 'mine', unitId, active }, costs: [], month: '2026-12', now: Date.parse('2026-12-30T12:00:00Z'), ...over })
  // whatever comes out has to be readable on the other side
  expect(StudioLinkRules.parse({ digest: NO_RULES.digest, ...rules })).toEqual({ digest: NO_RULES.digest, ...rules })
  return rules
}
const OPEN = { models: null, connections: { only: null, not: [] }, content: [] }

describe('what holds for a run', () => {
  test('a Runtime of the whole organisation: the rules of the company for all, and a set of its own for the packages of each unit that says more', () => {
    const { sets } = told([said(null, { models: ['large', 'small'] }), said(EUROPE, { connections: { not: ['todoist'] } }), said(SERVICE, { models: ['small'] })])
    expect(sets).toEqual([
      { ...OPEN, unit: null, packages: null, models: ['large', 'small'] },
      // Finance and Europe itself follow the same, each is named with the unit that says it
      { ...OPEN, unit: 'Europe', packages: ['invoices'], models: ['large', 'small'], connections: { only: null, not: ['todoist'] } },
      { ...OPEN, unit: 'Service', packages: ['refunds'], models: ['small'], connections: { only: null, not: ['todoist'] } },
      { ...OPEN, unit: 'Europe', packages: ['welcome'], models: ['large', 'small'], connections: { only: null, not: ['todoist'] } },
    ])
  })

  test('a Runtime of a unit: its line holds for every package, also for one of the whole organisation', () => {
    const { sets } = told([said(EUROPE, { models: ['small'] }), said(SERVICE, { models: [] }), said(ASIA, { models: ['far'] })], {}, SERVICE)
    expect(sets).toEqual([{ ...OPEN, unit: 'Service', packages: null, models: [] }])
  })

  test('a package of a unit beside the Runtime counts only while it is still active there: then both lines hold', () => {
    const rules = [said(EUROPE, { models: ['small', 'large'] }), said(ASIA, { models: ['small', 'far'] })]
    expect(told(rules, {}, EUROPE).sets).toHaveLength(1)
    expect(told(rules, {}, EUROPE, ['travel']).sets[1]).toEqual({ ...OPEN, unit: 'Asia', packages: ['travel'], models: ['small'] })
  })

  test('a unit that says the same as is held above, or nothing, needs no set', () => {
    expect(told([said(null, { models: ['small'] }), said(SERVICE, { models: ['small'] }), said(FINANCE, {})]).sets).toEqual([{ ...OPEN, unit: null, packages: null, models: ['small'] }])
  })

  test('the same rules in another order are the same message, so that nobody is told twice', () => {
    const content = [{ kind: 'card', place: 'to_model', rule: 'hide' }, { kind: 'email', place: 'input', rule: 'refuse' }] as StudioUnitRuleSet['content']
    const one = [said(null, { connections: { only: ['sap', 'jira'] }, content })]
    const other = [said(null, { connections: { only: ['jira', 'sap'] }, content: content.toReversed() })]
    expect(JSON.stringify(told(one))).toBe(JSON.stringify(told(other)))
    expect(JSON.stringify(told(one, { packages: new Map([...packages].toReversed()) }))).toBe(JSON.stringify(told(one)))
  })
})

describe('budgets', () => {
  const cost = (runtime: string, unitId: string | null, name: string, usd: string) => ({ runtime, unitId, package: name, usd })
  const costs = [
    cost('mine', null, 'refunds', '100'), cost('other', null, 'refunds', '0.11'), cost('europe', EUROPE, 'nobody-knows-it', '20'),
    cost('service', SERVICE, 'refunds', '3'), cost('asia', ASIA, 'travel', '7'), cost('asia', ASIA, 'welcome', '1'),
  ]

  test('each unit with an amount is told by itself: which packages count here, and what the others have used, each run once', () => {
    expect(told([said(null, { monthUsd: '10000' }), said(EUROPE, { monthUsd: '4000.5' }), said(SERVICE, { monthUsd: '0' })], { costs }).budgets).toEqual([
      { id: 'company', unit: null, month: '2026-12', monthUsd: '10000', elsewhereUsd: '31.11', packages: null },
      // by the Runtime or by the package: the welcome of Europe that runs in Asia is Europe's too
      { id: EUROPE, unit: 'Europe', month: '2026-12', monthUsd: '4000.5', elsewhereUsd: '24.11', packages: ['invoices', 'refunds', 'welcome'] },
      { id: SERVICE, unit: 'Service', month: '2026-12', monthUsd: '0', elsewhereUsd: '3.11', packages: ['refunds'] },
    ])
  })

  test('of what a unit was given and what it says itself the smaller amount counts', () => {
    const amount = (given: string | null, own: string | null) => told([said(EUROPE, { monthUsd: given }, 'given'), said(EUROPE, { monthUsd: own })], {}, EUROPE).budgets.map(({ monthUsd }) => monthUsd)
    expect([amount('900', '1000'), amount('1000', '900'), amount(null, '5'), amount('5', null), amount(null, null)]).toEqual([['900'], ['900'], ['5'], ['5'], []])
  })

  test('a Runtime of a unit counts with all its runs for the unit and those above it, and hears nothing of those beside', () => {
    const { budgets } = told([said(null, { monthUsd: '9' }), said(EUROPE, { monthUsd: '8' }), said(SERVICE, { monthUsd: '7' }), said(FINANCE, { monthUsd: '6' }), said(ASIA, { monthUsd: '5' })], {}, SERVICE)
    expect(budgets.map(({ unit, packages: those }) => [unit, those])).toEqual([[null, null], ['Europe', null], ['Service', null]])
  })

  test('a unit none of whose packages can run here is not told', () => {
    expect(told([said(ASIA, { monthUsd: '5' })], { packages: new Map([['refunds', SERVICE]]) }).budgets).toEqual([])
  })
})

test('the rules of as many units as an organisation can have fit into one message', () => {
  const many = Array.from({ length: STUDIO_UNIT_LIMITS.units }, (_, n) => idOf(n + 100))
  const rules = many.map((unit): RuleSetRow => ({ ...said(EUROPE, { models: [], monthUsd: '1' }), unit: { id: unit, name: `Unit ${unit}` } }))
  const { sets, budgets } = told([said(null, { monthUsd: '1' }), ...rules], { units: many.map((id) => ({ id, name: `Unit ${id}`, path: [id] })), packages: new Map(many.map((id, n) => [`p${n}`, id])) })
  expect([sets.length, budgets.length]).toEqual([STUDIO_UNIT_LIMITS.units + 1, STUDIO_UNIT_LIMITS.units + 1])
})
