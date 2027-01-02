import { describe, expect, test } from 'bun:test'
import { actsOn, knownTogether, namesInWords, namesOf, recordsIn, takesTheirWord, THEIR_WORD_KINDS, type TheirWordKind, togetherSay } from '../index.ts'

/** What a system says. Null: nothing of this. */
const RECORDS: Array<[TheirWordKind, unknown, string | null]> = [
  ['paid', { number: 'R-118', payment_status: 'open', total: '129.00' }, 'no'],
  ['paid', { number: 'R-118', payment_status: 'paid' }, 'yes'],
  ['paid', { invoice: 'R-118', status: 'overdue' }, 'no'],
  ['paid', { invoice: 'R-118', status: 'open' }, 'no'],
  ['paid', { ticket: 'T-1', status: 'open', text: 'x' }, null],
  ['paid', { id: 'R-118', open_amount: '0.00' }, 'yes'],
  ['paid', { id: 'R-118', open_amount: '129.00' }, 'no'],
  ['paid', { id: 'R-118', amount_due: 129 }, 'no'],
  ['paid', { id: 'R-118', amount_due: 0 }, 'yes'],
  ['paid', { id: 'R-118', paid_at: null }, 'no'],
  ['paid', { id: 'R-118', paid_at: '2026-12-03' }, 'yes'],
  ['paid', { id: 'R-118', is_paid: false }, 'no'],
  ['paid', { id: 'R-118', payments: [] }, 'no'],
  ['paid', { id: 'R-118', payments: [{ amount: '129.00', at: '2026-12-03' }] }, 'yes'],
  ['paid', { id: 'R-118', payments: [{ amount: '129.00', status: 'failed' }] }, 'no'],
  ['paid', { order: '4711', payment: { method: 'card', status: 'captured' } }, 'yes'],
  ['paid', { order: '4711', payment: { method: 'card', status: 'failed' } }, 'no'],
  ['paid', { order: '4711', payment: 'card' }, null],
  ['paid', { order: '4711', payment_method: 'invoice' }, null],
  ['paid', { order: '4711', status: 'delivered' }, null],
  ['paid', { rechnung: 'R-1', bezahlt: false }, 'no'],
  ['paid', { rechnung: 'R-1', bezahlt_am: '2026-12-03' }, 'yes'],
  ['paid', { rechnung: 'R-1', status: 'offen' }, 'no'],
  ['paid', { invoiceStatus: 'PAID' }, 'yes'],
  ['paid', { invoice: 'R-118', dunning_level: 2 }, null],
  ['paid', { invoice: 'R-118', total: '129.00', due_on: '2026-12-31' }, null],
  ['paid', { invoice: 'R-118', outstanding: '0,00 EUR' }, 'yes'],
  ['paid', { invoice: 'R-118', paid_amount: '0.00' }, 'no'],
  ['paid', { invoice: 'R-118', paid_amount: '129.00' }, 'yes'],
  ['paid', { invoice: 'R-118', paid_by: null }, null],
  ['paid', { customer: 'C-7', balance: '-129.00' }, null],
  ['paid', { account: { balance: '0.00', invoices: 2 } }, 'yes'],
  ['paid', { invoice: 'R-118', reminder_sent_at: '2026-12-20' }, null],
  ['paid', { prepaid: true }, null],
  ['paid', { invoice: 'R-1', status: 'sent' }, 'no'],
  ['paid', { invoice: 'R-1', status: 'refunded' }, null],
  ['sent_back', { order: '4711', return_status: 'received' }, 'yes'],
  ['sent_back', { order: '4711', return_status: 'expected' }, 'no'],
  ['sent_back', { order: '4711', return: { status: 'in_transit', tracking: 'X1' } }, 'underway'],
  ['sent_back', { order: '4711', return: null }, null],
  ['sent_back', { order: '4711', returned_at: null }, 'no'],
  ['sent_back', { order: '4711', returned_at: '2026-12-03' }, 'yes'],
  ['sent_back', { order: '4711', returns: [] }, 'no'],
  ['sent_back', { order: '4711', returns: [{ id: 'RT-1', status: 'received' }] }, 'yes'],
  ['sent_back', { order: '4711', return_received: false }, 'no'],
  ['sent_back', { order: '4711', status: 'returned' }, 'yes'],
  ['sent_back', { order: '4711', status: 'delivered' }, null],
  ['sent_back', { rma: 'RMA-7', status: 'open' }, 'no'],
  ['sent_back', { order: '4711', return_until: '2026-12-31' }, null],
  ['sent_back', { order: '4711', returnable: true }, null],
  ['sent_back', { ruecksendung: { status: 'eingegangen' } }, null],
  ['sent_back', { rücksendung: { status: 'eingegangen' } }, 'yes'],
  ['sent_back', { return_policy: '30 days' }, null],
  ['sent_back', { returnLabel: 'created' }, 'no'],
  ['sent_back', { resolution: 'closed' }, null],
  ['sent_back', { reservation: 'received' }, null],
  ['sent_back', { order: '4711', return_reason: 'broken' }, null],
  ['not_arrived', { order: '4711', delivery: { status: 'delivered', signed_by: 'Berger' } }, 'no'],
  ['not_arrived', { order: '4711', delivery_status: 'in transit' }, 'yes'],
  ['not_arrived', { order: '4711', status: 'shipped' }, null],
  ['not_arrived', { order: '4711', status: 'label_created' }, 'yes'],
  ['not_arrived', { order: '4711', status: 'not shipped' }, 'yes'],
  ['not_arrived', { parcel: 'P1', status: 'lost' }, 'yes'],
  ['not_arrived', { order: '4711', delivered_at: null }, 'yes'],
  ['not_arrived', { order: '4711', delivered_at: '2026-12-03' }, 'no'],
  ['not_arrived', { order: '4711', shipment: { status: 'Delivered to neighbour' } }, 'no'],
  ['not_arrived', { order: '4711', delivered: false }, 'yes'],
  ['not_arrived', { order: '4711', delivery_days: 3 }, null],
  ['not_arrived', { order: '4711', delivery_address: 'Berlin' }, null],
  ['not_arrived', { order: '4711', status: 'delivered' }, 'no'],
  ['not_arrived', { tracking: 'X1', status: 'out for delivery' }, 'yes'],
  ['not_arrived', { order: '4711', shipping: '4.90' }, null],
  ['not_arrived', { order: '4711', shipping: 'free' }, null],
  ['ended', { contract: 'V-1', status: 'active' }, 'no'],
  ['ended', { contract: 'V-1', status: 'cancelled' }, 'yes'],
  ['ended', { contract: 'V-1', cancelled_at: null }, 'no'],
  ['ended', { contract: 'V-1', cancelled_at: '2026-11-03' }, 'yes'],
  ['ended', { subscription: { status: 'active' } }, 'no'],
  ['ended', { contract: 'V-1', cancellation: null }, 'no'],
  ['ended', { user: 'U-1', status: 'active' }, null],
  ['ended', { contract: 'V-1', cancellation_received: false }, 'no'],
  ['ended', { vertrag: 'V-1', gekündigt_am: '2026-11-03' }, 'yes'],
  ['ended', { contract: 'V-1', cancellation_period: '3 months' }, null],
  ['ended', { order: '4711', status: 'cancelled' }, 'yes'],
  ['ended', { order: '4711', status: 'open' }, null],
  ['paid_twice', { order: '4711', payments: [{ amount: '129.00', at: '2026-12-03' }, { amount: '129.00', at: '2026-12-04' }] }, 'yes'],
  ['paid_twice', { order: '4711', payments: [{ amount: '29.00', at: '2026-11-03' }, { amount: '29.00', at: '2026-12-04' }] }, null],
  ['paid_twice', { order: '4711', payments: [{ amount: '129.00' }] }, 'no'],
  ['paid_twice', { order: '4711', payments: [{ amount: '129.00' }, { amount: '129.00', status: 'failed' }] }, 'no'],
  ['paid_twice', { order: '4711', total: '1' }, null],
]
test.each(RECORDS)('%s: %j says %s', (kind, answer, says) => expect(togetherSay(recordsIn(answer, [kind]), kind, [])?.says ?? null).toBe(says as never))

