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
import { type CheckedRule, checkRule, evaluateRule } from '../tables/index.ts'
import { dayOf, noon } from './days.ts'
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
  output: JsonFields | null
}

const cannot = (message: string): RuleRun => ({ result: 'could_not_run', message, row: null, output: null })

/** The rules of a package, ready for many tests: each of them is read once. */
export function ruleRunner(pkg: Pick<AgentPackage, 'rules'>): (test: Pick<PackageTest, 'rule' | 'input' | 'at' | 'expect'>) => RuleRun {
  const ready = new Map<string, CheckedRule | string>()
  const readyRule = (id: string): CheckedRule | string => {
    if (!Object.hasOwn(pkg.rules, id)) return `There is no rule "${id}" any more.`
    const { checked, errors } = checkRule(pkg.rules[id]!)
    if (!checked) return `The rule "${id}" is broken: ${errors[0]?.message ?? 'it cannot be read'}`
    return checked.way.by === 'person' ? 'A person decides here, and not the rule.' : checked
  }
  return ({ rule: id, input: written, at, expect }) => {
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
    const by = { row: decided.ok ? (decided.row ?? null) : null, ...(decided.ok && decided.rows && takesAll(pkg.rules[id]!.table?.fits ?? 'one') && { rows: decided.rows.map(({ row }) => row) }) }
    if (expect.state !== undefined && expect.state !== state) return { result: 'failed', message: decided.ok ? 'The rule decides, and it should not.' : decided.message, ...by, output }
    if (expect.output === undefined) return expect.state === undefined ? cannot('This test expects nothing that a rule can show.') : { result: 'passed', message: null, ...by, output }
    if (!decided.ok) return { result: 'failed', message: decided.message, ...by, output }
    for (const text of expect.output) {
      const wrong = whyWrong(text, shape, { input, output: decided.output })
      if (wrong) return { result: wrong.cannot ? 'could_not_run' : 'failed', message: wrong.message, ...by, output }
    }
    return { result: 'passed', message: null, ...by, output }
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
