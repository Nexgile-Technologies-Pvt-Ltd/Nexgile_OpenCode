import { describe, expect, test } from 'bun:test'
import type { Json } from '../../expr/index.ts'
import { fixture } from '../../schema/__tests__/fixtures.ts'
import { PACKAGE_LIMITS, VALUE_LIMIT } from '../../schema/limits.ts'
import { RuleSchema } from '../../schema/rules.ts'
import type { Row, Rule } from '../../schema/rules.ts'
import { checkRule, evaluateRule } from '../index.ts'
import type { RuleResult } from '../index.ts'

const run = { id: 'run-1', caseId: 'case-1', startedAt: '2027-03-27T23:30:00Z', timeZone: 'Europe/Berlin' }
const refund = fixture('refund').rules['refund-allowed']!

const rule = (parts: Partial<Rule>): Rule => {
  const { table: _table, ...rest } = refund
  return RuleSchema.parse({ ...rest, ...(parts.expressions || parts.decided_by ? {} : { table: refund.table }), ...parts })
}
function decide(value: Rule, input: Json): RuleResult {
  const { checked, errors } = checkRule(value)
  if (!checked) throw new Error(errors.map(({ message, path }) => `${path.join('.')}: ${message}`).join('\n'))
  return evaluateRule(checked, input, run)
}

