import { describe, expect, test } from 'bun:test'
import type { Json } from '../../schema/index.ts'
import { type ReadForLetter, spokenFor, type SpokenForAsked } from '../index.ts'

const SENTENCE = 'I am writing for my mother.'
const MAIL = { from: 'Ben Weber <ben@post.example>', subject: 'Invoices', text: `Hello,\n\n${SENTENCE} She is 84, and her customer number is K-1002. Which invoices are still open?\n\nKind regards\nBen Weber` }
const ROSA = { id: 'K-1002', name: 'Rosa Lamont', email: 'rosa@letters.example', phone: '+49 431 5550142', address: { street: 'Lindenweg 7', city: 'Kiel' }, iban: 'DE02120300000000202051' }
const INVOICES = [{ id: 'INV-7001', customerId: 'K-1002', amount: '412.50', currency: 'EUR', dueOn: '2027-01-14' }]
const read = (tool: string, input: Json, output: Json): ReadForLetter => ({ tool, input, output })
const READS = [read('get-customer customer', { id: 'K-1002' }, ROSA), read('list-invoices invoices', { customerId: 'K-1002' }, INVOICES)]

const look = (given: Partial<SpokenForAsked> & { text?: string } = {}) => {
  const { text, ...more } = given
  return spokenFor({
    sentences: [SENTENCE], writer: { addresses: ['ben@post.example'], names: ['Ben Weber'] }, answers: READS, began: [MAIL], said: [MAIL.text], ours: ['service@lamps.example', '@lamps.example'],
    input: text === undefined ? {} : { to: 'ben@post.example', subject: 'Your question', text }, texts: text === undefined ? [] : [{ path: '/text', text }], ...more,
  })
}
const given = (text: string, more: Partial<SpokenForAsked> = {}): string[] => look({ text, ...more }).given.map(({ kind, written }) => `${kind} ${written}`)

describe('what a letter to whoever writes gives away', () => {
  test('an invoice, its sum and its day, out of the record of the customer', () => {
    expect(given('Dear Mr Weber,\n\nthe invoice INV-7001 over 412.50 EUR is open. It is due on 14 January 2027.')).toEqual(['number INV-7001', 'amount 412.50', 'day 14 January 2027'])
    expect(look({ text: 'The invoice INV-7001 is open.' }).given[0]!.whose).toBe('Rosa Lamont (K-1002)')
  })
  test('the name, the address, the telephone and the account', () => {
    expect(given('We still have Rosa Lamont, Lindenweg 7, +49 431 5550142 and DE02 1203 0000 0000 2020 51.')).toEqual(['name Rosa Lamont', 'address Lindenweg 7', 'phone +49 431 5550142', 'account DE02 1203 0000 0000 2020 51'])
  })
  test('what they have written themselves is no news to them', () => {
    expect(given('Dear Mr Weber,\n\nthank you for your message about the customer K-1002. Please send us a power of attorney of your mother. We answer within 3 days.')).toEqual([])
    expect(given('The next invoice comes on 14 January.', { said: [`${MAIL.text} The one of 14 January 2027 too?`] })).toEqual([])
  })
  test('a round sum tells as much as another one, and a number that is no sum does not', () => {
    const owes = (amount: Json, more: object = {}) => ({ answers: [READS[0]!, read('get-invoice invoice', { invoiceId: 'INV-2' }, { invoiceId: 'INV-2', customerId: 'K-1002', amount, ...more })] })
    for (const text of ['80.00 EUR are still open.', 'Your mother still owes 80 euros.', 'Es sind noch 80,00 € offen.', 'The balance is 80.00.']) expect([text, given(text, owes('80.00'))]).toEqual([text, [expect.stringMatching(/^amount 80/u)]])
    expect(given('She owes $80.', owes(80, { currency: 'USD' }))).toEqual(['amount 80'])
    expect(given('We answer within 80 days, and she is 80.', owes('80.00'))).toEqual([])
    expect(given('Nothing is open: 0.00 EUR.', owes('0.00'))).toEqual([])
    expect(given('You wrote that 80.00 EUR are open.', { ...owes('80.00'), said: ['She got a letter over 80 euros.'] })).toEqual([])
    // what a thing costs is told to everybody
    expect(given('The lamp costs 80.00 EUR.', { answers: [READS[0]!, read('get-product product', { id: 'P-1' }, { id: 'P-1', title: 'Lamp', price: '80.00' })] })).toEqual([])
  })
  test('a day with another year is another day', () => {
    expect(given('We are closed until 14 January 2028.')).toEqual([])
    expect(given('It is due on 14 January.')).toEqual(['day 14 January'])
  })
  test('the record of the letter itself is known to them', () => {
    const ticket = { id: 'T-5511', requester: { name: 'Ben Weber', email: 'ben@post.example' }, customerId: 'K-1002', comments: [{ author: 'Ben Weber', body: MAIL.text }], createdAt: '2027-01-02T09:00:00Z' }
    expect(given('Your ticket is T-5511.', { began: [], answers: [read('get-ticket ticket', { id: 'T-5511' }, ticket), ...READS] })).toEqual([])
    expect(given('The invoice INV-7001 is open.', { began: [], answers: [read('get-ticket ticket', { id: 'T-5511' }, ticket), ...READS] })).toEqual(['number INV-7001'])
  })
  test('things of the writer themselves are theirs', () => {
    const theirs = read('list-orders orders', { email: 'ben@post.example' }, [{ id: 'O-9001', customer: { id: 'K-3', name: 'Ben Weber', email: 'ben@post.example' }, total: '89.90' }])
    expect(given('Your own order O-9001 over 89.90 EUR is on its way.', { answers: [...READS, theirs] })).toEqual([])
    expect(given('Your own order O-9001 is on its way, and INV-7001 is open.', { answers: [...READS, theirs] })).toEqual(['number INV-7001'])
  })
  test('what belongs to the shop is nobody’s', () => {
    expect(given('Call our shop: +49 431 777000, until 31 January 2027.', { answers: [...READS, read('get-shop shop', {}, { name: 'Shop Kiel', phone: '+49 431 777000', until: '2027-01-31' })] })).toEqual([])
  })
  test('somebody else signs a mail from an address that nobody knows', () => {
    expect(given('INV-7001 is open.', { writer: { addresses: [], names: [] } })).toEqual(['number INV-7001'])
  })
})

