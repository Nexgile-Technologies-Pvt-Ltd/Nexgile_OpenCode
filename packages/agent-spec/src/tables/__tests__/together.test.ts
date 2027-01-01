import { describe, expect, test } from 'bun:test'
import { type Rule, RuleSchema } from '../../schema/index.ts'
import type { Json } from '../../schema/values.ts'
import { checkRule, checkTable, evaluateRule } from '../index.ts'

const RUN = { id: 'run-1', caseId: 'case-1', startedAt: '2028-05-04T09:30:00Z', timeZone: 'Europe/Berlin' }
const HEAD = { title: 'A rule', state: 'approved', source: { kind: 'person', ref: 'the test' }, owner: 'role:lead', valid: { from: '2028-01-01', until: null } }

type Said = Pick<Rule, 'input' | 'output'> & { table: Record<string, unknown> }
/** As the file has it: what the format refuses never comes to the engine. */
const ruleOf = (said: unknown): Rule => RuleSchema.parse({ id: 'a-rule', ...HEAD, ...(said as object) })
const refused = (said: unknown): string[] => (RuleSchema.safeParse({ id: 'a-rule', ...HEAD, ...(said as object) }).error?.issues ?? []).map(({ message }) => message)
function decided(said: unknown, input: Json) {
  const { checked, errors } = checkRule(ruleOf(said))
  if (!checked) throw new Error(errors.map(({ message }) => message).join('\n'))
  return evaluateRule(checked, input, RUN)
}
const outputOf = (said: unknown, input: Json) => {
  const result = decided(said, input)
  return result.ok ? result.output : `${result.code}: ${result.message}`
}
const rowsOf = (said: unknown, input: Json) => {
  const result = decided(said, input)
  return result.ok ? (result.rows ?? []).map(({ row }) => row) : result.code
}

const text = (...values: string[]) => ({ type: 'string', ...(values.length > 0 && { enum: values }) })
const fields = (properties: Record<string, unknown>, required = Object.keys(properties)) => ({ type: 'object', properties, required })

