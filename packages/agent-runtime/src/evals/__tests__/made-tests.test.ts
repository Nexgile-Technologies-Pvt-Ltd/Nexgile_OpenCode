/** The made cases of a rule (EVL-4 #1426) as tests of the Runtime: the interpreter runs the rule alone, and a planted mistake fails. */
import { describe, expect, test } from 'bun:test'
import { makeTests } from '@nexgile/agent-spec/make-tests'
import type { AgentPackage, PackageTest, Rule } from '@nexgile/agent-spec/schema'
import { packageWith } from '../../interpreter/__tests__/made-up.ts'
import { runTests } from '../run-tests.ts'
import { MemoryBench } from './memory-bench.ts'

const example = packageWith()
const [made] = await makeTests(example, { only: ['rule:refund-allowed'] })
const withTests = (tests: readonly PackageTest[], rule: Rule = example.rules['refund-allowed']!): AgentPackage => ({ ...example, rules: { ...example.rules, 'refund-allowed': rule }, tests: Object.fromEntries(tests.map((one) => [one.id, one])) })
const planted = (change: (rule: Rule) => void): Rule => {
  const rule = structuredClone(example.rules['refund-allowed']!)
  change(rule)
  return rule
}

describe('the made cases of a rule', () => {
  test('all of them pass with the rule from which they were made', async () => {
    const { results } = await runTests(new MemoryBench(), withTests(made!.tests))
    expect(results.length).toBeGreaterThanOrEqual(25)
    expect(results.filter(({ result }) => result !== 'passed').map(({ title, failures, problem }) => ({ title, failures, problem }))).toEqual([])
  })

  test('"less than" in place of "at most" in the rule: the case at exactly the limit fails and says where', async () => {
    const { results } = await runTests(new MemoryBench(), withTests(made!.tests, planted((rule) => (rule.table!.rows[0]!.when.amount = { less: '5000.00' }))))
    const failed = results.filter(({ result }) => result !== 'passed')
    expect(failed.map(({ title, result, step }) => [title, result, step])).toEqual([['refund-allowed: amount 5000.00, status paid', 'failed', 'rule']])
  })

  test('another decision for the same row: every case of the row fails', async () => {
    const { results } = await runTests(new MemoryBench(), withTests(made!.tests, planted((rule) => (rule.table!.rows[1]!.then.allowed = true))))
    const failed = results.filter(({ result }) => result === 'failed')
    expect(failed.map(({ title }) => title).sort()).toEqual(['refund-allowed: amount 5000.01, status paid', 'refund-allowed: amount 7500.00, status paid'])
    expect(failed[0]!.failures.map(({ check }) => check)).toEqual(['output'])
  })
})

test('a test of a rule or an action that is not there could not run, and says why', async () => {
  const one = { ...made!.tests[0]!, expect: { state: 'done' as const } }
  const { results } = await runTests(new MemoryBench(), withTests([{ ...one, rule: 'gone' }, { ...one, id: 'other', rule: undefined, action: 'gone' }]))
  expect(results.map(({ result, problem }) => [result, problem?.message])).toEqual([['could_not_run', 'The package has no rule "gone".'], ['could_not_run', 'The package has no action "gone".']])
})
