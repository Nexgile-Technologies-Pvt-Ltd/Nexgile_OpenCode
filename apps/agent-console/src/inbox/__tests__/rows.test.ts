import { expect, test } from 'bun:test'
import { MOST_ROWS, nameOf, rowsOf } from '../rows.ts'

const lines = (value: unknown, titles?: Record<string, string>) => rowsOf(value, titles).rows.map(({ name, value: one }) => [name, one])

test('each value has a line with its way from the outside to the inside', () => {
  expect(lines({ invoice: 'INV-1', lines: [{ sku: 'A', price: '3.00' }, { sku: 'B', price: '5.00' }], paid: false, note: null })).toEqual([
    ['invoice', 'INV-1'], ['lines › 1 › sku', 'A'], ['lines › 1 › price', '3.00'], ['lines › 2 › sku', 'B'], ['lines › 2 › price', '5.00'], ['paid', false], ['note', null],
  ])
})

test('the package names the fields, also those of the entries of a list', () => {
  const titles = { invoice: 'Invoice', 'lines.price': 'Price' }
  expect(lines({ invoice: 'INV-1', lines: [{ sku: 'A', price: '3.00' }] }, titles)).toEqual([['Invoice', 'INV-1'], ['lines › 1 › sku', 'A'], ['lines › 1 › Price', '3.00']])
  expect(nameOf(['constructor'], {})).toBe('constructor')
})

test('short lists stand in one line, and texts of a list each in their own', () => {
  expect(lines({ tags: ['a', 'b'], sizes: [1, 2], texts: ['one\ntwo', 'b'], none: [], nothing: {} })).toEqual([['tags', 'a, b'], ['sizes', '1, 2'], ['texts › 1', 'one\ntwo'], ['texts › 2', 'b'], ['none', null], ['nothing', null]])
  // a comma in a text would look like two of them
  expect(lines(['a, b', 'c'])).toEqual([['1', 'a, b'], ['2', 'c']])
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
