import { describe, expect, test } from 'bun:test'
import { checkExpression } from '../index.ts'
import type { ExprTypes } from '../index.ts'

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
    ['${output}', 'only known in the "check" of an action'],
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