describe('a decision table', () => {
  test('the example of the plan, at each of its borders', () => {
    const { errors, warnings } = checkRule(refund)
    expect([errors, warnings]).toEqual([[], []])
    const row = (status: string, amount: string) => {
      const result = decide(refund, { status, amount })
      return result.ok ? [result.row, result.output.allowed] : result.code
    }
    expect(row('paid', '0.01')).toEqual(['paid', true])
    expect(row('paid', '5000')).toEqual(['paid', true])
    expect(row('paid', '5000.01')).toEqual(['too-much', false])
    expect(row('open', '10.00')).toEqual(['not-paid', false])
    expect(row('refunded', '10.00')).toEqual(['not-paid', false])
  })

  test('an input that does not fit the rule is refused, and the message holds no value', () => {
    for (const input of [null, [], 'x', {}, { status: 'paid' }, { status: 'lost', amount: '1' }, { status: 'paid', amount: 10 }, { status: 'paid', amount: '1', more: 'secret-4711' }, { status: 'paid', amount: 'secret-4711' }] as Json[]) {
      const result = decide(refund, input)
      expect(result).toMatchObject({ ok: false, code: 'input' })
      expect(JSON.stringify(result)).not.toContain('secret-4711')
    }
  })

  const rows: Row[] = [
    { id: 'small', when: { amount: { at_most: '100.00' } }, then: { allowed: true, reason: 'small' } },
    { id: 'paid', when: { status: 'paid' }, then: { allowed: true, reason: 'paid' } },
  ]

  test('two rows that fit are an error with both names, or the first one when the table says so', () => {
    const input = { status: 'paid', amount: '10.00' }
    expect(decide(rule({ table: { rows } }), input)).toMatchObject({ ok: false, code: 'several_rows', rows: ['small', 'paid'] })
    expect(decide(rule({ table: { fits: 'one', rows } }), input)).toMatchObject({ ok: false, code: 'several_rows' })
    expect(decide(rule({ table: { fits: 'first', rows } }), input)).toEqual({ ok: true, row: 'small', output: { allowed: true, reason: 'small' } })
  })

  test('no row is an error, or "otherwise"', () => {
    const input = { status: 'open', amount: '1000.00' }
    expect(decide(rule({ table: { rows } }), input)).toMatchObject({ ok: false, code: 'no_row' })
    expect(decide(rule({ table: { rows, otherwise: { allowed: false, reason: 'Status ${input.status}, a person looks.' } } }), input)).toEqual({ ok: true, row: 'otherwise', output: { allowed: false, reason: 'Status open, a person looks.' } })
    // two rows that fit are not "no row"
    expect(decide(rule({ table: { rows, otherwise: { allowed: false, reason: 'x' } } }), { status: 'paid', amount: '1' })).toMatchObject({ ok: false, code: 'several_rows' })
  })

  test('a row without a condition always fits', () => {
    expect(decide(rule({ table: { rows: [{ id: 'all', when: {}, then: { allowed: false, reason: 'no' } }] } }), { status: 'open', amount: '1' })).toMatchObject({ ok: true, row: 'all' })
  })

  test('a missing input is an error, also when a later row would fit', () => {
    const input = { type: 'object' as const, properties: refund.input.properties, required: ['status'] }
    const table = { fits: 'first' as const, rows }
    const check = checkRule(rule({ input, table }))
    expect(check.warnings.map(({ path, code }) => [path.join('.'), code])).toEqual([['table.rows.0.when.amount', 'may_be_missing']])
    expect(check.warnings[0]!.message).toContain('"required"')
    expect(decide(rule({ input, table }), { status: 'paid' })).toMatchObject({ ok: false, code: 'expression', rows: ['small'] })
    const asked = { fits: 'first' as const, rows: [{ ...rows[0]!, when: { amount: { expr: 'not is_missing(${input.amount}) and ${input.amount} <= 100.00' } } }, rows[1]!] }
    expect(checkRule(rule({ input, table: asked })).warnings).toEqual([])
    expect(decide(rule({ input, table: asked }), { status: 'paid' })).toMatchObject({ ok: true, row: 'paid' })
  })

  test('what a row gives may use what the row asked about, and "otherwise" what no row left open', () => {
    const input = { type: 'object' as const, properties: { status: { type: 'string' as const }, note: { type: 'string' as const }, place: { type: 'string' as const } }, required: ['status'] }
    const output = { type: 'object' as const, properties: { words: { type: 'string' as const } }, required: ['words'] }
    const [note, place] = ['${input.note}', '${input.place}']
    const warned = (rows: Row[], otherwise: string) => checkRule({ id: 'words', input, output, table: { fits: 'first', rows, otherwise: { words: otherwise } } }).warnings.map(({ path, code }) => [path.join('.'), code])
    const row = (when: Record<string, string>, words: string): Row => ({ id: 'one', when: Object.fromEntries(Object.entries(when).map(([name, expr]) => [name, { expr }])), then: { words } })
    const [isNote, isPlace, noNote, noPlace] = [`not is_missing(${note})`, `not is_missing(${place})`, `is_missing(${note})`, `is_missing(${place})`]

    expect(warned([row({ note: isNote }, `They say ${note}`)], 'Nobody says anything')).toEqual([])
    expect(warned([row({ note: isNote }, `At ${place}`)], '')).toEqual([['table.rows.0.then.words', 'may_be_missing']])
    expect(warned([row({ note: isNote, place: isPlace }, `${note} at ${place}`)], '')).toEqual([])
    // the question of one row says nothing about another one
    expect(warned([row({ note: isNote }, ''), { ...row({}, note), id: 'two' }], '')).toEqual([['table.rows.1.then.words', 'may_be_missing']])
    // "otherwise" comes where the row did not fit: with one cell this one did not, and with two nobody knows which
    expect(warned([row({ note: noNote }, '')], `They say ${note}`)).toEqual([])
    expect(warned([row({ note: isNote }, '')], `They say ${note}`)).toEqual([['table.otherwise.words', 'may_be_missing']])
    expect(warned([row({ note: noNote, place: noPlace }, '')], `They say ${note}`)).toEqual([['table.otherwise.words', 'may_be_missing']])
    expect(warned([row({ note: noNote }, ''), { ...row({ place: noPlace }, ''), id: 'two' }], `${note} at ${place}`)).toEqual([])
  })

  test('each mistake is found at its place, before anything runs', () => {
    const { errors, checked } = checkRule(
      rule({
        table: {
          rows: [
            { id: 'a', when: { status: 'payed', amount: true }, then: { allowed: 'yes', reason: 'x' } },
            { id: 'b', when: { amount: { expr: '${input.amount} > "5"' } }, then: { allowed: true } },
            { id: 'c', when: { status: 'paid' }, then: { allowed: '${input.status}', reason: '${input.nothing}' } },
          ],
          otherwise: { allowed: 1, reason: 'x' },
        },
      }),
    )
    expect(checked).toBeNull()
    expect(errors.map(({ path }) => path.join('.'))).toEqual([
      'table.rows.0.when.status',
      'table.rows.0.when.amount',
      'table.rows.0.then.allowed',
      'table.rows.1.when.amount',
      'table.rows.1.then',
      'table.rows.2.then.allowed',
      'table.rows.2.then.reason',
      'table.otherwise.allowed',
    ])
  })
})

