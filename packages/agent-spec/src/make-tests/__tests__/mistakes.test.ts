/** Mistakes that people make in a rule, planted one at a time: the cases of the right rule have to find each of them. */
import { describe, expect, test } from 'bun:test'
import type { Cell, Json, Rule } from '../../schema/index.ts'
import { checkRule, evaluateRule } from '../../tables/index.ts'
import { casesOfRule } from '../rule-cases.ts'
import { failure, rule } from './helpers.ts'

const testsOf = (of: Rule) => casesOfRule(of, { most: 200 }).cases.map((draft, index) => ({ id: `case-${index}`, rule: of.id, ...draft }))
const found = (right: Rule, wrong: Rule) => testsOf(right).filter((one) => failure(wrong, one as never) !== null).map(({ title }) => title)

const SWAPS = { more: 'at_least', at_least: 'more', less: 'at_most', at_most: 'less' } as const
type Word = keyof typeof SWAPS

/** Every copy of a table with one mistake in it. */
function* mistakesIn(right: Rule): Generator<[name: string, wrong: Rule]> {
  const table = right.table!
  const change = (row: number, field: string, cell: Cell | undefined): Rule => {
    const wrong = structuredClone(right)
    if (cell === undefined) delete wrong.table!.rows[row]!.when[field]
    else wrong.table!.rows[row]!.when[field] = cell
    return wrong
  }
  for (const [index, row] of table.rows.entries()) {
    for (const [field, cell] of Object.entries(row.when)) {
      const at = `${row.id}.${field}`
      yield [`${at} forgotten`, change(index, field, undefined)]
      if (typeof cell === 'object' && !Array.isArray(cell) && !('expr' in cell)) {
        for (const [word, value] of Object.entries(cell) as [Word, string | number][]) {
          const { [word]: _, ...rest } = cell
          yield [`${at} ${word} becomes ${SWAPS[word]}`, change(index, field, { ...rest, [SWAPS[word]]: value })]
          const step = typeof value === 'number' ? value + 1 : (Number(value) + 0.01).toFixed(2)
          yield [`${at} ${word} one step higher`, change(index, field, { ...cell, [word]: step })]
        }
      }
      if (Array.isArray(cell) && cell.length > 1) for (const left of cell) yield [`${at} without ${left}`, change(index, field, cell.filter((one) => one !== left))]
    }
    for (const [name, value] of Object.entries(row.then)) {
      if (typeof value !== 'boolean') continue
      const wrong = structuredClone(right)
      wrong.table!.rows[index]!.then[name] = !value
      yield [`${row.id} gives ${name} ${!value}`, wrong]
    }
    if (table.rows.length > 1) {
      const wrong = structuredClone(right)
      wrong.table!.rows.splice(index, 1)
      yield [`without the row ${row.id}`, wrong]
    }
    if (index > 0 && table.fits === 'first') {
      const wrong = structuredClone(right)
      const [moved] = wrong.table!.rows.splice(index, 1)
      wrong.table!.rows.splice(index - 1, 0, moved!)
      yield [`the row ${row.id} one place higher`, wrong]
    }
  }
}

const REFUND = rule({
  input: { type: 'object', properties: { amount: { type: 'string', format: 'decimal', currency: 'EUR' }, status: { type: 'string', enum: ['open', 'paid', 'refunded'] } }, required: ['amount', 'status'] },
  table: {
    fits: 'one',
    rows: [
      { id: 'paid', when: { status: 'paid', amount: { at_most: '5000.00' } }, then: { yes: true } },
      { id: 'too-much', when: { status: 'paid', amount: { more: '5000.00' } }, then: { yes: false } },
      { id: 'not-paid', when: { status: ['open', 'refunded'] }, then: { yes: false } },
    ],
  },
})
/** From the top, with an overlap on purpose, a whole number, a day and yes or no. */
const DISCOUNT = rule({
  output: { type: 'object', properties: { yes: { type: 'boolean' }, percent: { type: 'integer' } }, required: ['yes', 'percent'] },
  input: {
    type: 'object',
    properties: { pieces: { type: 'integer', minimum: 1 }, isNew: { type: 'boolean' }, ordered: { type: 'string', format: 'date' }, land: { type: 'string', enum: ['DE', 'AT', 'CH', 'FR'] } },
    required: ['pieces', 'isNew', 'ordered', 'land'],
  },
  table: {
    fits: 'first',
    rows: [
      { id: 'sale', when: { ordered: { at_least: '2027-03-01', less: '2027-03-08' } }, then: { yes: true, percent: 20 } },
      { id: 'many', when: { pieces: { at_least: 100 } }, then: { yes: true, percent: 15 } },
      { id: 'some', when: { pieces: { more: 9, at_most: 99 }, land: ['DE', 'AT'] }, then: { yes: true, percent: 5 } },
      { id: 'new', when: { isNew: true }, then: { yes: true, percent: 3 } },
    ],
    otherwise: { yes: false, percent: 0 },
  },
})

