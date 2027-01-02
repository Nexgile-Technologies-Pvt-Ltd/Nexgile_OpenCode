import { describe, expect, test } from 'bun:test'
import { checkData, ObjectDataSchema, type ObjectData } from '@nexgile/agent-spec/schema'
import { randomFrom } from '../../testing/random.ts'
import { takesKind } from '../form.ts'
import { checkAnswer, FORM_LIMITS, formProblem } from '../index.ts'

const form: ObjectData = {
  type: 'object',
  properties: {
    reason: { type: 'string', title: 'Why was it sent back?', enum: ['broken', 'other'] },
    share: { type: 'string', format: 'decimal', minimum: '0', maximum: '100.5' },
    on: { type: 'string', format: 'date' },
    note: { type: 'string', maxLength: 10 },
    photo: { type: 'string', format: 'file' },
    pieces: { type: 'integer', minimum: 1, maximum: 9 },
    again: { type: 'boolean' },
    parts: { type: 'array', items: { type: 'string', enum: ['lid', 'box', 'cable'] }, maxItems: 2 },
  },
  required: ['reason', 'share'],
}
const good = { reason: 'broken', share: '0.10' }
const codes = (sent: unknown, of: ObjectData = form, files: Array<{ id: string; field: string }> = []) => {
  const checked = checkAnswer(of, sent, files)
  return checked.ok ? [] : checked.problems.map(p => `${p.field}: ${p.code}`)
}

test('the form of these tests is one that a package can hold', () => {
  expect(ObjectDataSchema.safeParse(form).success).toBe(true)
  expect(formProblem(form)).toBeNull()
})

