/** What a company divides by itself is not divided twice: a formula over cents becomes one over the amounts in full (#2215). */
import { describe, expect, test } from 'bun:test'
import { textFor, textInFull } from '../kept.ts'

const amount = (kept_in: string, more: object = {}) => ({ type: 'string', format: 'decimal', kept_in, ...more }) as never
const fields = {
  net_ct: amount('hundredths', { currency: 'EUR' }), cost: amount('hundredths', { currency: 'EUR', column: 'KOSTEN_CT' }), plan: amount('thousands', { currency: 'EUR' }), paid: amount('minor_units', { currency_field: 'currency' }), spend: amount('millionths'),
  net: { type: 'string', format: 'decimal' } as never, pieces: { type: 'integer' } as never, discount_pct: { type: 'integer' } as never, currency: { type: 'string' } as never, status: { type: 'string' } as never, ordered: { type: 'string', format: 'date' } as never,
}
const FORMULAS: Record<string, string> = {
  'sum(net_ct) / 100': 'sum(net_ct)', 'sum(net_ct) / 100.0': 'sum(net_ct)', 'sum(net_ct / 100)': 'sum(net_ct)', 'sum(net_ct) * 0.01': 'sum(net_ct)', '0.01 * sum(net_ct)': 'sum(net_ct)', 'sum(net_ct)': 'sum(net_ct)', 'average(net_ct) / 100': 'average(net_ct)',
  '(sum(net_ct) - sum(cost)) / 100': 'sum(net_ct) - sum(cost)', 'sum(net_ct - cost) / 100': 'sum(net_ct - cost)', 'sum(net_ct) / 100 - sum(net)': 'sum(net_ct) - sum(net)', 'sum(pieces * net_ct) / 100': 'sum(pieces * net_ct)', 'sum(net_ct) / 100 / count()': 'sum(net_ct) / count()', 'sum(net_ct) / count() / 100': 'sum(net_ct) / count()',
  // in thousands of euros, which somebody meant
  'sum(net_ct) / 100000': 'sum(net_ct) / 1000', 'sum(net_ct) / 100 / 1000': 'sum(net_ct) / 1000', 'sum(plan) * 1000': 'sum(plan)', 'sum(plan) / 1000': 'sum(plan) / 1000000', 'sum(plan)': 'sum(plan)', 'sum(spend) / 1000000': 'sum(spend)', 'sum(paid) / 100': 'sum(paid)',
  // a share stays one, whatever both are kept in
  '100 * sum(cost) / sum(net_ct)': '100 * sum(cost) / sum(net_ct)', 'sum(cost) / sum(net_ct) * 100': 'sum(cost) / sum(net_ct) * 100', 'sum(net_ct * discount_pct / 100)': 'sum(net_ct * discount_pct / 100)', 'sum(net_ct) * 19 / 100': 'sum(net_ct) * 19 / 100',
  // two that are not kept in the same say what they said before, also where that was a mistake
  'sum(net) - sum(net_ct)': 'sum(net) - sum(net_ct) * 100', 'sum(plan) * 1000 - sum(net_ct) / 100': 'sum(plan) - sum(net_ct)',
  'count(net_ct > 10000)': 'count(net_ct > 100)', 'count(net_ct > 9999 and status == "sent")': 'count(net_ct > 99.99 and status == "sent")', 'count(net_ct / 100 > 100)': 'count(net_ct > 100)', 'count(one_of(net_ct, 100, 250))': 'count(one_of(net_ct, 1, 2.5))', 'count(not is_missing(net_ct))': 'count(not is_missing(net_ct))', 'sum(pieces) / 100': 'sum(pieces) / 100', 'count(net_ct == 0)': 'count(net_ct == 0)',
  'sum(KOSTEN_CT) / 100': 'sum(KOSTEN_CT)', 'count(net_ct > net * 100)': 'count(net_ct > net)', 'sum(nobody) / 100': 'sum(nobody) / 100', 'sum(net_ct / ': 'sum(net_ct / ', 'count(net_ct >= -500)': 'count(net_ct >= -5)',
}
describe('a formula over the amounts in full', () => {
  test.each(Object.entries(FORMULAS))('%s', (raw, wanted) => expect(textInFull(raw, fields)).toBe(wanted))
  test('what has nothing to do with it stays as it is written', () => {
    expect(textInFull('sum( net )/100', fields)).toBe('sum( net )/100')
    expect(textInFull('sum( net_ct )/100', { net_ct: { type: 'integer' } as never })).toBe('sum( net_ct )/100')
  })
  test('and back again, for a map that has the cents until somebody says it', () => {
    const cents = { ...fields, net_ct: { type: 'integer' } as never }
    const back = { 'sum(net_ct)': 'sum(net_ct) / 100', 'sum(net_ct) / count()': 'sum(net_ct) / count() / 100', '100 * sum(cost) / sum(net_ct)': '100 * sum(cost) / sum(net_ct) * 100', 'count(net_ct > 99.5)': 'count(net_ct > 9950)', 'sum(cost)': 'sum(cost)', 'sum(net_ct) / 1000': 'sum(net_ct) / 100000' }
    expect(Object.fromEntries(Object.keys(back).map((one) => [one, textFor(one, fields, cents)]))).toEqual(back)
    expect(textFor('sum(net_ct) / 100', cents, fields)).toBe('sum(net_ct)')
  })
})
