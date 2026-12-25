import { describe, expect, test } from 'bun:test'
import { checkExpression, evaluate, evaluateCondition } from '../index.ts'
import type { ExprType, ExprTypes, ExprValues } from '../index.ts'

const object = (fields: Record<string, ExprType>): ExprType => ({ kind: 'object', fields: Object.fromEntries(Object.entries(fields).map(([name, type]) => [name, { type }])) })
const text: ExprType = { kind: 'text' }
const decimal: ExprType = { kind: 'decimal' }

function run(source: string, types: ExprTypes, values: ExprValues) {
  const { expression, errors } = checkExpression(source, types)
  if (!expression) throw new Error(errors.map((error) => error.message).join('\n'))
  return evaluate(expression, values)
}
const input = (type: ExprType, value: unknown, source = '${input.a}') => run(source, { input: object({ a: type }) }, { input: { a: value } })

describe('a value that is not what the package says is an error, and never becomes something else', () => {
  test.each([
    ['a number for a text', text, 5, 'should be a text and is a number'],
    ['a text for a whole number', { kind: 'whole' }, 'abc', 'should be a whole number and is a text that is not written like 5000.00'],
    ['a fraction for a whole number', { kind: 'whole' }, 1.5, 'with digits after the point'],
    ['NaN', decimal, Number.NaN, 'that JSON cannot hold exactly'],
    ['infinity', decimal, Number.POSITIVE_INFINITY, 'that JSON cannot hold exactly'],
    ['a number above 2^53', { kind: 'whole' }, 2 ** 53, 'that JSON cannot hold exactly'],
    ['an amount of 41 digits', decimal, '1'.repeat(41), 'should be a number'],
    ['"true" for true', { kind: 'boolean' }, 'true', 'should be true or false and is a text'],
    ['1 for true', { kind: 'boolean' }, 1, 'should be true or false and is a number'],
    ['a day that is not there', { kind: 'date' }, '2027-02-29', 'not a day'],
    ['a date in the German form', { kind: 'date' }, '31.03.2027', 'not a day'],
    ['a time without a zone', { kind: 'time' }, '2027-03-31T09:30:00', 'with its zone'],
    ['a list for an object', object({}), [], 'should be an object and is a list'],
    ['an object for a list', { kind: 'list', of: text }, {}, 'should be a list and is an object'],
    ['an amount as a number', { kind: 'money', currency: 'EUR' }, { amount: 5, currency: 'EUR' }, 'without "amount" and "currency" as texts'],
    ['an amount in another currency', { kind: 'money', currency: 'EUR' }, { amount: '5', currency: 'USD' }, 'is in another currency'],
  ] as Array<[string, ExprType, unknown, string]>)('%s', (_, type, value, message) => {
    const result = input(type, value)
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.problem.code).toBe('wrong_value')
      expect(result.problem.message).toContain(message)
    }
  })

  test('the message does not hold the value, which may be about a person', () => {
    for (const source of ['decimal(${input.a})', 'number(${input.a})']) {
      const result = input(text, 'Ada Lovelace', source)
      expect(JSON.stringify(result)).not.toContain('Lovelace')
      expect(result.ok).toBe(false)
    }
    expect(JSON.stringify(input(decimal, 'Ada Lovelace'))).not.toContain('Lovelace')
  })

  test('an amount in cents that JavaScript gets wrong is right', () => {
    expect(input(decimal, 0.1, '${input.a} * 3 == 0.3')).toMatchObject({ ok: true, value: true })
    expect(input(decimal, 1e-7, '${input.a} * 10000000')).toMatchObject({ ok: true, value: '1.0000000' })
    expect(input(decimal, 5e-324, '${input.a} > 0')).toMatchObject({ ok: true, value: true })
  })
})

describe('a step without a result', () => {
  const types: ExprTypes = { steps: { 'read-invoice': { type: object({ total: decimal }), optional: true } } }
  test('skipped: is_missing is true, everything else is an error with the name of the step', () => {
    const values = { steps: { 'read-invoice': { skipped: true as const } } }
    expect(run('is_missing(${steps.read-invoice.output})', types, values)).toMatchObject({ value: true })
    expect(run('is_missing(${steps.read-invoice.output.total})', types, values)).toMatchObject({ value: true })
    for (const source of ['${steps.read-invoice.output}', '${steps.read-invoice.output.total} > 5', 'round(${steps.read-invoice.output.total})', '${steps.read-invoice.output.total} == 1 or true']) {
      const result = run(source, types, values)
      expect(result).toMatchObject({ ok: false, problem: { code: 'missing' } })
      if (!result.ok) expect(result.problem.message).toContain('Step "read-invoice" was skipped')
    }
  })

  test('not there at all', () => {
    const result = run('${steps.read-invoice.output.total} > 5', types, { steps: {} })
    expect(result).toMatchObject({ ok: false, problem: { code: 'missing', message: 'Step "read-invoice" has no result yet.' } })
  })
})

