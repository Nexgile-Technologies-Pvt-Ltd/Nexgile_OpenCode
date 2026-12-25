import { describe, expect, test } from 'bun:test'
import { evaluate, typeOfData } from '../../expr/index.ts'
import type { Json } from '../../expr/index.ts'
import type { DataSchema } from '../../schema/data.ts'
import type { Cell } from '../../schema/rules.ts'
import { checkCell, sayCell } from '../index.ts'

const SHAPES: Record<string, DataSchema> = {
  text: { type: 'string' },
  choice: { type: 'string', enum: ['open', 'paid'] },
  amount: { type: 'string', format: 'decimal', currency: 'EUR' },
  either: { type: 'string', format: 'decimal', currency_field: 'currency' },
  number: { type: 'string', format: 'decimal' },
  whole: { type: 'integer' },
  yes: { type: 'boolean' },
  day: { type: 'string', format: 'date' },
  time: { type: 'string', format: 'date-time' },
  list: { type: 'array', items: { type: 'string' } },
}
const run = { id: 'run-1', caseId: 'case-1', startedAt: '2027-03-27T23:30:00Z', timeZone: 'Europe/Berlin' }

/** True or false for a value, or the message of the check. */
function fits(kind: string, cell: Cell, value: Json): boolean | string {
  const shape = SHAPES[kind]!
  const { condition, errors } = checkCell('x', cell, shape, { input: typeOfData({ type: 'object', properties: { x: shape, currency: { type: 'string' } }, required: ['x', 'currency'] }) })
  if (!condition) return errors.map(({ message }) => message).join(' ')
  const result = evaluate(condition, { input: { x: value, currency: 'EUR' }, run })
  return result.ok ? (result.value as boolean) : `error: ${result.problem.code}`
}

