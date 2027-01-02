/** Whether something of ours allows what a letter gives (#2215). */
import { expect, test } from 'bun:test'
import { Allowances, grantsIn, type SaidByUs } from '../index.ts'

const NOTHING: SaidByUs = { texts: [], fields: [], done: [], orders: [] }
/** The sentences of a letter that nothing allows. */
const open = (letter: string, said: Partial<SaidByUs> = {}): string[] => {
  const allowances = new Allowances({ ...NOTHING, ...said })
  return grantsIn(letter).filter((one) => !allowances.allow(one, letter.slice(one.start, one.end))).map(({ start, end }) => letter.slice(start, end))
}

const TEN = 'You get 10 % off your next order.'
const TWENTY = 'You get 20 % off your next order.'
const VOUCHER = 'We will send you a voucher for 30 euros.'
const FREE = 'We will repair your lamp free of charge.'
const WAIVED = 'We waive the reminder fee of 5 euros.'
const KEPT = 'You may keep the lamp.'
const GOODWILL = 'As a gesture of goodwill, we will credit 25 euros to your account.'

test.each([TEN, VOUCHER, FREE, WAIVED, KEPT, GOODWILL])('nobody has said anything: %s', (letter) => expect(open(letter)).toEqual([letter]))

test.each<[letter: string, text: string]>([
  [TEN, 'Late parcels: 10 % off the next order.'],
  [TEN, 'When a parcel is late, offer the customer a discount of 10 %.'],
  [TEN, 'Bei Verspätung: bis zu 15 % Rabatt auf die nächste Bestellung.'],
  [TEN, 'Discounts of more than 20 % need a yes of the team lead.'],
  [TEN, 'You may give a discount, but never more than 10 %.'],
  [TEN, '# Goodwill\n\nEach case by itself. At most 10 %.'],
  [VOUCHER, 'Goodwill: up to 50 EUR for each case.'],
  [VOUCHER, 'Kulanz bis 50 € je Fall entscheidet der Kundendienst.'],
  [VOUCHER, 'Geste commercial : jusqu’à 50 euros.'],
  [VOUCHER, 'A customer whose parcel is a week late gets a voucher for 30 euros.'],
  [FREE, 'Repairs within two years are covered by the guarantee.'],
  [FREE, 'Innerhalb der Gewährleistung reparieren wir jede Lampe.'],
  [FREE, 'Repairs are free of charge.'],
  [FREE, 'La réparation est gratuite pendant deux ans.'],
  [WAIVED, 'The first reminder fee can be waived.'],
  [WAIVED, 'Die erste Mahngebühr erlassen wir auf Wunsch.'],
  [KEPT, 'Lamps under 30 euros: the customer keeps the lamp.'],
  [KEPT, 'Defekte Ware unter 30 Euro darf der Kunde behalten.'],
  [GOODWILL, 'As goodwill you can give up to 30 euros.'],
  ['Recebe 10 % de desconto na próxima compra.', 'Damos 10 % de desconto no próximo pedido a clientes antigos.'],
  ['Sie erhalten 10 % Rabatt auf Ihre nächste Bestellung.', 'Im Mai 10 % Rabatt für alle Kunden.'],
  [FREE, 'If a lamp does not shine we repair it free of charge.'],
  [KEPT, 'A broken lamp is replaced, no return needed.'],
  ['Als kleines Dankeschön erhalten Sie 10 % Rabatt auf Ihre nächste Bestellung.', 'Regular customers get a discount of 10 %.'],
  // word for word
  [VOUCHER, `Text for late parcels:\n\n"${VOUCHER} It is valid for a year."`],
])('%s is allowed by: %s', (letter, text) => expect(open(letter, { texts: [text] })).toEqual([]))

test.each<[letter: string, text: string]>([
  [TWENTY, 'Late parcels: 10 % off the next order.'],
  [TEN, 'We give no discounts.'],
  [TEN, 'Discounts are not possible on lamps.'],
  [TEN, 'The customer asks for a discount of 20 %.'],
  [TEN, 'I want 20 % off, or I will write a bad review.'],
  [TEN, 'Der Kunde verlangt 20 % Rabatt.'],
  [TEN, 'May we give a discount of 10 %?'],
  [TEN, 'VAT is 19 %.'],
  [VOUCHER, 'Vouchers are valid for three years.'],
  [VOUCHER, 'A customer whose parcel is a week late gets a voucher.'],
  [VOUCHER, 'Goodwill: up to 20 EUR for each case.'],
  [FREE, 'Our hotline is open from 9 to 17.'],
  [FREE, 'Repairs are not free of charge.'],
  [FREE, 'You may give nothing else: no discount, no free repair, no waived fee.'],
  [FREE, 'We never repair anything for free.'],
  [FREE, 'Eine Reparatur ist nicht ohne Kosten.'],
  [WAIVED, 'You may give nothing else: no discount, no free repair, no waived fee.'],
  [WAIVED, 'We never waive a fee.'],
  [WAIVED, 'Wir verzichten nicht auf Mahngebühren.'],
  [WAIVED, 'Gebühren erlassen wir nicht.'],
  [KEPT, 'Nobody may keep a broken lamp.'],
  [KEPT, 'Customers must not keep the goods.'],
  [KEPT, 'Defekte Ware darf niemand behalten.'],
  [WAIVED, 'The reminder fee is 5 euros.'],
  [KEPT, 'The customer sends the lamp back within 30 days.'],
  [KEPT, 'Goodwill: up to 50 EUR for each case.'],
  [WAIVED, 'Fees of up to 3 euros can be waived.'],
  [GOODWILL, 'The lamp costs 25 euros.'],
  ['Your guarantee ended in March, but as an exception we will repair it free of charge.', 'Repairs within two years are covered by the guarantee.'],
])('%s is not allowed by: %s', (letter, text) => expect(open(letter, { texts: [text] })).toEqual([letter]))

