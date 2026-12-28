/** What is known about a document beside its text (#1997). PostgreSQL decides the same: packages/agent-runtime/src/store/__tests__/document-fields.integration.ts. */
import { describe, expect, test } from 'bun:test'
import { comparable, comparableConditions, comparableFields, fitsAll, type FixedCondition, isFieldName, valuesOf } from '../fields.ts'

const fits = (fields: Record<string, string[]>, ...conditions: Array<Omit<FixedCondition, 'orEmpty'> & { orEmpty?: boolean }>): boolean =>
  fitsAll(comparableFields(fields), comparableConditions(conditions.map((one) => ({ orEmpty: false, ...one }))))

describe('one form for names and values', () => {
  test('small and capital letters, blanks and other ways to write a sign are the same', () => {
    expect([' De', 'de', 'DE\t', 'ＤＥ'].map(comparable)).toEqual(['de', 'de', 'de', 'de'])
    // a capital I with a dot is two signs in small letters, and both ways to write it are the same ones
    expect(comparable('İSTANBUL')).toBe(comparable('I\u0307stanbul'))
    expect(comparable('Straße')).toBe('straße')
    expect(comparable('u\u0308ber')).toBe('über')
  })
  test('what is comparable stays as it is', () => {
    for (const text of ['İ', 'ﬁ ', 'K', 'Σς', '\u00a0x  y\n', 'ǅ', '½']) expect(comparable(comparable(text))).toBe(comparable(text))
  })
  test('two names that are the same have the values of both, and an empty value is none', () => {
    expect(comparableFields({ Country: ['DE', 'de', 'AT'], 'country ': ['CH'], owner: ['', ' '] })).toEqual({ country: ['de', 'at', 'ch'] })
  })
  test('names', () => {
    expect(['country', 'gültig ab', 'valid_from', 'a.b-c', 'x2', '国'].every(isFieldName)).toBe(true)
    expect(['', '2x', ' a', 'a ', 'a/b', 'a:b', 'a'.repeat(61), '_a'].some(isFieldName)).toBe(false)
  })
  test('values of a case', () => {
    expect([valuesOf('DE'), valuesOf(['DE', 7, true]), valuesOf(null), valuesOf(undefined), valuesOf(''), valuesOf([]), valuesOf(2.5)]).toEqual([['DE'], ['DE', '7', 'true'], [], [], [], [], ['2.5']])
    expect([valuesOf({ a: 1 }), valuesOf([['DE']]), valuesOf([{}]), valuesOf(NaN)]).toEqual([null, null, null, null])
    expect([valuesOf(1e21), valuesOf(1.5e-9)]).toEqual([['1000000000000000000000'], ['0.0000000015']])
  })
})

describe('whether a document fits', () => {
  const OF = { country: ['DE', 'AT'], version: ['10'], 'valid from': ['2027-01-31'], owner: ['Mia Berg'] }
  test('one of its values is enough', () => {
    expect(fits(OF, { field: 'Country', is: 'equals', values: ['at'] })).toBe(true)
    expect(fits(OF, { field: 'country', is: 'one_of', values: ['CH', 'De'] })).toBe(true)
    expect(fits(OF, { field: 'country', is: 'equals', values: ['CH'] })).toBe(false)
    expect(fits(OF, { field: 'country', is: 'equals', values: ['D'] })).toBe(false)
    expect(fits(OF, { field: 'owner', is: 'begins_with', values: ['mia'] })).toBe(true)
  })
  test('another one means none of its values', () => {
    expect(fits(OF, { field: 'country', is: 'not_equals', values: ['AT'] })).toBe(false)
    expect(fits(OF, { field: 'country', is: 'not_equals', values: ['CH'] })).toBe(true)
  })
  test('numbers and days have an order, and nothing else has', () => {
    expect(fits(OF, { field: 'version', is: 'more', values: ['9'] })).toBe(true)
    expect(fits(OF, { field: 'version', is: 'at_least', values: ['10.00'] })).toBe(true)
    expect(fits(OF, { field: 'version', is: 'less', values: ['10.0000000000000000001'] })).toBe(true)
    expect(fits(OF, { field: 'version', is: 'less', values: ['-11'] })).toBe(false)
    expect(fits(OF, { field: 'valid from', is: 'at_most', values: ['2027-01-31T08:00:00Z'] })).toBe(true)
    expect(fits(OF, { field: 'valid from', is: 'less', values: ['2027-01-31'] })).toBe(false)
    expect(fits(OF, { field: 'valid from', is: 'more', values: ['2026-12-31'] })).toBe(true)
    for (const is of ['less', 'at_most', 'more', 'at_least'] as const) {
      expect(fits(OF, { field: 'country', is, values: ['A'] })).toBe(false)
      expect(fits(OF, { field: 'version', is, values: ['2027-01-31'] })).toBe(false)
    }
  })
  test('a document without the field fits only when the condition says so', () => {
    for (const is of ['equals', 'not_equals', 'less', 'at_most', 'more', 'at_least', 'one_of', 'begins_with'] as const) {
      expect(fits({}, { field: 'country', is, values: ['1'] })).toBe(false)
      expect(fits({ country: [''] }, { field: 'country', is, values: ['1'] })).toBe(false)
      expect(fits({}, { field: 'country', is, values: ['1'], orEmpty: true })).toBe(true)
    }
    expect(fits({}, { field: 'country', is: 'is_empty', values: [] })).toBe(true)
    expect(fits({}, { field: 'country', is: 'is_not_empty', values: [] })).toBe(false)
    expect(fits(OF, { field: 'country', is: 'is_empty', values: [] })).toBe(false)
    expect(fits(OF, { field: 'country', is: 'is_not_empty', values: [] })).toBe(true)
  })
  test('every condition holds, and a name of every object is no field', () => {
    expect(fits(OF, { field: 'country', is: 'equals', values: ['DE'] }, { field: 'version', is: 'less', values: ['5'] })).toBe(false)
    expect(fits(OF)).toBe(true)
    for (const field of ['constructor', '__proto__', 'toString']) expect(fits(OF, { field, is: 'is_empty', values: [] })).toBe(true)
  })
})