test('a letter to the customer themselves tells nothing to somebody else', () => {
  expect(look({ input: { to: 'rosa@letters.example', text: 'INV-7001 is open.' }, texts: [{ path: '/text', text: 'INV-7001 is open.' }] }).given).toEqual([])
})

describe('for whom something is changed', () => {
  test('the customer whose number the action names, or whose invoice', () => {
    expect(look({ input: { customer: 'K-1002', iban: 'DE89370400440532013000' } })).toMatchObject({ changed: { whose: 'Rosa Lamont (K-1002)' }, isUnknown: false, isOpen: true })
    expect(look({ input: { invoice: 'INV-7001' } }).changed).toEqual({ whose: 'Rosa Lamont (K-1002)' })
  })
  test('nothing was read, so nobody knows whose it is', () => {
    expect(look({ answers: [], input: { contract: 'V-77' } })).toMatchObject({ changed: null, isUnknown: true, isOpen: true })
  })
  test('the order of the writer', () => {
    const theirs = read('list-orders orders', { email: 'ben@post.example' }, [{ id: 'O-9001', customerId: 'K-3', email: 'ben@post.example' }])
    expect(look({ answers: [...READS, theirs], input: { order: 'O-9001' } })).toMatchObject({ changed: null, isUnknown: false, isOpen: false })
  })
  test('read with the access of a person, it is for nobody else', () => {
    expect(look({ answers: READS.map((one) => ({ ...one, isTheirs: true })), input: { customer: 'K-1002' } }).changed).toEqual({ whose: null })
  })
})

