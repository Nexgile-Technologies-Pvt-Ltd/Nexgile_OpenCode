/**
 * Runs the test of a rule without a Runtime: a rule asks nobody, so the program decides it at once and in the same way as in a run. One thing is
 * different: a rule that nobody has approved yet decides too, because its tests are there for the person who is to approve it.
 */
import { checkExpression, evaluateCondition, typeOfData } from '../expr/index.ts'
import { holdsOn, whyNotInUse } from '../schema/entry.ts'
import { takesAll } from '../schema/fits.ts'
import type { AgentPackage } from '../schema/package.ts'
import type { Rule } from '../schema/rules.ts'
import { withFilesAs } from '../schema/test-files.ts'
import type { PackageTest } from '../schema/tests.ts'
import type { Json } from '../schema/values.ts'
import { BASIS } from '../schema/variants.ts'
import { type CheckedRule, checkRule, evaluateRule } from '../tables/index.ts'
import { dayOf, noon } from './days.ts'
import { overVariants, type TestInVariant } from './over-variants.ts'
import { type JsonFields, runAt } from './types.ts'

export interface RuleRun {
  /** `could_not_run`: nobody knows, such as with a rule that is broken or that a person decides. It never counts as passed. */
  result: 'passed' | 'failed' | 'could_not_run'
  /** Why it did not pass. */
  message: string | null
  /** The row of the table that decided. */
  row: string | null
  /** Of a table in which each row that fits has a part in the result: those that did. */
  rows?: string[]
  /** Of a table with variants: the one that decided, null when that was the basis. */
  variant?: string | null
  output: JsonFields | null
  /** Of a test over several variants: how it went in each of them. What stands beside this is the first one in which it did not pass. */
  each?: RunInVariant[]
}
export type RunInVariant = Omit<RuleRun, 'each'> & Pick<TestInVariant, 'title'> & { variant: string }

const cannot = (message: string): RuleRun => ({ result: 'could_not_run', message, row: null, output: null })

/** The rules of a package, ready for many tests: each of them is read once. */
export function ruleRunner(pkg: Pick<AgentPackage, 'rules'>): (test: Pick<PackageTest, 'rule' | 'input' | 'at' | 'expect' | 'variants'>) => RuleRun {
  const ready = new Map<string, CheckedRule | string>()
  const readyRule = (id: string): CheckedRule | string => {
    if (!Object.hasOwn(pkg.rules, id)) return `There is no rule "${id}" any more.`
    const { checked, errors } = checkRule(pkg.rules[id]!)
    if (!checked) return `The rule "${id}" is broken: ${errors[0]?.message ?? 'it cannot be read'}`
    return checked.way.by === 'person' ? 'A person decides here, and not the rule.' : checked
  }
  const run = ({ rule: id, input: written, at, expect }: Pick<PackageTest, 'rule' | 'input' | 'at' | 'expect'>): RuleRun => {
    if (id === undefined) throw new TypeError('This is no test of a rule')
    let rule = ready.get(id)
    if (rule === undefined) ready.set(id, (rule = readyRule(id)))
    if (typeof rule === 'string') return cannot(rule)
    const { valid, ...shape } = pkg.rules[id]!
    // in a real case a file is a number, and a rule sees no more of it
    const input = withFilesAs(shape.input, written as Json, (file) => (typeof file === 'object' && file !== null && 'name' in file ? file.name! : file))
    const now = at ?? noon(valid.from)
    const day = dayOf(now)
    const decided = holdsOn({ valid }, day) ? evaluateRule(rule, input, runAt(now)) : { ok: false as const, message: whyNotInUse({ state: 'approved', valid }, day)! }
    const [state, output] = decided.ok ? ['done', decided.output as JsonFields] as const : ['failed', null] as const
    const by = { row: decided.ok ? (decided.row ?? null) : null, ...(decided.ok && decided.rows && takesAll(pkg.rules[id]!.table?.fits ?? 'one') && { rows: decided.rows.map(({ row }) => row) }), ...(decided.ok && decided.variant !== undefined && { variant: decided.variant }) }
    if (expect.state !== undefined && expect.state !== state) return { result: 'failed', message: decided.ok ? 'The rule decides, and it should not.' : decided.message, ...by, output }
    if (expect.output === undefined) return expect.state === undefined ? cannot('This test expects nothing that a rule can show.') : { result: 'passed', message: null, ...by, output }
    if (!decided.ok) return { result: 'failed', message: decided.message, ...by, output }
    for (const text of expect.output) {
      const wrong = whyWrong(text, shape, { input, output: decided.output })
      if (wrong) return { result: wrong.cannot ? 'could_not_run' : 'failed', message: wrong.message, ...by, output }
    }
    return { result: 'passed', message: null, ...by, output }
  }
  return (test) => {
    const rule = test.rule !== undefined && Object.hasOwn(pkg.rules, test.rule) ? pkg.rules[test.rule]! : null
    const parts = rule && overVariants(rule, test as PackageTest)
    if (!parts) return run(test)
    const each = parts.map(({ variant, title, test: one }): RunInVariant => ({ ...(typeof one === 'string' ? cannot(one) : run(one)), variant, title }))
    const [bad, unclear] = [each.filter(({ result }) => result === 'failed'), each.filter(({ result }) => result === 'could_not_run')]
    const first = bad[0] ?? unclear[0]
    if (!first) return { result: 'passed', message: null, row: null, output: null, each }
    const others = bad.length + unclear.length - 1
    const where = first.variant === BASIS ? 'In the basis' : `In the variant "${first.title ?? first.variant}"`
    return { result: first.result, message: `${where}: ${first.message ?? ''}${others > 0 ? ` ${others} more ${others === 1 ? 'variant does' : 'variants do'} not pass.` : ''}`, row: first.row, output: first.output, each }
  }
}

/** An expectation may compare the output with the input, as in a test of a workflow. */
function whyWrong(text: string, { input, output }: Pick<Rule, 'input' | 'output'>, values: { input: Json; output: Json }): { cannot: boolean; message: string } | null {
  const { expression, errors } = checkExpression(text, { input: typeOfData(input), output: typeOfData(output) }, { result: 'boolean' })
  if (!expression) return { cannot: true, message: `${text}: ${errors[0]?.message ?? 'this cannot be read'}` }
  const answer = evaluateCondition(expression, values)
  if (!answer.ok) return { cannot: false, message: `${text}: ${answer.problem.message}` }
  return answer.value ? null : { cannot: false, message: `${text} is not true.` }
}
