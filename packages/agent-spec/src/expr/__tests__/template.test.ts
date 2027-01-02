import { describe, expect, test } from 'bun:test'
import type { DataSchema } from '../../schema/data.ts'
import { checkData } from '../../schema/data-check.ts'
import { checkTemplate, checkValue, evaluateTemplate, evaluateValue, typeOfData, whyNotInto, writeInto } from '../index.ts'
import type { ExprType, ExprTypes, ExprValues, Json } from '../index.ts'
import { commonType } from '../schema-types.ts'
import { pick, randomFrom } from '../../files/__tests__/random.ts'

const types: ExprTypes = {
  input: typeOfData({
    type: 'object',
    properties: {
      invoice: { type: 'string' },
      amount: { type: 'string', format: 'decimal', currency: 'EUR' },
      count: { type: 'integer' },
      day: { type: 'string', format: 'date' },
      note: { type: 'string' },
      lines: { type: 'array', items: { type: 'object', properties: { sku: { type: 'string' } }, required: ['sku'] } },
      kind: { type: 'string', enum: ['open', 'paid'] },
    },
    required: ['invoice', 'amount', 'count', 'day', 'lines', 'kind'],
  }),
  steps: { read: { type: { kind: 'object', fields: { text: { type: { kind: 'text' } } } }, optional: true } },
}
const run = { id: 'run-1', caseId: 'case-1', startedAt: '2027-03-27T23:30:00Z', timeZone: 'Europe/Berlin' }
const values: ExprValues = { input: { invoice: 'INV-1', amount: '120.50', count: 3, day: '2027-03-31', lines: [{ sku: 'a' }], kind: 'paid' }, steps: {}, run }

function template(text: string, given = values): Json | string {
  const { template, errors } = checkTemplate(text, types)
  if (!template) return `not valid: ${errors.map(({ code }) => code).join(', ')}`
  const result = evaluateTemplate(template, given)
  return result.ok ? result.value : `error: ${result.problem.code}`
}

const fill = (json: Json, into?: DataSchema, given = values) => {
  const check = checkValue(json, types, into)
  return check.value ? evaluateValue(check.value, given) : { errors: check.errors.map(({ code, path }) => `${code} at ${path.join('.')}`) }
}

describe('a text with references', () => {
  test('the values are written into the text', () => {
    expect(template('Refund for ${input.invoice}: ${input.amount} for ${input.count} things on ${input.day}.')).toBe('Refund for INV-1: 120.50 for 3 things on 2027-03-31.')
    expect(template('Nothing to fill in.')).toBe('Nothing to fill in.')
    expect(template('')).toBe('')
    expect(template('${input.invoice}${input.kind}')).toBe('INV-1paid')
    expect(template('$ {input.invoice} $5 {} }')).toBe('$ {input.invoice} $5 {} }')
  })

  test('a text that is only a reference is that value, with its type', () => {
    expect(template('${input.count}')).toBe(3)
    expect(template('${input.lines}')).toEqual([{ sku: 'a' }])
    expect(checkTemplate('${input.amount}', types).type).toEqual({ kind: 'money', currency: 'EUR' })
    // with a space it is a text
    expect(template('${input.count} ')).toBe('3 ')
    expect(checkTemplate(' ${input.count}', types).type).toEqual({ kind: 'text' })
    expect(checkTemplate('${input.count}${input.kind}', types).type).toEqual({ kind: 'text' })
  })

  test('a value with "${" in it is only written, never read again', () => {
    const given = { ...values, input: { ...(values.input as object), invoice: '${run.id} $& $1 ${steps.x.output}' } as Json }
    expect(template('<${input.invoice}>', given)).toBe('<${run.id} $& $1 ${steps.x.output}>')
    expect(template('${input.invoice}', given)).toBe('${run.id} $& $1 ${steps.x.output}')
  })

  test('nothing is calculated in a text', () => {
    expect(template('${input.count + 1}')).toStartWith('not valid')
    expect(template('${round(input.amount, 2)}')).toStartWith('not valid')
    expect(template('${input.count')).toBe('not valid: unfinished')
    expect(template('${}')).toStartWith('not valid')
  })

  test('the place of a mistake is the one in the whole text', () => {
    const text = 'Refund ${input.invoice} of ${input.amuont} now'
    const { errors, template: checked } = checkTemplate(text, types)
    expect(checked).toBeNull()
    expect(errors).toHaveLength(1)
    expect(text.slice(errors[0]!.from, errors[0]!.to)).toContain('input.amuont')
    expect(errors[0]!.message).toContain('"amount"')
    expect(checkTemplate(text, types).references.map(({ from, to }) => text.slice(from, to))).toEqual(['${input.invoice}', '${input.amuont}'])
  })

  test('a list or an object cannot be written into a text', () => {
    expect(template('Lines: ${input.lines}')).toBe('not valid: wrong_type')
    expect(checkTemplate('Lines: ${input.lines}', types).errors[0]!.message).toStartWith('A list')
  })

  test('a value that is missing is an error in a text, never an empty place', () => {
    expect(checkTemplate('Note: ${input.note}', types).warnings.map(({ code, from }) => [code, from])).toEqual([['may_be_missing', 6]])
    expect(template('Note: ${input.note}')).toBe('error: missing')
    expect(template('Said: ${steps.read.output.text}')).toBe('error: missing')
    expect(template('Said: ${steps.read.output.text}', { ...values, steps: { read: { output: { text: 'yes' } } } })).toBe('Said: yes')
    const { template: checked } = checkTemplate('Said: ${steps.read.output.text}', types)
    const result = evaluateTemplate(checked!, values)
    if (result.ok) throw new Error('It has to be an error.')
    // the error names the step and its place
    expect(result.problem.message).toContain('read')
    expect([result.problem.from, result.problem.to]).toEqual([6, 31])
  })

  test('Arabic, Chinese and emoji stay as they are', () => {
    expect(template('退款 ${input.invoice} استرداد 🧾')).toBe('退款 INV-1 استرداد 🧾')
  })
})

