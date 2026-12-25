/** Runs made cases of a rule without a Runtime: the rule decides, and the expectations of the case are asked. */
import { checkExpression, evaluateCondition, typeOfData } from '../../expr/index.ts'
import type { PackageTest, Rule } from '../../schema/index.ts'
import { checkRule, evaluateRule } from '../../tables/index.ts'
import type { Json } from '../../schema/index.ts'

/** Why the case fails with this rule, or null when it passes. */
export function failure(rule: Rule, test: PackageTest): string | null {
  const { checked, errors } = checkRule(rule)
  if (!checked) return `the rule is broken: ${errors[0]?.message}`
  const result = evaluateRule(checked, test.input as Json, { id: 'r', caseId: 'c', startedAt: test.at!, timeZone: 'UTC' })
  if (test.expect.state !== (result.ok ? 'done' : 'failed')) return result.ok ? 'it decided, and it should not' : result.message
  if (!result.ok) return null
  for (const text of test.expect.output ?? []) {
    const { expression, errors: wrong } = checkExpression(text, { output: typeOfData(rule.output) }, { result: 'boolean' })
    if (!expression) return `${text}: ${wrong[0]?.message}`
    const answer = evaluateCondition(expression, { output: result.output })
    if (!answer.ok || !answer.value) return `${text} is not true: ${JSON.stringify(result.output)}`
  }
  return null
}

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
