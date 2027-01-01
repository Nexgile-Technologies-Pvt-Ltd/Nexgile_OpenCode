/**
 * Seventy proposals of Lumina Lamps, the made-up company of `infra/dev/company`, for somebody who has to decide on all of them (GRF-3): sixty are right, as in the right map of this company,
 * and ten are wrong in the ways in which a program or a model is wrong. For each of these, what stands beside it is enough to see it. The keys in the examples are nobody's.
 */
import { entriesOf } from '../../../../infra/dev/company/right-map.ts'
import { type Draft, guess } from './company-map-proposals.ts'

type Content = Record<string, any>
const from = (ref: string, place: string) => ({ kind: 'database', ref, place })
/** A thing and a table never have one id (`sharedIds`), and a program that sends such a thing gets another one for it. So these two get theirs here, and the rest of the seventy names them by it. */
const OWN: Readonly<Record<string, string>> = { order: 'sale', product: 'article' }
const renamed = (content: Content): Content => JSON.parse(JSON.stringify(content), (name, value) => (name === 'thing' ? OWN[value] ?? value : value)) as Content
const right = (folder: string, kind: Draft['kind']) => {
  const all = entriesOf(folder as never) as Map<string, Content>
  return (id: string, change: Content = {}): Draft => {
    const { state: _, ...content } = all.get(id)!
    return { kind, content: renamed({ ...content, ...(kind === 'thing' && { id: OWN[id] ?? id }), ...change }) }
  }
}
const [object, thing, link, number, word] = [right('objects', 'object'), right('things', 'thing'), right('links', 'link'), right('numbers', 'number'), right('words', 'word')]
const with_ = (draft: Draft, ...open: NonNullable<Draft['open']>): Draft => ({ ...draft, open })
const asks = (text: string) => ({ kind: 'question' as const, code: 'meaning', risk: 'middle' as const, text })

/** The columns of which only a wrong proposal says that they hold the number of another table. Whoever drafts a link allows its columns to bring tables together (`drafting/pool.ts`), so nothing but the proposal itself shows that it is wrong. */
const DRAFTED_TOO: Record<string, string> = { invoice: 'invoice_no', call: 'id', 'claim-letter': 'id', parcel: 'parcel_no', contact: 'id' }
/** The tables of the five systems. They count already, when somebody comes to decide on the rest. */
export const TABLES: readonly Draft[] = [...(entriesOf('objects') as Map<string, Content>)].map(([id, { fields }]) => {
  const joins = DRAFTED_TOO[id]
  return joins === undefined ? object(id) : object(id, { fields: { ...fields, [joins]: { ...fields[joins], agents_may: ['show', 'join'] } } })
})

/** How sure, how many of how many keys, and one key as it looks on both sides. */
const LINKS: Record<string, [sure: number, found: number, of: number, here: string, there: string, common?: string]> = {
  'account-region': [0.99, 12_004, 12_004, 'North', 'N', 'NORTH'], 'account-that-counts': [0.97, 611, 611, 'C-070417', 'C-070417'], 'call-account': [0.99, 88_210, 88_214, 'C-070417', 'C-070417'],
  'claim-letter-client': [0.99, 41_310, 41_310, '90417', '90417'], 'claim-order': [0.84, 33_870, 41_310, '#7700412', '0007700412', '7700412'], 'claim-product': [0.95, 40_990, 41_310, 'L-20', '000000000000000020', '20'],
  'contact-account': [0.99, 26_110, 26_118, 'C-070417', 'C-070417'], 'contract-account': [0.88, 2_911, 3_020, 'C-070417', 'C-070417'], 'customer-with-new-number': [0.96, 240, 240, '0000070417', '0000070417'],
  'erp-customer-sales-office': [0.99, 11_870, 11_870, 'N', 'N'], 'invoice-order': [0.99, 412_050, 412_050, '0007700412', '0007700412'], 'opportunity-sellers-account': [0.99, 5_640, 5_640, '001Zz000009QAAA', '001Zz000009QAAA'],
  'order-erp-customer': [0.99, 430_120, 430_120, '0000070417', '0000070417'], 'order-line-order': [0.99, 1_204_880, 1_204_880, '0007700412', '0007700412'], 'order-line-product': [0.99, 1_204_880, 1_204_880, '000000000000000020', '000000000000000020'],
  'order-sales-office': [0.98, 430_120, 430_120, 'N', 'N'], 'parcel-customer': [0.96, 401_220, 404_010, 'DE0070417', 'C-070417', '70417'], 'parcel-order': [0.98, 403_100, 404_010, '7700412', '0007700412', '7700412'],
  'product-name-product': [0.99, 1_240, 1_240, '000000000000000020', '000000000000000020'], 'refund-order': [0.98, 8_110, 8_110, '0007700412', '0007700412'],
  'returned-parcel-order': [0.97, 8_240, 8_301, '7700412', '0007700412', '7700412'], 'stock-product': [0.99, 1_860, 1_860, '000000000000000020', '000000000000000020'],
}
const linked = (id: string): Draft => {
  const [sure, found, of, here, there, common] = LINKS[id]!
  const draft = link(id)
  const { from: start, to } = draft.content as Content
  return with_(draft, guess('guessed_link', `Does ${start.fields[0]} in “${start.object}” hold the number of “${to.object ?? to.thing}”?`, sure, [found, of], [[here, there, common ?? there]]))
}