describe('a value with references', () => {
  const into: DataSchema = {
    type: 'object',
    properties: { invoice: { type: 'string', maxLength: 10 }, amount: { type: 'string', format: 'decimal', currency: 'EUR' }, count: { type: 'integer' }, note: { type: 'string' }, kind: { type: 'string', enum: ['open', 'paid', 'other'] }, tags: { type: 'array', items: { type: 'string' } } },
    required: ['invoice'],
  }

  test('it is filled in at every depth, and names stay names', () => {
    expect(fill({ a: { b: ['${input.count}', 'x ${input.kind}', { c: '${input.lines}' }] }, '${input.kind}': true, n: null })).toEqual({
      ok: true,
      value: { a: { b: [3, 'x paid', { c: [{ sku: 'a' }] }] }, '${input.kind}': true, n: null },
    })
  })

  test('a field that is only a reference to something missing is left out', () => {
    expect(fill({ invoice: '${input.invoice}', note: '${input.note}' }, into)).toEqual({ ok: true, value: { invoice: 'INV-1' } })
    // where it is needed, the check says so before
    const check = checkValue({ invoice: '${input.note}' }, types, into)
    expect(check.errors).toEqual([])
    expect(check.warnings.map(({ code, path }) => [code, path])).toEqual([['may_be_missing', ['invoice']]])
    expect(check.warnings[0]!.message).toContain('"invoice" is needed here')
  })

  test('a field that is needed and may be null is null when there is no value, at every depth, and the check has nothing to say', () => {
    const inner: DataSchema = { type: 'object', properties: { note: { type: 'string', nullable: true }, other: { type: 'string', nullable: true }, needed: { type: 'string' } }, required: ['note', 'needed'] }
    const open: DataSchema = { type: 'object', properties: { note: { type: 'string', nullable: true }, inside: inner, all: { type: 'array', items: inner } }, required: ['note', 'inside', 'all'] }
    const one = { note: '${input.note}', other: '${input.note}', needed: 'a' }
    const json: Json = { note: '${input.note}', inside: one, all: [one] }
    expect(checkValue(json, types, open)).toMatchObject({ errors: [], warnings: [] })
    for (const missing of [values, { ...values, input: { ...(values.input as object), note: null } }]) {
      const result = fill(json, open, missing) as { ok: true; value: Json }
      const filled = writeInto(result.value, open)
      expect(filled).toEqual({ note: null, inside: { note: null, needed: 'a' }, all: [{ note: null, needed: 'a' }] })
      expect(checkData(open, filled)).toEqual([])
    }
    // a field that nobody wrote is still a mistake, and one that may not be null is not made up
    expect(fill({ inside: one, all: [] }, open)).toEqual({ errors: ['missing at '] })
    expect(writeInto({ note: 'x' }, inner)).toEqual({ note: 'x' })
  })

  test('in a longer text and in a list a missing value stops', () => {
    const inText = fill({ note: 'Note: ${input.note}' })
    const inList = fill({ tags: ['a', '${input.note}'] })
    expect(inText).toMatchObject({ ok: false, problem: { code: 'missing', path: ['note'] } })
    expect(inList).toMatchObject({ ok: false, problem: { code: 'missing', path: ['tags', 1] } })
    expect(checkValue({ tags: ['a', '${input.note}'] }, types).warnings.map(({ path }) => path)).toEqual([['tags', 1]])
  })

  test('every field is compared with the shape of the one who gets it', () => {
    expect(fill({ invoice: '${input.invoice}', amount: '${input.amount}', count: '${input.count}', kind: '${input.kind}', tags: ['${input.day}'] }, into)).toMatchObject({ ok: true })
    expect(fill({ invoice: 'INV-2', amount: '10.00', count: 4, kind: 'open', tags: [] }, into)).toMatchObject({ ok: true })
    expect(fill({}, into)).toEqual({ errors: ['missing at '] })
    expect(fill({ invoice: 'a', wrong: 1 }, into)).toEqual({ errors: ['unknown_field at wrong'] })
    expect(fill({ invoice: 5 }, into)).toEqual({ errors: ['wrong_type at invoice'] })
    expect(fill({ invoice: 'longer than ten' }, into)).toEqual({ errors: ['wrong_value at invoice'] })
    expect(fill({ invoice: 'a', amount: 10 }, into)).toEqual({ errors: ['wrong_type at amount'] })
    expect(fill({ invoice: 'a', amount: '${input.invoice}' }, into)).toEqual({ errors: ['wrong_type at amount'] })
    expect(fill({ invoice: 'a', count: '${input.amount}' }, into)).toEqual({ errors: ['wrong_type at count'] })
    expect(fill({ invoice: 'a', tags: 'x' }, into)).toEqual({ errors: ['wrong_type at tags'] })
    expect(fill({ invoice: 'a', tags: '${input.lines}' }, into)).toEqual({ errors: ['wrong_type at tags'] })
    expect(fill({ invoice: { a: 1 } }, into)).toEqual({ errors: ['wrong_type at invoice'] })
    expect(fill({ invoice: ['a'] }, into)).toEqual({ errors: ['wrong_type at invoice'] })
    expect(fill(['a'], into)).toEqual({ errors: ['wrong_type at '] })
  })

  test('names of the language of the program are ordinary names here', () => {
    const evil = JSON.parse('{ "invoice": "a", "constructor": "b", "__proto__": "c" }') as Json
    expect(fill(evil, into)).toEqual({ errors: ['unknown_field at constructor', 'unknown_field at __proto__'] })
    const kept = fill(JSON.parse('{ "__proto__": { "x": "${input.kind}" } }') as Json) as { value: object }
    expect(Object.keys(kept.value)).toEqual(['__proto__'])
    expect(JSON.stringify(kept.value)).toBe('{"__proto__":{"x":"paid"}}')
    expect(({} as { x?: string }).x).toBeUndefined()
  })

  test('the type of the whole value says which fields can be left out', () => {
    expect(checkValue({ note: '${input.note}', count: '${input.count}', kind: 'open', nothing: null }, types).type).toEqual({
      kind: 'object',
      fields: { note: { type: { kind: 'text' }, optional: true }, count: { type: { kind: 'whole' } }, kind: { type: { kind: 'text', oneOf: ['open'] } }, nothing: { type: { kind: 'unknown' }, optional: true } },
    })
  })
})

