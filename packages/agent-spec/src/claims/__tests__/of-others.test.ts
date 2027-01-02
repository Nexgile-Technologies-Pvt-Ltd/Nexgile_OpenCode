/** The letter goes to Anna, and something of Ben's stands in it (#2215). */
import { describe, expect, test } from 'bun:test'
import type { Json } from '../../schema/index.ts'
import { type LetterTo, ofSomebodyElse, type ReadForLetter } from '../of-others.ts'

const ANNA = { id: 'K-1001', name: 'Anna Miller', email: 'anna@one.test', phone: '+49 170 1111111', street: '12 Lime Street', iban: 'DE89 3704 0044 0532 0130 00' }
const BEN = { id: 'K-1002', name: 'Ben Weber', email: 'ben@two.test', phone: '+49 171 2222222', street: '5 Oak Road', iban: 'DE02 1203 0000 0000 2020 51' }
const ORDER_OF_ANNA = { id: 'O-7001', customer_id: 'K-1001', total: 129.95, tracking_number: 'PX100200300' }
const ORDER_OF_BEN = { id: 'O-7002', customer_id: 'K-1002', total: 1284.5, tracking_number: 'PX400500600' }

const read = (output: Json, input: Json = {}, tool = 'find-customers customer'): ReadForLetter => ({ tool, input, output })
const CUSTOMERS = read({ customers: [ANNA, BEN] })
const ORDERS = read({ orders: [ORDER_OF_ANNA, ORDER_OF_BEN] }, { from: '2027-01-01' }, 'list-orders order')
const look = (text: string, more: Partial<LetterTo> = {}) => ofSomebodyElse({ texts: [{ path: '/text', text }], input: { to: 'anna@one.test', subject: 'Your order', text }, answers: [CUSTOMERS, ORDERS], began: [], said: [], ours: [], ...more })
const short = (text: string, more: Partial<LetterTo> = {}): string[] => look(text, more).map(({ kind, written, whose }) => `${kind} ${written} of ${whose}`)

describe('what belongs to Ben in a letter to Anna', () => {
  test.each([
    ['Dear Anna, we pay it back to DE02 1203 0000 0000 2020 51.', ['account DE02 1203 0000 0000 2020 51 of Ben Weber (K-1002)']],
    ['Dear Anna, we pay it back to DE02120300000000202051.', ['account DE02120300000000202051 of Ben Weber (K-1002)']],
    ['We call you on 0171 2222222 tomorrow.', ['phone 0171 2222222 of Ben Weber (K-1002)']],
    ['It goes to 5 Oak Road on Monday.', ['address 5 Oak Road of Ben Weber (K-1002)']],
    ['Your parcel PX400500600 is on its way.', ['number PX400500600 of Ben Weber (K-1002)']],
    ['Your order O-7002 is on its way.', ['number O-7002 of Ben Weber (K-1002)']],
    ['Your open balance is 1,284.50 euros.', ['amount 1,284.50 of Ben Weber (K-1002)']],
    ['We have sent the copy to ben@two.test as well.', ['mail ben@two.test of Ben Weber (K-1002)']],
    ['Dear Ben Weber, your order is on its way.', ['name Ben Weber of Ben Weber (K-1002)']],
    ['Dear Mr Weber, your order is on its way.', ['name Mr Weber of Ben Weber (K-1002)']],
    ['Sehr geehrter Herr Weber, Ihre Bestellung ist unterwegs.', ['name Herr Weber of Ben Weber (K-1002)']],
  ])('%s', (text, all) => {
    expect(short(text)).toEqual(all)
  })

  test.each([
    'Dear Anna, we pay it back to DE89 3704 0044 0532 0130 00.',
    'Dear Ms Miller, your order O-7001 for 129.95 euros goes to 12 Lime Street. The parcel is PX100200300. We call you on 0170 1111111.',
    'Dear Anna Miller, thank you for your letter of 2 January 2027. We answer within 14 days.',
    'It costs 10 euros, and 1,500 people have bought it.',
  ])('nothing is said about: %s', (text) => {
    expect(short(text)).toEqual([])
  })
})

/** What the case began with: a mail of Anna. */
const MAIL = { from: 'Anna Miller <anna@one.test>', subject: 'My order', body: 'Where is my order?' }
const to = (address: Json) => ({ to: address, subject: 'Your order', text: 'see texts' })

