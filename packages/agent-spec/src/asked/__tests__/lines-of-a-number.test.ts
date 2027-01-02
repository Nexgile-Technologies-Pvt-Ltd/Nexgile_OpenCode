/** "Rental revenue by class of machine": the number goes over invoices, and the class hangs on their lines. The refusal says where the amounts of the lines are (#2481). */
import { expect, test } from 'bun:test'
import { link, number, object } from '../../meanings/across/__tests__/company.ts'
import { askableOf, checkQuestion } from '../index.ts'

type Field = Parameters<typeof object>[3][string]
const key = { type: 'string', agents_may: ['show', 'group', 'join'] } as Field
const amount = (title?: string) => ({ type: 'integer', ...(title !== undefined && { title }), agents_may: ['show', 'add_up'] }) as Field
const shown = { type: 'integer', agents_may: ['show'] } as Field

const refusal = (by: string, { lineKey = ['no', 'pos'], line = { pieces: amount(), net: amount() }, of = 'bill', isTurned = false }: { lineKey?: string[]; line?: Record<string, Field>; of?: string; isTurned?: boolean } = {}): string => {
  const objects = {
    bill: { ...object('bill', 'erp', ['no'], { no: key, buyer: key, net: amount() }), title: 'Bill' },
    buyer: { ...object('buyer', 'erp', ['id'], { id: key, net: amount() }), title: 'Buyer' },
    line: { ...object('line', 'erp', lineKey, { no: key, pos: key, product: key, ...line }), title: 'Bill line' },
    product: { ...object('product', 'erp', ['id'], { id: key, class: key }), title: 'Product' },
    complaint: { ...object('complaint', 'erp', ['id'], { id: key, bill: key, reason: key, refund: amount() }), title: 'Complaint' },
    reason: { ...object('reason', 'erp', ['id'], { id: key, kind: key }), title: 'Reason' },
  }
  const links = { a: isTurned ? { ...link('a', 'bill', 'no', 'line', 'no'), many: 'to' } : link('a', 'line', 'no', 'bill', 'no'), e: link('e', 'bill', 'buyer', 'buyer', 'id'), b: link('b', 'line', 'product', 'product', 'id'), c: link('c', 'complaint', 'bill', 'bill', 'no'), d: link('d', 'complaint', 'reason', 'reason', 'id') }
  const all = askableOf({ objects, links, numbers: { turnover: { ...number('turnover', { object: of, formula: 'sum(net)' } as never), title: 'Turnover' } }, things: {}, matches: {}, examples: {} } as never, Object.keys(objects), () => true, ['sales'], { things: [], connections: ['erp'] } as never)
  const found = checkQuestion(`SELECT ${by}, turnover FROM ${by.slice(0, by.indexOf('.'))} GROUP BY ${by}`, all, { today: '2026-12-31', limit: 500 } as never)
  return found.ok ? 'ok' : found.problems[0]!.message
}
const OWN = 'Each row of line ("Bill line") is a part of one "Bill" and has one of these. When its own amount is meant, add that up, such as sum(line.net), and write out which rows "Turnover" leaves out.'

test('the lines of an invoice have an amount of their own, and the refusal names it', () => {
  expect(refusal('product.class')).toBe(`"Turnover" cannot be split by "class". One row of "Bill" can have several of "Bill line", so it would count once for each of them. ${OWN} Ask for it without "class", or split it by something else.`)
  // without a name that says money the first one that is added up
  expect(refusal('product.class', { line: { weight: shown, pieces: amount() } })).toContain('such as sum(line.pieces)')
  expect(refusal('line.product')).toContain(OWN)
  expect(refusal('product.class', { isTurned: true })).toContain(OWN)
  expect(refusal('product.class', { line: { pieces: amount(), x1: amount('Net amount') } })).toContain('such as sum(line.x1)')
})
test('and where there is none, or the table only leads to the invoice, it says nothing of it', () => {
  const plain = (by: string, more = {}) => refusal(by, more).includes('When its own amount is meant')
  // a line of an invoice is no part of the customer who got it
  expect(refusal('product.class', { of: 'buyer' })).toStartWith('"Turnover" cannot be split by "class".')
  expect(plain('product.class', { of: 'buyer' })).toBe(false)
  // the amount of a complaint is no turnover
  expect(refusal('reason.kind')).toStartWith('"Turnover" cannot be split by "kind".')
  expect([plain('reason.kind'), plain('product.class', { lineKey: ['pos'] }), plain('product.class', { lineKey: ['no'] }), plain('product.class', { lineKey: ['product', 'pos'] }), plain('product.class', { line: { weight: shown } })]).toEqual([false, false, false, false, false])
})