describe('whether a type fits a shape', () => {
  const eur: DataSchema = { type: 'string', format: 'decimal', currency: 'EUR' }
  const either: DataSchema = { type: 'string', format: 'decimal', currency_field: 'currency' }

  test('amounts', () => {
    expect(whyNotInto({ kind: 'money', currency: 'EUR' }, eur)).toBeNull()
    expect(whyNotInto({ kind: 'money', currency: 'USD' }, eur)).toContain('Nothing is converted')
    expect(whyNotInto({ kind: 'money', currency: null }, eur)).toBeNull()
    expect(whyNotInto({ kind: 'money', currency: 'USD' }, either)).toBeNull()
    expect(whyNotInto({ kind: 'decimal' }, eur)).toBeNull()
    expect(whyNotInto({ kind: 'whole' }, eur)).toBeNull()
    expect(whyNotInto({ kind: 'text' }, eur)).toContain('format: decimal')
    expect(whyNotInto({ kind: 'money', currency: 'EUR' }, { type: 'integer' })).toContain('whole number')
  })

  test('texts, days, lists and objects', () => {
    const open: DataSchema = { type: 'string', enum: ['open', 'paid'] }
    expect(whyNotInto({ kind: 'text', oneOf: ['open'] }, open)).toBeNull()
    expect(whyNotInto({ kind: 'text', oneOf: ['open', 'lost'] }, open)).toContain('"lost" is not one of the possible values')
    // a free text can be one of them: only the run knows
    expect(whyNotInto({ kind: 'text' }, open)).toBeNull()
    expect(whyNotInto({ kind: 'date' }, { type: 'string' })).toBeNull()
    expect(whyNotInto({ kind: 'text' }, { type: 'string', format: 'date' })).toContain('a date')
    expect(whyNotInto({ kind: 'boolean' }, { type: 'string' })).toContain('true or false')
    expect(whyNotInto({ kind: 'unknown' }, { type: 'string' })).toContain('no schema says what it is')
    const list: DataSchema = { type: 'array', items: { type: 'integer' } }
    expect(whyNotInto({ kind: 'list', of: { kind: 'whole' } }, list)).toBeNull()
    expect(whyNotInto({ kind: 'list', of: { kind: 'text' } }, list)).toContain('Its items do not fit')
    const object: DataSchema = { type: 'object', properties: { a: { type: 'integer' }, b: { type: 'string' } }, required: ['a'] }
    expect(whyNotInto({ kind: 'object', fields: { a: { type: { kind: 'whole' } } } }, object)).toBeNull()
    expect(whyNotInto({ kind: 'object', fields: { b: { type: { kind: 'text' } } } }, object)).toContain('"a" is needed')
    expect(whyNotInto({ kind: 'object', fields: { a: { type: { kind: 'text' } } } }, object)).toContain('"a" does not fit')
    expect(whyNotInto({ kind: 'object', fields: { a: { type: { kind: 'whole' } }, c: { type: { kind: 'text' } } } }, object)).toContain('"c" that is not known')
  })

  test('a whole number becomes the text of an amount, at every depth', () => {
    const schema: DataSchema = { type: 'object', properties: { lines: { type: 'array', items: { type: 'object', properties: { price: eur, count: { type: 'integer' } } } } } }
    expect(writeInto({ lines: [{ price: 5, count: 5 }, { price: '5.10' }], other: 5 }, schema)).toEqual({ lines: [{ price: '5', count: 5 }, { price: '5.10' }], other: 5 })
  })
})