describe('the examples of DMN 1.5', () => {
  // Figure 8-19: a table with several results and the policy OUTPUT ORDER
  const routing = {
    input: fields({ age: { type: 'integer' }, risk: text('LOW', 'MEDIUM', 'HIGH'), debt_review: { type: 'boolean' } }),
    output: fields({ routes: { type: 'array', items: fields({ routing: text('ACCEPT', 'DECLINE', 'REFER'), review: text('LEVEL 1', 'LEVEL 2', 'NONE'), reason: text() }) } }),
    table: {
      fits: 'list_by_priority',
      order: { routing: ['DECLINE', 'REFER', 'ACCEPT'], review: ['LEVEL 2', 'LEVEL 1', 'NONE'] },
      rows: [
        { id: 'row-1', when: {}, then: { routing: 'ACCEPT', review: 'NONE', reason: 'Acceptable' } },
        { id: 'row-2', when: { age: { less: 18 } }, then: { routing: 'DECLINE', review: 'NONE', reason: 'Applicant too young' } },
        { id: 'row-3', when: { risk: 'HIGH' }, then: { routing: 'REFER', review: 'LEVEL 1', reason: 'High risk application' } },
        { id: 'row-4', when: { debt_review: true }, then: { routing: 'REFER', review: 'LEVEL 2', reason: 'Applicant under debt review' } },
      ],
    },
  }
  test('output order: the most important first, and with the same the result further right decides', () => {
    expect(rowsOf(routing, { age: 17, risk: 'HIGH', debt_review: true })).toEqual(['row-2', 'row-4', 'row-3', 'row-1'])
    expect(outputOf(routing, { age: 17, risk: 'HIGH', debt_review: true })).toEqual({
      routes: [
        { routing: 'DECLINE', review: 'NONE', reason: 'Applicant too young' },
        { routing: 'REFER', review: 'LEVEL 2', reason: 'Applicant under debt review' },
        { routing: 'REFER', review: 'LEVEL 1', reason: 'High risk application' },
        { routing: 'ACCEPT', review: 'NONE', reason: 'Acceptable' },
      ],
    })
    expect(rowsOf(routing, { age: 40, risk: 'LOW', debt_review: false })).toEqual(['row-1'])
  })
  test('priority: the same table with one answer', () => {
    const one = { ...routing, output: (routing.output.properties.routes as { items: unknown }).items, table: { ...routing.table, fits: 'priority' } }
    expect(outputOf(one, { age: 17, risk: 'HIGH', debt_review: true })).toEqual({ routing: 'DECLINE', review: 'NONE', reason: 'Applicant too young' })
    expect(outputOf(one, { age: 30, risk: 'HIGH', debt_review: true })).toEqual({ routing: 'REFER', review: 'LEVEL 2', reason: 'Applicant under debt review' })
    expect(outputOf(one, { age: 30, risk: 'HIGH', debt_review: false })).toEqual({ routing: 'REFER', review: 'LEVEL 1', reason: 'High risk application' })
    const result = decided(one, { age: 30, risk: 'HIGH', debt_review: true })
    expect(result.ok && [result.row, result.rows?.map(({ row }) => row)]).toEqual(['row-4', ['row-4', 'row-3', 'row-1']])
  })
  test('rule order: a list in the order of the rows', () => {
    const { order: _order, ...table } = routing.table
    const list = { ...routing, table: { ...table, fits: 'list_by_row' } }
    expect(rowsOf(list, { age: 17, risk: 'HIGH', debt_review: true })).toEqual(['row-1', 'row-2', 'row-3', 'row-4'])
  })

  // Figure 11-17: the score of an application, COLLECT with "+"
  const score = {
    input: fields({ age: { type: 'integer' }, marital: text('S', 'M'), employment: text('UNEMPLOYED', 'STUDENT', 'EMPLOYED', 'SELF-EMPLOYED') }),
    output: fields({ score: { type: 'integer' } }),
    table: {
      fits: 'sum',
      rows: [
        ...[[18, 22, 32], [22, 26, 35], [26, 36, 40], [36, 50, 43]].map(([from, to, points], index) => ({ id: `row-${index + 1}`, when: { age: { at_least: from, less: to } }, then: { score: points } })),
        { id: 'row-5', when: { age: { at_least: 50 } }, then: { score: 48 } },
        { id: 'row-6', when: { marital: 'S' }, then: { score: 25 } },
        { id: 'row-7', when: { marital: 'M' }, then: { score: 45 } },
        { id: 'row-8', when: { employment: 'UNEMPLOYED' }, then: { score: 15 } },
        { id: 'row-9', when: { employment: 'STUDENT' }, then: { score: 18 } },
        { id: 'row-10', when: { employment: 'EMPLOYED' }, then: { score: 45 } },
        { id: 'row-11', when: { employment: 'SELF-EMPLOYED' }, then: { score: 36 } },
      ],
    },
  }
  test('collect with a sum: the application risk score', () => {
    // the applicant of 11.3.2 is 51, married and employed
    expect(outputOf(score, { age: 51, marital: 'M', employment: 'EMPLOYED' })).toEqual({ score: 138 })
    expect(outputOf(score, { age: 18, marital: 'S', employment: 'STUDENT' })).toEqual({ score: 75 })
    expect(outputOf(score, { age: 36, marital: 'S', employment: 'UNEMPLOYED' })).toEqual({ score: 83 })
    expect(rowsOf(score, { age: 51, marital: 'M', employment: 'EMPLOYED' })).toEqual(['row-5', 'row-7', 'row-10'])
  })
  test('collect with "<", ">" and "#"', () => {
    const with_ = (fits: string) => ({ ...score, table: { ...score.table, fits } })
    expect(outputOf(with_('smallest'), { age: 51, marital: 'M', employment: 'UNEMPLOYED' })).toEqual({ score: 15 })
    expect(outputOf(with_('largest'), { age: 51, marital: 'M', employment: 'EMPLOYED' })).toEqual({ score: 48 })
    // two rows that give the same are two
    expect(outputOf({ ...score, table: { fits: 'count', rows: score.table.rows.map((row) => ({ ...row, then: {} })) } }, { age: 51, marital: 'M', employment: 'EMPLOYED' })).toEqual({ score: 3 })
  })

  // Figure 11-13 and 11-19: PRIORITY with a row for everything else
  test('priority: the eligibility rules and the routing rules', () => {
    const eligibility = {
      input: fields({ risk: text('DECLINE', 'HIGH', 'MEDIUM', 'LOW', 'VERY LOW'), affordable: { type: 'boolean' }, age: { type: 'integer' } }),
      output: fields({ eligibility: text('INELIGIBLE', 'ELIGIBLE') }),
      table: {
        fits: 'priority', order: { eligibility: ['INELIGIBLE', 'ELIGIBLE'] },
        rows: [
          { id: 'row-1', when: { risk: 'DECLINE' }, then: { eligibility: 'INELIGIBLE' } },
          { id: 'row-2', when: { affordable: false }, then: { eligibility: 'INELIGIBLE' } },
          { id: 'row-3', when: { age: { less: 18 } }, then: { eligibility: 'INELIGIBLE' } },
          { id: 'row-4', when: {}, then: { eligibility: 'ELIGIBLE' } },
        ],
      },
    }
    expect(outputOf(eligibility, { risk: 'MEDIUM', affordable: true, age: 35 })).toEqual({ eligibility: 'ELIGIBLE' })
    expect(outputOf(eligibility, { risk: 'DECLINE', affordable: false, age: 17 })).toEqual({ eligibility: 'INELIGIBLE' })
    const routes = {
      input: fields({ affordable: { type: 'boolean' }, bankrupt: { type: 'boolean' }, risk: text('HIGH', 'MEDIUM', 'LOW'), credit: { type: 'integer' } }),
      output: fields({ routing: text('DECLINE', 'REFER', 'ACCEPT') }),
      table: {
        fits: 'priority', order: { routing: ['DECLINE', 'REFER', 'ACCEPT'] },
        rows: [
          { id: 'row-1', when: { affordable: false }, then: { routing: 'DECLINE' } },
          { id: 'row-2', when: { bankrupt: true }, then: { routing: 'DECLINE' } },
          { id: 'row-3', when: { risk: 'HIGH' }, then: { routing: 'REFER' } },
          { id: 'row-4', when: { credit: { less: 580 } }, then: { routing: 'REFER' } },
          { id: 'row-5', when: {}, then: { routing: 'ACCEPT' } },
        ],
      },
    }
    expect(outputOf(routes, { affordable: true, bankrupt: false, risk: 'LOW', credit: 600 })).toEqual({ routing: 'ACCEPT' })
    expect(outputOf(routes, { affordable: true, bankrupt: false, risk: 'LOW', credit: 579 })).toEqual({ routing: 'REFER' })
    expect(outputOf(routes, { affordable: true, bankrupt: true, risk: 'HIGH', credit: 579 })).toEqual({ routing: 'DECLINE' })
    // a row for everything else hides nothing, and nothing hides it
    expect(checkTable(ruleOf(routes))).toMatchObject({ overlaps: [], gaps: [], never: [] })
  })
})