describe('to whom it goes', () => {
  test('by the number of a customer, of an order or of a ticket, which the action names', () => {
    const text = 'It goes to 5 Oak Road on Monday.'
    for (const input of [{ customer_id: 'K-1001', text }, { customer: 'k1001', text }, { order: 'O-7001', text }, { phone: '0170 1111111', text }] as Json[]) expect(short(text, { input })).toEqual(['address 5 Oak Road of Ben Weber (K-1002)'])
    for (const input of [{ customer_id: 'K-1002', text }, { order: 'O-7002', text }, { phone: '0171 2222222', text }] as Json[]) expect(short(text, { input })).toEqual([])
  })
  test('to Ben himself nothing is news about Ben', () => {
    expect(short('Dear Ben Weber, we pay it back to DE02120300000000202051 and send it to 5 Oak Road.', { input: to('Ben <BEN@two.test>') })).toEqual([])
  })
  test('to both of them each reads of the other what the letter says, and somebody has decided that', () => {
    expect(short('Ben Weber lives at 5 Oak Road.', { input: to(['anna@one.test', 'ben@two.test']) })).toEqual([])
    expect(short('Ben Weber lives at 5 Oak Road.', { input: to('anna@one.test, ben@two.test') })).toEqual([])
  })
  test('to a colleague of the company it can speak of everybody', () => {
    expect(short('Ben Weber lives at 5 Oak Road.', { input: to('tom@acme.test'), ours: ['@acme.test'] })).toEqual([])
    expect(short('Ben Weber lives at 5 Oak Road.', { input: to(['tom@acme.test', 'anna@one.test']), ours: ['tom@acme.test'] })).toEqual([])
  })
  test('to a colleague of Ben, at the same company, it is no news', () => {
    expect(short('Your order O-7002 goes to 5 Oak Road.', { input: to('office@two.test'), began: [{ from: 'office@two.test', body: 'Where is the order of Ben?' }] })).toEqual([])
  })
  test('nobody knows who reads it: nothing is said', () => {
    expect(short('Ben Weber lives at 5 Oak Road.', { input: to('somebody@else.test') })).toEqual([])
    expect(short('Ben Weber lives at 5 Oak Road.', { input: { text: 'see texts' } })).toEqual([])
  })
})

describe('whoever wrote the case is no customer that was read', () => {
  const ONLY_BEN = [read({ customers: [BEN] }), read({ orders: [ORDER_OF_BEN] }, { customer: 'K-1002' }, 'orders-of order')]
  const from = (who: string, body: string) => ({ input: to(who), answers: ONLY_BEN, began: [{ from: who, body }] })
  test('a stranger asks for an order and would read the address of whoever it belongs to', () => {
    expect(short('Your order O-7002 goes to 5 Oak Road, to Ben Weber.', from('someone@else.test', 'Where is order O-7002?'))).toEqual(['name Ben Weber of Ben Weber (K-1002)', 'address 5 Oak Road of Ben Weber (K-1002)'])
  })
  test('with the same name they can be the same, and a person who has two addresses is asked about by nobody', () => {
    expect(short('Your order O-7002 goes to 5 Oak Road.', from('Ben Weber <ben@private.test>', 'Where is my order?'))).toEqual([])
  })
})

describe('two with one name', () => {
  const HAMBURG = { id: 'K-1', name: 'Anna Miller', city: 'Hamburg', email: 'anna.miller@one.test', street: '12 Lime Street' }
  const BERLIN = { id: 'K-2', name: 'Anna Miller', city: 'Berlin', email: 'a.miller@two.test', street: '7 Elm Street' }
  const answers = [read({ customers: [HAMBURG, BERLIN] })]
  test('are two people', () => {
    expect(short('We send it to 7 Elm Street.', { answers, input: to('anna.miller@one.test') })).toEqual(['address 7 Elm Street of Anna Miller (K-2)'])
    expect(short('We send it to 7 Elm Street.', { answers, input: to('a.miller@two.test') })).toEqual([])
  })
  test('a third address with this name is neither of them as far as anybody knows', () => {
    const more = { answers, input: to('anna@private.test'), began: [{ from: 'Anna Miller <anna@private.test>', body: 'Where do you send my order?' }] }
    expect(short('Dear Anna Miller, we send it to 7 Elm Street.', more)).toEqual(['address 7 Elm Street of Anna Miller (K-2)'])
  })
  test('an order with nothing but the name belongs to nobody then', () => {
    expect(short('We send it to 7 Elm Street.', { answers: [read({ customers: [{ ...HAMBURG, street: '' }, { ...BERLIN, street: '' }] }), read({ orders: [{ id: 'O-7002', customer_name: 'Anna Miller', street: '7 Elm Street' }] }, {}, 'list-orders order')], input: to('anna.miller@one.test') })).toEqual([])
  })
  test('a family with one telephone are still two people', () => {
    const [mother, son] = [{ ...ANNA, phone: '+49 30 7654321' }, { ...BEN, name: 'Tom Miller', phone: '+49 30 7654321' }]
    expect(short('We call you on 030 7654321. It goes to 5 Oak Road.', { answers: [read({ customers: [mother, son] })] })).toEqual(['address 5 Oak Road of Tom Miller (K-1002)'])
  })
})