describe('the type of a written list', () => {
  const list = (json: Json) => {
    const { type, errors } = checkValue(json, types)
    expect(errors).toEqual([])
    return type.kind === 'list' ? type.of : type
  }

  test('is what holds for each of its items, and not what holds for the first', () => {
    expect(list(['DE', 'AT', 'DE'])).toEqual({ kind: 'text', oneOf: ['DE', 'AT'] })
    expect(list(['open', '${input.kind}'])).toEqual({ kind: 'text', oneOf: ['open', 'paid'] })
    expect(list(['DE', '${input.note}'])).toEqual({ kind: 'text' })
    expect(list([1, 2])).toEqual({ kind: 'whole' })
    expect(list(['${input.amount}', 5])).toEqual({ kind: 'money', currency: 'EUR' })
    expect(list(['${input.day}', '${input.invoice}'])).toEqual({ kind: 'text' })
    expect(list(['a', 1])).toEqual({ kind: 'unknown' })
    expect(list([true, false])).toEqual({ kind: 'boolean' })
    expect(list([])).toEqual({ kind: 'unknown' })
    expect(list([['a'], ['b', 'c']])).toEqual({ kind: 'list', of: { kind: 'text', oneOf: ['a', 'b', 'c'] }, least: 1 })
  })

  test('objects: a field that one of them does not have may be missing', () => {
    expect(list([{ sku: 'a', count: 1 }, { sku: '${input.invoice}', note: '${input.note}' }, { sku: 'b', count: '${input.count}' }])).toEqual({
      kind: 'object',
      fields: { sku: { type: { kind: 'text' } }, count: { type: { kind: 'whole' }, optional: true }, note: { type: { kind: 'text' }, optional: true } },
    })
  })

  test('the longest text and the longest list count', () => {
    expect(commonType([{ kind: 'text', most: 5 }, { kind: 'text', most: 9 }])).toEqual({ kind: 'text', most: 9 })
    expect(commonType([{ kind: 'text', most: 5 }, { kind: 'text' }])).toEqual({ kind: 'text' })
    // a file only when each of them is one
    expect(commonType([{ kind: 'text', isFile: true }, { kind: 'text', isFile: true }])).toEqual({ kind: 'text', isFile: true })
    expect(commonType([{ kind: 'text', isFile: true }, { kind: 'text' }])).toEqual({ kind: 'text' })
    expect(commonType([{ kind: 'list', of: { kind: 'whole' }, most: 5 }, { kind: 'list', of: { kind: 'whole' }, most: 2 }])).toEqual({ kind: 'list', of: { kind: 'whole' }, most: 5 })
    expect(commonType([{ kind: 'list', of: { kind: 'whole' }, most: 5 }, { kind: 'list', of: { kind: 'whole' } }])).toEqual({ kind: 'list', of: { kind: 'whole' } })
  })

  test('a list fits where each of its items fits: every pair of kinds against every shape', () => {
    const kinds: ExprType[] = [
      { kind: 'text' }, { kind: 'text', oneOf: ['open'] }, { kind: 'text', oneOf: ['paid', 'lost'] }, { kind: 'whole' }, { kind: 'decimal' }, { kind: 'boolean' }, { kind: 'date' }, { kind: 'time' }, { kind: 'money', currency: 'EUR' }, { kind: 'money', currency: 'USD' },
      { kind: 'list', of: { kind: 'whole' } }, { kind: 'list', of: { kind: 'text' } }, { kind: 'object', fields: { a: { type: { kind: 'whole' } } } }, { kind: 'object', fields: { a: { type: { kind: 'decimal' } }, b: { type: { kind: 'text' } } } },
    ]
    const shapes: DataSchema[] = [
      { type: 'string' }, { type: 'string', enum: ['open', 'paid'] }, { type: 'integer' }, { type: 'boolean' }, { type: 'string', format: 'date' }, { type: 'string', format: 'date-time' }, { type: 'string', format: 'decimal' }, { type: 'string', format: 'decimal', currency: 'EUR' },
      { type: 'array', items: { type: 'integer' } }, { type: 'array', items: { type: 'string' } }, { type: 'object', properties: { a: { type: 'string', format: 'decimal' }, b: { type: 'string' } } },
    ]
    const differ: string[] = []
    for (const a of kinds) for (const b of kinds) for (const shape of shapes) {
      const each = [a, b].every((type) => whyNotInto(type, shape) === null)
      if ((whyNotInto(commonType([a, b]), shape) === null) !== each) differ.push(`${JSON.stringify([a, b])} into ${JSON.stringify(shape)}: each ${each}`)
    }
    // Nothing that fits is refused. What the check cannot say, the run does: "lost" beside a text that is not known yet, and a whole number beside an exact one in a field for a text.
    // Two currencies are no type at all
    expect(differ.filter((one) => !/"whole"|"lost"|"USD"/.test(one))).toEqual([])
    expect(differ.filter((one) => /each true/.test(one) && !/"USD"/.test(one))).toEqual([])
  })
})

