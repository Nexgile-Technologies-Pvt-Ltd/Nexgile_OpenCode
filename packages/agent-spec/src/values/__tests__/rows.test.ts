import { expect, test } from 'bun:test'
import { insideOf, meaningOf, MOST_ROWS, nameOf, rowsOf, wayOf, wayToList, type Fields } from '../rows.ts'

const titled = (titles: Record<string, string>): Fields => ({ titles, forms: {} })
const lines = (value: unknown, titles: Record<string, string> = {}) => rowsOf(value, titled(titles)).rows.map(({ name, value: one, empty }) => (empty ? [name, one, empty] : [name, one]))

test('each value has a line with its way from the outside to the inside', () => {
  expect(lines({ invoice: 'INV-1', lines: [{ sku: 'A', price: '3.00' }, { sku: 'B', price: '5.00' }], paid: false, note: null })).toEqual([
    ['invoice', 'INV-1'], ['lines › 1 › sku', 'A'], ['lines › 1 › price', '3.00'], ['lines › 2 › sku', 'B'], ['lines › 2 › price', '5.00'], ['paid', false], ['note', null],
  ])
})

test('the package names the fields, also those of the entries of a list', () => {
  const titles = { invoice: 'Invoice', 'lines.price': 'Price' }
  expect(lines({ invoice: 'INV-1', lines: [{ sku: 'A', price: '3.00' }] }, titles)).toEqual([['Invoice', 'INV-1'], ['lines › 1 › sku', 'A'], ['lines › 1 › Price', '3.00']])
  expect(nameOf(['constructor'], titled({}))).toBe('constructor')
})

test('short lists stand in one line, and texts of a list each in their own', () => {
  expect(lines({ tags: ['a', 'b'], sizes: [1, 2], texts: ['one\ntwo', 'b'], none: [], nothing: {} })).toEqual([['tags', 'a, b'], ['sizes', '1, 2'], ['texts › 1', 'one\ntwo'], ['texts › 2', 'b'], ['none', null, 'list'], ['nothing', null, 'group']])
  // a comma in a text would look like two of them
  expect(lines(['a, b', 'c'])).toEqual([['1', 'a, b'], ['2', 'c']])
  // and so would one with nothing in it, with a space at its end, or with a sign that nobody sees
  for (const odd of ['', 'b ', ' b', 'b\u200b', 'b\t']) expect(lines(['a', odd])).toEqual([['1', 'a'], ['2', odd]])
})

test('a value alone has no name, and nothing has no line', () => {
  expect(lines('text')).toEqual([['', 'text']])
  expect(lines(0)).toEqual([['', 0]])
  for (const nothing of [null, undefined, {}]) expect(lines(nothing)).toEqual([])
})

test('more than a page can hold is cut, and what is nested without an end is written down', () => {
  const many = rowsOf(Object.fromEntries(Array.from({ length: MOST_ROWS + 5 }, (_, i) => [`f${i}`, i])))
  expect([many.rows.length, many.isCut]).toEqual([MOST_ROWS, true])
  expect(rowsOf(Object.fromEntries(Array.from({ length: MOST_ROWS }, (_, i) => [`f${i}`, i]))).isCut).toBe(false)
  let deep: unknown = 'end'
  for (let i = 0; i < 5000; i++) deep = { a: deep }
  expect(rowsOf(deep).rows).toHaveLength(1)
})

const FIELDS: Fields = {
  titles: { lines: 'Lines', 'lines.price': 'Price' },
  forms: {
    total: { format: 'decimal', currency: 'EUR', currencyField: null }, 'lines.price': { format: 'decimal', currency: null, currencyField: 'in' },
    at: { format: 'date-time', currency: null, currencyField: null }, weights: { format: 'decimal', currency: null, currencyField: null },
  },
}

test('an amount has its currency from the package or from the field beside it, and each decimal of a list a line of its own', () => {
  expect(rowsOf({ total: '1.250', lines: [{ price: '2.5', in: 'KWD' }, { price: '3' }], at: '2026-12-25T23:30:00Z', weights: ['1.5', '2'], note: '1.250' }, FIELDS).rows).toEqual([
    { name: 'total', value: '1.250', as: { format: 'decimal', currency: 'EUR' } },
    { name: 'Lines › 1 › Price', value: '2.5', as: { format: 'decimal', currency: 'KWD' } },
    { name: 'Lines › 1 › in', value: 'KWD' },
    { name: 'Lines › 2 › Price', value: '3', as: { format: 'decimal', currency: null } },
    { name: 'at', value: '2026-12-25T23:30:00Z', as: { format: 'date-time', currency: null } },
    { name: 'weights › 1', value: '1.5', as: { format: 'decimal', currency: null } },
    { name: 'weights › 2', value: '2', as: { format: 'decimal', currency: null } },
    { name: 'note', value: '1.250' },
  ])
})

test('what is different has the number of its line in the request, and what the package says about the field', () => {
  const way = wayOf(['lines', '1', 'price'])
  expect(nameOf(way, FIELDS)).toBe('Lines › 2 › Price')
  expect(rowsOf('2.5', insideOf(way, FIELDS)).rows).toEqual([{ name: '', value: '2.5', as: { format: 'decimal', currency: null } }])
  expect(rowsOf({ price: '2.5', in: 'KWD' }, insideOf(['lines', '2'], FIELDS)).rows[0]).toEqual({ name: 'Price', value: '2.5', as: { format: 'decimal', currency: 'KWD' } })
  expect(meaningOf(['total'], FIELDS)).toEqual({ format: 'decimal', currency: 'EUR' })
})

test('a field that the Runtime has written in says who the person is, at its own place and nowhere else (FIN-7)', () => {
  const fields = { titles: { askedBy: 'For' }, forms: {}, people: { askedBy: 'Mia Member' } }
  expect(rowsOf({ askedBy: 'mia@acme.test', more: { askedBy: 'other@acme.test' } }, fields).rows).toEqual([{ name: 'For', value: 'mia@acme.test', person: 'Mia Member' }, { name: 'more › askedBy', value: 'other@acme.test' }])
  expect(rowsOf('mia@acme.test', insideOf(['askedBy'], fields)).rows).toEqual([{ name: '', value: 'mia@acme.test', person: 'Mia Member' }])
  expect(rowsOf({ askedBy: null }, fields).rows).toEqual([{ name: 'For', value: null }])
})

test('the name of a list without the number of the entry, where its value stands beside it', () => {
  expect([['to', '0'], ['to'], ['lines', '1', 'price'], ['mails', '2', 'to', '3'], ['0'], []].map(wayToList)).toEqual([['to'], ['to'], ['lines', '2', 'price'], ['mails', '3', 'to'], [], []])
})
