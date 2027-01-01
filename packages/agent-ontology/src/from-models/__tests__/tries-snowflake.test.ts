/** Semantic views of Snowflake that somebody made to hurt, as `tries.test.ts` has them for dbt. */
import { describe, expect, test } from 'bun:test'
import { draftFromModel, readModel, type ModelDrafts, type WhyCode } from '../index.ts'

const MOST = 3_000
const many = (count: number, one: (at: number) => string, by = ' + '): string => Array.from({ length: count }, (_, at) => one(at)).join(by)
type Named = Record<string, string>
const list = (parts: Named) => Object.entries(parts).map(([name, expr]) => ({ name, expr }))
const view = (metrics: Named, { facts = {}, whole = {} }: { facts?: Named; whole?: Named } = {}): string => JSON.stringify({ name: 'v', tables: [{ name: 'o', base_table: { table: 'orders' }, facts: list({ a: 'a', ...facts }), metrics: list({ ...metrics, good: 'COUNT(*)' }) }], metrics: list(whole) })
function drafts(text: string): ModelDrafts {
  const read = readModel([{ path: 'v.yaml', text }], 'snowflake')
  if (!read.ok) throw new Error(read.message)
  return draftFromModel({ model: read.model, ref: 'shop', readAt: '2027-01-01' })
}
const whyOf = ({ left }: ModelDrafts, name = 'x'): WhyCode | undefined => left.find((one) => one.kind === 'number' && one.name === name)?.why.code
const doubled = (count: number, name: string, first: string, by = '+'): Named => Object.fromEntries(Array.from({ length: count }, (_, at) => [`${name}${at}`, at === 0 ? first : `${name}${at - 1} ${by} ${name}${at - 1}`]))

describe('a number', () => {
  test.each([
    ['with 9,000 brackets', `${'('.repeat(9_000)}1${')'.repeat(9_000)}`],
    ['with two million brackets', '('.repeat(2_000_000)],
    ['with 1,500 conditions', `COUNT_IF(${many(1_500, (at) => `a = ${at}`, ' and ')})`],
    ['with 300 pairs of conditions', `COUNT_IF(${many(300, (at) => `(a = ${at} or s = '${at}')`, ' and ')})`],
    ['with 50 times IFF in one another', `SUM(${'IFF(a > 1, '.repeat(50)}1${', 2)'.repeat(50)})`],
    ['with DECODE of 900 pairs', `SUM(DECODE(a, ${many(900, (at) => `${at}, ${at}`, ', ')}))`],
    ['that is added 4,000 times', many(4_000, () => 'good')],
  ])('%s is listed as too large, and the one beside it comes in', (_, expr) => {
    const found = drafts(view({ x: expr }))
    expect(whyOf(found)).toBe('too_large')
    expect(found.numbers.map(({ name }) => name)).toEqual(['Good'])
  }, MOST)

  test('fields, numbers and numbers of the whole view that are each twice the one before, end', () => {
    expect(whyOf(drafts(view({ x: 'SUM(f18)' }, { facts: doubled(19, 'f', 'a') })))).toBe('too_large')
    expect(whyOf(drafts(view({ x: 'SUM(f40)' }, { facts: doubled(41, 'f', 'a') })))).toBe('too_large')
    expect(whyOf(drafts(view({ x: 'COUNT_IF(f40)' }, { facts: doubled(41, 'f', 'a > 1', 'and') })))).toBe('too_large')
    expect(whyOf(drafts(view({ x: 'SUM(f0)' }, { facts: { f0: 'f1 + 1', f1: 'f2 + f2', f2: 'f0' } })))).toBe('circle')
    expect(whyOf(drafts(view(doubled(60, 'm', 'SUM(a)'))), 'm59')).toBe('too_large')
    expect(whyOf(drafts(view({}, { whole: { ...doubled(60, 'm', 'SUM(o.a)'), first: 'm59' } })), 'first')).toBe('too_large')
    expect(whyOf(drafts(view(Object.fromEntries(Array.from({ length: 3_000 }, (_, at) => [`m${at}`, at === 2_999 ? 'SUM(a)' : `m${at + 1}`])))), 'm0')).toBe('too_large')
  }, 2 * MOST)

  test('names that a program has for itself are names like any other', () => {
    const facts = { constructor: 'a + 1', toString: 'a + 2', hasOwnProperty: 'a + 3' }
    const found = drafts(view({ x: 'SUM(constructor)', y: 'SUM(toString)', z: 'SUM(__proto__)' }, { facts }))
    expect(found.finds.filter(({ kind }) => kind === 'number').map(({ content }) => content.formula)).toEqual(['sum(a + 1)', 'sum(a + 2)', 'sum(proto)', 'count()'])
  })
})

describe('a file', () => {
  test.each([
    ['whose text in quotes never ends', `tables:\n  - name: "${'a\n'.repeat(300_000)}`],
    ['with 20,000 lines that each open a quote', `tables:\n${'  a: "\n'.repeat(20_000)}`],
    ['with a name of a million signs', `${'a'.repeat(1_000_000)}: "\nb`],
    ['that is 200,000 levels deep', '[{"tables":'.repeat(200_000)],
    ['with a part that stands in itself a billion times', `a: &a [x, x, x, x, x, x, x, x, x]\n${many(9, (at) => `b${at}: &b${at} [${many(9, () => `*${at === 0 ? 'a' : `b${at - 1}`}`, ', ')}]`, '\n')}\ntables: *b8`],
  ])('%s is refused, and nobody waits', (_, text) => {
    const read = readModel([{ path: 'v.yaml', text }], 'snowflake')
    expect(read.ok ? null : read.code).toMatch(/^not_(?:readable|a_model)$/)
  }, MOST)

  test('2,000 numbers over 20 tables are read and drafted in seconds', () => {
    const tables = Array.from({ length: 20 }, (_, table) => ({
      name: `t${table}`, base_table: { schema: 's', table: `t${table}` }, primary_key: { columns: ['id'] }, dimensions: [{ name: 's', expr: 's' }, { name: 'day', expr: 'ordered_on', data_type: 'DATE' }],
      facts: [{ name: 'net', expr: 'total - coalesce(rebate, 0)' }], metrics: Array.from({ length: 100 }, (_, at) => ({ name: `n${table}_${at}`, expr: at % 2 ? `SUM(IFF(s = 'x${at}' AND day >= '2026-01-01', net, 0))` : `n${table}_${at + 1} / NULLIF(COUNT(*), 0)` })),
    }))
    const from = performance.now()
    const found = drafts(JSON.stringify({ tables }))
    expect(found.numbers).toHaveLength(2_000)
    expect(performance.now() - from).toBeLessThan(10_000)
  }, 15_000)
})
