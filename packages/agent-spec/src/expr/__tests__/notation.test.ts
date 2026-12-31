/** References as other tools write them: what is found, how it is said, and what is only a text. */
import { describe, expect, test } from 'bun:test'
import { checkTemplate, checkValue, evaluateValue, typeOfData } from '../index.ts'
import type { ExprTypes } from '../index.ts'

const types: ExprTypes = {
  input: typeOfData({ type: 'object', properties: { letter: { type: 'string' }, 'unit-price': { type: 'string' }, customer: { type: 'object', properties: { group: { type: 'string' } }, required: ['group'] } }, required: ['letter', 'unit-price', 'customer'] }),
  steps: { 'read-letter': { type: { kind: 'object', fields: { note: { type: { kind: 'text' } } } } } },
  item: { kind: 'unknown' },
}
const warned = (text: string) => checkValue({ field: text }, types).warnings.map(({ code, message, path }) => ({ code, message, path }))
const wants = (text: string) => warned(text).map(({ message }) => /Write "(.*)"\.$/.exec(message)![1])

describe('a reference in another notation', () => {
  test.each(['{{input.letter}}', '{{ input.letter }}', '{input.letter}', '{ input.letter }', '$input.letter', '$(input.letter)', '%{input.letter}', '#{input.letter}', '@{input.letter}', '<%= input.letter %>', '<%input.letter%>', '[[input.letter]]', 'input.letter', ' input.letter '])('%s', (text) => {
    expect(wants(text)).toEqual(['${input.letter}'])
    expect(wants(text.replace('input.letter', 'steps.read-letter.output.note'))).toEqual(['${steps.read-letter.output.note}'])
    // it is a text, and stays one
    const { value, errors } = checkValue({ field: text }, types)
    expect([errors, evaluateValue(value!, {})]).toEqual([[], { ok: true, value: { field: text } }])
  })

  test('is shown as it stands, with its place, and the place of the field', () => {
    expect(warned('{{ input.letter }}')).toEqual([{ code: 'other_notation', message: 'Nothing is filled in here, and "{{ input.letter }}" stays in the text. Write "${input.letter}".', path: ['field'] }])
    expect(checkTemplate('The letter: {input.letter}.', types).warnings).toMatchObject([{ from: 12, to: 26 }])
  })

  test('is found beside a right one, before and behind it, and each of them', () => {
    const { warnings, errors, template } = checkTemplate('{input.letter} and ${input.letter} and $input.unit-price.', types)
    expect([errors, warnings.map(({ from, to }) => [from, to])]).toEqual([[], [[0, 14], [39, 56]]])
    expect(template!.parts).toHaveLength(3)
    expect(warned('{input.letter} and ${input.letter} and $input.unit-price.')).toHaveLength(2)
  })

  test('is found in a list and in a group of fields', () => {
    expect(checkValue({ lines: ['a', { sku: '{input.letter}' }] }, types).warnings.map(({ path }) => path)).toEqual([['lines', 1, 'sku']])
  })

  test('is found with a name that there is not: who writes it right hears of the name next', () => {
    expect(wants('{{input.leter}}')).toEqual(['${input.leter}'])
  })
})

describe('only a text', () => {
  test.each([
    'The letter', '', '{letter}', '{{name}}', '{}', '{ }', '$5.00', '$input', '{input}', 'input', 'item', '{{input}}', 'Write input.letter into the field.', 'input.pdf', 'output.letter', 'my input.letter', '{"input": "a"}', '{ input: a.b }',
    'https://example.com/input.letter', '{my.input.letter}', '$input.letter()', 'item.name', 'steps.nobody.output.note', '{{input.}}', '{{.input}}', '{{input..letter}}',
  ])('%s', (text) => {
    expect(warned(text)).toEqual([])
    expect(checkTemplate(text, types).warnings).toEqual([])
  })

  test('a right reference, alone and in a text', () => {
    for (const text of ['${input.letter}', '${ input.letter }', 'a ${input.letter} b', '{${input.letter}}', '$${input.letter}', '{"letter": "${input.letter}"}']) expect([text, warned(text)]).toEqual([text, []])
  })
})

test('two braces behind the dollar sign are an error, as before, and nothing more', () => {
  const { errors, warnings } = checkTemplate('${{ input.letter }}', types)
  expect([errors.length > 0, warnings]).toEqual([true, []])
})

test('a long text costs no time', () => {
  for (const part of ['{{input.', '{ ', '$(input.a', 'input.a.', '<%=', '{{ input.letter ']) {
    const text = part.repeat(200_000 / part.length)
    const began = performance.now()
    checkTemplate(text, types)
    checkValue([text], types)
    expect([part, performance.now() - began < 1000]).toEqual([part, true])
  }
})

describe('a calculation where only values are filled in', () => {
  const lists: ExprTypes = { input: typeOfData({ type: 'object', properties: { lines: { type: 'array', items: { type: 'object', properties: { amount: { type: 'integer' } }, required: ['amount'] } }, price: { type: 'integer' } }, required: ['lines', 'price'] }) }
  const WHY = (name: string) => `Nothing is calculated here, and "${name}(…)" stays a text. Write it into a step of the kind "data" before this one, and use its result.`

  test('of a list is a mistake, and the message says where it is calculated', () => {
    const { errors, warnings } = checkTemplate('sum(${input.lines}, "amount")', lists)
    expect([errors.map(({ code, message }) => [code, message]), warnings]).toEqual([[['wrong_type', WHY('sum')]], []])
    // no calculation: what holds for every list in a text
    expect(checkTemplate('The lines: ${input.lines}', lists).errors[0]!.message).toBe('A list cannot be written into a text. Use one of its fields, or let the text be only this reference.')
  })

  test('of a single value stays a text, and there is a warning', () => {
    for (const [text, name] of [['round(${input.price}, 2)', 'round'], [' max(${input.price}, (2)) ', 'max']] as const) {
      const { errors, warnings, template } = checkTemplate(text, lists)
      expect([errors, warnings, template?.text]).toEqual([[], [{ code: 'other_notation', message: WHY(name), from: 0, to: text.length }], text])
    }
  })

  test.each(['round(2)', 'max (${input.price})', 'Round(${input.price})', 'price(${input.price})', 'min(${input.price}) and max(${input.price})', 'len(${input.price}', 'The sum(${input.price})'])('%s is only a text', (text) => {
    expect(checkTemplate(text, lists).warnings).toEqual([])
  })
})
