/** Every kind of field that a server of the protocol can ask for, as a field of our form, and the answer as the server wants it (CNX-11). */
import { describe, expect, test } from 'bun:test'
import { fieldsOf } from '@nexgile/agent-spec/answers'
import type { Json, JsonObject } from '../../contracts/index.ts'
import { checkAnswer, formProblem } from '../../people/index.ts'
import { formOfAsked, toSystem } from '../asked-form.ts'

const asks = (properties: JsonObject, required: string[] = [], message: Json = 'What?'): JsonObject => ({ method: 'elicitation/create', params: { mode: 'form', message, requestedSchema: { type: 'object', properties, required } } })
const formOf = (properties: JsonObject, required?: string[]) => {
  const asked = formOfAsked(asks(properties, required))
  if (!asked) throw new Error('There is no form.')
  expect(formProblem(asked.form)).toBeNull()
  return asked
}

describe('one field', () => {
  test.each([
    ['a text', { type: 'string', title: 'Name', description: 'Your name.', minLength: 2, maxLength: 50 }, { type: 'string', title: 'Name', description: 'Your name.', minLength: 2, maxLength: 50 }, 'Mia', 'Mia'],
    ['an email address', { type: 'string', format: 'email' }, { type: 'string', title: 'one', format: 'email' }, 'mia@acme.test', 'mia@acme.test'],
    ['an address', { type: 'string', format: 'uri' }, { type: 'string', title: 'one', format: 'uri' }, 'https://acme.test/a', 'https://acme.test/a'],
    ['a day', { type: 'string', format: 'date' }, { type: 'string', title: 'one', format: 'date' }, '2027-01-04', '2027-01-04'],
    ['a moment', { type: 'string', format: 'date-time' }, { type: 'string', title: 'one', format: 'date-time' }, '2027-01-04T09:00:00.000Z', '2027-01-04T09:00:00.000Z'],
    ['a number', { type: 'number', minimum: -0.5, maximum: 10 }, { type: 'string', title: 'one', format: 'decimal', minimum: '-0.5', maximum: '10' }, '2.25', 2.25],
    ['a whole number', { type: 'integer', minimum: 1, maximum: 40 }, { type: 'integer', title: 'one', minimum: 1, maximum: 40 }, 4, 4],
    ['yes or no', { type: 'boolean', default: false }, { type: 'boolean', title: 'one', description: 'The system suggests: false' }, true, true],
    ['one of a list, of an older server', { type: 'string', enum: ['a', 'b'], enumNames: ['First', 'Second'] }, { type: 'string', title: 'one', enum: ['a', 'b'] }, 'b', 'b'],
    ['one of a list with titles', { type: 'string', oneOf: [{ const: 'a', title: 'First' }, { const: 'b', title: 'Second' }] }, { type: 'string', title: 'one', enum: ['a', 'b'] }, 'a', 'a'],
    ['several of a list', { type: 'array', items: { type: 'string', enum: ['a', 'b'] }, minItems: 1, maxItems: 2, default: ['a', 'b'] }, { type: 'array', title: 'one', description: 'The system suggests: a, b', items: { type: 'string', enum: ['a', 'b'] }, minItems: 1, maxItems: 2 }, ['a', 'b'], ['a', 'b']],
    ['several of a list with titles', { type: 'array', items: { anyOf: [{ const: 'a', title: 'First' }, { const: 'b' }] } }, { type: 'array', title: 'one', items: { type: 'string', enum: ['a', 'b'] } }, ['b'], ['b']],
  ] as Array<[string, JsonObject, object, Json, Json]>)('%s', (_, schema, ours, written, sent) => {
    const asked = formOf({ one: schema }, ['one'])
    expect(asked.form).toEqual({ type: 'object', properties: { one: ours as never }, required: ['one'] })
    const checked = checkAnswer(asked.form, { one: written }, [], asked.details)
    expect(checked).toEqual({ ok: true, answer: { one: written } })
    expect(toSystem(asked, { one: written })).toEqual({ action: 'accept', content: { one: sent } })
  })

  test('the choices have the words of the server', () => {
    const { form, details } = formOf({ one: { type: 'string', oneOf: [{ const: 'a', title: 'First' }, { const: 'b' }] } })
    const [field] = fieldsOf(form as unknown as Record<string, unknown>, details)
    expect([field!.kind, [...field!.words]]).toEqual(['choice', [['a', 'First']]])
  })
  test('what the server says about the form of a text stands in the words', () => {
    expect(formOf({ code: { type: 'string', pattern: '^[A-Z]{3}$', description: 'The code.', default: 'ABC' } }).form.properties.code).toEqual({ type: 'string', title: 'code', description: 'The code.\nIt has to look like this: ^[A-Z]{3}$\nThe system suggests: ABC' })
  })
})

test('a field without a kind here is left out when the server can do without it, and nobody is asked when it cannot', () => {
  const odd: JsonObject = { name: { type: 'string' }, place: { type: 'object', properties: {} }, rows: { type: 'array', items: { type: 'object' } }, none: null, choice: { type: 'string', enum: [] } }
  expect(Object.keys(formOf(odd, ['name']).form.properties)).toEqual(['name'])
  for (const needed of ['place', 'rows', 'none', 'choice']) expect(formOfAsked(asks(odd, ['name', needed]))).toBeNull()
  // and when nothing of it can be asked, the question is none
  expect(formOfAsked(asks({ place: { type: 'object' } }))).toBeNull()
  expect(formOfAsked(asks({}, [], 7))).toBeNull()
  expect(formOfAsked({ method: 'elicitation/create' })).toBeNull()
})

test('a name that no field of ours can have comes back as the server wrote it', () => {
  const properties = JSON.parse('{"__proto__": {"type": "string"}, "größe in cm": {"type": "number"}, "constructor": {"type": "boolean"}}') as JsonObject
  const asked = formOf(properties, ['__proto__'])
  expect(Object.keys(asked.form.properties)).toEqual(['field 1', 'field 2', 'constructor'])
  expect(asked.form.properties['field 2']!.title).toBe('größe in cm')
  expect(asked.form.required).toEqual(['field 1'])
  const { content } = toSystem(asked, { 'field 1': 'x', 'field 2': '1.80', constructor: true } as unknown as Json)
  expect(JSON.stringify(content)).toBe('{"__proto__":"x","größe in cm":1.8,"constructor":true}')
})

test('long words are cut, and a list that is too long is none', () => {
  const asked = formOfAsked(asks({ one: { type: 'string', title: 't'.repeat(500), description: 'd'.repeat(5_000) } }, [], 'm'.repeat(20_000)))!
  expect([asked.message.length, asked.form.properties.one!.title!.length, asked.form.properties.one!.description!.length]).toEqual([5_001, 201, 1_001])
  expect(formOfAsked(asks({ one: { type: 'string', enum: Array.from({ length: 301 }, (_, at) => `${at}`) } }, ['one']))).toBeNull()
})

test('nobody answers: the server hears a no, also when it only wanted a yes', () => {
  const asked = formOf({})
  expect(Object.keys(asked.form.properties)).toEqual(['confirm'])
  expect([toSystem(asked, { confirm: true }), toSystem(asked, { confirm: false }), toSystem(asked, null), toSystem(formOf({ one: { type: 'string' } }), null)]).toEqual([{ action: 'accept', content: {} }, { action: 'decline' }, { action: 'decline' }, { action: 'decline' }])
  // an empty form that is sent is an answer
  expect(toSystem(formOf({ one: { type: 'string' } }), {})).toEqual({ action: 'accept', content: {} })
})
