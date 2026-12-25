/** What a rule with many fields, many rows or unusual values gives. */
import { describe, expect, test } from 'bun:test'
import type { Rule } from '../../schema/index.ts'
import { checkData } from '../../schema/index.ts'
import { pairsOf } from '../choose.ts'
import type { Point } from '../points.ts'
import { casesOfRule } from '../rule-cases.ts'
import { failure, rule } from './helpers.ts'

const cases = (of: Rule, most = 200) => casesOfRule(of, { most })
const names = (count: number) => Array.from({ length: count }, (_, index) => `f${index}`)

test('ten inputs: not all combinations, but every two values stand together, and the notes say so', () => {
  const properties = Object.fromEntries(names(10).map((name) => [name, { type: 'string' as const, enum: ['a', 'b', 'c', 'd'] }]))
  const ten = rule({ input: { type: 'object', properties, required: names(10) }, expressions: { yes: '${input.f0} == "a" and ${input.f9} != "d"' } })
  const { cases: made, notes } = cases(ten)
  expect(made.length).toBeLessThan(100)
  expect(notes).toEqual(['10 fields have 1,048,576 combinations of these values. Not all of them are cases: every two values stand together in at least one case.'])
  const inputs = made.map(({ input }) => input)
  for (const [index, a] of names(10).entries()) {
    for (const b of names(10).slice(index + 1)) {
      const pairs = new Set(inputs.filter((input) => checkData(ten.input, input).length === 0).map((input) => `${input[a]}${input[b]}`))
      expect([a, b, pairs.size]).toEqual([a, b, 16])
    }
  }
})

test('a table with 1,000 rows ends soon, with no more cases than asked, and says what is left out', () => {
  const rows = Array.from({ length: 1_000 }, (_, index) => ({ id: `row-${index}`, when: { amount: { at_least: `${index * 10}.00`, less: `${index * 10 + 10}.00` } }, then: { yes: index % 2 === 0 } }))
  const large = rule({ input: { type: 'object', properties: { amount: { type: 'string', format: 'decimal' } }, required: ['amount'] }, table: { fits: 'one', rows } })
  const began = performance.now()
  const { cases: made, notes } = cases(large)
  expect(performance.now() - began).toBeLessThan(15_000)
  expect(made.length).toBeLessThanOrEqual(202)
  expect(notes[0]).toBe('Not every case is here: this has more edges than fit into 200 cases.')
  for (const one of made) expect(failure(large, { id: 'x', ...one } as never)).toBeNull()
})

test('a row that can never decide, and an input for which no row fits, are said', () => {
  const { notes } = cases(rule({
    input: { type: 'object', properties: { pieces: { type: 'integer' } }, required: ['pieces'] },
    table: { fits: 'first', rows: [{ id: 'all', when: { pieces: { at_least: 5 } }, then: { yes: true } }, { id: 'never', when: { pieces: { at_least: 10 } }, then: { yes: false } }] },
  }))
  expect(notes).toEqual(['No case was found in which the row "never" decides. Look at whether it can.', 'With pieces 2 the rule gives an error: No row of the table fits this case.'])
})

describe('values', () => {
  const inputs = (schema: Rule['input']['properties'][string], yes: string) => cases(rule({ input: { type: 'object', properties: { x: schema }, required: ['x'] }, expressions: { yes } })).cases.map(({ input }) => input.x)
  test('one step is the smallest coin of the currency, or the last digit that the rule names', () => {
    expect(inputs({ type: 'string', format: 'decimal', currency: 'JPY' }, 'decimal(${input.x}) > 500')).toEqual(expect.arrayContaining(['499', '500', '501']))
    expect(inputs({ type: 'string', format: 'decimal', currency: 'KWD' }, 'decimal(${input.x}) > 500')).toEqual(expect.arrayContaining(['499.999', '500.000', '500.001']))
    expect(inputs({ type: 'string', format: 'decimal' }, 'decimal(${input.x}) > 0.0005')).toEqual(expect.arrayContaining(['0.0004', '0.0005', '0.0006']))
  })
  test('the largest amount there is, a moment, a day at the end of February', () => {
    expect(inputs({ type: 'string', format: 'decimal' }, 'decimal(${input.x}) >= 999999999999999999')).toContain('999999999999999999.00')
    expect(inputs({ type: 'string', format: 'date-time' }, '${input.x} < 2027-03-31T09:30:00+02:00')).toEqual(expect.arrayContaining(['2027-03-31T07:29:59Z', '2027-03-31T07:30:00Z', '2027-03-31T07:30:01Z']))
    expect(inputs({ type: 'string', format: 'date' }, '${input.x} <= 2028-02-29')).toEqual(expect.arrayContaining(['2028-02-28', '2028-02-29', '2028-03-01']))
  })
  test('texts in other scripts, with quotes and with a line end', () => {
    const texts = ['قيمة', '发票', '🙂', 'say "yes"', "it's", 'C:\\temp', 'two\nlines']
    const odd = rule({ input: { type: 'object', properties: { x: { type: 'string', enum: texts } }, required: ['x'] }, output: { type: 'object', properties: { said: { type: 'string' } } }, expressions: { said: '${input.x}' } })
    const { cases: made } = cases(odd)
    expect(made.map(({ input }) => input.x)).toEqual(expect.arrayContaining(texts))
    for (const one of made) expect([one.title, failure(odd, { id: 'x', ...one } as never)]).toEqual([one.title, null])
  })
})

test('pairs: each pair of values stands in one of the rows, whatever the sizes are', () => {
  for (const sizes of [[2, 3], [1, 1, 1], [5, 2, 7, 3], [4, 4, 4, 4, 4]]) {
    const from = sizes.map((size, field) => Array.from({ length: size }, (_, value): Point => ({ value: `${field}-${value}`, kind: 'usual', note: '' })))
    const rows = [...pairsOf(from, [])].map((row) => row.map(({ value }) => String(value)))
    const pairs = new Set(rows.flatMap((row) => row.flatMap((a, x) => row.slice(x + 1).map((b) => `${a}|${b}`))))
    let wanted = 0
    sizes.forEach((a, x) => sizes.slice(x + 1).forEach((b) => (wanted += a * b)))
    expect(pairs.size).toBe(wanted)
    expect(rows.length).toBeLessThanOrEqual(2 * Math.max(1, ...sizes.flatMap((a, x) => sizes.slice(x + 1).map((b) => a * b))))
  }
})