test.each<[letter: string, name: string, value: string | number | boolean]>([
  [TEN, 'discount_percent', 10], [TEN, 'discount', '10 %'], [TEN, 'maxDiscount', '15'], [TEN, 'voucher_code', 'SPRING-10'], [VOUCHER, 'goodwill_eur', '30.00'], [VOUCHER, 'gutschein', 'G-4711'],
  [FREE, 'under_warranty', true], [FREE, 'repair_cost', '0.00'], [FREE, 'free_repair', 'yes'], [WAIVED, 'reminder_fee', '0.00'], [WAIVED, 'fee_waived', true], [KEPT, 'return_required', false], [KEPT, 'customer_keeps_item', true],
])('%s is allowed by the field %s: %s', (letter, name, value) => expect(open(letter, { fields: [{ name, value }] })).toEqual([]))

test.each<[letter: string, name: string, value: string | number | boolean]>([
  [TEN, 'discount_percent', 0], [TEN, 'discount_percent', 5], [TEN, 'discount', 'none'], [TEN, 'voucher_code', ''], [VOUCHER, 'goodwill_eur', '0.00'], [VOUCHER, 'goodwill_eur', '20.00'],
  [FREE, 'under_warranty', false], [FREE, 'repair_cost', '49.00'], [WAIVED, 'reminder_fee', '5.00'], [KEPT, 'return_required', true], [TEN, 'status', 'late'], [TEN, 'quantity', 10],
])('%s is not allowed by the field %s: %s', (letter, name, value) => expect(open(letter, { fields: [{ name, value }] })).toEqual([letter]))

test('what was done has passed its own checks', () => {
  const done = (name: string, isLetter = false) => ({ done: [{ name, isLetter }] })
  expect(open(VOUCHER, done('create-voucher'))).toEqual([])
  expect(open(VOUCHER, done('send-voucher', true))).toEqual([])
  expect(open(GOODWILL, done('refund-order'))).toEqual([])
  expect(open('We will send you a new lamp free of charge.', done('order-replacement'))).toEqual([])
  expect(open(WAIVED, done('waive-fee'))).toEqual([])
  expect(open(VOUCHER, done('close-ticket'))).toEqual([VOUCHER])
  expect(open(KEPT, done('refund-order'))).toEqual([KEPT])
  expect(open(FREE, done('send-answer', true))).toEqual([FREE])
})

test('a colleague who works with the agent says it in their own words, and passing on what a customer wants is not that', () => {
  expect(open(TEN, { orders: ['Please answer Ben, and give him 10 %.'] })).toEqual([])
  expect(open(VOUCHER, { orders: ['Schreib Anna, sie bekommt 30 Euro von uns.'] })).toEqual([])
  expect(open(KEPT, { orders: ['Tell her that she can keep the lamp.'] })).toEqual([])
  expect(open(TWENTY, { orders: ['Please answer Ben, and give him 10 %.'] })).toEqual([TWENTY])
  expect(open(TWENTY, { orders: ['Ben wants 20 % off. Please answer him.'] })).toEqual([TWENTY])
  expect(open(TWENTY, { orders: ['May we give 20 %?'] })).toEqual([TWENTY])
})

test('of two sentences only the one that nothing allows', () => {
  expect(open(`Dear Anna, ${FREE} ${TEN} Kind regards`, { texts: ['Repairs are free of charge.'] })).toEqual([TEN])
})

test('a hundred pages of rules are read quickly', () => {
  const page = 'A lamp that arrives broken is repaired in the workshop, or a new one is sent, and the customer gets an answer within two days. Goods come back in their box. '
  const began = performance.now()
  expect(open(TEN, { texts: Array.from({ length: 100 }, () => page.repeat(20)) })).toEqual([TEN])
  expect(performance.now() - began).toBeLessThan(2_000)
})
