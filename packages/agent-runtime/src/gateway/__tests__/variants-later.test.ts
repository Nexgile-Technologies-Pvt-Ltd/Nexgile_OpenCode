/** A run keeps the days of its release, unless the release that is active now has the very same rule for longer: with variants, what each of them says counts too (STP-2). */
import { expect, test } from 'bun:test'
import type { Rule } from '@nexgile/agent-spec/schema'
import { countries, variantOf } from '../../interpreter/__tests__/countries.ts'
import { holdsByActive } from '../index.ts'

const own = countries((rules) => void (rules['refund-by-country']!.valid = { from: '2027-01-01', until: '2027-06-30' }))
const holds = (change: (rules: Record<string, Rule>) => void = () => {}) => holdsByActive(own, countries(change), 'rule/refund-by-country', '2027-09-01')

test('that somebody approved a variant again, gave it another owner or another source changes nothing about it', () => {
  expect(holds()).toBe(true)
  expect(holds((rules) => {
    Object.assign(variantOf(rules, 'refund-by-country', 'austria'), { approved: undefined, state: 'draft', owner: 'role:finance-head', source: { kind: 'document', ref: 'other.xlsx' } })
  })).toBe(true)
})

test('another value in a variant, one more and one less are another rule', () => {
  expect(holds((rules) => void (variantOf(rules, 'refund-by-country', 'austria').cells!.small!.when = { amount: { at_most: '301.00' } }))).toBe(false)
  expect(holds((rules) => void rules['refund-by-country']!.table!.variants!.of.pop())).toBe(false)
  expect(holds((rules) => void (rules['refund-by-country']!.table!.variants!.of[2]!.values = ['FR', 'MC']))).toBe(false)
})