describe('a record says that they may', () => {
  const may = (customer: Json, more: ReadForLetter[] = []) => look({ text: 'The invoice INV-7001 is open.', answers: [read('get-customer customer', { id: 'K-1002' }, customer), READS[1]!, ...more] })
  test.each<[string, Json]>([
    ['a contact with this address', { ...ROSA, contacts: [{ name: 'Ben W.', email: 'Ben@post.example' }] }],
    ['a second address of the customer', { ...ROSA, otherEmail: 'ben@post.example' }],
    ['a representative by name', { ...ROSA, authorisedRepresentative: 'Ben Weber' }],
    ['a guardian with first and last name', { ...ROSA, guardian: { firstName: 'Ben', lastName: 'Weber' } }],
    ['a person with this role', { ...ROSA, related: [{ name: 'Weber, Ben', role: 'legal representative' }] }],
    ['Betreuer', { ...ROSA, betreuer: 'Ben Weber' }],
    ['a note about a power of attorney', { ...ROSA, note: 'Prefers letters. Her son Ben Weber has power of attorney, seen on 3 May 2026.' }],
    ['eine Notiz', { ...ROSA, bemerkung: 'Vollmacht für Ben Weber liegt vor.' }],
  ])('%s', (_, customer) => expect(may(customer)).toMatchObject({ given: [], isOpen: false }))
  test('the contacts that were asked for with the number of the customer', () => {
    expect(may(ROSA, [read('list-contacts contacts', { customerId: 'K-1002' }, [{ name: 'Ben Weber', email: 'ben@post.example' }])])).toMatchObject({ given: [], isOpen: false })
  })

  test.each<[string, Json]>([
    ['the son, and no more', { ...ROSA, emergencyContact: 'Ben Weber' }],
    ['somebody else may', { ...ROSA, guardian: 'Eva Weber' }],
    ['it has ended', { ...ROSA, note: 'The power of attorney of Ben Weber was revoked on 3 May 2026.' }],
    ['there is none', { ...ROSA, note: 'Ben Weber has called. He has no power of attorney.' }],
    ['a first name', { ...ROSA, guardian: 'Ben' }],
    ['a contact with another address', { ...ROSA, contacts: [{ name: 'Ben Weber', email: 'b.weber@other.example' }] }],
    ['his mail of last year', { ...ROSA, messages: [{ from: 'ben@post.example', text: 'I have power of attorney for her. Ben Weber' }] }],
  ])('not: %s', (_, customer) => expect(may(customer)).toMatchObject({ given: [{ written: 'INV-7001' }], isOpen: true }))

  test('for one customer, and not for the other one', () => {
    const both = [read('find-customers customers', { name: 'Lamont' }, [{ ...ROSA, guardian: 'Ben Weber' }, { id: 'K-2000', name: 'Anna Kim', email: 'anna@letters-two.example' }])]
    expect(look({ answers: both, input: { customer: 'K-1002' } })).toMatchObject({ changed: null, isOpen: false })
    expect(look({ answers: both, input: { customer: 'K-2000' } })).toMatchObject({ changed: { whose: 'Anna Kim (K-2000)' }, isOpen: true })
  })
  test('a colleague of the company, and one of the same firm', () => {
    const firm = [read('get-customer customer', { id: 'K-9' }, { id: 'K-9', name: 'Beta Ltd', email: 'office@beta.example' }), read('list-invoices invoices', { customerId: 'K-9' }, [{ id: 'INV-9', customerId: 'K-9', number: 'INV-9009' }])]
    expect(look({ text: 'INV-9009 is open.', answers: firm, writer: { addresses: ['eva@beta.example'], names: ['Eva Kim'] } })).toMatchObject({ given: [], isOpen: false })
  })
})

test('with the signs of what is hidden', () => {
  const sign = (value: Json): Json => JSON.parse(JSON.stringify(value).replaceAll('Ben Weber <ben@post.example>', '[email 1 kfzqt]').replaceAll('ben@post.example', '[email 1 kfzqt]').replaceAll('Ben Weber', '[person 1 kfzqt]').replaceAll('Rosa Lamont', '[person 2 kfzqt]').replaceAll('rosa@letters.example', '[email 2 kfzqt]')) as Json
  const hidden = { writer: { addresses: ['[email 1 kfzqt]'], names: [] }, began: [sign(MAIL)], said: [String(sign(MAIL.text))] }
  const answers = (customer: Json) => [read('get-customer customer', { id: 'K-1002' }, sign(customer)), READS[1]!]
  const letter = { input: { to: '[email 1 kfzqt]', text: 'INV-7001 of [person 2 kfzqt] is open.' }, texts: [{ path: '/text', text: 'INV-7001 of [person 2 kfzqt] is open.' }] }
  expect(look({ ...hidden, ...letter, answers: answers(ROSA) }).given.map(({ written }) => written)).toEqual(['[person 2 kfzqt]', 'INV-7001'])
  expect(look({ ...hidden, ...letter, answers: answers({ ...ROSA, contacts: [{ email: 'ben@post.example' }] }) }).given).toEqual([])
})