/** Not mistakes: more than 99 pieces are "many" before "some" is asked, so both of these say the same as the right rule. */
const SAME = ['some.pieces at_most one step higher', 'the row some one place higher']

test('what is not counted as a mistake decides the same for every input', () => {
  const wrongs = new Map(mistakesIn(DISCOUNT))
  const decide = (of: Rule) => {
    const { checked } = checkRule(of)
    return (input: Json) => JSON.stringify(evaluateRule(checked!, input, { id: 'r', caseId: 'c', startedAt: '2027-03-02T12:00:00Z', timeZone: 'UTC' }))
  }
  const right = decide(DISCOUNT)
  for (const wrong of SAME.map((name) => decide(wrongs.get(name)!))) {
    for (const pieces of [1, 8, 9, 10, 11, 98, 99, 100, 101, 500]) {
      for (const isNew of [true, false]) for (const ordered of ['2027-02-28', '2027-03-01', '2027-03-08']) for (const land of ['DE', 'AT', 'CH', 'FR']) expect(wrong({ pieces, isNew, ordered, land })).toBe(right({ pieces, isNew, ordered, land }))
    }
  }
})

describe('every mistake planted in a table is found by a made case', () => {
  for (const [name, right] of Object.entries({ REFUND, DISCOUNT })) {
    for (const [mistake, wrong] of mistakesIn(right)) {
      if (SAME.includes(mistake)) continue
      test(`${name}: ${mistake}`, () => expect(found(right, wrong).length).toBeGreaterThan(0))
    }
    test(`${name}: the right rule passes all of its cases`, () => expect(found(right, right)).toEqual([]))
  }
})

describe('every mistake planted in an expression is found by a made case', () => {
  const byExpression = (yes: string, properties: Rule['input']['properties'], required = Object.keys(properties)) => rule({ input: { type: 'object', properties, required }, expressions: { yes } })
  const amount = { type: 'string', format: 'decimal', currency: 'EUR' } as const
  const day = { type: 'string', format: 'date' } as const
  const CASES: [right: string, wrong: string[], properties: Rule['input']['properties'], required?: string[]][] = [
    ['decimal(${input.amount}) > 500', ['decimal(${input.amount}) >= 500', 'decimal(${input.amount}) > 500.01', 'decimal(${input.amount}) < 500', 'decimal(${input.amount}) > 50'], { amount }],
    ['${input.amount} * 2 + 10 <= 1000', ['${input.amount} * 2 + 10 < 1000', '${input.amount} * 2 <= 1000', '${input.amount} * 2 + 10 <= 1000.02'], { amount }],
    ['days_between(${input.ordered}, today()) <= 30', ['days_between(${input.ordered}, today()) < 30', 'days_between(${input.ordered}, today()) <= 31', 'days_between(today(), ${input.ordered}) <= 30'], { ordered: day }],
    ['${input.start} < ${input.end}', ['${input.start} <= ${input.end}', '${input.start} > ${input.end}'], { start: day, end: day }],
    ['${input.amount} > 100 and ${input.land} == "DE"', ['${input.amount} > 100 or ${input.land} == "DE"', '${input.amount} > 100', '${input.land} == "DE"', '${input.amount} > 100 and ${input.land} == "FR"'], { amount, land: { type: 'string' } }],
    ['is_missing(${input.note}) or len(${input.note}) > 10', ['is_missing(${input.note}) or len(${input.note}) >= 10', 'not is_missing(${input.note}) and len(${input.note}) > 10'], { note: { type: 'string' }, amount }, ['amount']],
    ['contains(${input.tags}, "vip") and ${input.pieces} != 7', ['contains(${input.tags}, "VIP") and ${input.pieces} != 7', 'contains(${input.tags}, "vip")', 'not contains(${input.tags}, "vip") and ${input.pieces} != 7'], { tags: { type: 'array', items: { type: 'string' } }, pieces: { type: 'integer' } }],
    ['${input.customer.group} == "gold" and ${input.customer.years} >= 5', ['${input.customer.group} == "gold" and ${input.customer.years} > 5', '${input.customer.group} == "gold" or ${input.customer.years} >= 5'], { customer: { type: 'object', properties: { group: { type: 'string', enum: ['gold', 'silver'] }, years: { type: 'integer' } }, required: ['group', 'years'] } }],
  ]
  for (const [right, wrongs, properties, required] of CASES) {
    for (const wrong of wrongs) test(`${right} becomes ${wrong}`, () => expect(found(byExpression(right, properties, required), byExpression(wrong, properties, required)).length).toBeGreaterThan(0))
    test(`${right}: the right rule passes all of its cases`, () => expect(found(byExpression(right, properties, required), byExpression(right, properties, required))).toEqual([]))
  }
})
