import { describe, expect, test } from 'bun:test'
import { waysOfDays } from '../digit-days'
import { canBeRate, firstRate, rateOf, rateSaid, withRate } from '../rate-of-row'

const KURS = { type: 'string', format: 'decimal', title: 'Exchange rate', column: 'KURSF', agents_may: ['show', 'add_up'] }
const isField = (name: string) => ['waers', 'hwaer', 'EUR2'].includes(name)

describe('a column that could be the exchange rate of its row', () => {
  test('is an amount of which nobody has said the currency, the tax or the unit', () => {
    expect([KURS, { ...KURS, kept_in: 'thousandths' }, { ...KURS, rate: { from: 'waers', to: 'EUR' } }].map(canBeRate)).toEqual([true, true, true])
    for (const field of [{ type: 'string' }, { type: 'integer' }, { ...KURS, currency: 'EUR' }, { ...KURS, currency_field: 'waers' }, { ...KURS, tax: 'included' }, { ...KURS, unit: 'kg' }, { ...KURS, unit_field: 'uom' }, { ...KURS, enum: ['1', '2'] }]) expect(canBeRate(field)).toBe(false)
    expect(waysOfDays({ ...KURS, rate: { from: 'waers', to: 'EUR' } })).toEqual([])
  })
  test('is said from the side of the amount, whichever way round the source has it', () => {
    for (const [rate, said] of [
      [{ from: 'waers', to: 'EUR' }, { way: 'times', of: 'waers', into: 'EUR' }],
      [{ from: 'EUR', to: 'waers' }, { way: 'divided', of: 'waers', into: 'EUR' }],
      [{ from: 'waers', to: 'hwaer' }, { way: 'times', of: 'waers', into: 'hwaer' }],
      [{ from: 'waers', to: '' }, { way: 'times', of: 'waers', into: '' }],
      [{ from: 'USD', to: 'EUR' }, { way: 'times', of: 'USD', into: 'EUR' }],
    ] as const) {
      expect(rateSaid(rate, isField)).toEqual(said)
      expect(rateOf(said)).toEqual(rate)
    }
    expect(rateSaid({ from: 'waers', to: 'hwaer' }, isField, 'divided')).toEqual({ way: 'divided', of: 'hwaer', into: 'waers' })
    expect(rateSaid(undefined, isField)).toBeNull()
  })
  test('is never added up once somebody has said it, and is what it was when that is taken back', () => {
    const said = { way: 'divided', of: 'waers', into: 'EUR' } as const
    expect(withRate(KURS, said)).toEqual({ ...KURS, agents_may: ['show'], rate: { from: 'EUR', to: 'waers' } })
    expect(withRate({ ...KURS, agents_may: ['add_up'] }, said).agents_may).toEqual(['show'])
    expect(withRate({ ...KURS, agents_may: 'never' }, said).agents_may).toBe('never')
    expect(withRate({ ...KURS, rate: { from: 'waers', to: 'EUR' } }, null)).toEqual(KURS)
  })
  test('begins with the currencies that the table names already', () => {
    const columns = [{ name: 'waers' }, { name: 'region' }]
    expect(firstRate({ net: { currency_field: 'waers' }, tax: { currency_field: 'waers' }, net_eur: { currency: 'EUR' } }, columns)).toEqual({ way: 'times', of: 'waers', into: 'EUR' })
    expect(firstRate({ net: { currency_field: 'order.waers' }, a: { currency: 'EUR' }, b: { currency: 'USD' } }, columns)).toEqual({ way: 'times', of: '', into: '' })
  })
})
