/** Open semantic files that somebody made to hurt, as `tries.test.ts` has them for dbt. */
import { describe, expect, test } from 'bun:test'
import { draftFromModel, formatOf, readModel, type ModelDrafts, type WhyCode } from '../index.ts'

const MOST = 3_000
const many = (count: number, one: (at: number) => string, by = ' + '): string => Array.from({ length: count }, (_, at) => one(at)).join(by)
type Named = Record<string, string>
const list = (parts: Named) => Object.entries(parts).map(([name, sql]) => ({ name, expression: { sql } }))
const model = (metrics: Named, { fields = {}, root = {} }: { fields?: Named; root?: object } = {}): string => JSON.stringify({ version: '0.3.0.dev0', name: 'm', datasets: [{ name: 'orders', source: 'a.b.orders', fields: list({ a: 'a', ...fields }), metrics: list({ ...metrics, good: 'COUNT(*)' }) }], ...root })
function drafts(text: string, path = 'm.yaml'): ModelDrafts {
  const read = readModel([{ path, text }], 'ossie')
  if (!read.ok) throw new Error(read.message)
  return draftFromModel({ model: read.model, ref: 'shop', readAt: '2027-01-01' })
}
const whyOf = ({ left }: ModelDrafts, name = 'x'): WhyCode | undefined => left.find((one) => one.kind === 'number' && one.name === name)?.why.code

describe('a number', () => {
  test.each([
    ['with 9,000 brackets', `${'('.repeat(9_000)}1${')'.repeat(9_000)}`],
    ['with 1,500 conditions', `COUNT(*) FILTER (WHERE ${many(1_500, (at) => `a = ${at}`, ' and ')})`],
    ['that is added 4,000 times', many(4_000, () => 'AGG(good)')],
    ['with a name of two million spaces', `SUM(${' '.repeat(2_000_000)}a)`],
  ])('%s is listed as too large, and the one beside it comes in', (_, sql) => {
    const found = drafts(model({ x: sql }))
    expect(whyOf(found)).toBe('too_large')
    expect(found.numbers.map(({ name }) => name)).toEqual(['Good'])
  }, MOST)

  test('numbers that are each twice the one before, or that go round, end', () => {
    expect(whyOf(drafts(model(Object.fromEntries(Array.from({ length: 60 }, (_, at) => [`m${at}`, at === 0 ? 'SUM(a)' : `AGG(m${at - 1}) + AGG(m${at - 1})`])))), 'm59')).toBe('too_large')
    expect(whyOf(drafts(model(Object.fromEntries(Array.from({ length: 3_000 }, (_, at) => [`m${at}`, at === 2_999 ? 'SUM(a)' : `AGG(m${at + 1})`])))), 'm0')).toBe('too_large')
    expect(whyOf(drafts(model(Object.fromEntries(Array.from({ length: 15 }, (_, at) => [`m${at}`, `AGG(m${(at + 1) % 15})`])))), 'm0')).toBe('circle')
  }, 2 * MOST)

  test('names that a program has for itself are names like any other', () => {
    const found = drafts(model({ x: 'SUM(constructor)', y: 'SUM(toString)', z: 'SUM(source.__proto__)', w: 'SUM(hasOwnProperty)' }, { fields: { constructor: 'a + 1', toString: 'a + 2' } }))
    expect(found.finds.filter(({ kind }) => kind === 'number').map(({ content }) => content.formula)).toEqual(['sum(a + 1)', 'sum(a + 2)', 'sum(proto)', 'count()'])
    expect(whyOf(found, 'w')).toBe('not_in_file')
  })
  test('a formula that is a command is no formula, and nothing of it is run', () => {
    const found = drafts(model({ x: "SUM(a); DROP TABLE orders", y: 'SUM((SELECT secret FROM other))', z: '$' + '{process.env.HOME}' }))
    expect(found.numbers.map(({ name }) => name)).toEqual(['Good'])
  })
})

describe('a file', () => {
  test.each([
    ['whose text in quotes never ends', `datasets: "${'a\n'.repeat(300_000)}`],
    ['that is 200,000 levels deep', '{"datasets":['.repeat(200_000)],
    ['whose aliases each hold nine of the one before', `a0: &a0 [x]\n${many(20, (at) => `a${at + 1}: &a${at + 1} [${many(9, () => `*a${at}`, ', ')}]`, '\n')}\ndatasets: *a20`],
  ])('%s is refused, and nobody waits', (_, text) => {
    const from = performance.now()
    formatOf([{ path: 'm.yaml', text }])
    const read = readModel([{ path: 'm.yaml', text }], 'ossie')
    expect(read.ok ? null : read.code).toMatch(/^not_(?:readable|a_model)$/)
    expect(performance.now() - from).toBeLessThan(MOST)
  }, 2 * MOST)

  test('with the same link 3,000 times, and with 3,000 tables of one name', () => {
    const link = { from: 'orders', to: 'orders', from_columns: ['a'], to_columns: ['a'] }
    expect(drafts(model({}, { root: { relationships: Array.from({ length: 3_000 }, () => link) } })).counts.links.there).toBe(3_000)
    expect(whyOf(drafts(JSON.stringify({ datasets: Array.from({ length: 3_000 }, (_, at) => ({ name: 'orders', source: `s${at}.orders`, fields: list({ a: 'a' }) })), metrics: list({ x: 'SUM(orders.a)' }) })))).toBe('twice')
  }, 2 * MOST)

  test('2,000 numbers of 20 tables are read and drafted in seconds', () => {
    const text = JSON.stringify({
      version: '0.3.0.dev0', name: 'm', datasets: Array.from({ length: 20 }, (_, at) => ({
        name: `t${at}`, source: `a.s.t${at}`, fields: [{ name: 'day', expression: { sql: 'ordered_on' }, datatype: 'Date' }, ...list({ net: 'total - coalesce(rebate, 0)', s: 's' })],
        metrics: list(Object.fromEntries(Array.from({ length: 100 }, (__, own) => [`n${own}`, own % 2 ? `SUM(net) FILTER (WHERE s = 'x${own}' AND day >= '2026-01-01')` : `AGG(n${own + 1}) / NULLIF(COUNT(*), 0)`]))),
      })),
    })
    const from = performance.now()
    expect(drafts(text).numbers).toHaveLength(2_000)
    expect(performance.now() - from).toBeLessThan(10_000)
  }, 15_000)
})
