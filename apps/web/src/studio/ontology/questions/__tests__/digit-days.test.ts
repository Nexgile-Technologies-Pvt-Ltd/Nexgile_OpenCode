import { describe, expect, test } from 'bun:test'
import { waysOfDays, withDays } from '../digit-days'

const NUMBER = { type: 'integer', title: 'Billed', column: 'REDAT', minimum: 0, examples: [20261104], agents_may: ['show', 'add_up'], also: ['invoice day'] }

describe('a column that could hold days as digits', () => {
  test('is a whole number, an amount without a currency, a text, or a day', () => {
    const ways = (field: Record<string, unknown>) => waysOfDays(field).map(([, day]) => day)
    expect([ways(NUMBER), ways({ type: 'string', format: 'decimal' }), ways({ type: 'string' }), ways({ type: 'string', format: 'date' })]).toEqual([['20261104'], ['20261104'], ['20261104', '2026-11-04'], ['20261104', '2026-11-04']])
    for (const field of [{ type: 'boolean' }, { type: 'array' }, {}, { type: 'string', enum: ['A'] }, { type: 'string', format: 'decimal', currency: 'EUR' }, { type: 'string', format: 'decimal', currency_field: 'waers' }, { type: 'string', format: 'date-time' }, { type: 'string', format: 'email' }]) expect([field, ways(field)]).toEqual([field, []])
  })
  test('is a day once somebody has said it: its words stay, and nobody adds it up', () => {
    expect(withDays(NUMBER, 'yyyymmdd', null)).toEqual({ type: 'string', format: 'date', nullable: true, written: 'yyyymmdd', title: 'Billed', column: 'REDAT', also: ['invoice day'], agents_may: ['show'] })
    expect(withDays({ type: 'integer', agents_may: ['add_up'] }, 'yyyymmdd', null)).not.toHaveProperty('agents_may')
    expect(withDays({ type: 'string', personal: true, agents_may: 'never' }, 'yyyy-mm-dd', null)).toMatchObject({ personal: true, agents_may: 'never', written: 'yyyy-mm-dd' })
    // another way of writing it
    expect(withDays(withDays({ type: 'string' }, 'yyyymmdd', null), 'yyyy-mm-dd', { type: 'string' })).toEqual({ type: 'string', format: 'date', nullable: true, written: 'yyyy-mm-dd' })
  })
  test('is what it was when somebody takes that back, with the words that came meanwhile', () => {
    const day = { ...withDays(NUMBER, 'yyyymmdd', null), title: 'Invoice day' }
    expect(withDays(day, null, NUMBER)).toEqual({ type: 'integer', minimum: 0, examples: [20261104], title: 'Invoice day', column: 'REDAT', also: ['invoice day'], agents_may: ['show'] })
    // nobody knows here what the source has: by now it gives real days
    expect(withDays({ type: 'string', format: 'date', nullable: true, written: 'yyyymmdd', title: 'Day' }, null, null)).toEqual({ type: 'string', format: 'date', nullable: true, title: 'Day' })
  })
})