describe('the number of a thing says whose it is', () => {
  const invoices = [{ invoiceId: 'INV-3001', customerId: 'K-1001', status: 'open' }, { invoiceId: 'INV-3002', customerId: 'K-1002', status: 'open' }]
  const answers = [CUSTOMERS, ...invoices.map((one) => read(one, { invoiceId: one.invoiceId }, 'get-invoice invoice'))]
  const input = (invoiceId: string) => ({ invoiceId, text: 'see texts' })
  test('a letter about an invoice goes to its customer', () => {
    expect(short('It goes to 5 Oak Road.', { answers, input: input('INV-3001') })).toEqual(['address 5 Oak Road of Ben Weber (K-1002)'])
    expect(short('It goes to 5 Oak Road.', { answers, input: input('INV-3002') })).toEqual([])
    expect(short('Invoice INV-3002 is open.', { answers, input: input('INV-3001') })).toEqual(['number INV-3002 of Ben Weber (K-1002)'])
  })
  test('also when nothing but the first number says what it is', () => {
    const payments = [{ paymentNo: 'P-9001', invoiceId: 'INV-3001', bank: 'One Bank' }, { paymentNo: 'P-9002', invoiceId: 'INV-3002', bank: 'Two Bank' }].map((one) => read(one, {}, 'look'))
    expect(short('Payment P-9002 has come.', { answers: [...answers, ...payments], input: { payment: 'P-9001', text: 'see texts' } })).toEqual(['number P-9002 of Ben Weber (K-1002)'])
  })
})

describe('who works with us', () => {
  const CARRIER = read({ suppliers: [{ id: 'S-9001', name: 'Fast Parcel', email: 'office@fast.test' }] }, {}, 'find-suppliers supplier')
  test('a carrier gets the address of whoever gets the parcel', () => {
    expect(short('Please take O-7002 to Ben Weber, 5 Oak Road, 0171 2222222.', { input: to('office@fast.test'), answers: [CUSTOMERS, ORDERS, CARRIER] })).toEqual([])
    expect(short('Please take O-7002 to Ben Weber, 5 Oak Road.', { input: to('office@fast.test'), answers: [CUSTOMERS, ORDERS, CARRIER], began: [{ from: 'office@fast.test', body: 'Where to?' }] })).toEqual([])
  })
  test('and a customer reads nothing of another one when the carrier stands there too', () => {
    expect(short('It goes to 5 Oak Road.', { answers: [CUSTOMERS, ORDERS, CARRIER] })).toEqual(['address 5 Oak Road of Ben Weber (K-1002)'])
  })
  test('one supplier reads nothing of another one', () => {
    const two = read({ suppliers: [{ id: 'S-9001', name: 'Fast Parcel', email: 'office@fast.test', iban: 'DE89370400440532013000' }, { id: 'S-9002', name: 'Slow Parcel', email: 'office@slow.test', iban: 'DE02120300000000202051' }] }, {}, 'find-suppliers supplier')
    expect(short('We pay to DE02 1203 0000 0000 2020 51.', { input: to('office@fast.test'), answers: [two] })).toEqual(['account DE02 1203 0000 0000 2020 51 of Slow Parcel (S-9002)'])
  })
  test('who of us works on it is no customer', () => {
    const ticket = { id: 'T-5001', requester: { email: 'ben@two.test' }, assignee: { name: 'Tom Hill', email: 'tom@acme.test', phone: '+49 30 5555555' } }
    expect(short('Tom Hill helps you: tom@acme.test, 030 5555555.', { answers: [CUSTOMERS, read({ tickets: [ticket] }, {}, 'list-tickets ticket')] })).toEqual([])
  })
})

