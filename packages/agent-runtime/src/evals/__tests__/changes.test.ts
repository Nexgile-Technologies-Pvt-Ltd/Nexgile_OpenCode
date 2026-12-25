/** What is different between two states of a business system. */
import { describe, expect, test } from 'bun:test'
import type { Json } from '../../contracts/index.ts'
import { type Change, changesBetween, isTwin, numbersIn, sayChange } from '../changes.ts'

const say = (before: Json, after: Json) => changesBetween(before, after).map(sayChange)

describe('changesBetween', () => {
  const invoice = { id: 'inv-1', status: 'paid', total: '120.00' }
  test.each<[string, Json, Json, string[]]>([
    ['nothing', { invoices: [invoice] }, { invoices: [invoice] }, []],
    ['the same fields in another order', { invoices: [invoice] }, { invoices: [{ total: '120.00', status: 'paid', id: 'inv-1' }] }, []],
    ['a new record', { refunds: [] }, { refunds: [{ id: 'ref-1' }] }, ['refunds ref-1 (new)']],
    ['a new list', {}, { refunds: [{ id: 'ref-1' }] }, ['refunds ref-1 (new)']],
    ['a record that is gone', { invoices: [invoice, { ...invoice, id: 'inv-2' }] }, { invoices: [invoice] }, ['invoices inv-2 (gone)']],
    ['a field', { invoices: [invoice] }, { invoices: [{ ...invoice, status: 'refunded' }] }, ['invoices.status inv-1 (changed)']],
    ['a field that is new', { invoices: [invoice] }, { invoices: [{ ...invoice, lastSeen: 'today' }] }, ['invoices.lastSeen inv-1 (changed)']],
    ['records in another order', { a: [{ id: 1 }, { id: 2 }] }, { a: [{ id: 2 }, { id: 1 }] }, []],
    ['a field below', { a: [{ id: 1, to: { city: 'Bonn' } }] }, { a: [{ id: 1, to: { city: 'Köln' } }] }, ['a.to.city 1 (changed)']],
    ['a list below, of records without a number', { a: [{ id: 1, lines: [{ text: 'x' }] }] }, { a: [{ id: 1, lines: [{ text: 'x' }, { text: 'y' }] }] }, ['a.lines y (new)']],
    ['the same record twice', { a: [{ text: 'x' }] }, { a: [{ text: 'x' }, { text: 'x' }] }, ['a (new)']],
    ['one of two equal records', { a: [{ text: 'x' }, { text: 'x' }] }, { a: [{ text: 'x' }] }, ['a (gone)']],
    ['a list of texts', { tags: ['a'] }, { tags: ['a', 'b'] }, ['tags (changed)']],
    ['a number outside of the lists', { counter: 1 }, { counter: 2 }, ['counter (changed)']],
    ['a field named like something that every object has', { a: [{ id: 1 }] }, { a: [{ id: 1, constructor: 'x' }] }, ['a.constructor 1 (changed)']],
    ['another field as number of the record', { a: [{ invoiceId: 'A', status: 'open' }, { invoiceId: 'B', status: 'open' }] }, { a: [{ invoiceId: 'A', status: 'open' }, { invoiceId: 'B', status: 'paid' }] }, ['a.status B (changed)']],
  ])('%s', (_, before, after, expected) => expect(say(before, after)).toEqual(expected))

  test('10,000 records are compared in a moment', () => {
    const rows = Array.from({ length: 10_000 }, (_, i) => ({ id: `r-${i}`, status: 'open', amount: String(i) }))
    const began = performance.now()
    expect(changesBetween({ rows }, { rows: rows.map((row, i) => (i === 9_999 ? { ...row, status: 'paid' } : row)).reverse() })).toHaveLength(1)
    expect(performance.now() - began).toBeLessThan(1_000)
  })
})

describe('isTwin', () => {
  const added = (after: Json, place = 'refunds'): Change => ({ kind: 'added', place, record: null, before: null, after })
  const refund = { id: 'ref-1', invoiceId: 'inv-1', amount: '20.00', bookedAt: '2027-01-04T08:00:00.000Z', journalNumber: 17 }
  test('two records of the same work differ in their number and their time only', () => {
    expect(isTwin(added(refund), added({ ...refund, id: 'ref-2', bookedAt: '2027-01-04T08:00:01.000Z', journalNumber: 18 }))).toBe(true)
  })
  test.each<[string, Json, string?]>([
    ['another amount', { ...refund, id: 'ref-2', amount: '30.00' }],
    ['a field more', { ...refund, id: 'ref-2', reason: 'late' }],
    ['a number more', { ...refund, id: 'ref-2', secondNumber: 18 }],
    ['another list', { ...refund, id: 'ref-2' }, 'payments'],
  ])('not with %s', (_, other, place = 'refunds') => expect(isTwin(added(refund), added(other, place))).toBe(false))

  test('two lines of one order name two products that were there before', () => {
    const line = (lineId: number, productId: string) => added({ lineId, productId, quantity: 1 }, 'lines')
    const known = numbersIn({ products: [{ productId: 'P-1', name: 'Lamp' }, { productId: 'P-2', name: 'Table' }] })
    expect([...known]).toEqual(['P-1', 'P-2'])
    expect([isTwin(line(1, 'P-1'), line(2, 'P-2'), known), isTwin(line(1, 'P-1'), line(2, 'P-1'), known)]).toEqual([false, true])
  })
})