/** The table of the target picture: how bad a delay is. */
const DELAY = {
  input: fields({ days_late: { type: 'integer', minimum: 0 }, orders: { type: 'integer', minimum: 0 }, key_account: { type: 'boolean' } }),
  output: fields({ points: { type: 'integer' } }),
  table: {
    fits: 'sum',
    rows: [
      { id: 'late', when: { days_late: { at_least: 3 } }, then: { points: 10 } },
      { id: 'very-late', when: { days_late: { at_least: 10 } }, then: { points: 30 } },
      { id: 'many', when: { orders: { at_least: 5 } }, then: { points: 20 } },
      { id: 'key', when: { key_account: true }, then: { points: 25 } },
    ],
  },
}
const with_ = (table: object, output: unknown = DELAY.output, input: unknown = DELAY.input) => ({ input, output, table })

describe('one number out of all rows', () => {
  test('a sum over 4 rows that fit', () => {
    expect(decided(DELAY, { days_late: 12, orders: 6, key_account: true })).toEqual({
      ok: true, output: { points: 85 },
      rows: [{ row: 'late', gives: { points: 10 } }, { row: 'very-late', gives: { points: 30 } }, { row: 'many', gives: { points: 20 } }, { row: 'key', gives: { points: 25 } }],
    })
  })
  test('no row fits: 0, or what the table says', () => {
    expect(decided(DELAY, { days_late: 0, orders: 0, key_account: false })).toEqual({ ok: true, output: { points: 0 }, rows: [] })
    expect(decided(with_({ ...DELAY.table, otherwise: { points: 5 } }), { days_late: 0, orders: 0, key_account: false })).toEqual({ ok: true, output: { points: 5 }, row: 'otherwise' })
  })
  const amounts = (fits: string, thens: readonly Record<string, Json>[], output: unknown, extra: object = {}) =>
    with_({ fits, rows: thens.map((then, index) => ({ id: `row-${index + 1}`, when: {}, then })), ...extra }, output)
  const decimal = fields({ sum: { type: 'string', format: 'decimal' } })
  const NONE = { days_late: 1, orders: 1, key_account: false }
  test('exact numbers, as everywhere', () => {
    expect(outputOf(amounts('sum', [{ sum: '0.10' }, { sum: '0.20' }], decimal), NONE)).toEqual({ sum: '0.30' })
    expect(outputOf(amounts('sum', [{ sum: '-5' }, { sum: '2.125' }, { sum: '5' }], decimal), NONE)).toEqual({ sum: '2.125' })
    expect(outputOf(amounts('sum', [{ sum: '${input.days_late}' }, { sum: '1.50' }], decimal), NONE)).toEqual({ sum: '2.50' })
    expect(outputOf(amounts('largest', [{ sum: '9' }, { sum: '10' }, { sum: '-11' }], decimal), NONE)).toEqual({ sum: '10' })
    expect(outputOf(amounts('smallest', [{ sum: '9' }, { sum: '10' }, { sum: '-11' }], decimal), NONE)).toEqual({ sum: '-11' })
  })
  test('a sum that is too large is an error and never a wrong number', () => {
    expect(outputOf(amounts('sum', [{ sum: '999999999999999999' }, { sum: '1' }], decimal), NONE)).toStartWith('value_too_large: The sum of "sum" of the rows row-1, row-2')
    expect(outputOf(amounts('sum', [{ points: Number.MAX_SAFE_INTEGER }, { points: 1 }], DELAY.output), NONE)).toStartWith('value_too_large')
  })
  test('the earliest and the latest day', () => {
    const day = fields({ day: { type: 'string', format: 'date' } })
    expect(outputOf(amounts('smallest', [{ day: '2028-03-01' }, { day: '2028-02-29' }], day), NONE)).toEqual({ day: '2028-02-29' })
    const moment = fields({ at: { type: 'string', format: 'date-time' } })
    // by when it is, and not by how it is written
    expect(outputOf(amounts('largest', [{ at: '2028-03-01T10:00:00+02:00' }, { at: '2028-03-01T09:00:00Z' }], moment), NONE)).toEqual({ at: '2028-03-01T09:00:00Z' })
    expect(refused(amounts('sum', [{ day: '2028-03-01' }], day))[0]).toContain('gives one number out of those of all rows')
  })
  const money = fields({ fee: { type: 'string', format: 'decimal', currency_field: 'currency' }, currency: { type: 'string' } })
  test('amounts in one currency keep it, and two currencies are never added up', () => {
    expect(outputOf(amounts('sum', [{ fee: '5.00', currency: 'EUR' }, { fee: '2.50', currency: 'EUR' }], money), NONE)).toEqual({ fee: '7.50', currency: 'EUR' })
    expect(outputOf(amounts('largest', [{ fee: '5.00', currency: 'EUR' }, { fee: '20.50', currency: 'EUR' }], money), NONE)).toEqual({ fee: '20.50', currency: 'EUR' })
    const mixed = amounts('sum', [{ fee: '5.00', currency: 'EUR' }, { fee: '2.50', currency: 'USD' }], money)
    expect(outputOf(mixed, NONE)).toBe('two_currencies: The rows row-1, row-2 fit this case, and the amounts of "row-1" and "row-2" are in different currencies. Nobody can add them up.')
    // the check says it before a case comes
    expect(checkTable(ruleOf(mixed)).overlaps.map(({ rows }) => rows)).toEqual([['row-1', 'row-2']])
    expect(checkTable(ruleOf(amounts('sum', [{ fee: '5.00', currency: 'EUR' }, { fee: '2.50', currency: 'EUR' }], money))).overlaps).toEqual([])
    // and no currency is invented when no row fits
    const none = with_({ fits: 'sum', rows: [{ id: 'a', when: { key_account: true }, then: { fee: '1', currency: 'EUR' } }] }, money)
    expect(outputOf(none, NONE)).toBe('no_row: No row of the table fits this case.')
    expect(checkTable(ruleOf(none))).toMatchObject({ emptyGives: null, gaps: [{ when: { key_account: false } }] })
  })
  test('the smallest of nothing is nothing, or an error where a number has to be there', () => {
    const table = { fits: 'smallest', rows: [{ id: 'a', when: { key_account: true }, then: { points: 1 } }] }
    expect(outputOf(with_(table), NONE)).toBe('no_row: No row of the table fits this case.')
    expect(outputOf(with_(table, fields({ points: { type: 'integer' } }, [])), NONE)).toEqual({})
  })
  test('what is no single number is refused with what to do', () => {
    expect(refused(with_({ fits: 'sum', rows: [{ id: 'a', when: {}, then: { points: 1, reason: 'x' } }] }, fields({ points: { type: 'integer' }, reason: text() })))).toContain('With "fits: sum" the rule gives one number out of those of all rows that fit. Write one such field into the output, and beside an amount only the field with its currency.')
    expect(refused(with_({ fits: 'sum', rows: [{ id: 'a', when: {}, then: { reason: 'x' } }] }, fields({ reason: text() })))[0]).toContain('one number')
    expect(refused(with_({ fits: 'largest', rows: [{ id: 'a', when: {}, then: { points: 1 } }] }, fields({ points: { type: 'integer', nullable: true } })))[0]).toContain('cannot be null')
    expect(refused(with_({ fits: 'count', rows: [{ id: 'a', when: {}, then: { points: 1 } }] }))).toEqual(['With "fits: count" the rows are counted, and give nothing. Write "then: {}".'])
    expect(refused(with_({ fits: 'count', rows: [{ id: 'a', when: {}, then: {} }], otherwise: { points: 1 } }))).toEqual(['With "fits: count" the rule gives 0 when no row fits. Take "otherwise" out.'])
    expect(refused(with_({ fits: 'most', rows: [{ id: 'a', when: {}, then: {} }] })).length).toBeGreaterThan(0)
  })
})

