/** What may be missing without anybody seeing it in the expression: an empty place in a list, a field inside a group, the currency of an amount. */
import { describe, expect, test } from 'bun:test'
import { checkData } from '../../schema/data-check.ts'
import type { DataSchema, ObjectData } from '../../schema/data.ts'
import { checkExpression, checkValue, evaluateValue, fieldOfData, typeOfData, writeInto } from '../index.ts'
import type { ExprTypes, ExprValues, Json } from '../index.ts'

const TEXT: DataSchema = { type: 'string' }
const NUMBER: DataSchema = { type: 'string', format: 'decimal' }
const orNull = <T extends DataSchema>(schema: T): T => ({ ...schema, nullable: true })
const list = (items: DataSchema, more = {}): DataSchema => ({ type: 'array', items, ...more })
const group = (properties: Record<string, DataSchema>, required = Object.keys(properties)): ObjectData => ({ type: 'object', properties, required })

const typesOf = (properties: Record<string, DataSchema>, required?: string[]): ExprTypes => ({ input: typeOfData(group(properties, required)) })
const warnings = (text: string, types: ExprTypes) => {
  const { errors, warnings } = checkExpression(text, types)
  expect(errors).toEqual([])
  return warnings.map(({ code, message, from, to }) => `${code} ${text.slice(from, to)}: ${message}`)
}

describe('the item of a list', () => {
  const item = (schema: DataSchema): ExprTypes => ({ item: typeOfData(schema), ...(schema.nullable && { optional: { item: true } }) })
  test('may be null when the schema says it, and is there when somebody asked', () => {
    expect(warnings('${item} == "a"', item(TEXT))).toEqual([])
    expect(warnings('${item} == "a"', item(orNull(TEXT)))).toEqual(['may_be_missing ${item}: ${item} may be missing, and then this stops the run. Ask first: "not is_missing(${item}) and …" or "is_missing(${item}) or …".'])
    expect(warnings('not is_missing(${item}) and ${item} == "a"', item(orNull(TEXT)))).toEqual([])
    expect(warnings('${item.no} == "a"', item(orNull(group({ no: TEXT }))))).toHaveLength(1)
    expect(warnings('is_missing(${item.no}) or ${item.no} == "a"', item(orNull(group({ no: TEXT }))))).toEqual([])
  })
  test('and so may the whole result that a check looks at', () => {
    const { type, optional } = fieldOfData(orNull(group({ status: TEXT })), true)
    const types: ExprTypes = { output: type, optional: { output: optional === true } }
    expect(warnings('${output.status} == "booked"', types)).toHaveLength(1)
    expect(warnings('not is_missing(${output}) and ${output.status} == "booked"', types)).toEqual([])
  })
})

