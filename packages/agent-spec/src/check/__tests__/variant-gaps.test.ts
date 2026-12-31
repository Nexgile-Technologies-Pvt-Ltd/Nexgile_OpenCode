/** Nobody can take a case away from one variant of a decision table without the check of the package seeing it (epic STP, #2120): 200 gaps, planted into the variants of one table in eight ways. */
import { describe, expect, test } from 'bun:test'
import type { Json } from '../../expr/index.ts'
import { type Rule, RuleSchema, type Table, type Variant } from '../../schema/rules.ts'
import { allInOne, COUNTRIES, ruleWith } from '../../tables/__tests__/countries.ts'
import { checkRule, evaluateRule } from '../../tables/index.ts'
import type { Add, Found } from '../finding.ts'
import type { Known } from '../known.ts'
import { checkTables } from '../tables.ts'

const run = { id: 'run-1', caseId: 'case-1', startedAt: '2027-03-27T23:30:00Z', timeZone: 'Europe/Berlin' }
const foundIn = (rule: Rule): Found[] => {
  const found: Found[] = []
  checkTables({ pkg: { rules: { [rule.id]: rule } } } as unknown as Known, ((one: Found) => void found.push(one)) as Add)
  return found
}
const says = (rule: Rule, input: Json) => {
  const { checked, errors } = checkRule(rule)
  if (!checked) throw new Error(errors.map(({ message }) => message).join('\n'))
  const said = evaluateRule(checked, input, run)
  return said.ok ? said.row : said.code
}
/** The same numbers in every run of the test. */
function made(seed: number): () => number {
  let state = seed
  return () => (state = (state * 48_271 + 11) % 2_147_483_647) / 2_147_483_647
}

/** One variant that somebody has changed, and a case that nothing decides any more. */
interface Planted {
  change: Partial<Variant>
  basis?: Partial<Table>
  input: { amount: string; reason: string }
}
const euro = (cents: number): string => (cents / 100).toFixed(2)
const row = (of: string, when: object) => ({ [of]: { when } }) as Variant['cells']
const WAYS: Readonly<Record<string, (random: () => number) => Planted>> = {
  'two borders that do not meet': (random) => {
    const [low, wide] = [Math.floor(random() * 100_000) + 1, Math.floor(random() * 50_000) + 1]
    return { change: { cells: { ...row('small', { amount: { at_most: euro(low) } }), ...row('medium', { amount: { more: euro(low + wide), at_most: '2000.00' } }) } }, input: { amount: euro(low + 1 + Math.floor(random() * wide)), reason: 'broken' } }
  },
  'one cent on the border': (random) => {
    const at = euro(Math.floor(random() * 199_000) + 1)
    return { change: { cells: { ...row('small', { amount: { less: at } }), ...row('medium', { amount: { more: at, at_most: '2000.00' } }) } }, input: { amount: at, reason: 'broken' } }
  },
  'nothing above a number': (random) => {
    const top = Math.floor(random() * 1_000_000) + 200_001
    return { change: { cells: row('large', { amount: { more: '2000.00', at_most: euro(top) } }) }, input: { amount: euro(top + 1 + Math.floor(random() * 1_000)), reason: 'broken' } }
  },
  'a row that is left out': (random) => {
    const [id, amount] = ([['small', '12.00'], ['medium', '900.00'], ['large', '9000.00']] as const)[Math.floor(random() * 3)]!
    return { change: { without: [id] }, input: { amount, reason: 'broken' } }
  },
  'one reason less': (random) => {
    const [stays, gone] = random() < 0.5 ? ['too late', 'changed mind'] : ['changed mind', 'too late']
    return { change: { cells: row('late', { reason: [stays!] }) }, input: { amount: euro(Math.floor(random() * 500_000)), reason: gone! } }
  },
  'a row of its own that takes less': (random) => {
    const from = Math.floor(random() * 40_000) + 1
    return {
      change: { without: ['small'], rows: [{ id: 'small-here', when: { amount: { at_least: euro(from), at_most: '500.00' }, reason: 'broken' }, then: { result: 'pay' } }] },
      input: { amount: euro(Math.floor(random() * from)), reason: 'broken' },
    }
  },
  'no "in all other cases" any more': (random) => ({
    basis: { rows: allInOne().table.rows.filter(({ id }) => id !== 'late'), otherwise: { result: 'refuse' } },
    change: { otherwise: null }, input: { amount: euro(Math.floor(random() * 500_000)), reason: random() < 0.5 ? 'too late' : 'changed mind' },
  }),
  'a row only for one plan': () => ({ change: { cells: row('medium', { customer: { expr: "not is_missing(${input.customer.plan})" } }) }, input: { amount: '700.00', reason: 'broken' } }),
}
const NAMES = Object.keys(WAYS)