describe('lists', () => {
  const reasons = fields({ reasons: { type: 'array', items: { type: 'string' } } })
  const rows = [
    { id: 'late', when: { days_late: { at_least: 3 } }, then: { reasons: 'It is late' } },
    { id: 'many', when: { orders: { at_least: 5 } }, then: { reasons: 'Many orders wait' } },
    { id: 'key', when: { key_account: true }, then: { reasons: 'A key account waits' } },
  ]
  test('a list of values has one item for each row', () => {
    expect(outputOf(with_({ fits: 'list', rows }, reasons), { days_late: 4, orders: 9, key_account: false })).toEqual({ reasons: ['It is late', 'Many orders wait'] })
    expect(outputOf(with_({ fits: 'list', rows }, reasons), { days_late: 0, orders: 0, key_account: false })).toEqual({ reasons: [] })
    expect(outputOf(with_({ fits: 'list', rows, otherwise: { reasons: 'Nothing' } }, reasons), { days_late: 0, orders: 0, key_account: false })).toEqual({ reasons: ['Nothing'] })
  })
  test('the same value from two rows stands there twice', () => {
    expect(outputOf(with_({ fits: 'list_by_row', rows: rows.map((row) => ({ ...row, then: { reasons: 'Look at it' } })) }, reasons), { days_late: 4, orders: 9, key_account: true })).toEqual({ reasons: ['Look at it', 'Look at it', 'Look at it'] })
  })
  test('by importance, and rows that are equally important keep their order', () => {
    const table = { fits: 'list_by_priority', order: { reasons: ['A key account waits', 'It is late', 'Many orders wait'] }, rows }
    expect(outputOf(with_(table, reasons), { days_late: 4, orders: 9, key_account: true })).toEqual({ reasons: ['A key account waits', 'It is late', 'Many orders wait'] })
  })
  test('a list with more items than the output allows is an error', () => {
    const short = fields({ reasons: { type: 'array', items: { type: 'string' }, maxItems: 1 } })
    expect(outputOf(with_({ fits: 'list', rows }, short), { days_late: 4, orders: 9, key_account: true })).toStartWith('output: ')
  })
  test('the output has to be one list', () => {
    expect(refused(with_({ fits: 'list', rows: [{ id: 'a', when: {}, then: { points: 1 } }] }))[0]).toBe('With "fits: list" the rule gives one list. Write one field of the type "array" into the output, and under "items" what one row gives.')
    expect(refused(with_({ fits: 'list', rows: [{ id: 'a', when: {}, then: { points: 1 } }] }, reasons))).toEqual(['There is no field "points" in the output of this rule.'])
  })
})