describe('the day of the run', () => {
  const at = (startedAt: string, timeZone: string) => run('today()', {}, { run: { id: 'r', caseId: null, startedAt, timeZone } })
  test('is the day in the time zone of the workflow', () => {
    expect(at('2027-12-31T23:30:00Z', 'Europe/Berlin')).toMatchObject({ value: '2028-01-01' })
    expect(at('2027-12-31T23:30:00Z', 'America/New_York')).toMatchObject({ value: '2027-12-31' })
    expect(at('2027-12-31T23:30:00Z', 'UTC')).toMatchObject({ value: '2027-12-31' })
    expect(at('2027-03-28T00:59:59.999999999Z', 'Europe/Berlin')).toMatchObject({ value: '2027-03-28' })
  })
  test('is an error when the zone or the start is not known', () => {
    expect(at('2027-12-31T23:30:00Z', 'Mars/Olympus')).toMatchObject({ ok: false, problem: { code: 'bad_time_zone' } })
    expect(run('today()', {}, {})).toMatchObject({ ok: false, problem: { code: 'missing' } })
  })
  test('days are counted by the calendar on the days when the clock changes', () => {
    const days = (start: string, end: string, timeZone: string) => run(`days_between(${start}, ${end})`, {}, { run: { id: 'r', caseId: null, startedAt: '2027-01-01T00:00:00Z', timeZone } })
    // 23 hours, and still one day
    expect(days('2027-03-27T23:00:00Z', '2027-03-28T22:00:00Z', 'Europe/Berlin')).toMatchObject({ value: 1 })
    // 25 hours, and still one day
    expect(days('2027-10-30T22:00:00Z', '2027-10-31T23:00:00Z', 'Europe/Berlin')).toMatchObject({ value: 1 })
    // 24 hours and 30 minutes on the long day, and no day
    expect(days('2027-10-30T22:00:00Z', '2027-10-31T22:30:00Z', 'Europe/Berlin')).toMatchObject({ value: 0 })
  })
})

describe('large values', () => {
  const list: ExprTypes = { input: object({ a: { kind: 'list', of: text } }) }
  test('a list with 100,000 items in contains', () => {
    const a = Array.from({ length: 100_000 }, (_, i) => `item-${i}`)
    expect(run('contains(${input.a}, "item-99999")', list, { input: { a } })).toMatchObject({ value: true })
    expect(run('contains(${input.a}, "item-100000")', list, { input: { a } })).toMatchObject({ value: false })
    expect(run('len(${input.a})', list, { input: { a } })).toMatchObject({ value: 100_000 })
  })
  test('one item of another type is an error, also behind items that fit', () => {
    expect(run('contains(${input.a}, "z")', list, { input: { a: ['a', 5, 'z'] } })).toMatchObject({ ok: false, problem: { code: 'wrong_value' } })
    expect(run('contains(${input.a}, "z")', list, { input: { a: ['a', null, 'z'] } })).toMatchObject({ ok: false, problem: { code: 'missing' } })
  })
  test('a text above 10,000 characters is refused by matches and not read in part', () => {
    expect(input(text, 'a'.repeat(9_999) + 'b', 'matches(${input.a}, "b$")')).toMatchObject({ value: true })
    expect(input(text, 'a'.repeat(10_000) + 'b', 'matches(${input.a}, "b$")')).toMatchObject({ ok: false, problem: { code: 'too_large' } })
  })
  test('too much work ends with an error at the same place every time', () => {
    const a = Array.from({ length: 1_000_000 }, () => 'x')
    const source = Array.from({ length: 30 }, (_, i) => `contains(\${input.a}, "${i}")`).join(' or ')
    const [first, second] = [run(source, list, { input: { a } }), run(source, list, { input: { a } })]
    expect(first).toMatchObject({ ok: false, problem: { code: 'too_much_work' } })
    expect(second).toEqual(first)
  })
  test('a fraction that grows without an end is refused', () => {
    const source = Array.from({ length: 200 }, (_, i) => `1 / ${2 * i + 3}`).join(' + ')
    expect(run(`${source} > 1`, {}, {})).toMatchObject({ ok: false, problem: { code: 'too_large' } })
  })
})

describe('evaluateCondition', () => {
  const condition = (source: string, a: unknown) => evaluateCondition(checkExpression(source, { input: object({ a: decimal }) }).expression!, { input: { a } })
  test('gives true, false or an error', () => {
    expect(condition('${input.a} > 5', '5.01')).toEqual({ ok: true, value: true })
    expect(condition('${input.a} > 5', '5')).toEqual({ ok: true, value: false })
    expect(condition('${input.a} > 5', null)).toMatchObject({ ok: false, problem: { code: 'missing', from: 0, to: 10 } })
    expect(condition('${input.a}', '1')).toMatchObject({ ok: false, problem: { code: 'wrong_type' } })
  })
})
