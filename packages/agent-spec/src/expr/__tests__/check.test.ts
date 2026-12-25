import { describe, expect, test } from 'bun:test'
import { checkExpression } from '../index.ts'
import type { ExprType, ExprTypes } from '../index.ts'

const types: ExprTypes = {
  input: {
    kind: 'object',
    fields: {
      country: { type: { kind: 'text', oneOf: ['DE', 'AT'] } },
      amount: { type: { kind: 'text' } },
      note: { type: { kind: 'text' }, optional: true },
      limit: { type: { kind: 'decimal' }, optional: true },
      address: { type: { kind: 'object', fields: { zip: { type: { kind: 'text' }, optional: true }, city: { type: { kind: 'text' } } } }, optional: true },
      when: { type: { kind: 'time' } },
    },
  },
  steps: {
    read: { type: { kind: 'object', fields: { ok: { type: { kind: 'boolean' } } } }, optional: true },
    look: { type: { kind: 'decimal' } },
  },
}
const check = (text: string) => checkExpression(text, types)
const places = (text: string) => check(text).errors.map((error) => [error.code, text.slice(error.from, error.to)])
const warned = (text: string) => {
  const { errors, warnings } = check(text)
  expect(errors).toEqual([])
  return warnings.map((warning) => text.slice(warning.from, warning.to))
}

describe('checkExpression', () => {
  test('returns the type of the result and all references with their types and places', () => {
    const text = '${steps.look.output} > 5 and ${ input.country } == "DE" and ${input.country} != "AT"'
    const { type, references, errors, expression } = check(text)
    expect(errors).toEqual([])
    expect(type).toEqual({ kind: 'boolean' })
    expect(expression?.text).toBe(text)
    expect(references.map((one) => [one.text, one.type?.kind, text.slice(one.from, one.to)])).toEqual([
      ['${steps.look.output}', 'decimal', '${steps.look.output}'],
      ['${input.country}', 'text', '${ input.country }'],
      ['${input.country}', 'text', '${input.country}'],
    ])
  })

  test('says every mistake with its place, and none that only follows from another', () => {
    expect(places('"5" > 3 and ${input.countri} == 5 and foo(${input.nope}) + 1 > 2')).toEqual([
      ['wrong_type', '"5" > 3'],
      ['unknown_field', '${input.countri}'],
      ['unknown_function', 'foo(${input.nope})'],
      ['unknown_field', '${input.nope}'],
    ])
    expect(check('"5" > 3').expression).toBeNull()
  })

  test.each([
    ['${input.countri}', 'Did you mean "country"?'],
    ['${input.zzz}', 'It has country, amount, note, limit, address, when.'],
    ['${steps.raed.output.ok}', 'Did you mean "read"?'],
    ['start_with("a", "b")', 'Did you mean starts_with?'],
    ['${output}', 'only known where a result is checked'],
    ['${item}', 'only known inside "each"'],
    ['${index}', 'only known inside "each"'],
    ['${input.country} == "GB"', 'It is one of "DE", "AT".'],
    ['${input.amount} > 500', 'Write decimal(…) around the text'],
    ['${input.when} > 2027-01-01', 'days_between'],
    ['${input.amount} == true', 'without quotes'],
    ['lower(1, 2)', 'Write lower(text). 2 values stand between its brackets.'],
    ['today() - 5', 'Use days_between(start, end).'],
    ['5 / 0.00', 'divides by zero'],
  ])('%s says what to do: %s', (text, hint) => {
    expect(check(text).errors.map((error) => error.message).join('\n')).toContain(hint)
  })

  test('the place can ask for a type of the result', () => {
    expect(checkExpression('${input.amount}', types, { result: 'boolean' }).errors[0]?.message).toBe('The result has to be true or false, and it is a text. Compare it with something.')
    expect(checkExpression('true', types, { result: 'boolean' }).errors).toEqual([])
    expect(checkExpression('1', types, { result: 'decimal' }).errors).toEqual([])
    expect(checkExpression('1.5', types, { result: 'whole' }).errors).toHaveLength(1)
    expect(checkExpression('"a"', types, { result: ['decimal', 'text'] }).errors).toEqual([])
  })

  test('without any types only what needs none is possible', () => {
    expect(checkExpression('1 + 1 == 2 and ${run.id} != ""', {}).errors).toEqual([])
    for (const text of ['${input}', '${input.a}', '${output}', '${item}', '${index}', '${steps.a.output}']) {
      expect(checkExpression(text, {}).errors.map((error) => error.code)).toEqual(['unknown_reference'])
    }
  })
})

