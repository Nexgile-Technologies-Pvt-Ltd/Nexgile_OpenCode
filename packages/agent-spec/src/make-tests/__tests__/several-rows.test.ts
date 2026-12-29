/** The cases of tables in which several rows fit: the rule passes its own, and a mistake in the table or in the way it is read fails one of them. */
import { describe, expect, test } from 'bun:test'
import { fixture } from '../../schema/__tests__/fixtures.ts'
import { type Fits, type PackageTest, type Rule, TestSchema } from '../../schema/index.ts'
import { makeTests, ruleRunner } from '../index.ts'
import { casesOfRule } from '../rule-cases.ts'
import { failure } from './helpers.ts'

const pkg = fixture('delays')
const made = await makeTests(pkg)
const rules = Object.values(pkg.rules)
const testsOf = ({ id }: Rule) => made.find(({ entry }) => entry === `rule:${id}`)!.tests
const isFound = (right: Rule, wrong: Rule) => testsOf(right).some((one) => failure(wrong, one) !== null)
const withRows = (rule: Rule, change: (table: NonNullable<Rule['table']>) => void): Rule => {
  const wrong = structuredClone(rule)
  change(wrong.table!)
  return wrong
}

describe.each(rules.map((rule) => [`${rule.id} (${rule.table!.fits})`, rule] as const))('%s', (_, rule) => {
  const tests = testsOf(rule)
  test('has cases that the format takes and that the rule passes', () => {
    expect(tests.length).toBeGreaterThan(3)
    for (const one of tests) expect([TestSchema.safeParse(one).error?.issues ?? [], one.title, failure(rule, one)]).toEqual([[], one.title, null])
  })
  test('each row has its part in some case, several of them together in one, and there is one in which none fits, where that can be', () => {
    const run = ruleRunner(pkg)
    const seen = tests.map((one) => run(one)).filter(({ output }) => output !== null)
    const rows = new Set(seen.flatMap(({ row, rows = [] }) => [...rows, ...(row === null ? [] : [row])]))
    // of a priority only the row that wins has one
    if (rule.table!.fits !== 'priority') {
      expect([...rows].filter((id) => id !== 'otherwise').sort()).toEqual(rule.table!.rows.map(({ id }) => id).sort())
      expect(seen.some(({ rows = [] }) => rows.length > 1)).toBe(true)
      // one row of the people fits always
      expect(seen.some(({ row, rows = [] }) => rows.length === 0 && (row === null || row === 'otherwise'))).toBe(rule.id !== 'delay-people')
    }
  })
  test('a row that is not there, or whose condition was forgotten, fails one', () => {
    const table = rule.table!
    for (const [at, { id, when }] of table.rows.entries()) {
      expect([id, 'gone', isFound(rule, withRows(rule, ({ rows }) => void rows.splice(at, 1)))]).toEqual([id, 'gone', true])
      for (const field of Object.keys(when)) expect([id, field, isFound(rule, withRows(rule, ({ rows }) => void delete rows[at]!.when[field]))]).toEqual([id, field, true])
    }
  })
})

test('a table that is read in another way fails one, also when its rows are the same', () => {
  const read = (id: string, fits: Fits, more: object = {}) => isFound(pkg.rules[id]!, { ...pkg.rules[id]!, table: { ...pkg.rules[id]!.table!, fits, ...more } })
  expect([read('delay-points', 'largest'), read('delay-points', 'smallest'), read('delay-points', 'first'), read('delay-credit', 'smallest')]).toEqual([true, true, true, true])
  // what was the most important is the least important
  expect(read('delay-level', 'priority', { order: { level: [...(pkg.rules['delay-level']!.table!.order!.level as string[])].reverse() } })).toBe(true)
  expect([read('delay-reasons', 'list_by_row', { order: undefined }), read('delay-people', 'list_by_priority', { order: { people: ['nobody'] } })]).toEqual([true, true])
})

describe('amounts whose currency stands beside them', () => {
  const credit = pkg.rules['delay-credit']!
  test('are compared together with it, also of a table in which one row fits', () => {
    const first: Rule = { ...credit, table: { ...credit.table!, fits: 'first' } }
    for (const rule of [credit, first]) {
      const tests = casesOfRule(rule, { most: 200 }).cases.map((draft, at) => ({ id: `case-${at}`, rule: rule.id, ...draft }) as PackageTest)
      expect(tests.flatMap(({ expect: { output = [] } }) => output)).toContain("${output.currency} == 'EUR' and decimal(${output.credit}) == 20.00")
      expect(tests.map((one) => failure(rule, one)).filter((message) => message !== null)).toEqual([])
      const other = withRows(rule, ({ rows }) => rows.forEach(({ then }) => void (then.currency = 'USD')))
      expect(tests.some((one) => failure(other, one) !== null)).toBe(true)
    }
  })
  test('in a list, each of them is added up, and no two currencies', () => {
    const list = { ...credit, output: { type: 'object', properties: { credits: { type: 'array', items: credit.output } }, required: ['credits'] }, table: { fits: 'list', rows: credit.table!.rows } } as unknown as Rule
    const tests = casesOfRule(list, { most: 200 }).cases.map((draft, at) => ({ id: `case-${at}`, rule: list.id, ...draft }) as PackageTest)
    expect(tests.map((one) => failure(list, one)).filter((message) => message !== null)).toEqual([])
    const [row] = list.table!.rows
    const mixed = withRows(list, ({ rows }) => void (rows[0] = { ...row!, then: { ...row!.then, currency: 'USD' } }))
    const both = casesOfRule(mixed, { most: 200 }).cases.map((draft, at) => ({ id: `case-${at}`, rule: list.id, ...draft }) as PackageTest)
    expect(both.map((one) => failure(mixed, one)).filter((message) => message !== null)).toEqual([])
  })
})
