import { describe, expect, test } from 'bun:test'
import { checkAnswer, compareDecimal, FORM_LIMITS, isDay, isDecimal, type FormField } from '../index.ts'

const form: FormField[] = [
  { id: 'reason', label: 'Why was it sent back?', kind: 'choice', required: true, options: [{ value: 'broken', label: 'Broken' }, { value: 'other', label: 'Other' }] },
  { id: 'share', label: 'Share to pay back', kind: 'number', required: true, min: '0', max: '100.5' },
  { id: 'on', label: 'From', kind: 'date', required: false, min: '2027-01-01', max: '2027-12-31' },
  { id: 'note', label: 'Note', kind: 'text', required: false, maxLength: 10 },
  { id: 'photo', label: 'Photo', kind: 'file', required: false, types: ['image/png'] },
]
const good = { reason: 'broken', share: '0.10' }
const codes = (sent: unknown, fields = form) => {
  const checked = checkAnswer(fields, sent)
  return checked.ok ? [] : checked.problems.map(p => `${p.field}: ${p.code}`)
}

describe('an answer', () => {
  test('has every field of the form, null where nothing was said', () => {
    expect(checkAnswer(form, good)).toEqual({ ok: true, answer: { reason: 'broken', share: '0.10', on: null, note: null, photo: null } })
  })

  test('every problem is found at once, with its field', () => {
    expect(codes({ share: 'many', on: '2026-12-31', note: 'x'.repeat(11), extra: 1 })).toEqual([
      'reason: missing', 'share: not_a_number', 'on: too_small', 'note: too_long', 'extra: unknown_field',
    ])
  })

  test('nothing, a text, a number and a list are no answers', () => {
    for (const sent of [null, undefined, 'text', 7, []]) expect(codes(sent)).toEqual([': wrong_kind'])
  })

  test('a choice is one of the options, by its value', () => {
    expect(codes({ ...good, reason: 'Broken' })).toEqual(['reason: not_an_option'])
    expect(codes({ ...good, reason: ['broken'] })).toEqual(['reason: wrong_kind'])
    expect(codes({ ...good, reason: '' })).toEqual(['reason: missing'])
  })

  test('a number is decimal text inside its borders', () => {
    for (const share of ['0', '100.5', '100.50', '99.999999999999999999']) expect(codes({ ...good, share })).toEqual([])
    for (const share of ['1,5', '01', '1e3', ' 1', '.5', '5.', '+1', 'NaN', '١٢', '1'.repeat(61)]) expect(codes({ ...good, share })).toEqual(['share: not_a_number'])
    expect(codes({ ...good, share: '-0.01' })).toEqual(['share: too_small'])
    expect(codes({ ...good, share: '100.500000000000000000001' })).toEqual(['share: too_large'])
    const checked = checkAnswer(form, { ...good, share: 0.1 })
    expect(checked.ok ? '' : checked.problems[0]!.message).toContain('"0.10"')
  })

  test('a date is a day that exists', () => {
    for (const on of ['2027-01-01', '2027-12-31']) expect(codes({ ...good, on })).toEqual([])
    for (const on of ['2027-02-29', '2027-13-01', '01.02.2027', '2027-1-1', '2027-01-01T00:00:00Z']) expect(codes({ ...good, on })).toEqual(['on: not_a_date'])
    expect(isDay('2028-02-29')).toBe(true)
  })

  test('a text counts characters as a person does, in every script', () => {
    for (const note of ['x'.repeat(10), '😀'.repeat(10), 'مرحبا بكم', '退款已批准', 'two\nlines']) expect(codes({ ...good, note })).toEqual([])
    expect(codes({ ...good, note: '😀'.repeat(11) })).toEqual(['note: too_long'])
    expect(codes({ ...good, note: 'a\u0000b' })).toEqual(['note: bad_character'])
  })

  test('only spaces are no answer', () => {
    const required: FormField[] = [{ id: 'note', label: 'Note', kind: 'text', required: true }]
    expect(codes({ note: ' \n ' }, required)).toEqual(['note: missing'])
    expect(codes({ note: 'x'.repeat(FORM_LIMITS.text) }, required)).toEqual([])
    expect(codes({ note: 'x'.repeat(FORM_LIMITS.text + 1) }, required)).toEqual(['note: too_long'])
  })

  test('a file: 50 MB fit, one byte more does not, an empty one is refused', () => {
    const file = (bytes: number, type = 'image/png') => ({ ...good, photo: { file: 'f1', name: 'photo.png', type, bytes } })
    expect(codes(file(50 * 1024 * 1024))).toEqual([])
    expect(codes(file(50 * 1024 * 1024 + 1))).toEqual(['photo: too_large'])
    expect(codes(file(0))).toEqual(['photo: empty_file'])
    expect(codes(file(1, 'text/html'))).toEqual(['photo: file_type'])
    expect(codes({ ...good, photo: 'photo.png' })).toEqual(['photo: wrong_kind'])
  })

  test('fields named __proto__ and constructor are fields like others', () => {
    const odd: FormField[] = [
      { id: '__proto__', label: 'a', kind: 'text', required: true },
      { id: 'constructor', label: 'b', kind: 'text', required: true },
    ]
    expect(codes({}, odd)).toEqual(['__proto__: missing', 'constructor: missing'])
    const checked = checkAnswer(odd, JSON.parse('{"__proto__":"x","constructor":"y"}'))
    expect(checked.ok && Object.entries(checked.answer)).toEqual([['__proto__', 'x'], ['constructor', 'y']])
    expect(codes(JSON.parse(`{"reason":"broken","share":"1","__proto__":"x"}`))).toEqual(['__proto__: unknown_field'])
  })
})

test('decimal text is compared without rounding', () => {
  expect(compareDecimal('0.1', '0.10')).toBe(0)
  expect(compareDecimal('-0', '0')).toBe(0)
  expect(compareDecimal('9007199254740993', '9007199254740992')).toBe(1)
  expect(compareDecimal('-0.5', '-0.25')).toBe(-1)
  expect(isDecimal('1'.repeat(60))).toBe(true)
  expect(() => compareDecimal('x', '1')).toThrow('not a decimal number')
})