describe('a gap in one variant', () => {
  test('200 of them, each in another number or another way, are all seen, with the name of the variant that has it', () => {
    const random = made(4711)
    const codes = Object.keys(COUNTRIES).filter((code) => code !== 'DE')
    const seen: string[] = []
    for (let nth = 0; nth < 200; nth++) {
      const way = NAMES[nth % NAMES.length]!
      const { change, basis, input } = WAYS[way]!(random)
      const code = codes[Math.floor(random() * codes.length)]!
      const { title } = COUNTRIES[code]!
      // the others follow the basis, so that the one that was changed is the only one that can be meant
      const of: Variant[] = codes.map((one) => ({ id: COUNTRIES[one]!.title.toLowerCase(), title: COUNTRIES[one]!.title, values: [one], state: 'approved', ...(one === code && change) }))
      const { rows, ...more } = { ...allInOne().table, ...basis, variants: { by: 'customer.region', of } }
      const rule = RuleSchema.parse({ ...ruleWith({ rows, ...more }) })
      const about = `${nth}, ${way}, ${title}`
      // it is a gap: nothing decides this case there, and somebody else's is decided
      const at = (region: string) => says(rule, { customer: { region }, ...input })
      expect([about, at(code), at('DE') === 'no_row', at(codes.find((one) => one !== code)!) === 'no_row']).toEqual([about, 'no_row', false, false])
      const found = foundIn(rule).filter(({ code: said }) => said === 'TABLE_CASE_WITHOUT_ROW')
      expect([about, found.length > 0, found.every(({ message, path }) => message.startsWith(`In the variant "${title}": No row of the table fits when `) && path[1] === 'variants' && path[3] === codes.indexOf(code))]).toEqual([about, true, true])
      seen.push(way)
    }
    expect([seen.length, new Set(seen).size]).toEqual([200, NAMES.length])
  })

  test('without one, the check says nothing', () => {
    expect(foundIn(allInOne())).toEqual([])
  })

  test('the same one in several variants is said once, with all their names, and one that comes from the basis is said there', () => {
    const table = allInOne().table
    const of = table.variants.of.map((variant) => (['Spain', 'Belgium', 'Germany'].includes(variant.title) ? { ...variant, cells: { ...variant.cells, ...row('late', { reason: ['too late'] }) } } : variant))
    const both = foundIn(RuleSchema.parse(ruleWith({ ...table, variants: { ...table.variants, of } })))
    expect(both.map(({ code, message }) => [code, message.split(':')[0]])).toEqual([['TABLE_CASE_WITHOUT_ROW', 'In the variants "Germany", "Spain" and "Belgium"']])
    const rows = table.rows.map((one) => (one.id === 'late' ? { ...one, when: { reason: 'too late' } } : one))
    const inBasis = foundIn(RuleSchema.parse(ruleWith({ ...table, rows }))).filter(({ code }) => code === 'TABLE_CASE_WITHOUT_ROW')
    expect(inBasis.map(({ path }) => path)).toEqual([['table']])
  })

  test('200 variants with a gap of their own each: what is said is short, and no variant of them all can hide behind the others', () => {
    const of = Array.from({ length: 200 }, (_, nth): Variant => ({
      id: `customer-${nth}`, title: `Customer ${nth}`, values: [`C${nth}`], state: 'approved',
      ...(nth === 199 && { cells: { ...row('small', { amount: { at_most: '100.00' } }), ...row('medium', { amount: { more: '100.01', at_most: '2000.00' } }) } }),
    }))
    const rule = RuleSchema.parse(ruleWith({ ...allInOne().table, variants: { by: 'customer.region', of } }))
    expect(foundIn(rule).map(({ message }) => message.split(':')[0])).toEqual(['In the variant "Customer 199"'])
    const all = of.map((variant, nth): Variant => ({ ...variant, cells: { ...row('small', { amount: { at_most: euro(10_000 + nth) } }), ...row('medium', { amount: { more: euro(10_002 + nth), at_most: '2000.00' } }) } }))
    const many = foundIn(RuleSchema.parse({ ...rule, table: { ...rule.table, variants: { ...rule.table!.variants, of: all } } }))
    expect(many.length).toBe(20)
    expect(many.at(-1)!.message).toEndWith(' This table has 180 more problems of this sort, in the variants "Customer 20", "Customer 21", "Customer 22", "Customer 23", "Customer 24" and 175 more.')
    expect(many.slice(0, -1).every(({ message }) => !message.includes('more problems'))).toBe(true)
  })

  test('a gap in the last variant stands before what is only written twice in the forty before it', () => {
    const twice = (nth: number): Partial<Variant> => ({ rows: [{ id: `again-${nth}`, when: { amount: { at_least: euro(100 + nth), at_most: euro(200 + nth) }, reason: 'broken' }, then: { result: 'pay' } }] })
    const of = Array.from({ length: 41 }, (_, nth): Variant => ({ id: `customer-${nth}`, title: `Customer ${nth}`, values: [`C${nth}`], state: 'approved', ...(nth === 40 ? { without: ['large'] } : twice(nth)) }))
    const found = foundIn(RuleSchema.parse(ruleWith({ ...allInOne().table, variants: { by: 'customer.region', of } })))
    expect([found.length, found[0]!.code, found[0]!.message.split(':')[0]]).toEqual([20, 'TABLE_CASE_WITHOUT_ROW', 'In the variant "Customer 40"'])
    expect(found.at(-1)!.message).toContain('This table has 21 more problems of this sort, in the variants ')
  })
})
