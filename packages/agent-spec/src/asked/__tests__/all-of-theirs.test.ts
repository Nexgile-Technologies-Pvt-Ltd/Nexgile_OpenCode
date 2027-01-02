/** "Turnover by region, only with lifts" as the whole turnover of everybody who ever had a contract for a lift (#2481): each line looked right, and nothing said so. */
import { expect, test } from 'bun:test'
import { company, link, object } from '../../meanings/across/__tests__/company.ts'
import { allOfTheirs, askableOf, checkQuestion } from '../index.ts'

const key = (title: string): Record<string, unknown> => ({ type: 'string', title, agents_may: ['show', 'group', 'join'] })
const amount = { type: 'string', format: 'decimal', currency: 'EUR', agents_may: ['show', 'add_up'] }
const OBJECTS = {
  customer: object('customer', 'erp', ['kunnr'], { kunnr: key('Customer number'), region: key('Region') }), region: object('region', 'erp', ['region'], { region: key('Region'), size: key('Size') }),
  invoice: object('invoice', 'erp', ['no'], { no: key('Number'), kunnr: key('Customer number'), region: key('Region'), tour: key('Tour'), net: amount }), 'invoice-line': object('invoice-line', 'erp', ['no', 'pos'], { no: key('Number'), pos: key('Position'), vnr: key('Contract'), price: amount }),
  rental: object('rental', 'erp', ['vnr'], { vnr: key('Contract'), kunnr: key('Customer number'), kind: key('Kind') }), claim: object('claim', 'erp', ['claim'], { claim: key('Claim'), kunnr: key('Customer number'), no: key('Invoice') }),
  visit: object('visit', 'erp', ['visit'], { visit: key('Visit'), kunnr: key('Customer number') }), tour: object('tour', 'erp', ['tour'], { tour: key('Tour'), kunnr: key('Customer number') }),
}
const LINKS = {
  a: link('a', 'invoice', 'kunnr', 'customer', 'kunnr'), b: link('b', 'invoice-line', 'no', 'invoice', 'no'), c: link('c', 'invoice-line', 'vnr', 'rental', 'vnr'), d: link('d', 'rental', 'kunnr', 'customer', 'kunnr'), e: link('e', 'claim', 'kunnr', 'customer', 'kunnr'),
  i: link('i', 'invoice', 'region', 'region', 'region'), j: link('j', 'tour', 'kunnr', 'customer', 'kunnr'), k: link('k', 'tour', 'tour', 'invoice', 'tour', 'to'), l: link('l', 'invoice', 'kunnr', 'visit', 'kunnr', 'both'),
  f: link('f', 'claim', 'no', 'invoice', 'no'), g: link('g', 'visit', 'kunnr', 'customer', 'kunnr'), h: link('h', 'customer', 'region', 'region', 'region'),
}
const askable = askableOf({ objects: OBJECTS, links: LINKS, numbers: {}, things: {}, matches: {}, examples: {} } as never, Object.keys(OBJECTS), () => true, ['sales'], { things: [], connections: ['erp'] })
const found = (query: string, map = askable) => {
  const checked = checkQuestion(query, map, { today: '2026-12-31', limit: 500 })
  if (!checked.ok) throw new Error(`${query}: ${checked.problems.map(({ message }) => message).join(' ')}`)
  return allOfTheirs(query, checked.question, map)
}
const BY_CUSTOMER = 'select c.region, sum(i.net) as t from invoice i join customer c on i.kunnr = c.kunnr where '
const ofWhom = (table: string): string => `exists (select 1 from ${table} x where x.kunnr = c.kunnr)`

test('the customers of a lift have other invoices too: it is said which line leads to the contract itself', () => {
  expect(found(`${BY_CUSTOMER}exists (select 1 from rental r where r.kunnr = c.kunnr and r.kind = 'lift') group by c.region`)).toEqual({ counted: 'invoice', of: 'customer', looked: 'rental', by: 'invoice_line' })
  // what is looked for can also lead to what is counted
  expect(found(`${BY_CUSTOMER}${ofWhom('claim')} group by c.region`)).toEqual({ counted: 'invoice', of: 'customer', looked: 'claim', by: null })
  // the invoices themselves, held against the customer
  const again = "exists (select 1 from invoice j join invoice_line l on l.no = j.no join rental r on l.vnr = r.vnr where j.kunnr = c.kunnr and r.kind = 'lift')"
  expect(found(`${BY_CUSTOMER}${again} group by c.region`)).toEqual({ counted: 'invoice', of: 'customer', looked: 'invoice', by: null })
  // the link can be written down from the other side
  expect(found(`${BY_CUSTOMER}${ofWhom('tour')} group by c.region`)).toEqual({ counted: 'invoice', of: 'customer', looked: 'tour', by: 'invoice' })
  // and the lines themselves are counted
  expect(found(`select sum(l.price) as t from invoice_line l join invoice i on l.no = i.no join customer c on i.kunnr = c.kunnr where ${ofWhom('rental')}`)).toEqual({ counted: 'invoice_line', of: 'customer', looked: 'rental', by: 'invoice_line' })
})
test('nothing is said where the query looks from there, or nothing leads from there', () => {
  for (const query of [
    `select sum(i.net) as t from invoice i where exists (select 1 from invoice_line l join rental r on l.vnr = r.vnr where l.no = i.no and r.kind = 'lift')`, `select sum(i.net) as t from invoice i where exists (select 1 from claim x where x.no = i.no)`,
    `${BY_CUSTOMER}${ofWhom('visit')} group by c.region`, `${BY_CUSTOMER}not ${ofWhom('rental')} group by c.region`, `${BY_CUSTOMER}exists (select 1 from region g where g.region = c.region and g.size = 'L') group by c.region`, `select count(*) as n from customer c where ${ofWhom('rental')}`,
    `${BY_CUSTOMER}c.region = 'North' group by c.region`, `select sum(l.price) as t from invoice_line l join rental r on l.vnr = r.vnr where r.kind = 'lift'`,
  ]) expect([query, found(query)]).toEqual([query, null])
})
test('the same of a number of the company, and of customers that several sources know', () => {
  const map = company()
  const all = askableOf({ ...map, examples: {} }, Object.keys(map.objects), () => true, ['sales'], { things: Object.keys(map.things), connections: ['crm', 'erp', 'support', 'warehouse'] })
  expect(found('SELECT turnover FROM customer c WHERE EXISTS (SELECT 1 FROM letter l WHERE l.client_ref = c.account_no)', all)).toEqual({ counted: 'order', of: 'customer', looked: 'letter', by: null })
  expect(found('SELECT turnover FROM order o WHERE EXISTS (SELECT 1 FROM letter l WHERE l.order_ref = o.order_no)', all)).toBeNull()
})
