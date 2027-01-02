/** What counts as something else for a case that has its run already (#2215). */
import { expect, test } from 'bun:test'
import type { JsonObject } from '../../contracts/index.ts'
import { againOf, changedFields } from '../compare.ts'

const changed = (before: JsonObject, now: JsonObject, ignore: string[] = []): string[] => changedFields(before, now, { ignore: new Set(ignore) })

test('the fields that are different are named as a person reads them', () => {
  expect(changed({ amount: 800, to: 'a' }, { amount: 80, to: 'a' })).toEqual(['amount'])
  expect(changed({ amount: 800 }, { amount: 800, note: 'We corrected it.' })).toEqual(['note'])
  expect(changed({ amount: 800, note: 'x' }, { amount: 800 })).toEqual(['note'])
  expect(changed({ lines: [{ price: 1 }, { price: 2 }] }, { lines: [{ price: 1 }, { price: 3 }, { price: 4 }] })).toEqual(['lines.2.price', 'lines.3'])
  expect(changed({ sender: { name: 'A', street: 'B' } }, { sender: { name: 'A', street: 'C' } })).toEqual(['sender.street'])
  expect(changed({ a: [1] }, { a: { 0: 1 } })).toEqual(['a'])
  expect(changed({ a: 1 }, { a: '1' })).toEqual(['a'])
  expect(changed({ a: false }, { a: null })).toEqual(['a'])
})

test('the same once more is nothing new, however it is written', () => {
  for (const [before, now] of [
    [{ a: 1, b: 2 }, { b: 2, a: 1 }],
    [{ a: 'INV 17' }, { a: ' INV\u00a0 17\u200b' }],
    [{ a: 'caf\u00e9' }, { a: 'cafe\u0301' }],
    [{ a: null }, {}],
    [{}, { a: null }],
    [{ a: [] }, { a: [] }],
    [{ a: {} }, { a: {} }],
    [{ note: 'one\r\ntwo' }, { note: 'one\ntwo' }],
  ] as Array<[JsonObject, JsonObject]>) expect(changed(before, now)).toEqual([])
})

test('a field that the package does not count is nothing new alone, and is named beside another one', () => {
  expect(changed({ sentAt: 'Monday', amount: 1 }, { sentAt: 'Tuesday', amount: 1 }, ['sentAt'])).toEqual([])
  expect(changed({ sentAt: 'Monday', amount: 1 }, { sentAt: 'Tuesday', amount: 2 }, ['sentAt'])).toEqual(['sentAt', 'amount'])
  expect(changed({ mail: { id: 1 } }, { mail: { id: 2 } }, ['mail'])).toEqual([])
  // only a field of the input itself is meant, and none of the same name inside another
  expect(changed({ mail: { id: 1 } }, { mail: { id: 2 } }, ['id'])).toEqual(['mail.id'])
})

test('two starts write one amount and one moment in two ways, and only where the package says that it is one', () => {
  const text = { type: 'string' }
  const { forms } = againOf({ case: {}, input: { type: 'object', properties: { amount: { ...text, format: 'decimal' }, at: { ...text, format: 'date-time' }, version: text, lines: { type: 'array', items: { type: 'object', properties: { price: { ...text, format: 'decimal' } } } } } } as never })
  const fields = (before: JsonObject, now: JsonObject): string[] => changedFields(before, now, { forms })
  expect(fields({ amount: '900.00', at: '2027-01-02T10:00:00+01:00', lines: [{ price: '1.50' }] }, { amount: '900', at: '2027-01-02T09:00:00Z', lines: [{ price: '01.5' }] })).toEqual([])
  expect(fields({ amount: '900.00', at: '2027-01-02T10:00:00+01:00', lines: [{ price: '1.50' }] }, { amount: '900.01', at: '2027-01-02T10:00:00Z', lines: [{ price: '-1.50' }] })).toEqual(['amount', 'at', 'lines.1.price'])
  // no number at all, or a number of a version
  expect(fields({ amount: 'many', at: 'soon', version: '1.1' }, { amount: 'more', at: 'later', version: '1.10' })).toEqual(['amount', 'at', 'version'])
  expect(fields({ amount: '0.00' }, { amount: '' })).toEqual(['amount'])
  expect(changedFields({ amount: '900.00' }, { amount: '900' })).toEqual(['amount'])
})

test('a list of thousands of lines that are all new says it with its first ones, and the field that counts is not lost behind them', () => {
  const lines = (of: number): JsonObject[] => Array.from({ length: 5_000 }, (_, at) => ({ price: at + of }))
  expect(changed({ lines: lines(0) }, { lines: lines(1) })).toHaveLength(1_000)
  expect(changed({ log: lines(0), amount: 1 }, { log: lines(1), amount: 2 }, ['log'])).toHaveLength(1_000)
  expect(changed({ log: lines(0), amount: 1 }, { log: lines(1), amount: 1 }, ['log'])).toEqual([])
})

test('a very long name does not fill the record', () => {
  const name = 'n'.repeat(5_000)
  expect(changed({ data: { [name]: 1 } }, { data: { [name]: 2 } })[0]!.length).toBeLessThanOrEqual(300)
})

test('without a word of the package, it is told', () => {
  const input = { type: 'object', properties: {}, required: [] } as never
  expect(againOf({ case: {}, input })).toEqual({ open: 'tell', over: 'tell', ignore: new Set(), forms: {} })
  expect(againOf({ case: { again: { over: 'begin' } }, input })).toEqual({ open: 'tell', over: 'begin', ignore: new Set(), forms: {} })
})
