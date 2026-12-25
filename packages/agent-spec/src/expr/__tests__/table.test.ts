import { describe, expect, test } from 'bun:test'
import { checkExpression, checkValue, decide } from '../index.ts'
import type { CheckedExpression, DecisionTable, ExprTypes } from '../index.ts'

const types: ExprTypes = { input: { kind: 'object', fields: { amount: { type: { kind: 'decimal' }, optional: true }, country: { type: { kind: 'text' } } } } }
const expr = (text: string): CheckedExpression => {
  const { expression, errors } = checkExpression(text, types)
  if (!expression) throw new Error(errors[0]!.message)
  return expression
}
const row = (id: string, when: string | null, by: string) => ({ id, when: when === null ? [] : [expr(when)], gives: checkValue({ by, of: '${input.amount}' }, types).value! })
const table = (fits: DecisionTable['fits'], ...rows: DecisionTable['rows'][number][]): DecisionTable => ({ fits, rows })
const values = (amount: unknown, country = 'DE') => ({ input: { amount, country } })

const small = row('r1', '${input.amount} < 500', 'clerk')
const large = row('r2', '${input.amount} >= 500', 'lead')
const german = row('r3', '${input.country} == "DE"', 'desk')
const rest = row('r4', null, 'head')

describe('decide', () => {
  test('exactly one row fits: its id and its results', () => {
    expect(decide(table('one', small, large), values('499.99'))).toEqual({ ok: true, row: 'r1', gives: { by: 'clerk', of: '499.99' } })
    expect(decide(table('one', small, large), values('500'))).toEqual({ ok: true, row: 'r2', gives: { by: 'lead', of: '500' } })
  })
  test('no row, or more than one, is an error that names the rows', () => {
    expect(decide(table('one', small), values('500'))).toMatchObject({ ok: false, code: 'no_row', rows: [] })
    expect(decide(table('one', small, large, german), values('1'))).toMatchObject({ ok: false, code: 'several_rows', rows: ['r1', 'r3'] })
    expect(decide(table('one'), values('1'))).toMatchObject({ ok: false, code: 'no_row' })
    expect(decide(table('first'), values('1'))).toMatchObject({ ok: false, code: 'no_row' })
  })
  test('the first row that fits decides, and the ones below are not asked', () => {
    expect(decide(table('first', small, german, rest), values('1'))).toMatchObject({ ok: true, row: 'r1' })
    expect(decide(table('first', small, german, rest), values('900'))).toMatchObject({ ok: true, row: 'r3' })
    expect(decide(table('first', small, german, rest), values('900', 'AT'))).toMatchObject({ ok: true, row: 'r4' })
  })
  test('a condition with an error stops the table, also when another row fits', () => {
    expect(decide(table('one', german, small), values(null))).toMatchObject({ ok: false, code: 'row_failed', rows: ['r1'], problem: { code: 'missing' } })
    expect(decide(table('first', small, rest), values(null))).toMatchObject({ ok: false, code: 'row_failed', rows: ['r1'] })
    const text = row('r5', null, 'about ${input.amount}')
    expect(decide(table('first', text), values(null))).toMatchObject({ ok: false, code: 'row_failed', rows: ['r5'], problem: { code: 'missing' } })
  })
  test('a result that is only a missing value is left out, and the output of the rule decides whether it may be', () => {
    expect(decide(table('first', german), values(null))).toEqual({ ok: true, row: 'r3', gives: { by: 'desk' } })
  })
})
