/** Models of Power BI that somebody made to hurt, as `tries.test.ts` has them for dbt: work that does not end, and files that take the whole import down. */
import { describe, expect, test } from 'bun:test'
import { draftFromModel, readModel, type ModelDrafts, type WhyCode } from '../index.ts'

const MOST = 3_000
const many = (count: number, one: (at: number) => string, by = ' + '): string => Array.from({ length: count }, (_, at) => one(at)).join(by)
const ENTITY = { type: 'entity', entityName: 'orders' }
const bim = (measures: Record<string, string>, { columns = [], source = ENTITY as object } = {} as { columns?: object[]; source?: object }): string => JSON.stringify({ model: { tables: [{
  name: 'O', columns: [{ name: 'a', dataType: 'double' }, { name: 's', dataType: 'string' }, ...columns], partitions: [{ source }], measures: Object.entries({ ...measures, good: 'COUNTROWS(O)' }).map(([name, expression]) => ({ name, expression })),
}] } })
function drafts(text: string, path = 'model.bim'): ModelDrafts {
  const read = readModel([{ path, text }], 'power_bi')
  if (!read.ok) throw new Error(read.message)
  return draftFromModel({ model: read.model, ref: 'shop', readAt: '2027-01-01' })
}
const whyOf = ({ left }: ModelDrafts, name = 'x'): WhyCode | undefined => left.find((one) => one.kind === 'number' && one.name === name)?.why.code
const inRows = (condition: string): string => `COUNTROWS(FILTER(O, ${condition}))`

describe('a measure', () => {
  test.each([
    ['with 9,000 brackets', `${'('.repeat(9_000)}1${')'.repeat(9_000)}`],
    ['with two million brackets', '('.repeat(2_000_000)],
    ['with 1,500 conditions', inRows(many(1_500, (at) => `O[a] = ${at}`, ' && '))],
    ['with 300 pairs of conditions', inRows(many(300, (at) => `(O[a] = ${at} || O[s] = "${at}")`, ' && '))],
    ['with a list of 3,900 values', inRows(`O[a] IN {${many(3_900, String, ', ')}}`)],
    ['with 40 variables that are each twice the one before', `${many(40, (at) => `VAR v${at} = ${at === 0 ? 'SUM(O[a])' : `v${at - 1} + v${at - 1}`}`, '\n')}\nRETURN v39`],
    ['with such variables in each row', `SUMX(O, ${many(40, (at) => `VAR v${at} = ${at === 0 ? '1' : `v${at - 1} + v${at - 1}`}`, '\n')}\nRETURN v39 * O[a])`],
    ['with a product of eight sums', `SUMX(O, ${many(8, () => '(O[a] + 1 + O[a] * 2)', ' * ')})`],
    ['with 4,000 times NOT', inRows(`${'NOT '.repeat(4_000)}O[a] > 1`)],
    ['that is added 4,000 times', many(4_000, () => '[good]')],
    ['that is divided 4,000 times', many(4_000, () => '[good]', ' / ')],
    ['with 50 times IF in one another', `SUMX(O, ${'IF(O[a] > 1, '.repeat(50)}1${', 2)'.repeat(50)})`],
  ])('%s is listed as too large, and the one beside it comes in', (_, dax) => {
    const found = drafts(bim({ x: dax }))
    expect(whyOf(found)).toBe('too_large')
    expect(found.numbers.map(({ name }) => name)).toEqual(['good'])
  }, MOST)

  test('measures and columns that are each made of the one before, also twice, end', () => {
    const chain = (count: number, one: (at: number) => string) => Object.fromEntries(Array.from({ length: count }, (_, at) => [`m${at}`, at === 0 ? 'SUM(O[a])' : one(at)]))
    expect(whyOf(drafts(bim(chain(3_000, (at) => `[m${at - 1}]`))), 'm2999')).toBe('too_large')
    expect(whyOf(drafts(bim(chain(60, (at) => `[m${at - 1}] + [m${at - 1}]`))), 'm59')).toBe('too_large')
    const columns = (dataType: string, one: (at: number) => string) => Array.from({ length: 41 }, (_, at) => ({ name: `c${at}`, dataType, expression: one(at) }))
    expect(whyOf(drafts(bim({ x: 'SUM(O[c40])' }, { columns: columns('double', (at) => (at === 0 ? 'O[a]' : `O[c${at - 1}] + O[c${at - 1}]`)) })))).toBe('too_large')
    expect(whyOf(drafts(bim({ x: inRows('O[c40]') }, { columns: columns('boolean', (at) => (at === 0 ? 'O[a] > 1' : `IF(O[c${at - 1}], O[a] > ${at}, O[c${at - 1}])`)) })))).toBe('too_large')
    expect(whyOf(drafts(bim({ x: 'SUM(O[c0])' }, { columns: [{ name: 'c0', dataType: 'double', expression: 'O[c1]' }, { name: 'c1', dataType: 'double', expression: 'O[c0]' }] })))).toBe('too_large')
  }, 2 * MOST)
})

