/** Tables with a variant for a region, a customer or a plan (STP-2): what the record says, and that nothing decides in the place of a variant that nobody approved. */
import { describe, expect, test } from 'bun:test'
import type { Rule, Variant } from '@nexgile/agent-spec/schema'
import { type CheckedRule, checkRule, evaluateRule } from '@nexgile/agent-spec/tables'
import type { Json, JsonObject, RunEvent } from '../../contracts/index.ts'
import { checkEvent } from '../../record/event-schemas.ts'
import { MemoryWorkflows } from '../../testing/index.ts'
import { ruleDecidedBy } from '../rule-decided.ts'
import { countries, variantOf } from './countries.ts'

const RUN = { id: 'run-1', caseId: 'case-1', startedAt: '2028-05-04T09:30:00Z', timeZone: 'Europe/Berlin' }
type Decided = Extract<RunEvent, { type: 'rule.decided' }>

function decided(rule: Rule, input: JsonObject, hide?: <T extends Json>(value: T) => T): Decided {
  const checked = checkRule(rule).checked as CheckedRule
  const result = evaluateRule(checked, input, RUN)
  if (!result.ok) throw new Error(result.message)
  const event = ruleDecidedBy(checked, { step: 'decide', rule: rule.id }, input, result, hide)
  expect(checkEvent(event)).toEqual(event)
  return event
}
const { 'refund-by-country': byCountry } = countries().rules
const from = (region: string | undefined, amount = '400.00', reason = 'broken'): JsonObject => ({ amount, reason, ...(region !== undefined && { customer: { region } }) })

describe('what the record says', () => {
  test('the variant stands there beside its row, also when the row comes from the basis', () => {
    expect(decided(byCountry!, from('AT'))).toEqual({
      type: 'rule.decided', v: 3, step: 'decide', rule: 'refund-by-country', by: 'table', person: null, variant: 'austria', row: 'medium', rows: null, gives: null,
      input: from('AT'), output: { decision: 'ask', who: 'head of Austria' },
    })
    expect(decided(byCountry!, from('LI', '40.00', 'too late'))).toMatchObject({ v: 3, variant: 'switzerland', row: 'late-small', output: { decision: 'pay' } })
    expect(decided(byCountry!, from('FR', '40.00', 'too late'))).toMatchObject({ v: 3, variant: 'france', row: 'otherwise', output: { who: 'head of France' } })
  })

  test.each(['US', undefined])('where no variant fits (%s), the basis decided, and that is not "nobody knows"', (region) => {
    expect(decided(byCountry!, from(region))).toMatchObject({ v: 3, variant: null, row: 'small', output: { decision: 'pay' } })
  })

  test('where several rows fit, they are named too, and what is hidden stays hidden in what each gave', () => {
    const rule: Rule = {
      ...byCountry!, id: 'points', output: { type: 'object', properties: { points: { type: 'integer' } }, required: ['points'] },
      table: {
        fits: 'sum',
        rows: [{ id: 'a', when: { reason: 'broken' }, then: { points: 10 } }, { id: 'b', when: { amount: { more: '100.00' } }, then: { points: 20 } }],
        variants: { by: 'customer.region', when_none: 'basis', of: [{ id: 'austria', title: 'Austria', values: ['AT'], cells: { b: { then: { points: 30 } } }, state: 'approved' } as Variant] },
      } as Rule['table'],
    }
    expect(decided(rule, from('AT'))).toMatchObject({ v: 3, variant: 'austria', row: null, rows: ['a', 'b'], gives: [{ points: 10 }, { points: 30 }], output: { points: 40 } })
    const hide = <T extends Json>(value: T): T => JSON.parse(JSON.stringify(value).replaceAll('30', '"[number 1]"')) as T
    expect(decided(rule, from('AT'), hide)).toMatchObject({ gives: [{ points: 10 }, { points: '[number 1]' }] })
  })
})

const order = (region: string, plan = 'gold', amount = '450.00'): JsonObject => ({ order: 'O-1', amount, reason: 'broken', region, plan })

test('the whole package runs, and each decision names its variant', async () => {
  const workflows = new MemoryWorkflows(countries())
  expect(await workflows.run('refund-request', order('at'))).toMatchObject({ result: 'done', output: { decision: 'ask', days: 1 } })
  expect(workflows.record.of('run-refund-request', 'rule.decided').map(({ v, rule, row, ...more }) => [v, rule, row, 'variant' in more ? more.variant : undefined])).toEqual([
    [3, 'refund-by-country', 'medium', 'austria'], [3, 'days-to-answer', 'otherwise', 'gold'],
  ])
})

test('a value for which nothing is said is a mistake where the table refuses it, and nothing is decided', async () => {
  const workflows = new MemoryWorkflows(countries())
  expect(await workflows.run('refund-request', order('US', 'platinum'))).toMatchObject({ result: 'failed', problem: { code: 'no_variant' } })
  expect(workflows.record.of('run-refund-request', 'rule.decided').map(({ rule }) => rule)).toEqual(['refund-by-country'])
})

describe('a variant that nobody has approved', () => {
  /** Each run has workflows of its own: here a workflow runs once. */
  const runs = async (input: JsonObject, change?: (rules: Record<string, Rule>) => void, hasChanged: readonly string[] = []) => {
    const workflows = new MemoryWorkflows(countries(change))
    for (const one of hasChanged) workflows.rules.changed.add(one)
    const { result, output, problem } = await workflows.run('refund-request', input)
    return { result, output, problem, decided: workflows.record.of('run-refund-request', 'rule.decided').map(({ rule }) => rule) }
  }

  test.each([
    ['draft', 'Nobody has approved it yet.'],
    ['tested', 'Nobody has approved it yet.'],
    ['outdated', 'Its source has changed since it was approved.'],
  ] as const)('%s: the step fails and says it, and never does the basis decide in its place', async (state, why) => {
    const change = (rules: Record<string, Rule>) => void (variantOf(rules, 'refund-by-country', 'austria').state = state)
    expect(await runs(order('AT'), change)).toMatchObject({
      result: 'failed', output: null, problem: { code: 'rule_not_in_use', message: `The variant "Austria" of the rule "refund-by-country" cannot be used. ${why}` }, decided: [],
    })
    // it says nothing about the others, nor about the basis
    for (const region of ['US', 'FR']) expect(await runs(order(region), change)).toMatchObject({ result: 'done', output: { decision: 'pay' } })
  })

  test('it does not stop the rule while another variant decides', async () => {
    const change = (rules: Record<string, Rule>) => void (variantOf(rules, 'days-to-answer', 'basic').state = 'draft')
    expect(await runs(order('AT'), change)).toMatchObject({ result: 'done', output: { days: 1 } })
    expect(await runs(order('AT', 'basic'), change)).toMatchObject({
      result: 'failed', problem: { message: 'The variant "Basic" of the rule "days-to-answer" cannot be used. Nobody has approved it yet.' }, decided: ['refund-by-country'],
    })
  })

  test('one whose own source has changed since the release decides nothing', async () => {
    const changed = ['refund-by-country.austria']
    expect(await runs(order('AT'), undefined, changed)).toMatchObject({ result: 'failed', problem: { message: expect.stringContaining('Its source has changed since it was approved.') }, decided: [] })
    expect(await runs(order('US'), undefined, changed)).toMatchObject({ result: 'done' })
  })
})
