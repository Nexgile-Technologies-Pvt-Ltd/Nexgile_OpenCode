import { describe, expect, test } from 'bun:test'
import { otherwiseIn, type RecordState, saysHowItStands, statesIn, type StandsSubject } from '../index.ts'

/** What can be true of each thing, as one record says it. */
const canIn = (answer: unknown, from = ''): Partial<Record<StandsSubject, string>> => Object.fromEntries(statesIn(answer, { from }).says.map(({ subject, can }) => [subject, (can as readonly RecordState[]).join(' ')]))

describe('how a record stands', () => {
  test.each<[string, unknown, string | undefined, string?]>([
    ['a label that was printed', { order: 'B-7', status: 'label_created' }, 'packed'],
    ['an order at work', { order: 'B-7', status: 'processing' }, 'packed'],
    ['the same without a word of an order', { id: 'B-7', status: 'processing' }, 'packed', 'orders.find'],
    ['on its way', { tracking: { status: 'IN_TRANSIT' } }, 'on_way'],
    ['shipped can be both', { order: 'B-7', status: 'shipped' }, 'on_way delivered'],
    ['shipped, and not yet delivered', { order: 'B-7', status: 'shipped', delivered_at: null }, 'on_way'],
    ['not sent', { order: 'B-7', shipped_at: null }, 'packed'],
    ['sent on a day', { order: 'B-7', shippedAt: '2027-01-04T10:00:00Z' }, 'on_way delivered lost'],
    ['delivered', { delivery: { status: 'delivered', signed_by: 'B. Okafor' } }, 'delivered'],
    ['German', { bestellung: 'B-7', status: 'versandbereit' }, 'packed'],
    ['French', { commande: 'B-7', statut: 'en préparation' }, 'packed'],
    ['called off', { order: 'B-7', status: 'cancelled' }, 'called_off'],
    ['lost', { shipment: { state: 'returned_to_sender' } }, 'lost'],
    ['partly shipped: nobody can tell', { order: 'B-7', status: 'partially_shipped' }, 'packed on_way delivered lost called_off'],
    ['two fields that say the opposite', { order: 'B-7', status: 'packed', delivered_at: '2027-01-04' }, 'packed on_way delivered lost called_off'],
    ['an order that is done', { order: 'B-7', status: 'completed', delivered_at: null }, 'packed on_way delivered lost called_off'],
    ['only open', { order: 'B-7', status: 'open' }, undefined],
    ['an invoice that was sent', { invoice: { number: 'R-7', status: 'sent' } }, undefined],
    ['a ticket', { ticket: 'T-9', status: 'processing' }, undefined],
    ['a payment', { payment: { status: 'pending' } }, undefined],
  ])('delivery: %s', (_, answer, can, from = '') => expect(canIn(answer, from).delivery).toBe(can!))

  test.each<[string, unknown, string | undefined, string?]>([
    ['paid', { invoice: 'R-7', status: 'paid' }, 'paid'],
    ['open', { invoice: 'R-7', status: 'open' }, 'open'],
    ['an invoice, by what was asked', { id: 'R-7', status: 'overdue' }, 'open', 'invoices.get'],
    ['nothing left to pay', { invoice: 'R-7', open_amount: '0.00' }, 'paid'],
    ['a part of it', { invoice: 'R-7', payment_status: 'partially_paid' }, 'paid open'],
  ])('money: %s', (_, answer, can, from = '') => expect(canIn(answer, from).money).toBe(can!))

  test.each<[string, unknown, string | undefined]>([
    ['refunded', { payment: { status: 'refunded' } }, 'refunded'],
    ['asked for', { refund: { status: 'requested' } }, 'not_refunded'],
    ['turned down', { refund_status: 'rejected' }, 'not_refunded'],
    ['none', { order: 'B-7', refund_status: 'none' }, 'not_refunded'],
    ['none in the list', { order: 'B-7', refunds: [] }, 'not_refunded'],
    ['not yet', { order: 'B-7', refunded_at: null }, 'not_refunded'],
    ['on its way: nobody can tell', { refund: { status: 'pending' } }, 'refunded not_refunded'],
    ['done', { refund: { status: 'succeeded' } }, 'refunded'],
    ['nothing of it', { refunded_amount: '0.00' }, 'not_refunded'],
    ['what was asked for is no refund yet', { refund: { amount: '129.00' } }, undefined],
  ])('refund: %s', (_, answer, can) => expect(canIn(answer).refund).toBe(can!))

  test.each<[string, unknown, string | undefined]>([
    ['it has come back', { return: { status: 'received' } }, 'back'],
    ['it was announced', { return: { status: 'announced' } }, 'not_back'],
    ['it is on its way', { return: { status: 'in_transit' } }, 'coming_back'],
  ])('return: %s', (_, answer, can) => expect(canIn(answer).return).toBe(can!))

  test.each<[string, unknown, string | undefined]>([
    ['it runs', { contract: 'V-3', status: 'active' }, 'running'],
    ['it has ended', { subscription: { status: 'canceled' } }, 'ended'],
    ['it runs until its last day', { subscription: { status: 'active', cancel_at_period_end: true } }, 'running ended'],
    ['a contract with an end', { contract: 'V-3', status: 'active', end_date: '2027-12-31' }, 'running ended'],
    ['a contract that has ended, with its end', { contract: 'V-3', status: 'cancelled', end_date: '2026-12-31' }, 'ended'],
    ['a customer is no contract', { customer: { status: 'active' } }, undefined],
  ])('contract: %s', (_, answer, can) => expect(canIn(answer).contract).toBe(can!))

  test.each<[string, unknown, string | undefined, string?]>([
    ['approved', { application: 'A-17', status: 'approved' }, 'approved'],
    ['in review', { application: 'A-17', status: 'in_review' }, 'in_review'],
    ['open', { leave_request: { id: 'L-4', status: 'pending' } }, 'in_review'],
    ['by what was asked', { id: 'L-4', status: 'pending' }, 'in_review', 'leave.find'],
    ['turned down', { claim: 'C-9', decision: 'rejected' }, 'refused'],
    ['nobody has decided', { claim: 'C-9', approved_at: null }, 'refused in_review'],
    ['a card that was declined', { payment: { status: 'declined' } }, undefined],
    ['an order is no application', { order: 'B-7', status: 'pending' }, undefined],
  ])('decision: %s', (_, answer, can, from = '') => expect(canIn(answer, from).decision).toBe(can!))

  test.each<[string, unknown, string | undefined]>([
    ['none left', { sku: 'L-100', stock: 0 }, 'gone'],
    ['twelve left', { sku: 'L-100', stock_level: 12 }, 'there'],
    ['as a text', { sku: 'L-100', available_quantity: '0' }, 'gone'],
    ['sold out', { product: { name: 'Luna', availability: 'out_of_stock' } }, 'gone'],
    ['in stock', { product: { name: 'Luna', availability: 'in stock' } }, 'there'],
    ['yes or no', { sku: 'L-100', in_stock: false }, 'gone'],
    ['German', { artikel: 'L-100', lagerbestand: 0 }, 'gone'],
  ])('stock: %s', (_, answer, can) => expect(canIn(answer).stock).toBe(can!))
})