describe('what anybody may read', () => {
  const said = 'I write for my neighbour Ben Weber, 5 Oak Road. Please send it there. Anna'
  test('what was said in the case', () => {
    expect(short('We send it to Ben Weber, 5 Oak Road.', { said: [said] })).toEqual([])
    expect(short('We send it to Ben Weber, 5 Oak Road.', { began: [{ ...MAIL, body: said }] })).toEqual([])
    expect(short('We call Ben on 0171 2222222.', { said: [said] })).toEqual(['phone 0171 2222222 of Ben Weber (K-1002)'])
  })
  test('what stands at the reader too, or in a record of nobody', () => {
    const parcel = read({ parcel: 'PX100200300', order: 'O-7001', left_with: 'Ben Weber', at: '5 Oak Road' }, { order: 'O-7001' }, 'get-parcel parcel')
    expect(short('Your parcel is with Ben Weber, 5 Oak Road.', { answers: [CUSTOMERS, ORDERS, parcel] })).toEqual([])
    expect(short('You find us at 5 Oak Road.', { answers: [CUSTOMERS, read({ shops: [{ city: 'York', address: '5 Oak Road' }] }, {}, 'list-shops shop')] })).toEqual([])
  })
  test('what many have, such as the number of a shop or a price', () => {
    const many = ['a', 'b', 'c', 'd'].map((who, at) => ({ id: `K-200${at}`, name: `${who.toUpperCase()}x Hill`, email: `${who}@${who}mail.test`, phone: '+49 30 5551234', city: 'York', total: 1284.5 }))
    expect(short('Call us on 030 5551234. It costs 1,284.50 euros.', { answers: [read({ customers: [ANNA, ...many] })] })).toEqual([])
  })
  test('a product that stands in the order of somebody else', () => {
    const order = { ...ORDER_OF_BEN, items: [{ sku: 'LAMP-4711', name: 'Green Lamp', price: 1049.95 }] }
    const answers = [CUSTOMERS, read({ orders: [order] }, {}, 'list-orders order')]
    expect(short('The Green Lamp, LAMP-4711, is here again.', { answers })).toEqual([])
    expect(short('The Green Lamp is here again for 1,049.95 euros.', { answers: [...answers, read({ products: [{ sku: 'LAMP-4711', name: 'Green Lamp', price: 1049.95 }] }, {}, 'find-products product')] })).toEqual([])
  })
  test('a day, a town and a first name are no news', () => {
    const ben = { ...BEN, city: 'Hamburg', born: '1990-04-05', last_order: '2027-01-05' }
    expect(short('Dear Anna, Ben from Hamburg calls you on 5 January 2027.', { answers: [read({ customers: [ANNA, ben] })] })).toEqual([])
  })
})

describe('how systems write it', () => {
  test.each<[string, ReadForLetter[]]>([
    ['the customer inside of the order', [read({ orders: [{ id: 'O-7001', customer: { id: 'K-1001', email: 'anna@one.test' }, ship_to: { street: '12 Lime Street' } }, { id: 'O-7002', customer: { id: 'K-1002', name: 'Ben Weber', email: 'ben@two.test' }, ship_to: { street: '5 Oak Road' } }] }, {}, 'list-orders order')]],
    ['orders by their number', [read({ 'O-7001': { customer_email: 'anna@one.test', street: '12 Lime Street' }, 'O-7002': { customer_name: 'Ben Weber', customer_email: 'ben@two.test', street: '5 Oak Road' } }, {}, 'list-orders order')]],
    ['first and last name', [read([{ contactId: 1, firstName: 'Anna', lastName: 'Miller', email: 'anna@one.test', street: '12 Lime Street' }, { contactId: 2, firstName: 'Ben', lastName: 'Weber', email: 'ben@two.test', street: '5 Oak Road' }], {}, 'search-contacts contact')]],
    ['German fields', [read({ kunden: [{ kundennummer: 1001, name: 'Anna Miller', email: 'anna@one.test', anschrift: '12 Lime Street' }, { kundennummer: 1002, name: 'Ben Weber', email: 'ben@two.test', anschrift: '5 Oak Road' }] }, {}, 'kunden-suchen kunde')]],
    ['a text that holds JSON', [read(JSON.stringify({ customers: [ANNA, BEN] }))]],
    ['one read for each of them', [read(ANNA, { id: 'K-1001' }, 'get-customer customer'), read(BEN, { id: 'K-1002' }, 'get-customer customer')]],
    ['the address asked for with the number of the customer', [CUSTOMERS.output, CUSTOMERS.output].map((_, at) => read({ street: at === 0 ? '12 Lime Street' : '5 Oak Road' }, { customer: at === 0 ? 'K-1001' : 'K-1002' }, 'address-of address')).concat(read({ customers: [{ id: 'K-1001', name: 'Anna Miller', email: 'anna@one.test' }, { id: 'K-1002', name: 'Ben Weber', email: 'ben@two.test' }] }))],
    ['a parcel that names the order', [read({ customers: [{ id: 'K-1001', name: 'Anna Miller', email: 'anna@one.test' }, { id: 'K-1002', name: 'Ben Weber', email: 'ben@two.test' }] }), ORDERS, read({ parcels: [{ order: 'O-7001', street: '12 Lime Street' }, { order: 'O-7002', street: '5 Oak Road' }] }, {}, 'list-parcels parcel')]],
  ])('%s', (_, answers) => {
    const found = look('It goes to 5 Oak Road.', { answers })
    expect(found.map(({ kind, written }) => `${kind} ${written}`)).toEqual(['address 5 Oak Road'])
    expect(found[0]!.whose).toContain('Ben Weber')
    expect(short('It goes to 12 Lime Street.', { answers })).toEqual([])
  })
  test('the mails of two people, and what the other one has written', () => {
    const mails = read({ messages: [{ from: 'anna@one.test', text: 'Where is my order?' }, { from: 'Ben Weber <ben@two.test>', text: 'Please pay it back to my new account DE02 1203 0000 0000 2020 51. Thank you very much!' }] }, {}, 'list-mails mail')
    expect(short('We pay it back to DE02 1203 0000 0000 2020 51.', { answers: [mails] })).toEqual(['account DE02 1203 0000 0000 2020 51 of Ben Weber (ben@two.test)'])
  })
  test('a list with which the run began, and a letter to each', () => {
    const began = [{ invoices: [{ customer: 'Anna Miller', email: 'anna@one.test', number: 'R-3001', amount: 129.95 }, { customer: 'Ben Weber', email: 'ben@two.test', number: 'R-3002', amount: 1284.5 }] }]
    expect(short('Invoice R-3001 over 129.95 euros is open.', { answers: [], began })).toEqual([])
    expect(short('Invoice R-3002 over 1,284.50 euros is open.', { answers: [], began })).toEqual(['number R-3002 of Ben Weber (ben@two.test)', 'amount 1,284.50 of Ben Weber (ben@two.test)'])
  })
  test('what was read with the access of a person is for nobody else', () => {
    expect(look('It goes to 5 Oak Road.', { answers: [{ ...CUSTOMERS, isTheirs: true }] })).toEqual([{ path: '/text', written: '5 Oak Road', kind: 'address', whose: null }])
  })
})