test.each([
  ['a million brackets', '('.repeat(1_000_000)], ['a million lists', '{'.repeat(1_000_000)], ['two million quotes', '"'.repeat(1_999_999)], ['a name without an end', `[${'a '.repeat(900_000)}`], ['100,000 signs', `${'-'.repeat(100_000)}1`], ['100,000 times "not"', `${'not '.repeat(100_000)}1`],
  ['20,000 functions in one another', `${'(a) => '.repeat(20_000)}1`], ['5,000 brackets', `${'('.repeat(5_000)}1${')'.repeat(5_000)}`],
  ['60 steps that each join the one before with itself', `let ${many(60, (at) => (at === 0 ? 's0 = Sql.Database("a", "b"){[Schema="x", Item="y"]}[Data]' : `s${at} = Table.NestedJoin(s${at - 1}, {"a"}, s${at - 1}, {"a"}, "n")`), ', ')} in s59`],
])('a query of %s is not run and not waited for', (_, expression) => {
  const found = drafts(bim({}, { source: { type: 'm', expression } }))
  expect(found.numbers).toHaveLength(0)
  expect(['changed_table', 'too_large']).toContain(whyOf(found, 'good')!)
}, MOST)

test.each([
  ['3,000 tables in one another', many(3_000, (at) => `${'\t'.repeat(at)}table t${at}`, '\n')], ['100,000 columns of one name', `table O\n${'\tcolumn a\n'.repeat(100_000)}`], ['half a million empty lines in a formula', `table O\n\tmeasure x =\n${'\n'.repeat(500_000)}\tcolumn b\n`],
  ['10,000 formulas with empty lines', `table O\n${many(10_000, (at) => `\tmeasure x${at} =\n\n\n\n\t\t\tSUM(O[a])\n\n\n`, '')}`], ['a name with half a million dots', `table ${'a.'.repeat(500_000)}`], ['300,000 lines of description', `${'/// x\n'.repeat(300_000)}table O\n`],
])('a folder file with %s is read in time', (_, text) => { expect(drafts(text, 'model.tmdl').numbers).toHaveLength(0) }, MOST)

test('the names that every object of the language has are names like any other', () => {
  const found = drafts('table __proto__\n\tcolumn __proto__\n\t\t__proto__: x\n\t\tsourceColumn: constructor\n\tcolumn constructor\n\t\tdataType: int64\n\tmeasure valueOf = COUNTROWS(__proto__)\n\tpartition p = entity\n\t\tsource\n\t\t\tentityName: toString\n\t__proto__\n\t\tpolluted: yes\n', 'model.tmdl')
  expect(found.numbers.map(({ name }) => name)).toEqual(['valueOf'])
  expect(({} as Record<string, unknown>).polluted).toBeUndefined()
})
