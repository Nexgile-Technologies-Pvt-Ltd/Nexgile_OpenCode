/**
 * A made-up shop with four tables. Its rows hold what makes a translation go wrong: empty values, texts without a letter, times at midnight and a second
 * before it, negative amounts, and zeros. They are the same in every run.
 */
import type { ColumnKind } from '../../src/from-sql/describe.ts'

export const TODAY = '2027-01-15'

type Value = string | number | boolean | null
export type Row = Readonly<Record<string, Value>>
export interface Table { columns: Readonly<Record<string, { kind: ColumnKind; type: string; isFilled?: true }>>; rows: readonly Row[] }

/** Numbers by chance that are the same each time (Park and Miller). */
function chance(seed: number): (below: number) => number {
  let at = seed
  return (below) => { at = (at * 48_271) % 2_147_483_647; return at % below }
}
const one = <Of>(next: (below: number) => number, list: readonly Of[]): Of => list[next(list.length)]!
const cents = (amount: number): string => (amount / 100).toFixed(2)
const dayFrom = (start: string, days: number): string => new Date(Date.parse(`${start}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)

function customers(): Row[] {
  const next = chance(11)
  return Array.from({ length: 30 }, (_, at) => ({
    id: at + 1, name: `Customer ${at + 1}`, segment: one(next, ['company', 'company', 'person', 'person', 'school', null, '']), country: one(next, ['DE', 'DE', 'AT', 'CH', 'FR']),
    since: dayFrom('2024-01-01', next(1000)), left_on: next(4) === 0 ? dayFrom('2026-10-01', next(120)) : null, 'Credit limit': next(5) === 0 ? null : cents(next(50) * 10_000),
  }))
}
function products(): Row[] {
  const next = chance(23)
  return Array.from({ length: 12 }, (_, at) => ({
    id: at + 1, name: `Product ${at + 1}`, 'größe': one(next, ['S', 'M', 'L', 'XL "wide"', null]), category: one(next, ['Books', 'Toys', 'Garden', "Children's", null]),
    price: cents(500 + next(20_000)), active: next(5) === 0 ? null : next(3) > 0, stock: next(6) === 0 ? null : next(40) - 2,
  }))
}
function orders(): Row[] {
  const next = chance(42)
  return Array.from({ length: 120 }, (_, at) => {
    const day = dayFrom('2026-09-20', next(125))
    const isOpen = next(10) === 0
    return {
      id: at + 1, customer_id: next(12) === 0 ? null : 1 + next(30), state: one(next, ['paid', 'paid', 'paid', 'sent', 'sent', 'cancelled', 'returned', 'open', null, '']), country: one(next, ['DE', 'DE', 'AT', 'CH', 'FR', null]),
      channel: one(next, ['web', 'web', 'shop', 'phone', 'Web', null]), ordered_at: next(40) === 0 ? null : `${day} ${one(next, ['00:00:00', '23:59:59', '08:15:00', '12:30:00', '17:45:10'])}`, ordered_on: next(40) === 0 ? null : day,
      shipped_on: isOpen || next(5) === 0 ? null : dayFrom(day, next(9)), paid_on: next(4) === 0 ? null : dayFrom(day, next(30)),
      total: next(15) === 0 ? null : cents(next(60_000) - 2_000), net: cents(next(50_000)), discount: next(3) === 0 ? null : cents(next(4_000)), tax: cents(next(8_000)), shipping: next(4) === 0 ? '0.00' : cents(490),
      is_gift: next(6) === 0 ? null : next(4) === 0, items: next(20) === 0 ? null : 1 + next(9), priority: next(4),
    }
  })
}
function lines(): Row[] {
  const next = chance(77)
  return Array.from({ length: 300 }, (_, at) => ({
    id: at + 1, order_id: 1 + next(120), product_id: 1 + next(12), quantity: next(20) === 0 ? null : 1 + next(6), unit_price: cents(300 + next(15_000)), cost: next(7) === 0 ? null : cents(200 + next(9_000)),
    returned: next(8) === 0 ? null : next(6) === 0, weight_g: next(3_000),
  }))
}

const id = { kind: 'integer', type: 'integer', isFilled: true } as const
const text = { kind: 'text', type: 'text' } as const
const money = { kind: 'decimal', type: 'numeric(12,2)' } as const
const whole = { kind: 'integer', type: 'integer' } as const
const date = { kind: 'date', type: 'date' } as const
const flag = { kind: 'boolean', type: 'boolean' } as const

export const SHOP: Readonly<Record<'customers' | 'products' | 'orders' | 'order_lines', Table>> = {
  customers: { columns: { id, name: { ...text, isFilled: true }, segment: text, country: { ...text, isFilled: true }, since: { ...date, isFilled: true }, left_on: date, 'Credit limit': money }, rows: customers() },
  products: { columns: { id, name: { ...text, isFilled: true }, 'größe': text, category: text, price: { ...money, isFilled: true }, active: flag, stock: whole }, rows: products() },
  orders: {
    columns: {
      id, customer_id: whole, state: text, country: text, channel: text, ordered_at: { kind: 'moment', type: 'timestamp' }, ordered_on: date, shipped_on: date, paid_on: date, total: money, net: { ...money, isFilled: true }, discount: money,
      tax: { ...money, isFilled: true }, shipping: { ...money, isFilled: true }, is_gift: flag, items: whole, priority: { ...whole, isFilled: true },
    },
    rows: orders(),
  },
  order_lines: { columns: { id, order_id: id, product_id: id, quantity: whole, unit_price: { ...money, isFilled: true }, cost: money, returned: flag, weight_g: { ...whole, isFilled: true } }, rows: lines() },
}

type Shop = typeof SHOP
const withValues = (change: (value: Value) => Value): Shop =>
  Object.fromEntries(Object.entries(SHOP).map(([name, { columns, rows }]) => [name, { columns, rows: rows.map((row) => Object.fromEntries(Object.entries(row).map(([column, value]) => [column, change(value)]))) }])) as unknown as Shop
/** The same rows with nothing instead of a text without a letter. */
export const FILLED_SHOP = withValues((value) => (value === '' ? null : value))
/** And with "web" written in one way. */
export const TIDY_SHOP = withValues((value) => (value === '' ? null : value === 'Web' ? 'web' : value))
