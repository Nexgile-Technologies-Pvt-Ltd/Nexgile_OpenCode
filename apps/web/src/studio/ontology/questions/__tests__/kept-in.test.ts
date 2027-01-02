import { describe, expect, test } from 'bun:test'
import { KEPT_IN } from '@nexgile/agent-spec/schema'
import { waysOfDays } from '../digit-days'
import { waysOfKeeping, withKeeping } from '../kept-in'

const NET = { type: 'integer', title: 'Net', column: 'NETTO_CT', minimum: 0, examples: [4711], agents_may: ['show', 'add_up'], tax: 'excluded' }

describe('a column that its source could keep in cents', () => {
  test('is a whole number or an amount, and its smallest coin needs a currency', () => {
    expect(waysOfKeeping(NET).slice(0, 3)).toEqual(['hundredths', 'thousands', 'millions'])
    expect([...waysOfKeeping({ type: 'string', format: 'decimal', currency: 'EUR' })].sort()).toEqual([...KEPT_IN].sort())
    expect([{ currency_field: 'waers' }, { currency_field: 'order.waers' }, { kept_in: 'minor_units' }].map((more) => waysOfKeeping({ type: 'string', format: 'decimal', ...more }).includes('minor_units'))).toEqual([true, false, true])
    for (const field of [{ type: 'string' }, { type: 'string', format: 'date' }, { type: 'boolean' }, {}, { ...NET, enum: [1, 2] }, { ...NET, unit: 'kg' }, { ...NET, unit_field: 'uom' }]) expect(waysOfKeeping(field)).toEqual([])
    // and what is kept in cents is no day
    expect(waysOfDays({ type: 'string', format: 'decimal', kept_in: 'hundredths' })).toEqual([])
  })
  test('has its amounts in full once somebody has said it, and is what it was when that is taken back', () => {
    const full = withKeeping(NET, 'hundredths', null)
    expect(full).toEqual({ type: 'string', format: 'decimal', kept_in: 'hundredths', title: 'Net', column: 'NETTO_CT', agents_may: ['show', 'add_up'], tax: 'excluded' })
    expect(withKeeping(full, 'thousands', NET)).toEqual({ ...full, kept_in: 'thousands' })
    expect(withKeeping({ ...full, title: 'Net amount' }, null, NET)).toEqual({ ...NET, title: 'Net amount' })
    // nobody knows here what the source has
    expect(withKeeping(full, null, null)).toEqual({ type: 'string', format: 'decimal', title: 'Net', column: 'NETTO_CT', agents_may: ['show', 'add_up'], tax: 'excluded' })
  })
})