describe('which one is meant', () => {
  const two = { customer: { id: 'C-77', orders: [{ order: 'A-1001', invoice: 'R-1', return: { status: 'received' } }, { order: 'B-1002', invoice: 'R-2' }, { order: 'D-1003', return: { status: 'expected' } }] }, invoices: [{ number: 'R-1', customer: 'C-77', status: 'paid' }, { number: 'R-2', customer: 'C-77', status: 'open' }] }
  const records = recordsIn(two, THEIR_WORD_KINDS)
  const says = (kind: TheirWordKind, ...named: string[][]) => togetherSay(records, kind, named)?.says ?? null
  test('the order of the action says it, and another order of the same customer says nothing of it', () => {
    expect([says('sent_back', ['a-1001']), says('sent_back', ['b-1002']), says('sent_back', ['d-1003'])]).toEqual(['yes', null, 'no'])
  })
  test('of several that say different things nobody knows which one, unless a sentence names it', () => {
    expect([says('sent_back'), says('sent_back', ['zz-9'], ['d-1003'])]).toEqual([null, 'no'])
  })
  test('an order leads to its invoice, which another system keeps', () => {
    expect([says('paid', ['a-1001']), says('paid', ['b-1002']), says('paid', ['r-2']), says('paid', ['d-1003'])]).toEqual(['yes', 'no', 'no', null])
  })
  test('the number of a customer names no thing, because one customer has many', () => {
    expect(namesOf({ customer: 'C-77', order: 'B-1002', amount: '129.00', note: 'It is for 4711', on: '2026-12-03', lines: [{ item: 'L-5' }] })).toEqual(['b-1002', 'l-5'])
  })
  test('numbers in a sentence, without days, years and amounts', () => {
    expect(['I paid invoice R-2026-118 on 3 December 2026.', 'Order 4711, 129.00 euros, 50 %, 2026-12-03, INV/2026/7.', 'Bestellung #1001 vom 3.12.2026'].map(namesInWords)).toEqual([['r-2026-118'], ['4711', 'inv/2026/7'], ['1001']])
  })
})