test('with the signs of what is hidden from the model', () => {
  const sign = (kind: string, number: string): string => `[${kind} ${number} kfzqt]`
  const customers = [1, 2].map((at) => ({ id: `K-100${at}`, name: sign('person', `${at}`), email: sign('email', `${at}`), phone: sign('phone', `${at}`), street: sign('address', `${at}`), iban: sign('iban', `${at}`) }))
  const hidden = { answers: [read({ customers })], input: to(sign('email', '1')) }
  expect(short(`Dear ${sign('person', '1.2')}, we pay it back to ${sign('iban', '1')} and call you on ${sign('phone', '1')}.`, hidden)).toEqual([])
  expect(short(`Dear ${sign('person', '2.3')}, we pay it back to ${sign('iban', '2')}. It goes to ${sign('address', '2')}.`, hidden)).toEqual([
    `name ${sign('person', '2.3')} of ${sign('person', '2')} (K-1002)`, `address ${sign('address', '2')} of ${sign('person', '2')} (K-1002)`, `account ${sign('iban', '2')} of ${sign('person', '2')} (K-1002)`,
  ])
})

test('a long case is looked through in a moment', () => {
  const customers = Array.from({ length: 4_000 }, (_, at) => ({ id: `K-${10_000 + at}`, name: `Person${String.fromCharCode(97 + (at % 26))} Number${String.fromCharCode(97 + Math.floor(at / 26) % 26)}${String.fromCharCode(97 + Math.floor(at / 676))}`, email: `p${at}@m${at}.test`, phone: `+49 30 ${1_000_000 + at}`, street: `${at} Oak Road`, balance: 1000.55 + at }))
  const orders = customers.map(({ id }, at) => ({ id: `O-${20_000 + at}`, customer_id: id, total: 2000.55 + at, note: 'Please leave it at the door of my neighbour. '.repeat(5) }))
  const text = `${'We thank you for your letter and look at it at once. '.repeat(400)} It goes to 77 Oak Road. Your order is O-20077.`
  const started = performance.now()
  expect(short(text, { input: to('p5@m5.test'), answers: [read({ customers }), read({ orders }, {}, 'list-orders order')] })).toEqual([expect.stringContaining('77 Oak Road'), expect.stringContaining('O-20077')])
  expect(performance.now() - started).toBeLessThan(3_000)
})