describe('a value that may be missing is found before the run', () => {
  test.each([
    ['${input.limit} > 5', ['${input.limit}']],
    ['${input.limit} > 5 and ${input.limit} < 9', ['${input.limit}']],
    ['not is_missing(${input.limit}) and ${input.limit} > 5', []],
    ['is_missing(${input.limit}) or ${input.limit} > 5', []],
    ['is_missing(${input.limit}) and ${input.limit} > 5', ['${input.limit}']],
    ['not is_missing(${input.limit}) or ${input.limit} > 5', ['${input.limit}']],
    ['${input.limit} > 5 or is_missing(${input.limit})', ['${input.limit}']],
    ['not (is_missing(${input.limit}) or is_missing(${input.note})) and ${input.limit} > len(${input.note})', []],
    ['(is_missing(${input.limit}) or is_missing(${input.note})) or ${input.limit} > len(${input.note})', []],
    ['(is_missing(${input.limit}) and is_missing(${input.note})) or ${input.limit} > 1', ['${input.limit}']],
    ['not is_missing(${input.address}) and ${input.address.city} == "x"', []],
    ['not is_missing(${input.address}) and ${input.address.zip} == "x"', ['${input.address.zip}']],
    ['not is_missing(${input.address.zip}) and ${input.address.city} == "x"', []],
    ['not is_missing(${input.address.zip}) and ${input.address.zip} == "x"', []],
    ['${steps.read.output.ok}', ['${steps.read.output.ok}']],
    ['not is_missing(${steps.read.output}) and ${steps.read.output.ok}', []],
    ['is_missing(${input.note}) == false and ${input.note} == "x"', ['${input.note}']],
    ['${input.country} == "DE"', []],
  ] as Array<[string, string[]]>)('%s', (text, wanted) => expect(warned(text)).toEqual(wanted))

  test('a warning does not stop the expression', () => {
    const { expression, warnings } = check('${input.limit} > 5')
    expect(expression).not.toBeNull()
    expect(warnings[0]?.code).toBe('may_be_missing')
    expect(warnings[0]?.message).toContain('is_missing(${input.limit})')
  })
})