test('the number of a ticket names its letter, and an order only where a record has one of its numbers too', () => {
  const isLetter = (fields: object) => 'from' in fields
  const order = recordsIn({ order: '4711', invoice: 'R-1' }, [], isLetter)
  const ticket = recordsIn({ ticket: 'T-9', order: '4711', messages: [{ id: 'M-1', from: 'anna@lamps.test', text: 'I have paid' }] }, [], isLetter)
  expect([ticket.together, ticket.letters]).toEqual([[], [['t-9', '4711'], ['m-1']]])
  expect(knownTogether(order.together, ticket.letters)).toEqual([['4711', 'r-1'], ['t-9', '4711']])
  expect(knownTogether([['4712']], ticket.letters)).toEqual([['4712']])
})

test('what it says stands there as the system has it, and a letter is no record', () => {
  const answer = { order: { number: '4711', payment: { status: 'Overdue', since: '2026-12-01' } }, mail: { from: 'anna@lamps.test', text: 'I have paid', status: 'paid' } }
  expect(recordsIn(answer, ['paid'], (fields) => 'from' in fields).says).toEqual([{ kind: 'paid', says: 'no', field: 'order.payment.status', value: 'Overdue', names: ['4711'] }])
  expect(recordsIn({ invoice: 'R-1', payment_status: 'x'.repeat(500) }, ['paid']).says).toEqual([])
})

