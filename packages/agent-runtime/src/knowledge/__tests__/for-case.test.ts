/** The field of the case and the day in a search that takes only some documents (KBS-4): fixed before any connector hears of it, and never by a model. */
import { describe, expect, test } from 'bun:test'
import { DocumentConditionSchema } from '@nexgile/agent-spec/schema'
import type { JsonObject } from '../../contracts/index.ts'
import { operationFor } from '../index.ts'

const HERE = { day: '2027-06-01', about: { country: 'DE', customer: { country: ['AT', 'CH'], size: 12 }, empty: '', nothing: null, thing: { a: 1 } } as JsonObject }
const COUNTRY = { field: 'country', is: 'equals' }
const operation = (...where: JsonObject[]): JsonObject => ({ search: '${input.question}', limit: 5, where })
const whereOf = (...where: JsonObject[]) => {
  const fixed = operationFor(operation(...where), HERE)
  if ('problem' in fixed) throw new Error(fixed.problem)
  for (const one of fixed.operation.where as JsonObject[]) expect(DocumentConditionSchema.safeParse(one).success).toBe(true)
  return fixed.operation.where
}
const problemOf = (condition: JsonObject, about = HERE.about) => {
  const fixed = operationFor(operation(condition), { ...HERE, about })
  return 'problem' in fixed ? fixed.problem : null
}

test('what has no condition stays as it is', () => {
  const plain = { search: 'x', limit: 5 }
  expect(operationFor(plain, HERE)).toEqual({ operation: plain })
  expect(whereOf({ ...COUNTRY, value: 'FR' }, { field: 'owner', is: 'is_empty' })).toEqual([{ ...COUNTRY, value: 'FR' }, { field: 'owner', is: 'is_empty' }])
})

test('the field of the case and the day become fixed values, and all else of the read stays', () => {
  expect(operationFor(operation({ ...COUNTRY, case: 'country', or_empty: true }), HERE)).toEqual({ operation: { search: '${input.question}', limit: 5, where: [{ ...COUNTRY, value: 'DE', or_empty: true }] } })
  expect(whereOf({ ...COUNTRY, case: 'customer.country' })).toEqual([{ ...COUNTRY, value: ['AT', 'CH'] }])
  expect(whereOf({ field: 'size', is: 'at_most', case: 'customer.size' })).toEqual([{ field: 'size', is: 'at_most', value: '12' }])
  expect(whereOf({ field: 'valid from', is: 'at_most', today: true })).toEqual([{ field: 'valid from', is: 'at_most', value: '2027-06-01' }])
})

test('the day that the read names is a fixed value too, and counts in place of the day of the search (#2215)', () => {
  const asks = { ...operation({ field: 'valid from', is: 'at_most', today: true }, { ...COUNTRY, case: 'country' }), holds_on: '${input.day}' }
  const where = (day: string) => [{ field: 'valid from', is: 'at_most', value: day }, { ...COUNTRY, value: 'DE' }]
  expect(operationFor(asks, { ...HERE, on: '2026-12-28' })).toEqual({ operation: { search: '${input.question}', limit: 5, where: where('2026-12-28'), holds_on: '2026-12-28' } })
  // nobody has named one
  for (const here of [HERE, { ...HERE, on: null }]) expect(operationFor(asks, here)).toEqual({ operation: { search: '${input.question}', limit: 5, where: where('2027-06-01') } })
  expect(operationFor({ search: 'x', limit: 5, holds_on: '${input.day}' }, { ...HERE, on: '2026-12-28' })).toEqual({ operation: { search: 'x', limit: 5, holds_on: '2026-12-28' } })
})

describe('a case that does not say it finds nothing', () => {
  test('and never the documents of all', () => {
    for (const path of ['empty', 'nothing', 'missing', 'customer.missing', 'country.code', 'constructor', 'customer.constructor.name', '__proto__']) expect(problemOf({ ...COUNTRY, case: path })).toContain(`The field "${path}" of this case is empty`)
    expect(problemOf({ ...COUNTRY, case: 'country' }, {})).toContain('A person has to fill it in.')
  })
  test('nor when what is there cannot be compared', () => {
    expect(problemOf({ ...COUNTRY, case: 'thing' })).toContain('is no text, no number and no list of them')
    expect(problemOf({ ...COUNTRY, case: 'country' }, { country: [{ code: 'DE' }] })).toContain('is no text, no number and no list of them')
    expect(problemOf({ ...COUNTRY, case: 'country' }, { country: Array.from({ length: 51 }, (_, at) => `c${at}`) })).toContain('more than 50 values')
    expect(problemOf({ ...COUNTRY, case: 'country' }, { country: 'x'.repeat(201) })).toContain('more than 200 letters')
    for (const value of ['soon', ['1', '2']]) expect(problemOf({ field: 'size', is: 'at_most', case: 'size' }, { size: value } as JsonObject)).toContain('can be smaller or larger')
  })
  test('and no sentence repeats what the case holds', () => {
    const secret = 'Mia Muster '.repeat(30)
    expect(problemOf({ ...COUNTRY, case: 'country' }, { country: secret })).not.toContain('Mia')
    expect(problemOf({ field: 'size', is: 'less', case: 'size' }, { size: 'Mia Muster' })).not.toContain('Mia')
  })
})