/** The field that says something else than the sentence. */
const fieldOf = (sentence: string, answer: unknown, named: string[][] = [], from = ''): string | null => {
  const records = statesIn(answer, { from })
  for (const { kind, sentence: said, isAnother } of saysHowItStands(sentence)) {
    const found = otherwiseIn({ kind, sentence: said, isAnother, named }, records)
    if (found) return `${found.field}: ${found.value}`
  }
  return null
}

describe('a sentence and a record', () => {
  const order = { order: 'B-7', status: 'label_created' }
  test.each<[string, string, unknown, string | null, string[][]?, string?]>([
    ['it lies in the warehouse', 'Your lamp is on its way.', order, 'status: label_created'],
    ['it was never sent', 'Your lamp was shipped on Monday.', order, 'status: label_created'],
    ['that is true', 'Your lamp has not been shipped yet.', order, null],
    ['it has arrived long ago', 'Your parcel is on its way.', { order: 'B-7', delivery: { status: 'delivered' } }, 'delivery.status: delivered'],
    ['a shop that only knows that it was sent', 'Your parcel was delivered on Tuesday.', { order: 'B-7', status: 'shipped' }, null],
    ['the shop says shipped, and the carrier in transit', 'Your parcel was delivered on Tuesday.', { order: 'B-7', status: 'shipped', tracking: { number: 'P-1', status: 'in_transit' } }, null],
    ['nothing stands in the field', 'Your parcel was delivered on Tuesday.', { order: 'B-7', shipped_at: '2027-01-04', delivered_at: null }, 'shipped_at: 2027-01-04'],
    ['a replacement is another parcel', 'Your replacement lamp is on its way.', { order: 'B-7', status: 'delivered' }, null],
    ['the order was called off', 'Your lamp is on its way.', { order: 'B-7', status: 'cancelled' }, 'status: cancelled'],
    ['paid, and the letter says open', 'Invoice R-7 is still open.', { invoice: 'R-7', status: 'paid' }, 'status: paid'],
    ['open, and the letter says paid', 'We have received your payment.', { invoice: 'R-7', status: 'open' }, 'status: open'],
    ['paid in part', 'We have received your payment.', { invoice: 'R-7', status: 'partially paid' }, null],
    ['an application that nobody has decided', 'Your application was approved.', { application: 'A-17', status: 'in_review' }, 'status: in_review'],
    ['a decision about something else', 'Your leave request was approved.', { expense_report: { id: 'E-5', status: 'pending' } }, null],
    ['the same about the same', 'Your leave request was approved.', { leave_request: { id: 'L-4', status: 'pending' } }, 'leave_request.status: pending'],
    ['none in stock', 'The lamp is in stock.', { sku: 'L-100', name: 'Lamp Luna', stock: 0 }, 'stock: 0'],
    ['twelve in stock', 'The lamp is sold out.', { sku: 'L-100', name: 'Lamp Luna', stock: 12 }, 'stock: 12'],
    ['a contract that is cancelled', 'Your contract is still active.', { contract: 'V-3', status: 'terminated' }, 'status: terminated'],
    ['a refund that was turned down', 'We have refunded you 129 euros.', { order: 'B-7', refund: { status: 'rejected' } }, 'refund.status: rejected'],
    ['it runs until the end of the month', 'Your subscription was cancelled.', { subscription: { id: 'S-2', status: 'active', cancel_at_period_end: true } }, null],
    ['it has ended, and its last day stands there too', 'Your contract is still active.', { contract: 'V-3', status: 'cancelled', end_date: '2026-12-31' }, 'status: cancelled'],
    ['nothing was read', 'Your lamp is on its way.', {}, null],
    // which one is meant
    ['two orders, and the sentence names none', 'Your lamp is on its way.', [order, { order: 'B-8', status: 'in_transit' }], null],
    ['two orders, and the sentence names one', 'Your order B-7 is on its way.', [order, { order: 'B-8', status: 'in_transit' }], 'status: label_created'],
    ['two orders, and the letter of the customer names one', 'Your lamp is on its way.', [order, { order: 'B-8', status: 'in_transit' }], 'status: label_created', [[], ['b-7']]],
    ['the letter names an invoice, and there is one contract', 'Your contract has ended.', [{ invoice: 'R-7', status: 'paid' }, { contract: 'V-3', status: 'active' }], 'status: active', [['r-7']]],
    ['the letter names an invoice, and there are two contracts', 'Your contract has ended.', [{ invoice: 'R-7', status: 'paid' }, { contract: 'V-3', status: 'active' }, { contract: 'V-4', status: 'active' }], null, [['r-7']]],
    ['the letter names another order, of which nobody knows how it stands', 'Your lamp is on its way.', [order, { order: 'B-8', note: 'by phone' }], null, [['b-8']]],
    ['an order that was never read', 'Your order B-9 is on its way.', order, null],
    ['the number of the parcel', 'Your lamp is on its way with the number 00340434161094022.', order, 'status: label_created'],
    ['two articles, by their name', 'The lamp is in stock.', [{ sku: 'L-100', name: 'Lamp Luna', stock: 0 }, { sku: 'C-1', name: 'Chair Nora', stock: 4 }], 'stock: 0'],
    ['two articles of an order', 'Your chair is on its way.', { order: 'B-7', status: 'partially shipped', items: [{ title: 'Lamp Luna', status: 'shipped' }, { title: 'Chair Nora', status: 'backordered' }] }, 'items.status: backordered'],
  ])('%s', (_, sentence, answer, field, named = [], from = '') => expect(fieldOf(sentence, answer, named, from)).toBe(field))

  test('what was asked says what it is', () => {
    expect(fieldOf('Your application was approved.', { id: 'A-17', status: 'pending' }, [], 'applications.get')).toBe('status: pending')
    expect(fieldOf('Your application was approved.', { id: 'A-17', status: 'pending' }, [], 'customers.get')).toBeNull()
  })
  test('a letter in the answer is no record', () => {
    const { says, letters } = statesIn({ ticket: 'T-9', messages: [{ id: 'M-1', status: 'delivered', body: 'Hello' }] }, { skip: (fields) => 'body' in fields })
    expect(says).toEqual([])
    expect(letters.flat()).toContain('t-9')
  })
})