describe('any and priority', () => {
  const LEVELS = fields({ level: text('low', 'high'), note: text() }, ['level'])
  const same = [
    { id: 'late', when: { days_late: { at_least: 3 } }, then: { level: 'high' } },
    { id: 'many', when: { orders: { at_least: 5 } }, then: { level: 'high' } },
    { id: 'rest', when: { days_late: { less: 3 }, orders: { less: 5 } }, then: { level: 'low' } },
  ]
  test('any: rows that give the same may overlap', () => {
    const rule = with_({ fits: 'any', rows: same }, LEVELS)
    expect(decided(rule, { days_late: 5, orders: 9, key_account: false })).toEqual({ ok: true, output: { level: 'high' }, row: 'late', rows: [{ row: 'late', gives: { level: 'high' } }, { row: 'many', gives: { level: 'high' } }] })
    expect(checkTable(ruleOf(rule))).toMatchObject({ overlaps: [], gaps: [], never: [] })
  })
  test('any: rows that give something else may not', () => {
    const rule = with_({ fits: 'any', rows: same.with(1, { ...same[1]!, then: { level: 'low' } }) }, LEVELS)
    expect(decided(rule, { days_late: 5, orders: 9, key_account: false })).toEqual({ ok: false, code: 'several_rows', message: 'The rows late, many fit this case. All of them have to give the same, and "late" and "many" do not.', rows: ['late', 'many'] })
    expect(checkTable(ruleOf(rule)).overlaps).toMatchObject([{ rows: ['late', 'many'], isSame: false, when: { days_late: { at_least: 3 }, orders: { at_least: 5 } } }])
  })
  test('any: 5 and 5.00 are the same amount', () => {
    const rule = with_({ fits: 'any', rows: [{ id: 'a', when: {}, then: { sum: '5' } }, { id: 'b', when: {}, then: { sum: '5.00' } }] }, fields({ sum: { type: 'string', format: 'decimal' } }))
    expect(outputOf(rule, { days_late: 5, orders: 9, key_account: false })).toEqual({ sum: '5' })
    expect(checkTable(ruleOf(rule)).overlaps).toEqual([])
  })
  test('any: what is calculated is judged when it runs', () => {
    const rule = with_({ fits: 'any', rows: [{ id: 'a', when: {}, then: { points: '${input.orders}' } }, { id: 'b', when: {}, then: { points: 9 } }] })
    expect(checkTable(ruleOf(rule)).overlaps).toEqual([])
    expect(outputOf(rule, { days_late: 5, orders: 9, key_account: false })).toEqual({ points: 9 })
    expect(outputOf(rule, { days_late: 5, orders: 8, key_account: false })).toStartWith('several_rows')
  })
  test('priority: two rows that are equally important and give something else are an error', () => {
    const rows = [{ id: 'a', when: { days_late: { at_least: 3 } }, then: { level: 'high', note: 'one' } }, { id: 'b', when: { orders: { at_least: 5 } }, then: { level: 'high', note: 'two' } }, { id: 'c', when: {}, then: { level: 'low' } }]
    const rule = with_({ fits: 'priority', order: { level: ['high', 'low'] }, rows }, LEVELS)
    expect(outputOf(rule, { days_late: 5, orders: 9, key_account: false })).toBe('several_rows: The rows a, b fit this case, are equally important, and do not give the same. Write into "order" of the table what is more important.')
    expect(outputOf(rule, { days_late: 5, orders: 1, key_account: false })).toEqual({ level: 'high', note: 'one' })
    expect(checkTable(ruleOf(rule)).overlaps.map((one) => one.rows)).toEqual([['a', 'b']])
    const said = with_({ fits: 'priority', order: { level: ['high', 'low'], note: ['two', 'one'] }, rows }, LEVELS)
    expect(outputOf(said, { days_late: 5, orders: 9, key_account: false })).toEqual({ level: 'high', note: 'two' })
    expect(checkTable(ruleOf(said))).toMatchObject({ overlaps: [], never: [] })
  })
  test('priority: a row that more important rows always beat is never reached', () => {
    const rows = [{ id: 'low', when: { days_late: { at_least: 3 } }, then: { level: 'low' } }, { id: 'high', when: { days_late: { at_least: 1 } }, then: { level: 'high' } }, { id: 'rest', when: {}, then: { level: 'low' } }]
    expect(checkTable(ruleOf(with_({ fits: 'priority', order: { level: ['high', 'low'] }, rows }, LEVELS))).never).toEqual([{ row: 'low', why: { kind: 'above', by: ['high'] } }])
    expect(checkTable(ruleOf(with_({ fits: 'priority', order: { level: ['low', 'high'] }, rows }, LEVELS))).never).toEqual([{ row: 'high', why: { kind: 'above', by: ['rest'] } }])
  })
  test('priority: every value needs its place', () => {
    const rows = [{ id: 'a', when: {}, then: { level: 'low' } }]
    const { errors } = checkRule(ruleOf(with_({ fits: 'priority', order: { level: ['high'] }, rows }, LEVELS)))
    expect(errors.map(({ path, message }) => [path.join('.'), message])).toEqual([['table.rows.0.then.level', 'The row "a" gives "low", and the table does not say how important that is. Write it into "order" under "level".']])
    // what a row calculates is known only in the case
    expect(outputOf(with_({ fits: 'priority', order: { note: ['a'] }, rows: [{ id: 'a', when: {}, then: { level: 'low', note: 'x${input.orders}' } }] }, LEVELS), { days_late: 1, orders: 2, key_account: false })).toBe('no_place: The row "a" gives something for "note", and "order" of the table does not say how important that is.')
    expect(checkRule(ruleOf(with_({ fits: 'priority', order: { level: ['high', 'low', 'middle'] }, rows }, LEVELS))).errors.map(({ path }) => path.join('.'))).toEqual(['table.order.level.2'])
  })
  test('the order belongs to these two and says each value once', () => {
    const rows = [{ id: 'a', when: {}, then: { level: 'low' } }]
    expect(refused(with_({ fits: 'priority', rows }, LEVELS))[0]).toStartWith('With "fits: priority" the table has to say what is more important.')
    expect(refused(with_({ fits: 'first', order: { level: ['low'] }, rows }, LEVELS))[0]).toStartWith('Only "fits: priority" and "fits: list_by_priority" look at "order".')
    expect(refused(with_({ fits: 'priority', order: { level: ['low', 'low'] }, rows }, LEVELS))).toEqual(['"low" stands there twice.'])
    expect(refused(with_({ fits: 'priority', order: { size: ['low'] }, rows }, LEVELS))).toEqual(['There is no field "size" in the output of this rule.'])
  })
})