describe('each kind of value beside each other one', () => {
  const kinds: Record<string, ExprType> = {
    text: { kind: 'text' }, whole: { kind: 'whole' }, decimal: { kind: 'decimal' }, boolean: { kind: 'boolean' }, date: { kind: 'date' }, time: { kind: 'time' },
    euros: { kind: 'money', currency: 'EUR' }, dollars: { kind: 'money', currency: 'USD' }, amount: { kind: 'money', currency: null, currencyField: 'unit' }, bare: { kind: 'money', currency: null },
    list: { kind: 'list', of: { kind: 'text' } }, object: { kind: 'object', fields: {} }, unknown: { kind: 'unknown' },
  }
  const input: ExprType = { kind: 'object', fields: Object.fromEntries(Object.entries(kinds).map(([name, type]) => [name, { type }])) }
  /** What the message advises, for each pair that is refused. Every pair that is not here can be compared. */
  const refused: Record<string, string> = {
    'text whole': 'Write decimal(…) around the text', 'text decimal': 'Write decimal(…) around the text', 'text boolean': 'Write true and false without quotes', 'text date': 'Write a date without quotes: 2027-03-31.',
    'text time': 'Write a time without quotes: 2027-03-31T09:30:00Z.', 'text euros': 'Write numbers without quotes', 'text dollars': 'Write numbers without quotes', 'text amount': 'Write numbers without quotes', 'text bare': 'Write numbers without quotes',
    'whole amount': 'Compare the field "unit" with a text first', 'decimal amount': 'Compare the field "unit" with a text first', 'whole bare': 'Compare its currency with a text first', 'decimal bare': 'Compare its currency with a text first',
    'date time': 'Use days_between(…)', 'euros dollars': 'An amount in EUR and one in USD',
    'whole boolean': 'A whole number and true or false', 'decimal boolean': 'A number and true or false', 'whole date': 'A whole number and a date', 'decimal date': 'A number and a date', 'whole time': 'A whole number and a time', 'decimal time': 'A number and a time',
    'boolean date': 'True or false and a date', 'boolean time': 'True or false and a time',
    ...Object.fromEntries(['boolean', 'date', 'time'].flatMap((kind) => ['euros', 'dollars', 'amount', 'bare'].map((money) => [`${kind} ${money}`, 'cannot be compared.']))),
  }
  const names = Object.keys(kinds)
  const pairs = names.flatMap((a, i) => names.slice(i).map((b) => [a, b] as const))
  const advice = (a: string, b: string) => {
    if (a === 'unknown' || b === 'unknown') return a === 'list' ? 'contains(list, value)' : a === 'object' ? 'Compare their fields' : 'Describe it in the schema'
    return b === 'object' ? (a === 'list' ? 'contains(list, value)' : 'Compare their fields') : b === 'list' ? 'contains(list, value)' : refused[`${a} ${b}`]
  }

  test.each(pairs)('%s and %s', (a, b) => {
    for (const operator of ['==', '!=']) {
      const { errors } = checkExpression(`\${input.${a}} ${operator} \${input.${b}}`, { input })
      const wanted = advice(a, b)
      expect(errors.map((error) => error.message)).toEqual(wanted === undefined ? [] : [expect.stringContaining(wanted)])
    }
    // the other way round the answer is the same, in the other words where it names both
    expect(checkExpression(`\${input.${b}} == \${input.${a}}`, { input }).errors.map((error) => error.code)).toEqual(checkExpression(`\${input.${a}} == \${input.${b}}`, { input }).errors.map((error) => error.code))
  })

  test('a text that a value can never be: the message names at most eight of the possible ones', () => {
    const says = (many: number) => checkExpression('${input.a} == "x"', { input: { kind: 'object', fields: { a: { type: { kind: 'text', oneOf: Array.from({ length: many }, (_, i) => `k${i + 1}`) } } } } }).errors.map((error) => error.message)
    expect(says(8)).toEqual(['This value is never "x". It is one of "k1", "k2", "k3", "k4", "k5", "k6", "k7", "k8".'])
    expect(says(10)).toEqual(['This value is never "x". It is one of "k1", "k2", "k3", "k4", "k5", "k6", "k7", "k8" and 2 more.'])
  })
})