describe('a rule with expressions', () => {
  const output = { type: 'object' as const, properties: { allowed: { type: 'boolean' as const }, share: { type: 'string' as const, format: 'decimal' as const, currency: 'EUR' }, days: { type: 'integer' as const } }, required: ['allowed'] }

  test('one expression for each field', () => {
    const value = rule({ output, expressions: { allowed: 'decimal(${input.amount}) <= 500 and ${input.status} == "paid"', share: 'round(${input.amount} * 0.19, 2)', days: 'days_between(today(), 2027-04-01)' } })
    // the run began on the 28th of March in Berlin, and on the 27th in UTC
    expect(decide(value, { status: 'paid', amount: '100.03' })).toEqual({ ok: true, output: { allowed: true, share: '19.01', days: 4 } })
    expect(decide(value, { status: 'open', amount: '100.03' })).toMatchObject({ output: { allowed: false } })
  })

  test('a whole number is written as the text of an amount', () => {
    expect(decide(rule({ output, expressions: { allowed: 'true', share: 'len(${input.status})' } }), { status: 'paid', amount: '1' })).toEqual({ ok: true, output: { allowed: true, share: '4' } })
  })

  test('a field that is needed, a wrong type and a currency are found before', () => {
    const wrong = (parts: Partial<Rule>) => checkRule(rule(parts)).errors.map(({ code, path }) => `${code} at ${path.join('.')}`)
    expect(wrong({ output, expressions: { days: '1' } })).toEqual(['missing at expressions'])
    expect(wrong({ output, expressions: { allowed: '1' } })).toEqual(['wrong_type at expressions.allowed'])
    expect(wrong({ output, expressions: { allowed: 'true', days: '1.5' } })).toEqual(['wrong_type at expressions.days'])
    expect(wrong({ output: { ...output, properties: { ...output.properties, share: { type: 'string', format: 'decimal', currency: 'USD' } } }, expressions: { allowed: 'true', share: '${input.amount}' } })).toEqual(['wrong_type at expressions.share'])
  })

  test('an error while it runs gives no part of the output', () => {
    const byZero = rule({ output, expressions: { allowed: 'true', share: '${input.amount} / (len(${input.status}) - 4)' } })
    expect(decide(byZero, { status: 'paid', amount: '3.00' })).toMatchObject({ ok: false, code: 'expression', message: expect.stringContaining('"share"') })
    expect(decide(byZero, { status: 'refunded', amount: '3.00' })).toMatchObject({ ok: true, output: { share: '0.75' } })
    const divided = rule({ output, expressions: { allowed: 'true', share: '${input.amount} / 3' } })
    const result = decide(divided, { status: 'paid', amount: '1.00' })
    expect(result).toMatchObject({ ok: false, code: 'expression' })
    expect(Object.keys(result)).not.toContain('output')
    expect(decide(divided, { status: 'paid', amount: '3.00' })).toMatchObject({ ok: true, output: { share: '1.00' } })
  })

  test('an output outside its shape is an error', () => {
    const narrow = { ...output, properties: { ...output.properties, share: { ...output.properties.share, maximum: '10.00' } } }
    expect(decide(rule({ output: narrow, expressions: { allowed: 'true', share: '${input.amount}' } }), { status: 'paid', amount: '10.00' })).toMatchObject({ ok: true })
    expect(decide(rule({ output: narrow, expressions: { allowed: 'true', share: '${input.amount}' } }), { status: 'paid', amount: '10.01' })).toMatchObject({ ok: false, code: 'output' })
  })
})

test('a rule that a person decides says who', () => {
  expect(decide(rule({ decided_by: 'role:finance-lead' }), { status: 'paid', amount: '1' })).toMatchObject({ ok: false, code: 'needs_person', message: expect.stringContaining('role:finance-lead') })
})

test('a table with the most rows is checked and decided quickly', () => {
  const { rows: _rows, ...rest } = refund.table!
  const rows = Array.from({ length: PACKAGE_LIMITS.rows }, (_, index) => ({ id: `r${index}`, when: { status: 'paid', amount: { at_least: `${index}.00`, less: `${index + 1}.00` } }, then: { allowed: true, reason: 'x' } }))
  const value = rule({ table: { ...rest, rows } })
  const before = performance.now()
  const { checked } = checkRule(value)
  const between = performance.now()
  expect(evaluateRule(checked!, { status: 'paid', amount: '999.99' }, run)).toMatchObject({ ok: true, row: 'r999' })
  const after = performance.now()
  expect(between - before).toBeLessThan(500)
  expect(after - between).toBeLessThan(100)
})

describe('an answer that is too large', () => {
  const texts: Pick<Rule, 'input' | 'output'> = { input: { type: 'object', properties: { note: { type: 'string' } }, required: ['note'] }, output: { type: 'object', properties: { a: { type: 'string' }, b: { type: 'string' } }, required: ['a', 'b'] } }
  const input = { note: 'x'.repeat(VALUE_LIMIT / 2) }
  const both = { a: '${input.note}', b: '${input.note}' }

  test.each([
    ['of expressions', { expressions: both }],
    ['of a row', { table: { rows: [{ id: 'all', when: {}, then: both }] } }],
    ['of all other cases', { table: { rows: [{ id: 'short', when: { note: 'x' }, then: { a: 'x', b: 'x' } }], otherwise: both } }],
  ] as Array<[string, Partial<Rule>]>)('%s has a code of its own', (_, parts) => {
    expect(decide(rule({ ...texts, ...parts }), input)).toMatchObject({ ok: false, code: 'value_too_large', message: expect.stringContaining('This would hold more than 20 million characters') })
    expect(decide(rule({ ...texts, ...parts }), { note: 'short' })).toMatchObject({ ok: true, output: { a: 'short', b: 'short' } })
  })
})