describe('the check of a table with several rows', () => {
  test('a sum is right to overlap, and the case without a row is still said', () => {
    const check = checkTable(ruleOf(DELAY))
    expect(check).toMatchObject({ overlaps: [], never: [], emptyGives: { points: 0 }, isFinished: true })
    expect(check.gaps.map(({ when }) => when)).toEqual([{ days_late: { at_most: 2 }, orders: { at_most: 4 }, key_account: false }])
  })
  test('a condition with an error stops the table, also behind a row that fits', () => {
    const rule = with_({ fits: 'sum', rows: [{ id: 'a', when: {}, then: { points: 1 } }, { id: 'b', when: { orders: { expr: '10 / ${input.orders} > 1' } }, then: { points: 2 } }] })
    expect(outputOf(rule, { days_late: 1, orders: 0, key_account: false })).toStartWith('expression: Row b')
  })
  test('a row that gives nothing useful is named', () => {
    const rule = with_({ fits: 'sum', rows: [{ id: 'a', when: {}, then: { points: '${input.orders} ' } }] }) as unknown as Said
    expect(checkRule(ruleOf(rule)).errors.length).toBe(1)
  })
})

test('1,000 rows with a sum are decided in under 5 ms', () => {
  const rows = Array.from({ length: 1000 }, (_, index) => ({ id: `row-${index + 1}`, when: { orders: { at_least: index }, days_late: { at_least: 1 } }, then: { points: 1 } }))
  const { checked } = checkRule(ruleOf(with_({ fits: 'sum', rows })))
  const input = { days_late: 5, orders: 5000, key_account: true }
  for (let warm = 0; warm < 20; warm++) evaluateRule(checked!, input, RUN)
  const times = Array.from({ length: 51 }, () => {
    const start = performance.now()
    const result = evaluateRule(checked!, input, RUN)
    const took = performance.now() - start
    expect(result.ok && result.output).toEqual({ points: 1000 })
    return took
  }).sort((one, other) => one - other)
  // other programs of the machine only ever add time, so the quickest ones say what the rule takes
  expect(times[5]!).toBeLessThan(5)
})