describe('the arguments of each function', () => {
  const field = (type: ExprType) => ({ type })
  const input: ExprType = {
    kind: 'object',
    fields: {
      note: field({ kind: 'text' }), when: field({ kind: 'time' }), day: field({ kind: 'date' }), paid: field({ kind: 'boolean' }), count: field({ kind: 'whole' }), rate: field({ kind: 'decimal' }), price: field({ kind: 'money', currency: 'EUR' }),
      notes: field({ kind: 'list', of: { kind: 'text' } }), ways: field({ kind: 'list', of: { kind: 'text', oneOf: ['card', 'cash'] } }), prices: field({ kind: 'list', of: { kind: 'money', currency: 'EUR' } }), counts: field({ kind: 'list', of: { kind: 'whole' } }),
    },
  }
  const said = (text: string) => checkExpression(text, { input }).errors.map((error) => [error.code, text.slice(error.from, error.to), error.message])

  test.each([
    ['starts_with(5, "x")', 'wrong_type', '5', 'A text is expected here, and this is a whole number.'],
    ['starts_with(${input.note}, 5)', 'wrong_type', '5', 'A text is expected here, and this is a whole number.'],
    ['ends_with(${input.note}, "")', 'wrong_arguments', '""', 'Every text holds the empty text, so this is always true.'],
    ['contains(${input.note}, 5)', 'wrong_type', '5', 'A text can only hold a text, and this is a whole number.'],
    ['contains(${input.count}, 5)', 'wrong_type', '${input.count}', 'contains looks into a text or a list, and this is a whole number.'],
    ['contains(${input.ways}, "bank")', 'never_equal', '"bank"', 'This value is never "bank". It is one of "card", "cash".'],
    ['contains(${input.counts}, "5")', 'wrong_type', '"5"', 'A text and a number cannot be compared.'],
    ['matches(${input.count}, "^5$")', 'wrong_type', '${input.count}', 'A text is expected here, and this is a whole number.'],
    ['matches(${input.note}, 5)', 'bad_pattern', '5', 'The pattern is written in quotes.'],
    ['trim(${input.count})', 'wrong_type', '${input.count}', 'A text is expected here, and this is a whole number.'],
    ['len(${input.count})', 'wrong_type', '${input.count}', 'len counts a text or a list, and this is a whole number.'],
    ['min(${input.count})', 'wrong_arguments', '${input.count}', 'min needs two values or a list, and this is a whole number.'],
    ['max(${input.notes})', 'wrong_type', '${input.notes}', 'This is a list of something else.'],
    ['max(${input.paid}, true)', 'wrong_type', '${input.paid}', 'This is true or false.'],
    ['max(${input.day}, ${input.when})', 'wrong_type', '${input.when}', 'Use days_between(…)'],
    ['number(${input.price})', 'wrong_type', '${input.price}', 'number reads a text, and this is an amount in EUR.'],
    ['decimal(${input.day})', 'wrong_type', '${input.day}', 'decimal reads a text, and this is a date.'],
    ['round(${input.note})', 'wrong_type', '${input.note}', 'Only a number can be rounded, and this is a text. Write decimal(…) around it.'],
    ['round(${input.day})', 'wrong_type', '${input.day}', 'Only a number can be rounded, and this is a date.'],
    ['round(${input.rate}, ${input.rate})', 'wrong_type', '${input.rate}', 'The number of digits is a whole number from 0 to 6.'],
    ['days_between(${input.note}, today())', 'wrong_type', '${input.note}', 'A date or a time is expected here, and this is a text. Write a date without quotes: 2027-03-31.'],
    ['days_between(${input.day}, ${input.count})', 'wrong_type', '${input.count}', 'A date or a time is expected here, and this is a whole number.'],
    ['one_of(${input.note}, ${input.notes})', 'wrong_arguments', '${input.notes}', 'To look into a list, write contains(list, value).'],
    ['one_of(${input.note}, "a", ${input.notes})', 'wrong_type', '${input.notes}', 'A list cannot be compared.'],
  ])('%s', (text, code, at, message) => {
    expect(said(text)).toEqual([[code, at, expect.stringContaining(message)]])
  })

  test('an argument that is wrong by itself is said once, whatever stands beside it', () => {
    const calls = ['contains(?, "a")', 'contains(${input.notes}, ?)', 'starts_with(?, "a")', 'ends_with(${input.note}, ?)', 'matches(?, "a")', 'lower(?)', 'trim(?)', 'len(?)', 'number(?)', 'decimal(?)', 'round(?)', 'round(${input.rate}, ?)', 'min(?)', 'min(1, ?)', 'max(?, 1)', 'days_between(?, today())', 'one_of(?, "a")', 'one_of(${input.note}, ?)', 'one_of(${input.note}, "a", ?)', 'is_missing(?)']
    for (const call of calls) expect([call, said(call.replace('?', '${input.nope}')).map(([code, at]) => [code, at])]).toEqual([call, [['unknown_field', '${input.nope}']]])
  })

  test('the type of a result: what it can be compared with afterwards', () => {
    const type = (text: string) => checkExpression(text, { input }).type
    const euros = { kind: 'money', currency: 'EUR' } as const
    for (const [text, wanted] of [
      ['min(${input.count}, 2)', { kind: 'whole' }], ['min(${input.count}, 2.5)', { kind: 'decimal' }], ['min(2.5, ${input.count})', { kind: 'decimal' }], ['min(${input.counts})', { kind: 'whole' }], ['max(${input.day}, today())', { kind: 'date' }],
      ['min(${input.price}, 5)', euros], ['min(5, ${input.price})', euros], ['max(${input.prices})', euros], ['${input.price} + 1', euros], ['1 + ${input.price}', euros], ['${input.price} * 2', euros], ['2 * ${input.price}', euros], ['${input.price} / 2', euros],
      ['${input.price} / ${input.price}', { kind: 'decimal' }], ['round(${input.price})', euros], ['round(${input.rate})', { kind: 'whole' }], ['round(${input.rate}, 0)', { kind: 'decimal' }], ['-${input.price}', euros], ['1 + 1', { kind: 'whole' }], ['1 + 1.5', { kind: 'decimal' }], ['1.5 + 1', { kind: 'decimal' }], ['4 / 2', { kind: 'decimal' }],
    ] as const) expect([text, type(text)]).toEqual([text, wanted])
  })
})
