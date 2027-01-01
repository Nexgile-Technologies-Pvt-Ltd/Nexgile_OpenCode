/** Numbers of an answer, and what a field of a package can hold of them (#1550). */
import { describe, expect, test } from 'bun:test'
import type { Json, JsonObject } from '../../contracts/index.ts'
import { readJson } from '../json.ts'
import { hasTooManyDigits, numbersFor, rounded, withoutExponent } from '../numbers.ts'
import { fitted, outputSchemaOf } from '../output.ts'

const text: JsonObject = { type: 'string' }
const amount: JsonObject = { type: 'string', format: 'decimal', sent_as: 'number' }
const object = (properties: JsonObject): JsonObject => ({ type: 'object', properties })
const list = (items: JsonObject): JsonObject => ({ type: 'array', items })
const taken = (schema: JsonObject | null, json: string) => numbersFor(outputSchemaOf(schema), readJson(json)!)
/** As a connector does it. */
const given = (schema: JsonObject, json: string): Json => {
  const known = outputSchemaOf(schema)
  try {
    return fitted(known, numbersFor(known, readJson(json)!).value, 'the system')
  } catch (error) {
    return (error as Error).message.replace(/^.*the package names: /, '')
  }
}

describe('a number of an answer', () => {
  test('is a text with every digit where the package wants a text', () => {
    const numbers = [['48.1371079', '48.1371079'], ['59.699999999999996', '59.699999999999996'], ['4711', '4711'], ['-0.5', '-0.5'], ['1e-7', '0.0000001'], ['1.5E3', '1500'], ['9007199254740993', '9007199254740993'], ['12345678901234567.1234567', '12345678901234567.1234567'], ['1e300', '1e+300']]
    for (const [json, read] of numbers as Array<[string, string]>) expect({ json, ...taken(text, json) }).toEqual({ json, value: read, notes: [] })
    // a text with a form of its own takes no number
    for (const schema of [{ ...text, format: 'date' }, { type: 'boolean' }] as JsonObject[]) expect(taken(schema, '20270331').value).toBe(20270331)
  })

  test('is rounded for an amount when it comes from calculating with floating point, and a note says so', () => {
    const numbers = [['59.699999999999996', '59.7'], ['59.70000000000001', '59.7'], ['0.30000000000000004', '0.3'], ['3.3333333333333335', '3.333333'], ['-2.6666666666666665', '-2.666667'], ['1.1368683772161603e-13', '0'], ['-1.1368683772161603e-13', '0'], ['9.9999999999999999999', '10'], ['12345678901234567.1234567', '12345678901234567.123457']]
    for (const [json, read] of numbers as Array<[string, string]>) expect({ json, ...taken(amount, json) }).toEqual({ json, value: read, notes: ['The number came with more digits than JSON holds exactly, as they come from calculating with floating point. It is rounded to six digits behind the point.'] })
  })

  test('is never rounded when it is exact', () => {
    for (const json of ['48.1371079', '0.1234567', '1e-7', '123.456789012345', '1.23456789012345e-7', '0.00001234567890123', '12.5', '5000', '1234567890123456.78', '0.000001', '1e300']) {
      expect({ json, notes: taken(amount, json).notes }).toEqual({ json, notes: [] })
      expect(String(taken(amount, json).value)).toBe(String(readJson(json)))
    }
    // an amount that the system itself writes as a text is exact, however long it is
    for (const schema of [{ ...text, format: 'decimal' }, text]) expect(taken(schema, '"0.30000000000000004"')).toEqual({ value: '0.30000000000000004', notes: [] })
    expect(['12.5', '1.0', '1234567890123456.78', '0.000001'].map((json) => given(amount, json))).toEqual(['12.5', '1', '1234567890123456.78', '0.000001'])
  })

  test('says what helps when its field cannot hold it, and never the number', () => {
    const tooMany = 'has more digits than an amount can have, which are at most 18 before the point and 6 behind it. Leave "format: decimal" out of this field: then it is a text with every digit.'
    for (const json of ['48.1371079', '1e-7', '1e300', '1234567890123456789', '1234567890123456789.5']) expect({ json, said: given(object({ x: amount }), `{"x": ${json}}`) }).toEqual({ json, said: `"x" ${tooMany}` })
    expect(given(list(object({ x: { ...text, format: 'decimal' } })), '[{"x": 1.5}]')).toBe('"[0].x" came as a number of JSON. Say "sent_as: number" for this field.')
    expect(given(object({ x: { type: 'integer' } }), '{"x": 9007199254740993}')).toBe('"x" is a whole number with more digits than JSON holds exactly. Make this field a text ("type: string"): then it comes with every digit.')
    // everything else says what the package names, and never the value
    expect(given(object({ x: { type: 'integer' } }), '{"x": 1.5}')).toBe('"x" is of another kind: the package names a whole number, and it came as a number with a part behind the point.')
    expect(given(object({ x: { type: 'boolean' } }), '{"x": 9007199254740993}')).toBe('"x" is of another kind: the package names true or false, and it came as a text.')
    expect(given(object({ x: { ...amount, maximum: '5' } }), '{"x": 7}')).toBe('"x" has a value that is not possible there: the package names an amount such as "12.50", at most 5.')
    expect(given(object({ x: { ...text, enum: ['a'] } }), '{"x": 48.1371079}')).toBe('"x" has a value that is not possible there: it is none of "a", which the package names.')
    expect(given(object({ x: amount }), '{"x": "Ada"}')).toBe('"x" has a value that is not possible there: the package names an amount such as "12.50".')
  })

  test('is found in lists and groups, and each place is said once', () => {
    const schema = object({ total: amount, lines: list(object({ sum: amount, id: text, note: { ...text, nullable: true } })), marks: list(amount) })
    const { value, notes } = taken(schema, '{"total": 59.699999999999996, "lines": [{"sum": 0.30000000000000004, "id": 7, "note": null}, {"sum": 0.30000000000000004, "id": "8"}, {"sum": 1.5}], "marks": [1, 2.0000000000000004], "other": 59.699999999999996, "__proto__": {"a": 1}}')
    expect(value).toEqual(JSON.parse('{"total": "59.7", "lines": [{"sum": "0.3", "id": "7", "note": null}, {"sum": "0.3", "id": "8"}, {"sum": 1.5}], "marks": [1, "2"], "other": 59.699999999999996, "__proto__": {"a": 1}}'))
    expect(notes.map((note) => note.replace(/ as they come from.*$/, ''))).toEqual(['"total" came with more digits than JSON holds exactly,', '"lines[].sum" came with more digits than JSON holds exactly, 2 times,', '"marks[]" came with more digits than JSON holds exactly,'])
  })

  test('of an answer of another shape, or without a schema, stays what it is', () => {
    for (const [schema, json] of [[null, '{"a":59.699999999999996}'], [object({ a: amount }), '[59.699999999999996]'], [list(amount), '{"a":1}'], [list(amount), 'null'], [object({ a: amount }), 'null'], [amount, '[1]'], [amount, 'true'], [amount, '"Ada"']] as Array<[JsonObject | null, string]>)
      expect(taken(schema, json)).toEqual({ value: readJson(json)!, notes: [] })
  })
})

test('digits are counted and cut without a number of JavaScript between', () => {
  expect(['1e2', '1.25e1', '1.25e-3', '-1.5e+3', '0e0', '1e401', '12', 'Ada'].map((text) => withoutExponent(text))).toEqual(['100', '12.5', '0.00125', '-1500', '0', '1e401', '12', 'Ada'])
  expect(['0.0000005', '0.0000004', '-0.0000005', '100.0000001', '-2.9999999999', '0.9999995', '99999999999999999999.9999999', '1.234567', '1.2345670', 'Ada', '1e-9'].map(rounded)).toEqual(['0.000001', '0', '-0.000001', '100', '-3', '1', '100000000000000000000', null, '1.234567', null, '0'])
  expect([1.5, '123456789012345678', '1234567890123456789', '0.1234567', '-0.123456', 'Ada', null, true, [1]].map(hasTooManyDigits)).toEqual([false, false, true, true, false, false, false, false, false])
})