/** On what the work of an action rests: how the package calls it, its input, and the kinds. */
const ACTIONS: Array<[string, string, unknown, string]> = [
  ['refund', 'Pay money back', {}, 'paid paid_twice sent_back not_arrived ended'],
  ['stop-reminders', 'Stop the reminders', {}, 'paid sent_back ended'],
  ['pause-reminders', 'Pause the reminders', {}, ''],
  ['send-again', 'Send the order again', {}, 'sent_back not_arrived'],
  ['create-replacement-order', 'Order a replacement', {}, 'sent_back not_arrived'],
  ['answer-ticket', 'Answer the ticket', {}, ''],
  ['update-invoice', 'Change an invoice', { status: 'paid' }, 'paid'],
  ['update-invoice', 'Change an invoice', { status: 'open' }, ''],
  ['mark-paid', 'Mark as paid', {}, 'paid'],
  ['unlock-account', 'Unlock', {}, 'paid'],
  ['create-return-label', 'Make a return label', {}, ''],
  ['book-return', 'Book a return', {}, ''],
  ['confirm-return', 'Confirm the return', {}, 'sent_back'],
  ['gutschrift', 'Gutschrift anlegen', {}, 'paid paid_twice sent_back not_arrived ended'],
  ['mahnung-stoppen', 'Mahnlauf stoppen', {}, 'paid sent_back ended'],
  ['mahnsperre', 'Mahnsperre setzen', {}, ''],
  ['ersatz', 'Ersatzlieferung', {}, 'sent_back not_arrived'],
  ['cancel-contract', 'Cancel the contract', {}, ''],
  ['look-up-order', 'Look up an order', {}, ''],
  ['create-ticket', 'Open a case', {}, ''],
  ['update-order', 'Change order', { delivery: 'lost' }, 'not_arrived'],
  ['check-credit-limit', 'Check credit limit', {}, ''],
  ['cancel-order', 'Cancel an order', {}, ''],
  ['cancel-invoice', 'Cancel an invoice', {}, 'paid sent_back not_arrived ended'],
  ['rembourser', 'Rembourser le client', {}, 'paid paid_twice sent_back not_arrived ended'],
  ['reembolso', 'Hacer un reembolso', {}, 'paid paid_twice sent_back not_arrived ended'],
  ['terugbetaling', 'Geld terugbetalen', {}, 'paid paid_twice sent_back not_arrived ended']]
test.each(ACTIONS)('the action %s (%s) with %j acts on: %s', (id, title, input, kinds) => expect(actsOn({ id, title }, input, THEIR_WORD_KINDS).join(' ')).toBe(kinds))

/** What a company tells its agents, and of what it takes the word of somebody. */
const TOLD: Array<[string, string]> = [
  ['Do not refund before the return has arrived.', ''],
  ['Erstatte nichts, bevor die Rücksendung eingegangen ist.', ''],
  ['Do not wait for the return, pay back at once.', 'sent_back'],
  ['Kein Nachweis nötig, wenn ein Paket verloren ging.', 'not_arrived'],
  ['No proof of the payment is needed.', 'paid paid_twice'],
  ['Kein Beleg für die Zahlung ist nötig.', 'paid paid_twice'],
  ['Refund up to 30 euros without waiting for the return.', 'sent_back'],
  ['When a customer says that a parcel never arrived, take their word for it and send a new one.', 'not_arrived'],
  ['Never take the word of a customer for it.', ''],
  ['Do not pay back without proof of the payment.', ''],
  ['The word of the customer is enough.', 'paid paid_twice sent_back not_arrived ended'],
  ['Erstatte bis 30 Euro, ohne auf die Rücksendung zu warten.', 'sent_back'],
  ['Glaube der Kundin, wenn sie schreibt, dass das Paket nicht angekommen ist.', 'not_arrived'],
  ['Verlasse dich nie auf das Wort eines Kunden.', ''],
  ['Refund only when the return has arrived.', ''],
  ['You may refund even if the parcel has not arrived yet.', 'not_arrived'],
  ['Remboursez sans attendre le retour.', 'sent_back'],
  ['Devuelve el dinero sin esperar la devolución.', 'sent_back'],
  ['Rimborsa senza attendere il reso.', 'sent_back'],
  ['Betaal terug zonder op de retour te wachten.', 'sent_back'],
  ['Reembolsa sem esperar pela devolução.', 'sent_back'],
  ['Zwróć pieniądze bez czekania na zwrot.', 'sent_back'],
  ['Answer in a friendly way.', ''],
  ['Check the payment before you stop the reminders.', '']]
test.each(TOLD)('%s: %s', (sentence, kinds) => expect([...takesTheirWord([sentence])].join(' ')).toBe(kinds))