describe('the smallest and the largest of a list', () => {
  const types = typesOf({ prices: list(NUMBER), some: list(NUMBER, { minItems: 1 }), gaps: list(orNull(NUMBER), { minItems: 1 }), none: list(NUMBER, { minItems: 0 }) })
  test('is not there in an empty one', () => {
    expect(warnings('max(${input.prices}) > 5', types)).toEqual(['may_be_missing ${input.prices}: ${input.prices} may be empty, and then it has no largest value and this stops the run. Ask first: "len(${input.prices}) > 0 and …".'])
    expect(warnings('min(${input.none}) > 5', types)).toEqual([expect.stringContaining('has no smallest value')])
    expect(warnings('min(${input.some}) > 5', types)).toEqual([])
    // several values are no list
    expect(warnings('min(len(${input.prices}), 5) > 3', types)).toEqual([])
  })
  test.each([
    ['len(${input.prices}) > 0 and max(${input.prices}) > 5', 0],
    ['0 < len(${input.prices}) and max(${input.prices}) > 5', 0],
    ['len(${input.prices}) >= 1 and max(${input.prices}) > 5', 0],
    ['len(${input.prices}) != 0 and max(${input.prices}) > 5', 0],
    ['len(${input.prices}) == 3 and max(${input.prices}) > 5', 0],
    ['len(${input.prices}) == 0 or max(${input.prices}) > 5', 0],
    ['not (len(${input.prices}) < 1) and max(${input.prices}) > 5', 0],
    ['contains(${input.prices}, 7) and max(${input.prices}) > 5', 0],
    ['len(${input.prices}) >= 0 and max(${input.prices}) > 5', 1],
    ['len(${input.prices}) < 9 and max(${input.prices}) > 5', 1],
    ['len(${input.prices}) == 0 and max(${input.prices}) > 5', 1],
    ['len(${input.prices}) > 0 or max(${input.prices}) > 5', 1],
    ['len(${input.none}) > 0 and max(${input.prices}) > 5', 1],
    ['not contains(${input.prices}, 7) and max(${input.prices}) > 5', 1],
    ['max(${input.prices}) > 5 and len(${input.prices}) > 0', 1],
  ])('%s', (text, many) => expect(warnings(text, types)).toHaveLength(many))
  test('is not sure when an item may be null, and "contains" passes over it', () => {
    expect(warnings('max(${input.gaps}) > 5', types)).toEqual(['may_be_missing ${input.gaps}: An item of ${input.gaps} may be null, and then this stops the run. Take "nullable" out of its items where the list comes from, or look at one item after the other in "each".'])
    expect(warnings('contains(${input.gaps}, 5) and len(${input.gaps}) > 1', types)).toEqual([])
  })
})

describe('an amount whose currency stands beside it', () => {
  const total: DataSchema = { type: 'string', format: 'decimal', currency_field: 'currency' }
  const said = 'may_be_missing ${input.total}: ${input.currency} may be missing, and without it ${input.total} is no amount: then this stops the run. Ask first: "not is_missing(${input.currency}) and …" or "is_missing(${input.currency}) or …".'
  test.each([['not required', TEXT, ['total']], ['nullable', orNull(TEXT), ['total', 'currency']]] as const)('needs it, and it is %s', (_, currency, required) => {
    const types = typesOf({ total, currency }, [...required])
    expect(warnings('decimal(${input.total}) > 5', types)).toEqual([said])
    expect(warnings('not is_missing(${input.currency}) and decimal(${input.total}) > 5', types)).toEqual([])
    expect(warnings('is_missing(${input.total})', types)).toEqual([])
    // said once, for the first of them
    expect(warnings('${input.currency} == "EUR" and decimal(${input.total}) > 5', types)).toHaveLength(1)
  })
  test('has it when the schema asks for it, and says one thing when the amount may be missing with all that is around it', () => {
    expect(warnings('decimal(${input.total}) > 5', typesOf({ total, currency: TEXT }))).toEqual([])
    expect(warnings('decimal(${input.order.total}) > 5', typesOf({ order: group({ total, currency: TEXT }) }, []))).toHaveLength(1)
  })
  test('is not left out where it is handed on without its currency, as an amount that is not there is', () => {
    const into = group({ amount: NUMBER }, [])
    const found = checkValue({ amount: '${input.total}' }, typesOf({ total, currency: TEXT }, ['total']), into)
    expect(found.warnings).toMatchObject([{ code: 'may_be_missing', path: ['amount'], message: expect.stringContaining('${input.currency} may be missing') }])
    expect(evaluateValue(found.value!, { input: { total: '5.00' } })).toMatchObject({ ok: false, problem: { code: 'wrong_value' } })
    expect(checkValue({ amount: '${input.total}' }, typesOf({ total, currency: TEXT }, ['currency']), into).warnings).toEqual([])
  })
})

