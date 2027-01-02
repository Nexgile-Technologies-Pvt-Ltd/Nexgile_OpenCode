import { describe, expect, test } from 'bun:test'
import type { DataSchema } from '@nexgile/agent-spec/schema'
import { moneyIn, numbersIn, textsOf } from '../said-amounts.ts'

test('what somebody has written in sentences is a text of its own, beside what a system says in its own way', () => {
  expect(textsOf({ amount: '12.50', note: 'Weight 1.234 kg,\nby rail', lines: [{ weight: '1.234' }, { weight: ' ', count: 3, is: true, of: null }] })).toEqual(['Weight 1.234 kg,\nby rail', '12.50\n1.234'])
  expect(textsOf('03/04/2027')).toEqual(['03/04/2027'])
  for (const value of [null, undefined, 3, '', {}, [' ']]) expect(textsOf(value)).toEqual([])
})

describe('the numbers of a text', () => {
  const says = (text: string, amount: string) => expect({ text, has: numbersIn(text).has(amount) }).toEqual({ text, has: true })
  const not = (text: string, amount: string) => expect({ text, has: numbersIn(text).has(amount) }).toEqual({ text, has: false })

  test('are found in every way in which people write an amount', () => {
    for (const text of ['1,234.50', '1.234,50', '1 234,50', '1\u00a0234,50', '1\u202f234.5', "1'234.50", '1’234.50', '1234.5', '01234.50', '€1,234.50.', '(1234.50)', '-1234.50', 'EUR1234.50/Monat', 'EUR 1234.50', '1234.50EUR', '1234.50 EUR', '=1234.50;', '"amount":"1234.50"', '1.234,50 €, bitte']) says(text, '1234.5')
    for (const text of ['40', '40.00', '40,00', '"40"', '40,-', '40.', 'über 40 Euro']) says(text, '40')
    says('1,234,567.00', '1234567')
    says('1.234.567', '1234567')
    says('0.5', '0.5')
    says('.5 and 0,05', '0.05')
  })

  test('with one sign before three digits are read in both ways: nobody knows which was meant', () => {
    for (const amount of ['1234', '1.234']) for (const text of ['1.234', '1,234']) says(text, amount)
  })

  test('hold no number that the text does not say', () => {
    not('1,234.50', '234.5')
    not('1,234.50', '1234')
    not('12.00', '1200')
    not('R-12', '1')
    not('2027-01-04', '20270104')
    not('no number', '0')
    // numbers of records, dates, times and shares are no amounts
    for (const text of ['INV-12', 'R12', 'invoice/12', '#12', 'v12', '12-34', '12/2027', '12:30', '09:12', '2027-12-01', '12.12.2027', '12 %', '12%', '12_a', 'Straße12', '12b4']) not(text, '12')
    for (const text of ['Invoice 12', '12 items', '12-', '- 12', '12,-']) says(text, '12')
    not('140', '40')
    not('40.01', '40')
  })

  test('are found quickly in a long text', () => {
    const text = `${'9 999 '.repeat(100_000)}${'1.'.repeat(100_000)}${"7'".repeat(100_000)}`
    const began = performance.now()
    numbersIn(text)
    expect(performance.now() - began).toBeLessThan(2_000)
  })
})

test('the money of an input is what its schema calls money, also in lists and below other fields', () => {
  const money = { type: 'string', format: 'decimal', currency: 'EUR' } as DataSchema
  const schema = {
    type: 'object',
    properties: {
      amount: money, count: { type: 'string', format: 'decimal' }, id: { type: 'string' }, currency: { type: 'string' }, other: { type: 'string', format: 'decimal', currency_field: 'currency' },
      lines: { type: 'array', maxItems: 9, items: { type: 'object', properties: { net: money, text: { type: 'string' } } } },
    },
  } as unknown as DataSchema
  expect(moneyIn(schema, { amount: '-5.00', count: '7', id: '8', currency: 'USD', other: '0009.10', lines: [{ net: '1.50', text: '2' }, { net: '3' }, {}] })).toEqual(['5', '9.1', '1.5', '3'])
  expect(moneyIn(schema, { id: '8' })).toEqual([])
  expect(moneyIn(schema, null)).toEqual([])
  expect(moneyIn(money, '12.00')).toEqual(['12'])
})
