/** Metric views of Databricks that somebody made to hurt, as `tries.test.ts` has them for dbt. */
import { describe, expect, test } from 'bun:test'
import { draftFromModel, formatOf, readModel, type ModelDrafts, type WhyCode } from '../index.ts'

const MOST = 3_000
const many = (count: number, one: (at: number) => string, by = ' + '): string => Array.from({ length: count }, (_, at) => one(at)).join(by)
type Named = Record<string, string>
const list = (parts: Named) => Object.entries(parts).map(([name, expr]) => ({ name, expr }))
const view = (measures: Named, { fields = {}, root = {} }: { fields?: Named; root?: object } = {}): string => JSON.stringify({ version: 1.1, source: 'a.b.orders', fields: list({ a: 'a', ...fields }), measures: list({ ...measures, good: 'COUNT(1)' }), ...root })
function drafts(text: string, path = 'v.yaml'): ModelDrafts {
  const read = readModel([{ path, text }], 'databricks')
  if (!read.ok) throw new Error(read.message)
  return draftFromModel({ model: read.model, ref: 'shop', readAt: '2027-01-01' })
}
const whyOf = ({ left }: ModelDrafts, name = 'x'): WhyCode | undefined => left.find((one) => one.kind === 'number' && one.name === name)?.why.code
const doubled = (count: number, name: string, first: string, say = (one: string) => `${one} + ${one}`): Named => Object.fromEntries(Array.from({ length: count }, (_, at) => [`${name}${at}`, at === 0 ? first : say(`${name}${at - 1}`)]))

describe('a number', () => {
  test.each([
    ['with 9,000 brackets', `${'('.repeat(9_000)}1${')'.repeat(9_000)}`],
    ['with 1,500 conditions', `COUNT_IF(${many(1_500, (at) => `a = ${at}`, ' and ')})`],
    ['with 50 times IF in one another', `SUM(${'IF(a > 1, '.repeat(50)}1${', 2)'.repeat(50)})`],
    ['that is added 4,000 times', many(4_000, () => 'MEASURE(good)')],
    ['with a name of two million spaces', `SUM(${' '.repeat(2_000_000)}a)`],
  ])('%s is listed as too large, and the one beside it comes in', (_, expr) => {
    const found = drafts(view({ x: expr }))
    expect(whyOf(found)).toBe('too_large')
    expect(found.numbers.map(({ name }) => name)).toEqual(['Good'])
  }, MOST)

  test('fields and numbers that are each twice the one before, end', () => {
    expect(whyOf(drafts(view({ x: 'SUM(f18)' }, { fields: doubled(19, 'f', 'a') })))).toBe('too_large')
    expect(whyOf(drafts(view({ x: 'COUNT_IF(f40)' }, { fields: doubled(41, 'f', 'a > 1', (one) => `${one} and ${one}`) })))).toBe('too_large')
    expect(whyOf(drafts(view(doubled(60, 'm', 'SUM(a)', (one) => `MEASURE(${one}) + MEASURE(${one})`))), 'm59')).toBe('too_large')
    expect(whyOf(drafts(view(Object.fromEntries(Array.from({ length: 3_000 }, (_, at) => [`m${at}`, at === 2_999 ? 'SUM(a)' : `MEASURE(m${at + 1})`])))), 'm0')).toBe('too_large')
  }, 2 * MOST)

  test('names that a program has for itself are names like any other', () => {
    const found = drafts(view({ x: 'SUM(constructor)', y: 'SUM(toString)', z: 'SUM(__proto__)', w: 'SUM(hasOwnProperty.valueOf)' }, { fields: { constructor: 'a + 1', toString: 'a + 2' } }))
    expect(found.finds.filter(({ kind }) => kind === 'number').map(({ content }) => content.formula)).toEqual(['sum(a + 1)', 'sum(a + 2)', 'sum(proto)', 'count()'])
    expect(whyOf(found, 'w')).toBe('not_in_file')
  })
})

describe('a file', () => {
  const nested = (depth: number): object => (depth === 0 ? {} : { joins: [{ name: `j${depth}`, source: 'a.b.c', on: 'id = id', ...nested(depth - 1) }] })
  test('with 300 joins in one another is read down to a limit, and says so', () => {
    const found = drafts(view({}, { root: nested(300) }))
    expect(found.left.filter(({ why }) => why.code === 'too_large').map(({ kind }) => kind)).toEqual(['table'])
    expect(found.counts.tables).toEqual({ there: 22, taken: 21, left: 1 })
  }, MOST)
  test.each([['before', (at: number) => at], ['after', (at: number) => 2_999 - at]])('with 3,000 views, each on the one %s it', (_, order) => {
    const text = many(3_000, (place) => { const at = order(place); return `create view a.b.v${at} with metrics language yaml as $$\nsource: a.b.${at === 0 ? 'orders' : `v${at - 1}`}\nmeasures:\n  - { name: n, expr: ${at === 0 ? 'COUNT(1)' : 'MEASURE(source.n)'} }\n$$;` }, '\n')
    const found = drafts(text, 'metrics.sql')
    expect(found.counts.numbers.there).toBe(3_000)
    expect(found.numbers.length).toBeGreaterThan(15)
    expect(new Set(found.left.map(({ why }) => why.code))).toEqual(new Set(['too_large']))
  }, 2 * MOST)
  test.each([
    ['with 200,000 times $$', `create view v with metrics as ${'$$ '.repeat(200_000)}`],
    ['with "create view" 200,000 times', `${'create view '.repeat(200_000)} with metrics $$a: 1$$`],
    ['with two million spaces after "with"', `${'with'}${' '.repeat(2_000_000)}$$`],
    ['whose text in quotes never ends', `source: "${'a\n'.repeat(300_000)}`],
    ['that is 200,000 levels deep', '{"joins":['.repeat(200_000)],
  ])('%s is refused, and nobody waits', (_, text) => {
    const from = performance.now()
    formatOf([{ path: 'metrics.sql', text }])
    const read = readModel([{ path: 'metrics.sql', text }], 'databricks')
    expect(read.ok ? null : read.code).toMatch(/^not_(?:readable|a_model)$/)
    expect(performance.now() - from).toBeLessThan(MOST)
  }, 2 * MOST)

  test('2,000 numbers in 20 views are read and drafted in seconds', () => {
    const files = Array.from({ length: 20 }, (_, at) => ({
      path: `v${at}.yaml`, text: JSON.stringify({
        source: `s.t${at}`, filter: "s <> 'gone'", fields: [{ name: 'day', expr: 'ordered_on' }, { name: 'net', expr: 'total - coalesce(rebate, 0)' }],
        measures: Array.from({ length: 100 }, (__, own) => ({ name: `n${at}_${own}`, expr: own % 2 ? `SUM(net) FILTER (WHERE s = 'x${own}' AND day >= '2026-01-01')` : `MEASURE(n${at}_${own + 1}) / NULLIF(COUNT(*), 0)` })),
      }),
    }))
    const from = performance.now()
    const read = readModel(files)
    if (!read.ok) throw new Error(read.message)
    expect(draftFromModel({ model: read.model, ref: 'shop', readAt: '2027-01-01' }).numbers).toHaveLength(2_000)
    expect(performance.now() - from).toBeLessThan(10_000)
  }, 15_000)
})