describe('an answer', () => {
  test('holds what was said, and nothing for what was left out', () => {
    expect(checkAnswer(form, { ...good, on: '', note: '  ', pieces: null, parts: [] })).toEqual({ ok: true, answer: good })
    const all = { ...good, on: '2027-02-28', note: 'two\nlines', pieces: 9, again: false, parts: ['lid', 'box'] }
    expect(checkAnswer(form, all)).toEqual({ ok: true, answer: all })
  })

  test('every problem is found at once, with its field', () => {
    expect(codes({ share: 'many', on: '31.12.2026', note: 'x'.repeat(11), extra: 1 })).toEqual(['reason: missing', 'share: not_possible', 'on: not_possible', 'note: too_long', 'extra: unknown_field'])
  })

  test('nothing, a text, a number and a list are no answers', () => {
    for (const sent of [null, undefined, 'text', 7, []]) expect(codes(sent)).toEqual([': wrong_kind'])
  })

  test('a choice is one of the options', () => {
    expect(codes({ ...good, reason: 'Broken' })).toEqual(['reason: not_an_option'])
    expect(codes({ ...good, reason: ['broken'] })).toEqual(['reason: wrong_kind'])
    expect(codes({ ...good, reason: '' })).toEqual(['reason: missing'])
    expect(codes({ ...good, parts: ['lid', 'lid'] })).toEqual(['parts: not_an_option'])
    expect(codes({ ...good, parts: ['lid', 'screw'] })).toEqual(['parts: not_an_option'])
    expect(codes({ ...good, parts: ['lid', 'box', 'cable'] })).toEqual(['parts: too_long'])
    expect(codes({ ...good, parts: 'lid' })).toEqual(['parts: wrong_kind'])
    const some: ObjectData = { type: 'object', properties: { parts: { type: 'array', items: { type: 'string', enum: ['lid', 'box', 'cable'] }, minItems: 2 }, stars: { type: 'integer', enum: [1, 3] } } }
    for (const [sent, wrong] of [[{ parts: ['lid'] }, ['parts: too_short']], [{ parts: ['lid', 'box'], stars: 3 }, []], [{ stars: 2 }, ['stars: not_an_option']]] as const) expect([sent, codes(sent, some)]).toEqual([sent, [...wrong]])
  })

  test('a number is decimal text inside its borders, compared without rounding', () => {
    for (const share of ['0', '100.5', '100.500000', '99.999999']) expect(codes({ ...good, share })).toEqual([])
    for (const share of ['1,5', '01', '1e3', ' 1', '.5', '5.', '+1', 'NaN', '١٢']) expect(codes({ ...good, share })).toEqual(['share: not_possible'])
    expect(codes({ ...good, share: '-0.01' })).toEqual(['share: too_small'])
    expect(codes({ ...good, share: '100.500001' })).toEqual(['share: too_large'])
    const checked = checkAnswer(form, { ...good, share: 0.1 })
    expect(checked.ok ? '' : checked.problems[0]!.message).toContain('"0.10"')
  })

  test('a whole number and yes or no', () => {
    for (const pieces of [0, 10, 1.5, '3', Number.NaN]) expect(codes({ ...good, pieces })).toHaveLength(1)
    for (const pieces of [1, 9]) expect(codes({ ...good, pieces })).toEqual([])
    for (const again of ['yes', 0, 1]) expect(codes({ ...good, again })).toEqual(['again: wrong_kind'])
  })

  test('a day exists', () => {
    for (const on of ['2027-02-29', '2027-13-01', '01.02.2027', '2027-1-1', '2027-01-01T00:00:00Z']) expect(codes({ ...good, on })).toEqual(['on: not_possible'])
    expect(codes({ ...good, on: '2028-02-29' })).toEqual([])
  })

  test('a moment, a time of day, an address', () => {
    const more: ObjectData = { type: 'object', properties: { at: { type: 'string', format: 'date-time' }, time: { type: 'string', format: 'time' }, mail: { type: 'string', format: 'email' }, page: { type: 'string', format: 'uri' } } }
    expect(codes({ at: '2027-01-31T14:30:00Z', time: '14:30', mail: 'mia@example.com', page: 'https://example.com/a' }, more)).toEqual([])
    expect(codes({ at: '2027-01-31 14:30', time: '25:00', mail: 'mia@example', page: 'example' }, more)).toEqual(['at: not_possible', 'time: not_possible', 'mail: not_possible', 'page: not_possible'])
    for (const mail of ['mia@example.com.', 'mia@example..com', 'mia@.example.com', 'mia @example.com', `${'m'.repeat(65)}@example.com`]) expect([mail, codes({ mail }, more)]).toEqual([mail, ['mail: not_possible']])
  })

  test('an account number: as it stands on the paper, and with a wrong digit it has a word of its own', () => {
    const more: ObjectData = { type: 'object', properties: { account: { type: 'string', format: 'iban' }, vat: { type: 'string', format: 'vat-id' }, bank: { type: 'string', format: 'bic' } } }
    expect(codes({ account: ' IBAN DE89 3704 0044 0532 0130 00', vat: 'DE 123 456 788', bank: 'bank de ff' }, more)).toEqual([])
    expect(checkAnswer(more, { account: 'de89 3704 0044 0532 0130 00', vat: 'DE123456788' })).toMatchObject({ answer: { account: 'DE89370400440532013000', vat: 'DE123456788' } })
    expect(codes({ account: 'DE89 3704 0044 0532 0138 00', vat: 'DE123456789', bank: 'my bank' }, more)).toEqual(['account: wrong_digit', 'vat: wrong_digit', 'bank: not_possible'])
    expect(codes({ account: 'the same as last time' }, more)).toEqual(['account: not_possible'])
  })

  test('SQL and an OpenAPI document say what is wrong with them', () => {
    const more: ObjectData = { type: 'object', properties: { query: { type: 'string', format: 'sql', database: 'mysql', maxLength: 30 }, contract: { type: 'string', format: 'openapi' } } }
    expect(codes({ query: 'select 1 limit 5', contract: '{"openapi":"3.0.3","info":{"title":"T","version":"1"},"paths":{}}' }, more)).toEqual([])
    expect(codes({ query: 'select top 5 id from t', contract: 'What is that?' }, more)).toEqual(['query: not_possible', 'contract: not_possible'])
    expect(codes({ query: `select ${'1, '.repeat(20)} 2` }, more)).toEqual(['query: too_long'])
  })

  test('a text counts characters as a person does, in every script', () => {
    for (const note of ['x'.repeat(10), '😀'.repeat(10), 'مرحبا بكم', '退款已批准']) expect(codes({ ...good, note })).toEqual([])
    expect(codes({ ...good, note: '😀'.repeat(11) })).toEqual(['note: too_long'])
    expect(codes({ ...good, note: 'a\u0000b' })).toEqual(['note: bad_character'])
    expect(codes({ ...good, note: 'a\ud83d' })).toEqual(['note: bad_character'])
  })

  test('only spaces are no answer, and no text is longer than the most', () => {
    const one: ObjectData = { type: 'object', properties: { note: { type: 'string', minLength: 2 } }, required: ['note'] }
    expect(codes({ note: ' \n ' }, one)).toEqual(['note: missing'])
    expect(codes({ reason: ' ', share: ' ' })).toEqual(['reason: not_an_option', 'share: not_possible'])
    for (const { message } of (checkAnswer(one, { note: 7 }) as { problems: { message: string }[] }).problems) expect(message).toBe('This has to be text.')
    expect(codes({ note: 'x' }, one)).toEqual(['note: too_short'])
    expect(codes({ note: 'x'.repeat(FORM_LIMITS.text) }, one)).toEqual([])
    expect(codes({ note: 'x'.repeat(FORM_LIMITS.text + 1) }, one)).toEqual(['note: too_long'])
  })

  test('a file is one that was given for this field', () => {
    const files = [{ id: 'file-1', field: 'photo' }, { id: 'file-2', field: 'other' }]
    expect(codes({ ...good, photo: 'file-1' }, form, files)).toEqual([])
    expect(codes({ ...good, photo: 'file-2' }, form, files)).toEqual(['photo: file_unknown'])
    expect(codes({ ...good, photo: '../../etc/passwd' }, form, files)).toEqual(['photo: file_unknown'])
  })

  test('a day has to be one of the possible days, with the first and the last', () => {
    const days: ObjectData = { type: 'object', properties: { from: { type: 'string', format: 'date' }, other: { type: 'string', format: 'date' } } }
    const said = (from: string) => {
      const checked = checkAnswer(days, { from, other: '1999-01-01' }, [], { from: { min: '2027-01-10', max: '2027-02-09' } })
      return checked.ok ? [] : checked.problems.map(({ field, code }) => `${field}: ${code}`)
    }
    for (const day of ['2027-01-10', '2027-01-31', '2027-02-09']) expect([day, said(day)]).toEqual([day, []])
    for (const day of ['2027-01-09', '2026-12-31']) expect([day, said(day)]).toEqual([day, ['from: too_small']])
    for (const day of ['2027-02-10', '2028-01-15']) expect([day, said(day)]).toEqual([day, ['from: too_large']])
    expect(said('2027-02-30')).toEqual(['from: not_possible'])
  })

  test('a kind of file is taken by its name, or by its group', () => {
    const takes = (types: string[] | undefined, type: string) => takesKind({ types }, type)
    expect([takes(undefined, ''), takes(['image/*'], 'IMAGE/JPEG'), takes(['image/*', 'application/pdf'], 'application/pdf; version=2')]).toEqual([true, true, true])
    for (const type of ['', 'imagery/png', 'text/image/png', 'application/pdfx', 'application/*']) expect([type, takes(['image/*', 'application/pdf'], type)]).toEqual([type, false])
  })

  test('fields named __proto__ and constructor are fields like others', () => {
    const odd = JSON.parse('{"type":"object","properties":{"__proto__":{"type":"string"},"constructor":{"type":"string"}},"required":["__proto__","constructor"]}') as ObjectData
    expect(codes({}, odd)).toEqual(['__proto__: missing', 'constructor: missing'])
    const checked = checkAnswer(odd, JSON.parse('{"__proto__":"x","constructor":"y"}'))
    expect(checked.ok && Object.entries(checked.answer)).toEqual([['__proto__', 'x'], ['constructor', 'y']])
    expect(codes(JSON.parse(`{"reason":"broken","share":"1","__proto__":"x"}`))).toEqual(['__proto__: unknown_field'])
  })
})