/** Sixty that are right. Three of them are not sure, two have a question, and those about money are read one by one: not everything that stands out is wrong. */
export const RIGHT: readonly Draft[] = [
  with_(thing('customer'),
    guess('same_thing', 'Are the rows of “erp-customer” the same things as those of “account”?', 0.98, [11_870, 12_004], [['0000070417', 'C-070417', '70417'], ['0000000982', 'C-000982', '982']], 'in.erp'),
    guess('same_thing', 'Are the rows of “client” the same things as those of “account”?', 0.93, [6_021, 6_210], [['KD 70417', 'C-070417', '70417'], ['no. 982', 'C-000982', '982']], 'in.support'),
    guess('same_thing', 'Are the rows of “sellers-account” the same things as those of “account”?', 0.97, [3_910, 3_940], [['C-070417', 'C-070417', '70417']], 'in.salesforce')),
  thing('order'), thing('product'), thing('claim'), thing('region'),
  with_(thing('return'), guess('same_thing', 'Are the rows of “refund” the same things as those of “returned-parcel”?', 0.95, [8_110, 8_301], [['R-770041', 'R-770041', 'R-770041']], 'in.erp')),
  ...Object.keys(LINKS).map(linked),
  ...['turnover', 'orders', 'average-order', 'active-customers', 'cancelled-orders', 'claims', 'customers', 'days-on-the-way', 'margin', 'new-customers', 'orders-on-time', 'parcels', 'pieces-sold', 'products-on-sale', 'shipping-cost', 'stock', 'target'].map((id) => number(id)),
  with_(number('returns'), asks('Does a return count on the day on which it arrived, or on the day on which the money was paid back?')),
  ...['claim', 'contact', 'credit-limit', 'customer', 'has-left', 'kunde', 'quiet', 'region', 'reklamation', 'return', 'running-contract', 'turnover', 'umsatz'].map((id) => word(id)),
  with_(word('client'), asks('Is somebody a client who wrote to Support and never bought a lamp?')),
]

/** Ten that are wrong, and why. Four of them look as sure as the right ones. */
export const WRONG_ONES: ReadonlyArray<{ draft: Draft; why: string }> = [
  { why: 'the number of an invoice is not the number of its order', draft: with_(
    { kind: 'link', content: { id: 'invoice-no-order', title: 'is for', from: { object: 'invoice', fields: ['invoice_no'] }, to: { object: 'order', fields: ['order_no'] }, many: 'from', source: from('erp', 'dbo.VBRK.VBELN') } },
    guess('guessed_link', 'Does invoice_no in “invoice” hold the number of “order”?', 0.92, [389_400, 412_050], [['0007700412', '0007700412', '0007700412']])) },
  { why: 'a call is not about the letter with the same number', draft: with_(
    { kind: 'link', content: { id: 'call-claim-letter', title: 'was about', from: { object: 'call', fields: ['id'] }, to: { object: 'claim-letter', fields: ['id'] }, many: 'from', source: from('crm', 'crm.calls.id') } },
    guess('guessed_link', 'Does id in “call” hold the number of “claim-letter”?', 0.71, [41_310, 88_214], [['61200', '61200', '61200']])) },
  { why: 'a letter is not about the parcel with the same number', draft: with_(
    { kind: 'link', content: { id: 'claim-letter-parcel', title: 'is about', from: { object: 'claim-letter', fields: ['id'] }, to: { object: 'parcel', fields: ['parcel_no'] }, many: 'from', source: from('support', 'claims.id') } },
    guess('guessed_link', 'Does id in “claim-letter” hold the number of “parcel”?', 0.58, [22_840, 41_310], [['61200', '61200', '61200']]),
    { kind: 'warning', code: 'speaks_against', risk: 'middle', text: 'Both columns only count up. 18,470 letters have a number that no parcel has.' }) },
  { why: 'contacts and clients of Support are not the same people', draft: with_(
    { kind: 'thing', content: { id: 'person', title: 'Person', description: 'Somebody at a customer whom we talk to.', in: { crm: { object: 'contact', key: 'id' }, support: { object: 'client', key: 'id' } }, leading: 'crm', source: from('crm', 'crm.contacts') } },
    guess('same_thing', 'Are the rows of “client” the same things as those of “contact”?', 0.91, [24_300, 26_118], [['4711', '4711', '4711'], ['982', '982', '982']], 'in.support')) },
  { why: 'the handbook says 30 days', draft: number('lost-parcels', { where: 'is_missing(arrived_at) and days_between(sent_at, today()) > 3' }) },
  { why: 'the paid ones are in it too', draft: number('overdue', { where: 'is_missing(invoice.cancelled) and invoice.due_on < today() and not customer.is_test' }) },
  { why: 'it counts the claims that are closed', draft: number('open-claims', { where: 'not is_missing(closed_at)' }) },
  { why: 'the lead of sales marks them', draft: word('key-account', { description: 'A customer with a turnover of more than 100,000 euros in a year.' }) },
  { why: 'the day it left counts, not the day it arrived', draft: word('on-time', { description: 'An order is on time when it arrived at the customer on the promised day or before.' }) },
  { why: '90 days, not a year', draft: word('active', { description: 'A customer whose last order is at most 365 days old.' }) },
]
export const keyOf = ({ kind, content }: Draft): string => `${kind}/${String(content.id)}`
/** All of them, and a wrong one after every sixth: nobody learns where they stand. */
export const SEVENTY: readonly Draft[] = RIGHT.flatMap((draft, at) => (at % 6 === 5 ? [draft, WRONG_ONES[(at - 5) / 6]!.draft] : [draft]))
