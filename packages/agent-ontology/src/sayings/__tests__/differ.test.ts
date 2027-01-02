import { describe, expect, test } from 'bun:test'
import { compareTexts, isSameTerm, Terms } from '../index.ts'

describe('two sentences about the same word', () => {
  const differs: [first: string, second: string, by: string][] = [
    ['One with a paid order in the last 90 days.', 'Customer with an order in the last 12 months.', '12 months'],
    ['Paid within 30 days.', 'Bezahlt innerhalb von 14 Tagen.', '14 Tagen'],
    ['An order above 5,000 EUR.', 'An order above 10,000 EUR.', '10,000 EUR'],
    ['The net amount of all orders.', 'The gross amount of all orders.', 'gross'],
    ['Der Nettobetrag, netto.', 'Alles brutto.', 'brutto'],
    ['All orders without returns.', 'All orders with returns.', 'with returns'],
    ['All orders, including returns.', 'All orders without returns.', 'without returns'],
    ['Somebody with more than 5 orders.', 'Somebody with more than 10 orders.', '10 orders'],
    ['At least 20 % off.', 'At least 30 % off.', '30 %'],
  ]
  for (const [first, second, by] of differs) test(`"${second}" is not "${first}"`, () => expect(compareTexts(first, second)).toEqual({ is: 'differs', by }))

  const same: [first: string, second: string][] = [
    ['A customer with a paid order.', 'Customer with a paid order'],
    ['  ONE who   bought something. ', 'one who bought something'],
  ]
  for (const [first, second] of same) test(`"${second}" says what "${first}" says`, () => expect(compareTexts(first, second)).toEqual({ is: 'same' }))

  // no program knows these, and it must not guess
  const nobodyKnows: [first: string, second: string][] = [
    ['A customer with an order.', 'A customer who paid.'],
    ['One with an order in the last 90 days.', 'One with an order in the last three months, who has paid.'],
    ['Turnover since 2024.', 'Turnover since 2025.'],
    ['Free of charge for 30 days, paid after 14 days.', 'Paid after 14 days.'],
    ['The net amount, and beside it the gross one.', 'The gross amount.'],
    ['An invoice of the version 3.', 'An invoice of the version 4.'],
    ['Order of 3 March.', 'Order of 4 March.'],
  ]
  for (const [first, second] of nobodyKnows) test(`nobody can tell "${second}" from "${first}" without knowing what it means`, () => expect(compareTexts(first, second)).toBeNull())
  test('ninety days and three months are as good as the same', () => expect(compareTexts('In the last 90 days.', 'In the last three months, paid.')).toBeNull())
})

describe('the same word', () => {
  for (const [one, other] of [['active customer', 'Active customers'], ['aktiver Kunde', 'aktive Kunden'], ['Café', 'cafe'], ['key_account', 'key account'], ['country', 'countries']] as const) test(`"${one}" and "${other}"`, () => expect(isSameTerm(one, other)).toBe(true))
  for (const [one, other] of [['customer', 'active customer'], ['customer, active', 'active customer'], ['order', 'return'], ['', ''], ['!', '?']] as const) test(`not "${one}" and "${other}"`, () => expect(isSameTerm(one, other)).toBe(false))
})

test('among many terms those are found that are the same as one, and no other', () => {
  const words = ['customer', 'customers', 'Kunde', 'Kunden', 'aktiver', 'aktive', 'country', 'countries', 'Café', 'cafe', 'orders_old', 'ordersOld', 'bus', 'buses', 'ties', 'tie', '売上', 'net', 's', 'es', '12', '', ' - ']
  const all = [...words, ...words.flatMap((one) => ['sales', 'old', 'Kunden'].map((other) => `${one} ${other}`)), `${'long '.repeat(60)}customer`, `${'long '.repeat(60)}customers`]
  const terms = new Terms<string>()
  for (const one of all) terms.add(one, one)
  const found = Object.fromEntries(all.map((one) => [one, terms.same(one).toSorted()]))
  expect(found).toEqual(Object.fromEntries(all.map((one) => [one, [...new Set(all)].filter((other) => isSameTerm(one, other)).toSorted()])))
  expect([found.customer, found[''], found['countries']]).toEqual([['customer', 'customers'], [], ['countries', 'country']])
})