// `canBe` against a plain search with a pattern, for texts out of very few letters, where parts overlap
test('a text with references fits a choice exactly when one of its values can come out', () => {
  const letters = ['a', 'b', 'ab', 'ba', 'aa']
  const random = randomFrom(20261226)
  const [fits, no] = [new Set<string>(), new Set<string>()]
  for (let round = 0; round < 3_000; round++) {
    const parts = Array.from({ length: 2 + random(4) }, () => (random(2) === 0 ? '${input.note}' : pick(random, letters)))
    const text = parts.join('')
    const choices = Array.from({ length: 1 + random(3) }, () => Array.from({ length: 1 + random(4) }, () => pick(random, letters)).join(''))
    if (!text.includes('${') || text === '${input.note}') continue
    const { errors } = checkValue({ to: text }, { input: typeOfData({ type: 'object', properties: { note: { type: 'string' } }, required: ['note'] }) }, { type: 'object', properties: { to: { type: 'string', enum: choices } } })
    const pattern = new RegExp(`^${text.replaceAll('${input.note}', '.*')}$`)
    const isPossible = choices.some((choice) => pattern.test(choice))
    expect({ text, choices, isPossible: errors.length === 0 }).toEqual({ text, choices, isPossible })
    ;(isPossible ? fits : no).add(text)
  }
  expect([fits.size > 100, no.size > 100]).toEqual([true, true])
})