test('what the form takes, the steps behind it take too: made-up fields with every kind of value', () => {
  const random = randomFrom(1)
  const some = <T>(value: T): T | undefined => (random.below(2) === 0 ? value : undefined)
  const [day, moment] = ['2027-01-31', '2027-01-31T14:30:00Z']
  const values: unknown[] = [
    '', ' ', 'a', 'x', 'y', '😀', '😀😀', '😀😀😀', 'a\u0000', 'a\ud83d', 'a\nb', '0', '0.10', '-1', '1e3', '1.1234567', '999999999999999999', '1000000000000000000', day, '2027-02-29', moment, moment.slice(0, -1), '14:30', '24:00',
    'mia@example.com', 'mia@example.com.', 'mia@example..com', '@example.com', `mia@${'x'.repeat(250)}.com`, 'https://example.com/a', 'example.com', `https://example.com/${'x'.repeat(2_000)}`,
    0, 1, 5, -1, 1.5, Number.NaN, 2 ** 53, null, true, false, [], ['x'], ['x', 'y'], ['x', 'x'], ['z'], [null], {}, { a: 1 },
  ]
  const kinds: Array<() => object> = [
    () => ({ type: 'string', minLength: some(random.below(3)), maxLength: some(2 + random.below(3)) }),
    () => ({ type: 'string', enum: ['x', 'y'] }),
    () => ({ type: 'string', format: 'decimal', minimum: some('0.1'), maximum: some('100') }),
    () => ({ type: 'string', format: random.pick(['date', 'date-time', 'time', 'email', 'uri']) }),
    () => ({ type: 'integer', minimum: some(1), maximum: some(4) }),
    () => ({ type: 'integer', enum: [0, 5] }),
    () => ({ type: 'boolean' }),
    () => ({ type: 'array', items: { type: 'string', enum: ['x', 'y'] }, minItems: some(random.below(3)), maxItems: some(2) }),
  ]
  let taken = 0
  for (let round = 0; round < 500; round++) {
    const made = ObjectDataSchema.parse(JSON.parse(JSON.stringify({ type: 'object', properties: { it: random.pick(kinds)() }, required: some(['it']) })))
    for (const it of values) {
      const checked = checkAnswer(made, { it })
      if (!checked.ok) continue
      taken++
      expect([made.properties.it, it, checkData(made, checked.answer)]).toEqual([made.properties.it, it, []])
    }
  }
  expect(taken).toBeGreaterThan(2_000)
})

describe('a form that nobody could fill in', () => {
  test('is refused before anybody is asked', () => {
    const text = { type: 'string' as const }
    for (const none of [null, undefined, 'text', [], {}, { type: 'array', properties: { a: text } }, { type: 'object' }, { type: 'object', properties: null }, { type: 'object', properties: 'a' }]) expect([none, formProblem(none)]).toEqual([none, 'The form of a question is an object with fields.'])
    expect(formProblem({ type: 'object', properties: {} })).toContain('no field')
    expect(formProblem({ type: 'object', properties: { a: { type: 'object', properties: { b: text } } } })).toContain('flat')
    expect(formProblem({ type: 'object', properties: { a: { type: 'array', items: text } } })).toContain('list of choices')
    const fields = (length: number) => formProblem({ type: 'object', properties: Object.fromEntries(Array.from({ length }, (_, i) => [`f${i}`, text])) })
    expect([fields(30), fields(31)]).toEqual([null, 'The form of a question has at most 30 fields.'])
  })
})
