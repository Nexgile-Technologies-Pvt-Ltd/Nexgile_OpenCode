/** Runs made cases of a rule without a Runtime. */
import type { PackageTest, Rule } from '../../schema/index.ts'
import { ruleRunner } from '../index.ts'

/** Why the case fails with this rule, or null when it passes. */
export const failure = (rule: Rule, test: PackageTest): string | null => ruleRunner({ rules: { [rule.id]: rule } })({ ...test, rule: rule.id }).message

export const rule = (more: Partial<Rule> & Pick<Rule, 'input'>): Rule => ({
  id: 'r',
  title: 'A rule',
  output: { type: 'object', properties: { yes: { type: 'boolean' } }, required: ['yes'] },
  state: 'approved',
  source: { kind: 'person', ref: 'Olga' },
  owner: 'role:finance-head',
  valid: { from: '2027-01-01', until: null },
  ...more,
}) as Rule
