/** A few rows of the made-up company, small enough to count by hand. */
import type { Rows } from './memory.ts'

/** `[order_no, buyer_no, ordered_on, state, channel, currency, net_amount]` */
export const order = (order_no: string, buyer_no: string, ordered_on: string | null, state: string, channel: string, currency: string | null, net_amount: string | null, more: Record<string, string | null> = {}) => ({ order_no, buyer_no, ordered_on, state, channel, currency, net_amount, sent_on: null, shipping: '0', weight: null, ...more })
export const letter = (id: string, claim_no: string, client_ref: string | null, reason: string, written_at: string, stars: string | null = null, order_ref: string | null = null) => ({ id, claim_no, client_ref, reason, written_at, stars, order_ref })
export const rate = (month: string, euros: string, currency = 'USD', kind = 'M') => ({ month, currency, euros, kind })

export const rows = (): Rows => ({
  account: [
    { account_no: '1', region: 'North', country: 'DE', is_test: 'false', since: '2020-01-01' },
    { account_no: '2', region: 'South', country: 'DE', is_test: 'false', since: '2021-01-01' },
    { account_no: '3', region: 'North', country: 'AT', is_test: 'true', since: '2022-01-01' },
    { account_no: '4', region: null, country: 'FR', is_test: 'false', since: '2023-01-01' },
  ],
  buyer: [{ buyer_no: '1', country: 'DE' }, { buyer_no: '2', country: 'AT' }, { buyer_no: '3', country: 'AT' }, { buyer_no: '9', country: 'IT' }],
  order: [
    order('100', '1', '2026-10-05', 'done', 'web', 'EUR', '100.10'),
    order('101', '1', '2026-10-31', 'done', 'shop', 'USD', '200.00'),
    order('102', '2', '2026-11-01', 'open', 'web', 'USD', '200.00'),
    order('103', '2', '2026-11-15', 'cancelled', 'web', 'EUR', '999.99'),
    order('104', '3', '2026-11-20', 'done', 'web', 'EUR', '50'),
    // an account that the CRM does not have
    order('105', '9', '2026-12-24', 'done', 'shop', 'EUR', '7.77'),
  ],
  'order-line': [
    { order_no: '100', line_no: '1', product_no: 'A', pieces: '2', net_amount: '80.10' }, { order_no: '100', line_no: '2', product_no: 'B', pieces: '1', net_amount: '20' },
    { order_no: '101', line_no: '1', product_no: 'A', pieces: '5', net_amount: '200' }, { order_no: '102', line_no: '1', product_no: 'B', pieces: '3', net_amount: '200' },
    { order_no: '103', line_no: '1', product_no: 'B', pieces: '100', net_amount: '999.99' }, { order_no: '104', line_no: '1', product_no: 'A', pieces: '1', net_amount: '50' },
  ],
  article: [{ product_no: 'A', group: 'desk', cost: '10.50' }, { product_no: 'B', group: 'floor', cost: '20' }],
  letter: [
    letter('1', '70', '1', 'broken', '2026-10-06 10:00', '4', '100'),
    letter('2', '70', '1', 'broken', '2026-11-02 10:00', null, '100'),
    letter('3', '71', '4', 'late', '2026-11-03 09:00', '1'),
    letter('4', '72', null, 'late', '2026-12-01 09:00', '5'),
  ],
  rate: [rate('2026-10-01', '0.90'), rate('2026-11-01', '0.80'), rate('2026-12-01', '0.70'), rate('2026-10-01', '0.11', 'USD', 'B')],
  target: [{ month: '2026-10-01', region: 'North', euros: '1000' }, { month: '2026-11-01', region: 'South', euros: '100' }, { month: '2026-11-01', region: 'West', euros: '5' }],
})
