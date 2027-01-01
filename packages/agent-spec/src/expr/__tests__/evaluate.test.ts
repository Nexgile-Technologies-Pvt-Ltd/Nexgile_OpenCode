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
    ['a text for a whole number', { kind: 'whole' }, 'abc', 'should be a whole number and is a text'],
    ['a fraction for a whole number', { kind: 'whole' }, 1.5, 'with digits after the point'],
    ['a text for a whole number, also when it holds one', { kind: 'whole' }, '5', 'should be a whole number and is a text'],
    ['a number for an amount', decimal, 0.1, 'which can lose digits. It has to be a text such as "5000.00"'],
    ['NaN', { kind: 'whole' }, Number.NaN, 'should be a whole number'],
    ['infinity', { kind: 'whole' }, Number.POSITIVE_INFINITY, 'should be a whole number'],
    ['a number above 2^53', { kind: 'whole' }, 2 ** 53, 'more than 15 digits'],
    ['an amount of 41 digits', decimal, '1'.repeat(41), 'should be a number'],
    ['"true" for true', { kind: 'boolean' }, 'true', 'should be true or false and is a text'],
    ['1 for true', { kind: 'boolean' }, 1, 'should be true or false and is a number'],
    ['a day that is not there', { kind: 'date' }, '2027-02-29', 'not a day'],
    ['a date in the German form', { kind: 'date' }, '31.03.2027', 'not a day'],
    ['a time without a zone', { kind: 'time' }, '2027-03-31T09:30:00', 'with its zone'],
    ['a list for an object', object({}), [], 'should be an object and is a list'],
    ['an object for a list', { kind: 'list', of: text }, {}, 'should be a list and is an object'],
    ['an amount of money as a number', { kind: 'money', currency: 'EUR' }, 5, 'which can lose digits'],
    ['an amount of money as an object', { kind: 'money', currency: 'EUR' }, { amount: '5', currency: 'EUR' }, 'should be an amount in EUR and is an object'],
    ['an amount without its currency', { kind: 'money', currency: null, currencyField: 'currency' }, '5', 'whose currency is missing'],
  ] as Array<[string, ExprType, unknown, string]>)('%s', (_, type, value, message) => {
    const result = input(type, value)
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.problem.code).toBe('wrong_value')
      expect(result.problem.message).toContain(message)
    }
  })

  test('a value that is what the package says comes in as it is', () => {
    for (const [type, value] of [[text, 'a'], [text, ''], [{ kind: 'boolean' }, true], [{ kind: 'boolean' }, false], [{ kind: 'whole' }, -5], [{ kind: 'whole' }, 999_999_999_999_999], [decimal, '-0.10'], [{ kind: 'date' }, '2027-03-31'], [{ kind: 'time' }, '2027-03-31T09:30:00.5+02:00'], [{ kind: 'list', of: text }, ['a']], [object({}), { b: null }], [{ kind: 'unknown' }, [1, { b: 'x' }]]] as Array<[ExprType, unknown]>) {
      expect(input(type, value)).toMatchObject({ ok: true, value, type })
    }
    for (const paid of [true, false]) expect(input({ kind: 'boolean' }, paid, 'not ${input.a}')).toMatchObject({ value: !paid })
  })

  test('nothing for a value that has to be there: the message says what is missing', () => {
    for (const nothing of [null, undefined]) {
      const result = input(text, nothing)
      expect(result).toMatchObject({ ok: false, problem: { code: 'missing' } })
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

  test('an amount brings its currency, also from the field beside it', () => {
    const types: ExprTypes = {
      input: object({ a: { kind: 'money', currency: null, currencyField: 'c' }, c: text, order: object({ total: { kind: 'money', currency: null, currencyField: 'unit' }, unit: text }) }),
    }
    const values = (c: unknown) => ({ input: { a: '5.00', c, order: { total: '7', unit: 'EUR' } } })
    expect(run('${input.a}', types, values('EUR'))).toEqual({ ok: true, value: '5.00', type: { kind: 'money', currency: null, currencyField: 'c' }, currency: 'EUR' })
    expect(run('${input.a} + ${input.order.total}', types, values('EUR'))).toMatchObject({ value: '12.00', currency: 'EUR' })
    expect(run('${input.a} < ${input.order.total}', types, values('USD'))).toMatchObject({ ok: false, problem: { code: 'wrong_currency' } })
    expect(run('${input.a}', types, values(null))).toMatchObject({ ok: false, problem: { code: 'wrong_value' } })
    expect(run('decimal(${input.a}) > 4.99 and ${input.c} == "EUR"', types, values('EUR'))).toMatchObject({ value: true })
  })
})

describe('the currency of a result', () => {
  const types: ExprTypes = { input: object({ a: { kind: 'money', currency: null, currencyField: 'c' }, c: text, b: { kind: 'money', currency: null, currencyField: 'd' }, d: text }) }
  const values = { input: { a: '10.00', c: 'EUR', b: '5.00', d: 'USD' } }

  test.each([
    ['${input.a}', '10.00'], ['-${input.a}', '-10.00'], ['${input.a} * 3', '30.00'], ['3 * ${input.a}', '30.00'], ['${input.a} / 4', '2.50'],
    ['${input.a} + ${input.a}', '20.00'], ['${input.a} - ${input.a}', '0.00'], ['round(${input.a} / 3, 2)', '3.33'], ['min(${input.a}, ${input.a} * 2)', '10.00'], ['max(${input.a}, ${input.a} * 2)', '20.00'],
  ])('%s is an amount in euros, and cannot be compared with dollars', (source, value) => {
    expect(run(source, types, values)).toMatchObject({ ok: true, value, type: { kind: 'money' }, currency: 'EUR' })
    for (const both of [`(${source}) < ${'${input.b}'}`, `${'${input.b}'} == (${source})`, `(${source}) + ${'${input.b}'}`]) expect(run(both, types, values)).toMatchObject({ ok: false, problem: { code: 'wrong_currency' } })
  })

  test('a number beside an amount has its currency, whichever of the two is the smallest or the largest', () => {
    const known: ExprTypes = { input: object({ a: { kind: 'money', currency: 'EUR' }, b: { kind: 'money', currency: null, currencyField: 'd' }, d: text }) }
    const money = { type: { kind: 'money', currency: 'EUR' }, currency: 'EUR' }
    for (const [source, value] of [['min(${input.a}, 5)', '5'], ['min(5, ${input.a})', '5'], ['max(${input.a}, 5)', '10.00'], ['max(${input.a}, 50, 7)', '50'], ['round(min(${input.a}, 5), 2)', '5.00']] as const) expect(run(source, known, values)).toEqual({ ok: true, value, ...money } as never)
    for (const source of ['min(${input.a}, 5) + ${input.b}', 'min(${input.a}, 5, ${input.b})', 'max(50, ${input.a}, ${input.b})']) expect(run(source, known, values)).toMatchObject({ ok: false, problem: { code: 'wrong_currency' } })
  })

  test('how many times an amount fits into another is a number, and so is the number of an amount', () => {
    for (const [source, value] of [['${input.a} / (${input.a} * 2)', '0.50'], ['decimal(${input.a})', '10.00']] as const) {
      const result = run(source, types, values)
      expect(result).toEqual({ ok: true, value, type: { kind: 'decimal' } })
    }
  })
})

describe('the smallest and the largest', () => {
  test('of two that are the same, the first one is given, with its own digits', () => {
    for (const [source, value] of [['min(5, 5.00)', '5'], ['min(5.00, 5)', '5.00'], ['max(5, 5.00)', '5'], ['max(5.00, 5)', '5.00'], ['min(7, 5.0, 5.00, 6)', '5.0'], ['max(1, 5.0, 5.00, 3)', '5.0']] as const) expect([source, run(source, {}, {})]).toMatchObject([source, { value }])
  })

  test('an empty list has neither, and the message says which one is missing', () => {
    const types: ExprTypes = { input: object({ a: { kind: 'list', of: decimal } }) }
    for (const [name, word] of [['min', 'smallest'], ['max', 'largest']]) expect(run(`${name}(\${input.a})`, types, { input: { a: [] } })).toMatchObject({ ok: false, problem: { code: 'missing', message: `The list is empty, so it has no ${word} value. Ask with len(…) > 0 first.` } })
  })

  test('a number of digits that only the run knows is from 0 to 6, and never cut to one that fits', () => {
    const types: ExprTypes = { input: object({ a: { kind: 'whole' } }) }
    const round = (a: number, more = '') => run(`round(1.23456789, \${input.a}${more})`, types, { input: { a } })
    expect([0, 1, 6].map((a) => round(a))).toMatchObject([{ value: '1' }, { value: '1.2' }, { value: '1.234568' }])
    for (const [a, more] of [[7, ''], [-1, ''], [1000, ''], [1001, ''], [2 ** 52, ''], [2 ** 52, ' * 1000000000000'], [-(2 ** 52), ' * 1000000000000']] as const) expect([a, round(a, more)]).toMatchObject([a, { ok: false, problem: { code: 'wrong_value' } }])
  })

  test('two currencies in what contains looks at are an error, and not "no"', () => {
    const types: ExprTypes = { input: object({ a: { kind: 'list', of: { kind: 'money', currency: 'EUR' } }, b: { kind: 'money', currency: null, currencyField: 'd' }, d: text }) }
    const ask = (d: string) => run('contains(${input.a}, ${input.b})', types, { input: { a: ['1.00', '5.00'], b: '5', d } })
    expect(ask('EUR')).toMatchObject({ ok: true, value: true })
    expect(ask('USD')).toMatchObject({ ok: false, problem: { code: 'wrong_currency' } })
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
  })
  test('an empty place holds no value, wherever it stands', () => {
    for (const a of [['a', null, 'z'], ['z', null], [null, 'z']]) expect(run('contains(${input.a}, "z")', list, { input: { a } })).toMatchObject({ value: true })
    for (const a of [['a', null], [null], []]) expect(run('contains(${input.a}, "z")', list, { input: { a } })).toMatchObject({ value: false })
    const numbers: ExprTypes = { input: object({ a: { kind: 'list', of: { kind: 'decimal' } } }) }
    expect(run('contains(${input.a}, 1)', numbers, { input: { a: [null, '1.00'] } })).toMatchObject({ value: true })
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
  test('the short form of a list has its limit, and counts as the work that it is', () => {
    const rows = (count: number) => Array.from({ length: count }, () => ({ a: 'x'.repeat(1_000) }))
    const written = (times: number, count: number) => run(Array.from({ length: times }, () => 'len(to_short_table(${input.a}))').join(' + '), { input: object({ a: { kind: 'list', of: object({ a: { kind: 'text' } }) } }) }, { input: { a: rows(count) } })
    expect(written(1, 5_000)).toMatchObject({ ok: false, problem: { code: 'too_large' } })
    expect(written(2, 4_900)).toMatchObject({ ok: true })
    expect(written(5, 4_900)).toMatchObject({ ok: false, problem: { code: 'too_much_work' } })
  })
  test('a result with more digits than can be written is refused, and is never cut', () => {
    const long = '9'.repeat(40)
    expect(run(`${long} * 1.0`, {}, {})).toMatchObject({ ok: true, value: `${long}.0` })
    for (const source of [`${long} + 1`, `${long} * 10`, `0.${'0'.repeat(29)}1 * 0.1`, `decimal(${long}) * 2`]) expect([source, run(source, {}, {})]).toMatchObject([source, { ok: false, problem: { code: 'too_large' } }])
    // on the way it may be longer
    expect(run(`${long} * 10 / 10`, {}, {})).toMatchObject({ ok: true, value: long })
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