describe('a cell of a decision table', () => {
  test('one value', () => {
    expect([fits('text', 'DE', 'DE'), fits('text', 'DE', 'de'), fits('text', 'DE', 'DE ')]).toEqual([true, false, false])
    expect([fits('whole', 3, 3), fits('whole', 3, 4), fits('yes', false, false), fits('yes', true, false)]).toEqual([true, false, true, false])
    // the value counts, not how it is written
    expect([fits('amount', '10.00', '10'), fits('amount', 10, '10.000'), fits('amount', '10.00', '10.001')]).toEqual([true, true, false])
    expect([fits('day', '2027-03-31', '2027-03-31'), fits('time', '2027-03-31T10:00:00+02:00', '2027-03-31T08:00:00Z')]).toEqual([true, true])
    // "é" as one character and as two
    expect(fits('text', 'Café', 'Café')).toBe(true)
  })

  test('a list of values: one of them', () => {
    expect([fits('text', ['DE', 'AT'], 'AT'), fits('text', ['DE', 'AT'], 'CH'), fits('text', ['DE'], 'DE')]).toEqual([true, false, true])
    expect([fits('whole', [1, 2], 2), fits('amount', ['1.0', '2.0'], '2.00'), fits('day', ['2027-01-01', '2027-01-02'], '2027-01-02')]).toEqual([true, true, true])
  })

  test('a range, at both of its ends', () => {
    const range = (cell: Cell, values: Json[], kind = 'amount') => values.map((value) => fits(kind, cell, value))
    expect(range({ more: '500.00' }, ['499.99', '500', '500.01'])).toEqual([false, false, true])
    expect(range({ at_least: '500.00' }, ['499.99', '500', '500.01'])).toEqual([false, true, true])
    expect(range({ less: '500.00' }, ['499.99', '500', '500.01'])).toEqual([true, false, false])
    expect(range({ at_most: '500.00' }, ['499.99', '500', '500.01'])).toEqual([true, true, false])
    expect(range({ more: '500.00', at_most: '5000.00' }, ['500', '500.000001', '5000', '5000.000001'])).toEqual([false, true, true, false])
    expect(range({ at_least: '-5', less: 0 }, ['-5', '0', '-0.01'])).toEqual([true, false, true])
    expect(range({ at_least: 3, at_most: 3 }, [2, 3, 4], 'whole')).toEqual([false, true, false])
    expect(range({ at_least: '2028-02-29', less: '2028-03-01' }, ['2028-02-28', '2028-02-29', '2028-03-01'], 'day')).toEqual([false, true, false])
    expect(range({ more: '2027-03-31T10:00:00+02:00' }, ['2027-03-31T08:00:00Z', '2027-03-31T08:00:01Z'], 'time')).toEqual([false, true])
    // 18 digits before the point and 6 after it
    expect(range({ more: '999999999999999999.999998' }, ['999999999999999999.999998', '999999999999999999.999999'])).toEqual([false, true])
  })

  test('an expression of its own', () => {
    expect([fits('list', { expr: 'contains(${input.x}, "vip")' }, ['a', 'vip']), fits('text', { expr: 'len(${input.x}) > 2' }, 'ab')]).toEqual([true, false])
    expect(fits('text', { expr: 'len(${input.x})' }, 'ab')).toContain('true or false')
    expect(fits('text', { expr: 'len(${input.z}) > 1' }, 'ab')).toContain('"z"')
  })

  test('a value of another type is found before anything runs', () => {
    const wrong: Array<[string, Cell, string]> = [
      ['text', 5, 'in quotes: "5"'],
      ['text', true, 'in quotes: "true"'],
      ['whole', '5', 'whole number, without quotes'],
      ['yes', 'true', 'true or false, without quotes'],
      ['amount', '1.234,00', 'point'],
      ['amount', 'much', 'number'],
      ['amount', true, 'number'],
      ['day', '31.03.2027', '2027'],
      ['day', '2027-02-29', 'day'],
      ['day', 5, 'quotes'],
      ['time', '2027-03-31', '2027'],
      ['list', 'a', 'contains'],
      ['whole', { more: '1.5' }, 'whole number'],
      ['text', ['DE', 1], 'in quotes: "1"'],
      // as in a sheet
      ['whole', '< 7', 'Write { less: 7 }.'],
      ['amount', '>=500.00', 'Write { at_least: "500.00" }.'],
      ['day', '<= 2027-03-31', 'Write { at_most: "2027-03-31" }.'],
      ['yes', '> 1', 'true or false, without quotes'],
      // texts have no order
      ['text', { more: 'a' }, 'text'],
      ['yes', { more: 1 }, 'true or false'],
      // a word that is not in the list of the input can never fit
      ['choice', 'payed', '"paid"'],
      ['choice', ['open', 'payed'], '"paid"'],
    ]
    const found = wrong.map(([kind, cell, part]) => [kind, JSON.stringify(cell), String(fits(kind, cell, 'x')).includes(part) ? part : fits(kind, cell, 'x')])
    expect(found).toEqual(wrong.map(([kind, cell, part]) => [kind, JSON.stringify(cell), part]))
  })

  test('an amount whose currency stands in another field is compared with a bare number only when the expression says so', () => {
    expect(fits('either', { more: '500.00' }, '501')).toContain('currency')
    expect(fits('either', { expr: '${input.currency} == "EUR" and decimal(${input.x}) > 500' }, '501')).toBe(true)
  })

  test('a cell in words', () => {
    expect([sayCell('DE'), sayCell(['DE', 'AT']), sayCell(5), sayCell(false), sayCell({ more: '500.00', at_most: '5000.00' }), sayCell({ at_least: 1 }), sayCell({ less: '2027-01-01' }), sayCell({ expr: '1 < 2' })]).toEqual([
      'DE', 'DE, AT', '5', 'false', 'more than 500.00 and at most 5000.00', 'at least 1', 'less than 2027-01-01', '1 < 2',
    ])
  })
})
