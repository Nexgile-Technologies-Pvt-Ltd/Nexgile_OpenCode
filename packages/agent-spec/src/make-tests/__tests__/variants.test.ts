import { describe, expect, test } from 'bun:test'
import { variantOf, allInOne, BASIS, COUNTRIES, ruleWith } from '../../tables/__tests__/countries.ts'
import type { AgentPackage } from '../../schema/package.ts'
import type { Rule } from '../../schema/rules.ts'
import { type PackageTest, TestSchema } from '../../schema/tests.ts'
import { makeTests, oldTests, remakeTests, ruleRunner, untouched } from '../index.ts'

const pkgOf = (rule: Rule, tests: PackageTest[] = []): AgentPackage =>
  ({ rules: { [rule.id]: rule }, actions: {}, agents: {}, workflows: {}, reads: {}, objects: {}, tests: Object.fromEntries(tests.map((one) => [one.id, one])) }) as unknown as AgentPackage
const testOf = (more: object): PackageTest => TestSchema.parse({ id: 'one', title: 'One', rule: 'refund-needs-person', input: { amount: '400.00', reason: 'broken' }, expect: { output: ['${output.result} == "pay"'] }, ...more })
const run = (rule: Rule, one: PackageTest) => ruleRunner(pkgOf(rule))(one)

describe('one test over several variants', () => {
  const all = allInOne()

  test('runs in the basis and in each of them, and says in which it fails', () => {
    const ran = run(all, testOf({ variants: { in: 'all' } }))
    expect(ran.each!.map(({ variant, result }) => [variant, result])).toEqual([['basis', 'passed'], ...Object.values(COUNTRIES).map(({ title }) => [title.toLowerCase(), title === 'Austria' ? 'failed' : 'passed'])])
    expect(ran).toMatchObject({ result: 'failed', message: 'In the variant "Austria": ${output.result} == "pay" is not true.', row: 'medium', output: { result: 'ask', role: 'head-of-austria' } })
    expect(ran.each![2]).toEqual({ variant: 'austria', title: 'Austria', result: 'failed', message: '${output.result} == "pay" is not true.', row: 'medium', output: { result: 'ask', role: 'head-of-austria' } })
    const large = run(all, testOf({ input: { amount: '5000.00', reason: 'broken' }, expect: { output: ['${output.role} == "board"'] }, variants: { in: 'all' } }))
    expect(large.each!.filter(({ result }) => result === 'failed').map(({ variant }) => variant)).toEqual(['spain', 'poland'])
    expect(large.message).toBe('In the variant "Spain": ${output.role} == "board" is not true. 1 more variant does not pass.')
  })

  test('what is right in one variant may be something else', () => {
    const but = { austria: { output: ['${output.role} == "head-of-austria"'] } }
    expect(run(all, testOf({ variants: { in: 'all', but } })).result).toBe('passed')
    expect(run(all, testOf({ variants: { in: ['basis', 'austria'], but } })).each!.map(({ variant, result }) => [variant, result])).toEqual([['basis', 'passed'], ['austria', 'passed']])
    // a mistake where another result is expected is noticed too
    expect(run(all, testOf({ variants: { in: 'all', but: { austria: { state: 'failed' } } } })).message).toBe('In the variant "Austria": The rule decides, and it should not.')
  })

  test('a case that names the variant in its input is a test like any other one', () => {
    expect(run(all, testOf({ input: { amount: '400.00', reason: 'broken', customer: { region: 'at' } } }))).toMatchObject({ result: 'failed', variant: 'austria', row: 'medium' })
    expect(run(all, testOf({}))).toMatchObject({ result: 'passed', variant: null, row: 'small' })
    expect(run(ruleWith(BASIS), testOf({}))).toEqual({ result: 'passed', message: null, row: 'small', output: { result: 'pay' } })
  })

  test('what is not there is said, and never counts as passed', () => {
    expect(run(all, testOf({ variants: { in: ['norway'] } }))).toMatchObject({ result: 'could_not_run', message: 'In the variant "norway": The table of the rule "refund-needs-person" has no variant "norway".' })
    expect(run(ruleWith(BASIS), testOf({ variants: { in: 'all' } })).result).toBe('could_not_run')
    const refuses = allInOne({ when_none: 'refuse' })
    expect(run(refuses, testOf({ variants: { in: 'all' } })).each!.map(({ variant }) => variant)).not.toContain('basis')
    expect(run(refuses, testOf({ variants: { in: ['basis'] } })).message).toContain('No variant of the table holds')
  })

  test('the format says what is wrong', () => {
    const wrong = (more: object) => TestSchema.safeParse({ ...testOf({}), ...more }).error?.issues.map(({ path, message }) => `${path.join('.')}: ${message}`)
    expect(wrong({ variants: { in: ['austria', 'austria'] } })).toEqual(['variants.in.1: "austria" stands there twice.'])
    expect(wrong({ variants: { in: ['austria'], but: { spain: { state: 'done' } } } })).toEqual(['variants.but.spain: This test does not run in the variant "spain". Write it under "in" too, or take it out here.'])
    expect(wrong({ variants: { in: 'every' } })).toEqual(['variants.in: Write "all", or a list with the ids of variants. "basis" is the table without its variants.'])
    expect(wrong({ rule: undefined, workflow: 'refund', variants: { in: 'all' } })).toEqual(['variants: Only a decision table has variants: name its rule in "rule".'])
    expect(wrong({ variants: { in: 'all', but: { austria: {} } } })).toEqual(['variants.but.austria: Say what is expected in this variant: "output" or "state".'])
  })
})