test('a text that can never be one of the values says what stands in it', () => {
  const words = (to: string) => checkValue({ to }, types, { type: 'object', properties: { to: { type: 'string', enum: ['open', 'paid'] } } }).errors.map(({ code, message, from, to: end, path }) => [code, message, from, end, path])
  expect(words('is ${input.invoice}, ${input.note}!')).toEqual([['wrong_type', 'This text always holds "is " and ", " and "!" beside its values, so it is never one of the possible values: "open", "paid". Write the reference alone, or a text that is one of them.', 0, 35, ['to']]])
  // each value of a choice is written out
  expect(checkTemplate('${input.kind}-${input.kind}', types).type).toEqual({ kind: 'text', oneOf: ['open-open', 'open-paid', 'paid-open', 'paid-paid'] })
  expect(checkTemplate('${input.kind}'.repeat(8), types).type).toEqual({ kind: 'text' })
  expect(checkTemplate('${input.kind}: ${input.invoice}', types).type).toEqual({ kind: 'text' })
})

test('the place of a missing value is the one in the whole text, behind other references too', () => {
  const { template } = checkTemplate('No. ${input.invoice}: ${input.kind} ${input.note}', types)
  expect(evaluateTemplate(template!, values)).toMatchObject({ ok: false, problem: { code: 'missing', from: 36, to: 49 } })
})

test('a list, a group and an amount that are handed on: only what belongs to the shape is changed', () => {
  const amount: DataSchema = { type: 'string', format: 'decimal' }
  // each of these is refused by the check of the data, and nothing is made of it before
  expect(writeInto(5, { type: 'string' })).toBe(5)
  expect(writeInto(5, { type: 'integer' })).toBe(5)
  expect(writeInto([5], amount)).toEqual([5])
  // a right account number goes on without its spaces; a wrong one and a sign stay for whoever looks at them next
  const account: DataSchema = { type: 'string', format: 'iban' }
  expect(writeInto({ a: ['DE89 3704 0044 0532 0130 00', 'DE89 3704 0044 0532 0138 00', '[iban 1 kfzqt]'] }, { type: 'object', properties: { a: { type: 'array', items: account } } })).toEqual({ a: ['DE89370400440532013000', 'DE89 3704 0044 0532 0138 00', '[iban 1 kfzqt]'] })
  expect(writeInto('DE89 3704 0044 0532 0130 00', { type: 'string' })).toBe('DE89 3704 0044 0532 0130 00')
  expect(writeInto([{ a: 5 }], { type: 'object', properties: { 0: amount } })).toEqual([{ a: 5 }])
  expect(writeInto({ a: 5 }, { type: 'array', items: amount })).toEqual({ a: 5 })
  expect(writeInto(null, { type: 'object', properties: { a: amount }, required: ['a'] })).toBeNull()
})