describe('what is handed on as a whole', () => {
  const taken = group({ city: TEXT, zip: orNull(TEXT), note: TEXT }, ['city', 'zip'])
  const hand = (from: DataSchema, into: DataSchema, value: Json) => {
    const types = typesOf({ it: from })
    const check = checkValue({ it: '${input.it}' }, types, group({ it: into }))
    const values: ExprValues = { input: { it: value } }
    const result = evaluateValue(check.value!, values)
    const written = result.ok ? writeInto(result.value, group({ it: into })) : null
    return { said: check.warnings.map(({ code, message, path }) => `${code} at ${path.join('.')}: ${message}`), written, fits: checkData(group({ it: into }), written).map(({ message }) => message) }
  }
  test('a field that is needed and may be missing where it comes from', () => {
    const why = 'The field "city" may be missing, and it is needed here: then this stops the run. Name "city" under "required" where it comes from, or take it out of "required" here.'
    const from = group({ city: TEXT, zip: TEXT, note: TEXT }, [])
    expect(hand(from, taken, {})).toEqual({ said: [`may_be_missing at it: ${why}`], written: { it: { zip: null } }, fits: ['The field "city" is missing.'] })
    expect(hand(list(from), list(taken), [{ city: 'Ulm' }, {}])).toMatchObject({ said: [`may_be_missing at it: In its items: ${why.replace('The', 'the')}`], fits: ['The field "city" is missing.'] })
    expect(hand(group({ in: from }), group({ in: taken }), { in: {} }).said).toEqual([`may_be_missing at it: In its field "in": ${why.replace('The', 'the')}`])
    expect(hand(group({ city: TEXT, zip: TEXT }, ['city']), taken, { city: 'Ulm' })).toEqual({ said: [], written: { it: { city: 'Ulm', zip: null } }, fits: [] })
  })
  test('a null that the other side does not know is left out, as the field alone would be', () => {
    const from = group({ city: TEXT, zip: TEXT, note: orNull(TEXT) })
    expect(hand(from, taken, { city: 'Ulm', zip: '1', note: null })).toEqual({ said: [], written: { it: { city: 'Ulm', zip: '1' } }, fits: [] })
    // where it is needed nothing is made up
    expect(writeInto({ city: null }, taken)).toEqual({ city: null, zip: null })
  })
  test('an empty place in a list', () => {
    expect(hand(list(orNull(TEXT)), list(TEXT), ['a', null])).toMatchObject({
      said: ['may_be_missing at it: An item of this list may be null, and a value is needed here: then this stops the run. Take "nullable" out of the items where the list comes from, or write it into the items here.'],
      fits: ['Here has to be a text, not nothing (null).'],
    })
    expect(hand(list(orNull(TEXT)), list(orNull(TEXT)), ['a', null])).toMatchObject({ said: [], fits: [] })
    expect(hand(list(TEXT), list(orNull(TEXT)), ['a'])).toMatchObject({ said: [], fits: [] })
  })
})

test('a list that is written item by item holds something, and so does a list of such lists', () => {
  const types = typesOf({ a: NUMBER, some: { type: 'array', items: NUMBER, minItems: 2 }, any: { type: 'array', items: NUMBER }, gaps: { type: 'array', items: orNull(NUMBER), minItems: 1 } })
  const asked = (items: Json[], text: string) => checkExpression(text, { item: checkValue({ all: items }, types).type }).warnings.map(({ code }) => code)
  expect(asked(['${input.a}', '1.5'], 'max(${item.all}) > 5')).toEqual([])
  expect(asked([], 'len(${item.all}) > 5')).toEqual([])
  const first = (items: Json[]) => { const { type } = checkValue(items, types); return type.kind === 'list' ? checkExpression('max(${item}) > 5', { item: type.of }).warnings.map(({ code }) => code) : null }
  expect(first(['${input.some}', '${input.some}'])).toEqual([])
  expect(first(['${input.some}', '${input.any}'])).toEqual(['may_be_missing'])
  expect(first(['${input.some}', '${input.gaps}'])).toEqual(['may_be_missing'])
})