describe('the tests that the program makes', () => {
  test('of a table without variants are those of before', async () => {
    const [made] = await makeTests(pkgOf(ruleWith(BASIS)))
    expect(made!.tests.length).toBeGreaterThan(10)
    expect(made!.tests.every(({ input }) => !('customer' in input) || JSON.stringify(input).length > 0)).toBe(true)
  })

  test('reach the basis, and in each variant the rows that are its own', async () => {
    const rule = allInOne()
    const [made] = await makeTests(pkgOf(rule))
    const { tests, notes } = made!
    expect(notes).toEqual([])
    expect(tests.length).toBeLessThanOrEqual(200)
    const ran = ruleRunner(pkgOf(rule))
    expect(tests.filter((one) => ran(one).result !== 'passed')).toEqual([])
    const decided = new Set(tests.map((one) => ran(one)).map(({ variant, row }) => `${variant ?? 'basis'} ${row}`))
    for (const row of BASIS.rows) expect(decided).toContain(`basis ${row.id}`)
    for (const variant of rule.table.variants.of) for (const row of [...Object.keys(variant.cells ?? {}), ...(variant.rows ?? []).map(({ id }) => id)]) expect(decided).toContain(`${variant.id} ${row}`)
    expect(untouched(pkgOf(rule), tests).rules).toEqual([])
  })

  test('are old when a variant decides something else, and not when somebody approves one', async () => {
    const rule = allInOne()
    const [made] = await makeTests(pkgOf(rule))
    const change = (to: object) => ({ ...rule, table: { ...rule.table, variants: { ...rule.table.variants, of: rule.table.variants.of.map((one) => (one.id === 'austria' ? { ...one, ...to } : one)) } } }) as Rule
    expect(await oldTests(pkgOf(change({ state: 'draft', note: 'Looked at.', owner: 'role:head-of-austria', title: 'Österreich' }), made!.tests))).toEqual([])
    const other = change({ values: ['AT', 'LI'] })
    expect(await oldTests(pkgOf(other, made!.tests))).toMatchObject([{ why: 'changed' }])
    const { remove, change: changed } = await remakeTests(pkgOf(change({ cells: undefined }), made!.tests))
    expect(remove.length + changed.length).toBeGreaterThan(0)
  })

  test('two hundred variants stay within the limit, and a note says what is missing', async () => {
    const [first] = [variantOf('AT')]
    const of = Array.from({ length: 200 }, (_, index) => ({ ...first, id: `v-${index}`, title: `V ${index}`, values: [`V${index}`] }))
    const [made] = await makeTests(pkgOf(allInOne({ of })))
    expect(made!.tests.length).toBe(200)
    expect(made!.notes.at(-1)).toContain('Not every variant has cases')
  })
})

test('a row that no test reaches is named with its variant', () => {
  const rule = allInOne()
  const left = untouched(pkgOf(rule), [testOf({ variants: { in: ['basis', 'austria'] } })]).rules[0]!.rows
  // the small row decides in the basis, and in Austria the medium one, which has a value of its own
  expect(left.some(({ id }) => id === 'small')).toBe(false)
  expect(left.find(({ id }) => id === 'austria/medium')).toBeUndefined()
  expect(left.find(({ id }) => id === 'austria/small')).toEqual({ id: 'austria/small', title: 'Austria: small' })
  expect(left.find(({ id }) => id === 'switzerland/late-small')).toEqual({ id: 'switzerland/late-small', title: 'Switzerland: Only in Switzerland.' })
  expect(left.find(({ id }) => id === 'medium')).toBeDefined()
})
