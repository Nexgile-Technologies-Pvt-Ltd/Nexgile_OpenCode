/** The plain sentence of an entry (CMP-4): worked out of the fields that count, for each kind and each form of a formula and a rule. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { COMPANY_MAP_KINDS } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import type { MapKind } from '../../studio/ontology/map-entry'
import { textOf } from '../../studio/changes/sentences'
import { EXAMPLES } from '../../studio/ontology/__tests__/made-up'
import { changeLines } from '../../studio/ontology/entry-changes'
import { fieldsOfOthers, isOnlyMeaning, namedIn, plainOf, titlesInNumber } from '../plain'

setupI18n()
const spoken = i18n.resolvedLanguage
beforeAll(() => { i18n.resolvedLanguage = 'en' })
afterAll(() => { i18n.resolvedLanguage = spoken })

const ORDER = {
  title: 'Order', table: 'dbo.orders', key: ['number'],
  fields: { number: { type: 'string', title: 'Order number' }, customer: { type: 'string', title: 'Customer' }, net: { type: 'string', format: 'decimal', title: 'Net amount' }, state: { type: 'string', title: 'State' }, paid: { type: 'boolean', title: 'Paid' }, day: { type: 'string', format: 'date', title: 'Order day' }, sent: { type: 'string', format: 'date' } },
}
const CUSTOMER = { title: 'Customer', table: 'crm.customers', fields: { no: { type: 'string', title: 'Customer number' }, country: { type: 'string', title: 'Country' } } }
const READ = new Map<string, Record<string, unknown>>([['object/order', ORDER], ['object/customer', CUSTOMER]])
const NAMES = [
  { kind: 'object' as const, id: 'order', title: 'Order', state: 'approved' as const }, { kind: 'object' as const, id: 'customer', title: 'Customer', state: 'approved' as const },
  { kind: 'thing' as const, id: 'buyer', title: 'Buyer', state: 'approved' as const }, { kind: 'number' as const, id: 'turnover', title: 'Turnover', state: 'approved' as const },
]
const says = (kind: MapKind, title: string, content: Record<string, unknown>, read = READ): string[] => plainOf(i18n.t, { kind, id: 'it', title, content }, namedIn({ names: NAMES }, read))

describe('a number', () => {
  test.each([
    ['sum(net)', 'Turnover is the sum of Net amount, counted over the rows of “Order”.'],
    ['average(net)', 'Turnover is the average of Net amount, counted over the rows of “Order”.'],
    ['min(net)', 'Turnover is the smallest Net amount, counted over the rows of “Order”.'],
    ['max(net)', 'Turnover is the largest Net amount, counted over the rows of “Order”.'],
    ['count()', 'Turnover is the number of rows, counted over the rows of “Order”.'],
    ['count_different(customer)', 'Turnover is the number of different values of Customer, counted over the rows of “Order”.'],
    ['count(paid)', 'Turnover is the number of rows where Paid is yes, counted over the rows of “Order”.'],
    ['sum(net) / count()', 'Turnover is the sum of Net amount ÷ the number of rows, counted over the rows of “Order”.'],
    ['100 * count(sent <= day) / count()', 'Turnover is 100 × (the number of rows where sent is Order day or before) ÷ the number of rows, counted over the rows of “Order”.'],
  ])('says %s', (formula, sentence) => expect(says('number', 'Turnover', { object: 'order', formula })).toEqual([sentence]))

  test.each([
    ['state != "cancelled"', 'Only rows count where State is not “cancelled”.'],
    ['state == "sent" and paid', 'Only rows count where State is “sent” and Paid is yes.'],
    ['state == "sent" or state == "paid"', 'Only rows count where State is “sent” or State is “paid”.'],
    ['not paid', 'Only rows count where Paid is no.'],
    ['not is_missing(sent) and day > 2026-12-31', 'Only rows count where sent is not missing and Order day is after Dec 31, 2026.'],
    ['day < today() and sent >= day', 'Only rows count where Order day is before today and sent is Order day or after.'],
    ['net > 100.00', 'Only rows count where Net amount is more than 100.00.'],
  ])('says which rows count: %s', (where, sentence) => expect(says('number', 'Turnover', { object: 'order', formula: 'sum(net)', where })[1]).toBe(sentence))

  test('says which day counts for a month, by the name that people gave the field', () =>
    expect(says('number', 'Turnover', { object: 'order', formula: 'sum(net)', day: 'day' })[1]).toBe('For a month or a year, the day that counts is Order day.'))

  test('says the fields as they are written while nobody has read the object', () =>
    expect(says('number', 'Turnover', { object: 'order', formula: 'sum(net)' }, new Map())).toEqual(['Turnover is the sum of net, counted over the rows of “Order”.']))

  test('says a formula that nobody can read as it is written, and nothing about a description', () => {
    expect(says('number', 'Turnover', { object: 'order', formula: 'sum(net', description: 'The sum of all invoices.' }).join(' ')).toContain('sum(net')
    expect(says('number', 'Turnover', { object: 'order', formula: 'sum(net', description: 'The sum of all invoices.' }).join(' ')).not.toContain('invoices')
  })

  test('says nothing while the formula or the rows are missing', () => {
    expect(says('number', 'Turnover', { formula: 'sum(net)' })).toEqual([])
    expect(says('number', 'Turnover', { object: 'order', formula: ' ' })).toEqual([])
  })
})

describe('a number over a thing', () => {
  const read = new Map<string, Record<string, unknown>>([
    ['thing/order', { title: 'Order', in: { erp: { object: 'order', key: 'number', fields: { amount: 'net' } } } }],
    ['object/order', { ...ORDER, fields: { ...ORDER.fields, state: { type: 'string', title: 'State', value_words: [{ word: 'cancelled', values: ['X'] }, { word: 'done', values: ['C', 'D'] }] } } }],
    ['object/order-line', { title: 'Lines of orders', fields: { pieces: { type: 'integer', title: 'Pieces' } } }],
    ['thing/buyer', { title: 'Buyer', in: { crm: { object: 'customer', key: 'no' } } }], ['object/customer', { ...CUSTOMER, fields: { ...CUSTOMER.fields, is_test: { type: 'boolean', title: 'Our own test' }, since: { type: 'string', format: 'date', title: 'Customer since' } } }],
  ])
  const ofOrder = (content: Record<string, unknown>, known = read): string[] => plainOf(i18n.t, { kind: 'number', id: 'it', title: 'Turnover', content: { thing: 'order', ...content } },
    namedIn({ names: [...NAMES, { kind: 'thing', id: 'order', title: 'Order', state: 'approved' }, { kind: 'object', id: 'order-line', title: 'Lines of orders', state: 'approved' }, { kind: 'number', id: 'freight-cost', title: 'Freight', state: 'approved' }] as never }, known))

  test('counts things, and not rows', () => {
    expect(ofOrder({ formula: '100 * count(state == "X") / count()' })).toEqual(['Turnover is 100 × (the number of “Order” where State is “cancelled” (X)) ÷ the number of “Order”. Each “Order” counts once.'])
    expect(ofOrder({ formula: 'sum(amount)' })).toEqual(['Turnover is the sum of Net amount. Each “Order” counts once.'])
  })
  test('says how far it looks back', () =>
    expect(ofOrder({ formula: 'count()', day: 'since', looks_back: '90 days' }).at(-1)).toBe('It looks back 90 days from the day that somebody asks for, and from today when nobody names one.'))
  test('says whether the tax is in it', () =>
    expect((['included', 'excluded', 'alone'] as const).map((tax) => ofOrder({ formula: 'count()', tax }).at(-1))).toEqual(['The tax is in it.', 'It is without the tax.', 'It is only the tax itself.']))
  test('says of which table a field is that has the name of one in front of it, in the condition and as the day too', () =>
    expect(ofOrder({ formula: 'sum(amount) - sum(order_line.pieces)', where: 'not one_of(state, "X", "N") and not buyer.is_test', day: 'buyer.since' })).toEqual([
      'Turnover is the sum of Net amount − the sum of Pieces of “Lines of orders”. It is about “Order”, and no row is added twice.',
      'Only those count where not (State is one of “cancelled” (X) or “N”) and Our own test of “Buyer” is no.', 'For a month or a year, the day that counts is Customer since of “Buyer”.',
    ]))
  test('says its own fields also with its own name in front', () => expect(ofOrder({ formula: 'sum(order.amount)' })[0]).toBe('Turnover is the sum of Net amount. Each “Order” counts once.'))
  test('made of other numbers, it goes over no rows', () =>
    expect(ofOrder({ formula: '100 * freight_cost / turnover' })).toEqual(['Turnover is 100 × “Freight” ÷ “Turnover”. It is about “Order”.', 'Each number in it is counted by itself, and only the results are put together.']))
  test('names the table also while nobody has read it', () => expect(ofOrder({ formula: 'sum(order_line.pieces)' }, new Map())[0]).toBe('Turnover is the sum of pieces of “Lines of orders”. It is about “Order”, and no row is added twice.'))
  test('the tables in it are read for the sentence, each as what the map has', () => {
    const names = [{ kind: 'object', id: 'order-line', title: null, state: 'draft' }, { kind: 'object', id: 'buyer', title: null, state: null }, { kind: 'thing', id: 'buyer', title: 'Buyer', state: 'approved' }, { kind: 'object', id: 'gone', title: null, state: null }] as never
    expect(fieldsOfOthers('number', { thing: 'order', formula: 'sum(order_line.pieces) + sum(gone.net)', where: 'not buyer.is_test' }, names)).toEqual(['thing/order', 'object/order-line', 'thing/buyer'])
  })
})

describe('a link', () => {
  const ends = { from: { object: 'order', fields: ['customer'] }, to: { object: 'customer', fields: ['no'] } }
  test.each([
    ['from', 'Each record of “Order” belongs to one of “Customer”, and one of “Customer” can have many of “Order”.'],
    ['to', 'Each record of “Order” can have many of “Customer”, and one of “Customer” belongs to one of “Order”.'],
    ['both', 'Each record of “Order” can have many of “Customer”, and the other way round.'],
    ['none', 'Each record of “Order” belongs to exactly one of “Customer”, and the other way round.'],
  ])('with many on the side "%s"', (many, sentence) => expect(says('link', 'Placed by', { ...ends, many })).toEqual([sentence, 'They belong together where Customer of “Order” is the same as Customer number of “Customer”.']))

  test('over two fields, and only for some rows', () =>
    expect(says('link', 'Placed by', { from: { object: 'order', fields: ['customer', 'number'] }, to: { object: 'customer', fields: ['no', 'country'] }, when: { field: 'state', equals: 'sent' } })).toEqual([
      'They belong together where Customer and Order number of “Order” is the same as Customer number and Country of “Customer”.', 'This holds only where State of “Order” is “sent”.',
    ]))

  test('of a table with itself: one record leads to another one of them', () => {
    const merged = { from: { object: 'customer', fields: ['country'] }, to: { object: 'customer', fields: ['no'] }, many: 'from' }
    expect(says('link', 'Lies in', { ...merged, inside: true })).toEqual([
      'One record of “Customer” can lead to another one of them: Country of the first is the same as Customer number of the second.',
      'Each “Customer” lies in the one that it points to. So a question can take one of them with everything below it.',
    ])
    expect(says('link', 'Merged into', merged)).toEqual(['One record of “Customer” can lead to another one of them: Country of the first is the same as Customer number of the second.'])
  })
  test('of an object and a thing that lies in several sources', () => {
    const order = { object: 'order', fields: ['customer'], key_rule: { zeros: 'none' } }
    const sentence = 'They belong together where Customer of “Order” gives the common key of “Buyer”.'
    expect(says('link', 'Placed by', { from: order, to: { thing: 'buyer' } })).toEqual([sentence, 'The zeros in front go.'])
    expect(says('link', 'Placed by', { from: { thing: 'buyer' }, to: order })).toEqual([sentence, 'The zeros in front go.'])
    expect(says('link', 'Placed by', { from: { thing: 'buyer' }, to: { thing: 'buyer' } })).toEqual([])
  })
  test('of two things: a field of a thing is called by the title that its table gives it, whatever the thing calls it', () => {
    const buyer = { title: 'Buyer', leading: 'crm', in: { crm: { object: 'customer', key: 'no', fields: { land: 'country' } } } }
    const between = (field: string) => ({ from: { thing: 'buyer', fields: [field] }, to: { thing: 'buyer' } })
    const withBuyer = new Map([...READ, ['thing/buyer', buyer] as const])
    expect(says('link', 'Lives in', between('land'), withBuyer)).toEqual(['They belong together where Country of “Buyer” gives the common key of “Buyer”.'])
    expect(says('link', 'Lives in', between('no'), withBuyer)).toEqual(['They belong together where Customer number of “Buyer” gives the common key of “Buyer”.'])
    // not read yet, or not there: as it is written
    expect(says('link', 'Lives in', between('land'))).toEqual(['They belong together where land of “Buyer” gives the common key of “Buyer”.'])
  })
  test('says nothing before both ends are there', () => expect(says('link', 'Placed by', { from: { object: 'order', fields: [''] }, to: { object: '', fields: [''] }, many: 'from' })).toEqual([]))
})

describe('the other kinds', () => {
  test('an object, with its key and its fields', () => expect(says('object', 'Order', ORDER)).toEqual(['Order lies in the table dbo.orders.', 'The map explains 7 of its fields.', 'No two rows have the same Order number.']))
  test('a rule by expressions, by a table and by a person', () => {
    const data = { input: { type: 'object', properties: { amount: { type: 'string', format: 'decimal', title: 'Amount' } } }, output: { type: 'object', properties: { allowed: { type: 'boolean' } } } }
    expect(says('rule', 'Refund', { ...data, expressions: { allowed: 'decimal(${input.amount}) <= 500' } })).toEqual(['Out of Amount it decides: allowed.', 'Allowed: “amount” is 500 or less.'])
    expect(says('rule', 'Refund', { ...data, table: { rows: [{ id: 'a' }, { id: 'b' }] } })).toEqual(['Out of Amount it decides: allowed.', 'A table with 2 rows decides.'])
    expect(says('rule', 'Refund', { ...data, decided_by: 'role:shop-lead' })).toEqual(['Out of Amount it decides: allowed.', 'Nobody could write it down exactly, so a person decides: the role shop-lead.'])
  })
  test('a lookup of one and of several', () => {
    expect(says('read', 'Find an order', { connection: 'erp', input: { type: 'object', properties: { number: { title: 'Order number' } } }, output: { type: 'object', properties: { state: {} } } })).toEqual(['It looks something up in erp and changes nothing.', 'It needs Order number.', 'It gives back state.'])
    expect(says('read', 'Find orders', { output: { type: 'array', items: { type: 'object', properties: { state: {}, day: {} } } } })).toEqual(['It looks something up and changes nothing.', 'It gives back a list, and each line of it has state and day.'])
  })
  test('an action, with whether it can be taken back, who says yes and how much is allowed', () =>
    expect(says('action', 'Refund', { connection: 'ledger', effect: 'final', undo: null, approval: { by: 'role:finance-lead', when: 'decimal(${input.amount}) > 500' }, limit: { money: { field: 'amount', currency: 'EUR', max: '5000.00', per: 'day' } } })[1]).toBe('It cannot be taken back.'))
  test('an example', () => expect(says('example', 'By month', { question: 'How was turnover by month?', query: 'SELECT 1' })).toEqual(['Whoever asks “How was turnover by month?” gets the right answer this way.']))
  test('a thing, with the places where it is known', () => expect(says('thing', 'Customer', { in: { crm: { object: 'customer', key: 'no' }, erp: { object: 'order', key: 'customer' } }, leading: 'crm' })).toEqual([
    'Customer is known in 2 places, and is the same in all of them: Customer and Order.', 'In crm: Customer, with the key Customer number.', 'In erp: Order, with the key Customer.', 'Which ones there are is said by crm.',
  ]))
  test('a thing, with how the key of each source becomes the common one', () => expect(says('thing', 'Customer', { in: { crm: { object: 'customer', key: ['no', 'country'], strip: 'C-', zeros: 'none', join: '-', fields: { name: 'no' } }, old: { source: 'crm', object: 'order', key: 'customer', only: 'digits' } } })).toEqual([
    'Customer is known in 2 places, and is the same in all of them: Customer and Order.', 'In crm: Customer, with the key Customer number and Country. “C-” is taken off the beginning. The zeros in front go. The fields are put together with “-” between them.',
    'In crm: Order, with the key Customer. Only the digits count.',
  ]))
  test('a thing of which a source has several rows for one', () => {
    const parts = { crm: { object: 'customer', key: 'no', strip: 'C-', moved_to: 'country', first_by: 'since' }, erp: { object: 'order', key: 'customer', first_by: 'paid' } }
    expect(says('thing', 'Customer', { in: parts }).slice(1)).toEqual([
      'In crm: Customer, with the key Customer number. “C-” is taken off the beginning. A row with something in “Country” belongs to that number, and does not count on its own. Of several rows with one key only the first one counts, by “since”.',
      'In erp: Order, with the key Customer. Of several rows with one key only the first one counts, by “Paid”.',
    ])
  })
  test('a number over a thing has the names of its fields, each from the source that leads', () => {
    const read = new Map<string, Record<string, unknown>>([...READ, ['thing/buyer', { title: 'Buyer', in: { erp: { object: 'order', key: 'customer' }, crm: { object: 'customer', key: 'no', fields: { state: 'country' } } }, leading: 'crm' }]])
    expect(says('number', 'Buyers', { thing: 'buyer', formula: 'count()', where: 'state == "AT"', day: 'day' }, read)).toEqual(['Buyers is the number of “Buyer”. Each “Buyer” counts once.', 'Only those count where Country is “AT”.', 'For a month or a year, the day that counts is Order day.'])
  })
  test('a word that stands for a thing or a number, and one that only means something', () => {
    expect(says('word', 'Client', { stands_for: { thing: 'buyer' } })).toEqual(['Whoever says “Client” means the thing “Buyer”.'])
    expect(says('word', 'Sales', { stands_for: { number: 'turnover' } })).toEqual(['Whoever says “Sales” means the number “Turnover”.'])
    // the word is often called as its number is
    expect(says('word', 'Turnover', { stands_for: { number: 'turnover' } })).toEqual(['Whoever says “Turnover” means the number “Turnover”.'])
    expect(says('word', 'Key account', { description: 'A customer with more than 100 orders a year.' })).toEqual(['“Key account” means: A customer with more than 100 orders a year.'])
  })
})

describe('every entry of the examples', () => {
  const shown = EXAMPLES.filter((one) => one.kind !== 'variant')
  test('has a sentence, without a name of the format, a key of a text or a hole in it', () => {
    for (const { from, kind, content } of shown) {
      const sentences = plainOf(i18n.t, { kind, id: String(content.id), title: String(content.title), content }, namedIn({ names: [] }, new Map()))
      expect({ from, count: sentences.length }).not.toEqual({ from, count: 0 })
      expect({ from, text: sentences.join(' ') }).toEqual({ from, text: expect.not.stringMatching(/companyMap\.|studio\.|\{\{|undefined|\[object|null/) })
    }
  })
  test('names every object whose fields the sentence speaks about', () => {
    expect(fieldsOfOthers('number', { object: 'order' })).toEqual(['object/order'])
    expect(fieldsOfOthers('number', { thing: 'buyer' })).toEqual(['thing/buyer'])
    expect(fieldsOfOthers('thing', { in: { crm: { object: 'customer', key: 'no' }, erp: { object: 'order', key: 'customer' } } })).toEqual(['object/customer', 'object/order'])
    expect(fieldsOfOthers('link', { from: { object: 'order' }, to: { object: 'order' } })).toEqual(['object/order'])
    expect(fieldsOfOthers('link', { from: { object: 'order' }, to: { thing: 'buyer' } })).toEqual(['object/order'])
    // the end that is meant with its common key is not read, the one whose fields the link names is
    expect(fieldsOfOthers('link', { from: { thing: 'claim', fields: ['order_ref'] }, to: { thing: 'order' } })).toEqual(['thing/claim'])
    expect(fieldsOfOthers('rule', { object: 'order' })).toEqual([])
  })
})

describe('for somebody who decides about many', () => {
  const short = (kind: MapKind, title: string, content: Record<string, unknown>): string[] => plainOf(i18n.t, { kind, id: 'it', title, content }, namedIn({ names: NAMES }, READ), true)
  test('a link says which columns hold the same, and its name says the rest', () => {
    const link = { from: { object: 'order', fields: ['customer'] }, to: { object: 'customer', fields: ['no'] }, many: 'from' }
    expect(short('link', 'Placed by', link)).toEqual(['Customer in Order = Customer number in Customer'])
    // for which rows it holds can be wrong, so it stays
    expect(short('link', 'Placed by', { ...link, when: { field: 'state', equals: 'sent' } })).toEqual(['Customer in Order = Customer number in Customer', 'This holds only where State of “Order” is “sent”.'])
    expect(short('link', 'Placed by', { from: { object: 'order', fields: ['customer'], key_rule: { zeros: 'none' } }, to: { thing: 'buyer' }, many: 'from' })).toEqual(['Customer in Order gives the common key of Buyer.', 'The zeros in front go.'])
  })
  test('a thing says how each source writes its key', () =>
    expect(short('thing', 'Customer', { leading: 'crm', in: { crm: { object: 'customer', key: 'no' }, erp: { object: 'order', key: 'customer', zeros: 'none' } } })).toEqual([
      'In crm: Customer, with the key Customer number.', 'In erp: Order, with the key Customer. The zeros in front go.',
    ]))
  test('a word for the business year says when it begins and how it is called, beside what its description says (#2215)', () => {
    const YEAR = { description: 'The twelve months by which we count.' }
    expect(short('word', 'Fiscal year', { ...YEAR, business_year: { begins_in: 10, called_after: 'end' } })).toEqual(['“Fiscal year” is the business year of the company. It begins on October 1.', '“2026” is the one that ends in 2026.'])
    expect(says('word', 'Fiscal year', { ...YEAR, business_year: { begins_in: 4, called_after: 'start' } })).toEqual(['“Fiscal year” is the business year of the company. It begins on April 1.', '“2026” is the one that begins in 2026.'])
    expect(short('word', 'Fiscal year', { ...YEAR, business_year: { begins_in: 1, called_after: 'end' } })).toEqual(['“Fiscal year” is the business year of the company. It begins on January 1.'])
    expect([{ business_year: { begins_in: 7 } }, { stands_for: { thing: 'buyer' } }, YEAR].map((content) => isOnlyMeaning('word', content))).toEqual([false, false, true])
    expect(isOnlyMeaning('number', YEAR)).toBe(false)
  })
  test('a word for the working days says which days they are, and which are left out (#2215)', () => {
    const DAY = { description: 'A day on which we send goods out.' }
    const said = (working_days: object) => short('word', 'Working day', { ...DAY, working_days })
    expect(said({})).toEqual(['“Working day” says which days are working days: Monday – Friday.'])
    expect(said({ week: ['mon', 'tue', 'wed', 'thu', 'sat'] })).toEqual(['“Working day” says which days are working days: Monday – Thursday and Saturday.'])
    expect(said({ holidays: 'de-be', days_off: ['2026-12-24', '2026-12-31'] })).toEqual(['“Working day” says which days are working days: Monday – Friday, without public holidays (Germany, Berlin) and days on which the company is closed (Dec 24, 2026 and Dec 31, 2026).'])
    expect(isOnlyMeaning('word', { ...DAY, working_days: {} })).toBe(false)
  })
  test('a word says what it stands for, and not once more what its description says', () => {
    expect(short('word', 'Client', { description: 'Who buys.', stands_for: { thing: 'buyer' } })).toEqual(['It means the thing “Buyer”.'])
    expect(short('word', 'Sales', { description: 'What comes in.', stands_for: { number: 'turnover' } })).toEqual(['It means the number “Turnover”.'])
    expect(short('word', 'Client', { description: 'Who buys.' })).toEqual([])
  })
  test('of a number nothing is left out that could be wrong', () =>
    expect(short('number', 'Turnover', { object: 'order', formula: 'sum(net)', where: 'paid', day: 'day', rates: { object: 'customer' } })).toEqual([
      'The sum of Net amount, over the rows of “Order”.', 'Only rows count where Paid is yes.', 'Other currencies are changed with the rates in Customer.', 'The day that counts is Order day.',
    ]))
})

test('the comparison of two versions calls a column as the page of the number does', () => {
  const number = (where: string, formula = 'sum(net)') => ({ id: 'turnover', title: 'Turnover', description: 'What we sold.', object: 'order', formula, where, unit: 'EUR' })
  const [before, after] = [number('state != "cancelled"'), number('state == "sent" and paid', 'average(net)')]
  const said = (titles?: ReturnType<typeof titlesInNumber>) => changeLines(i18n.t, 'number', before, after, null, titles).map((line) => (line.form === 'sentence' ? textOf(line.sentence) : line)).join('\n')
  const named = namedIn({ names: NAMES }, READ)
  expect(said(titlesInNumber(i18n.t, after, named))).toContain('It now counts only the rows where State is “sent” and Paid is yes. Before, it counted those where State is not “cancelled”.')
  expect(said(titlesInNumber(i18n.t, after, named))).toContain('the average of Net amount')
  // nobody knows the titles: the columns have the names of the table
  expect(said()).toContain('where state is “sent” and paid is yes')
})

test('a title is shown as somebody wrote it, with signs that turn a line around taken out of their work', () => {
  const [sentence] = says('number', '<b>Umsatz</b> \u202Eabc', { object: 'order', formula: 'count()' })
  expect(sentence).toStartWith('<b>Umsatz</b>')
  expect(sentence).not.toContain('\u202E')
})

test('each kind has words', () => expect(COMPANY_MAP_KINDS.filter((kind) => i18n.t(`studio.map.kind.${kind}`).startsWith('studio.'))).toEqual([]))
