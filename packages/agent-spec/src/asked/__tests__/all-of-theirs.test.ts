/** "Turnover by region, only with lifts" as the whole turnover of everybody who ever had a contract for a lift (#2481): each line looked right, and nothing said so. */
import { expect, test } from 'bun:test'
import { company, link, object } from '../../meanings/across/__tests__/company.ts'
import { allOfTheirs, askableOf, checkQuestion } from '../index.ts'

const key = (title: string): Record<string, unknown> => ({ type: 'string', title, agents_may: ['show', 'group', 'join'] })
const amount = { type: 'string', format: 'decimal', currency: 'EUR', agents_may: ['show', 'add_up'] }
const OBJECTS = {
  customer: object('customer', 'erp', ['kunnr'], { kunnr: key('Customer number'), region: key('Region') }), region: object('region', 'erp', ['region'], { region: key('Region'), size: key('Size'), main: key('Main sensor') }),
  invoice: object('invoice', 'erp', ['no'], { no: key('Number'), kunnr: key('Customer number'), region: key('Region'), tour: key('Tour'), net: amount }), 'invoice-line': object('invoice-line', 'erp', ['no', 'pos'], { no: key('Number'), pos: key('Position'), vnr: key('Contract'), price: amount }),
  rental: object('rental', 'erp', ['vnr'], { vnr: key('Contract'), serial: key('Serial number'), kunnr: key('Customer number'), kind: key('Kind') }), claim: object('claim', 'erp', ['claim'], { claim: key('Claim'), kunnr: key('Customer number'), no: key('Invoice') }),
  machine: object('machine', 'erp', ['serial'], { serial: key('Serial number'), region: key('Region'), kind: key('Kind'), maker: key('Maker') }), sensor: object('sensor', 'erp', ['sensor'], { sensor: key('Sensor'), region: key('Region') }), maker: object('maker', 'erp', ['maker'], { maker: key('Maker'), region: key('Region'), country: key('Country') }), country: object('country', 'erp', ['country'], { country: key('Country'), region: key('Region') }),
  visit: object('visit', 'erp', ['visit'], { visit: key('Visit'), kunnr: key('Customer number') }), tour: object('tour', 'erp', ['tour'], { tour: key('Tour'), kunnr: key('Customer number'), vnr: key('Contract') }),
}
const LINKS = {
  a: link('a', 'invoice', 'kunnr', 'customer', 'kunnr'), b: link('b', 'invoice-line', 'no', 'invoice', 'no'), c: link('c', 'invoice-line', 'vnr', 'rental', 'vnr'), d: link('d', 'rental', 'kunnr', 'customer', 'kunnr'), e: link('e', 'claim', 'kunnr', 'customer', 'kunnr'),
  i: link('i', 'invoice', 'region', 'region', 'region'), j: link('j', 'tour', 'kunnr', 'customer', 'kunnr'), k: link('k', 'tour', 'tour', 'invoice', 'tour', 'to'), l: link('l', 'invoice', 'kunnr', 'visit', 'kunnr', 'both'),
  m: link('m', 'rental', 'serial', 'machine', 'serial'), n: link('n', 'machine', 'region', 'region', 'region'), o: link('o', 'sensor', 'region', 'region', 'region'), p: link('p', 'machine', 'maker', 'maker', 'maker'), q: link('q', 'maker', 'region', 'region', 'region'),
  // the longer way to a contract
  u: link('u', 'tour', 'vnr', 'rental', 'vnr'), t: link('t', 'region', 'main', 'sensor', 'sensor'), r: link('r', 'maker', 'country', 'country', 'country'), s: link('s', 'country', 'region', 'region', 'region'),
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
  expect(found(`${BY_CUSTOMER}exists (select 1 from rental r where r.kunnr = c.kunnr and r.kind = 'lift') group by c.region`)).toMatchObject({ counted: 'invoice', of: 'customer', looked: 'rental', by: 'invoice_line', over: [] })
  // what is looked for can also lead to what is counted
  expect(found(`${BY_CUSTOMER}${ofWhom('claim')} group by c.region`)).toMatchObject({ counted: 'invoice', of: 'customer', looked: 'claim', by: null, over: [] })
  // the invoices themselves, held against the customer
  const again = "exists (select 1 from invoice j join invoice_line l on l.no = j.no join rental r on l.vnr = r.vnr where j.kunnr = c.kunnr and r.kind = 'lift')"
  expect(found(`${BY_CUSTOMER}${again} group by c.region`)).toMatchObject({ counted: 'invoice', of: 'customer', looked: 'invoice', by: null, over: [] })
  // the link can be written down from the other side
  expect(found(`${BY_CUSTOMER}${ofWhom('tour')} group by c.region`)).toMatchObject({ counted: 'invoice', of: 'customer', looked: 'tour', by: 'invoice', over: [] })
  // and the lines themselves are counted
  expect(found(`select sum(l.price) as t from invoice_line l join invoice i on l.no = i.no join customer c on i.kunnr = c.kunnr where ${ofWhom('rental')}`)).toMatchObject({ counted: 'invoice_line', of: 'customer', looked: 'rental', by: 'invoice_line', over: [] })
})
test('the line leads to its contract, and the contract to its machine: that counts too, and not by way of whose they are', () => {
  const byRegion = (table: string, more = ''): string => `select g.region, sum(i.net) as t from invoice i join region g on i.region = g.region where exists (select 1 from ${table} x where x.region = g.region${more}) group by g.region`
  expect(found(byRegion('machine', " and x.kind = 'lift'"))).toMatchObject({ counted: 'invoice', of: 'region', looked: 'machine', by: 'invoice_line', over: ['rental'] })
  expect(found(byRegion('maker'))).toMatchObject({ counted: 'invoice', of: 'region', looked: 'maker', by: 'invoice_line', over: ['rental', 'machine'] })
  // the lines themselves; a country is farther away than anybody means, and a region leads to its own main sensor, which is no way from an invoice
  expect(found("select sum(l.price) as t from invoice_line l join invoice i on l.no = i.no join region g on i.region = g.region where exists (select 1 from machine x where x.region = g.region)")).toMatchObject({ counted: 'invoice_line', of: 'region', looked: 'machine', by: 'invoice_line', over: ['rental'] })
  expect([found(byRegion('country')), found(byRegion('sensor'))]).toEqual([null, null])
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
  expect(found('SELECT turnover FROM customer c WHERE EXISTS (SELECT 1 FROM letter l WHERE l.client_ref = c.account_no)', all)).toMatchObject({ counted: 'order', of: 'customer', looked: 'letter', by: null, over: [] })
  expect(found('SELECT turnover FROM order o WHERE EXISTS (SELECT 1 FROM letter l WHERE l.order_ref = o.order_no)', all)).toBeNull()
})
test('what it says instead can be asked as it stands, and counts only what belongs to it', () => {
  // (each of these queries calls its invoices `i`)
  const again = (query: string, more: string, map = askable): string => {
    const { from, inside } = found(query, map)!
    return `${from === null ? query.replace(/where exists \(.*\) group/i, `where ${inside} group`) : query.replace(/FROM .* GROUP/, `${from} WHERE ${inside} GROUP`)}`.replace('…', more).replaceAll(/= invoice\.no|invoice\.(?=tour)/g, (one) => (one === 'invoice.' ? 'i.' : '= i.no'))
  }
  const total = (where: string): string => `${BY_CUSTOMER}exists (${where}) group by c.region`
  // over the line, over the line and the contract, from what leads there by itself, and where the lines were there already
  for (const [query, more, inside] of [
    [total("select 1 from rental r where r.kunnr = c.kunnr and r.kind = 'lift'"), "rental.kind = 'lift'", 'EXISTS (SELECT 1 FROM invoice_line JOIN rental ON invoice_line.vnr = rental.vnr WHERE invoice_line.no = invoice.no AND …)'],
    ["select g.region, sum(i.net) as t from invoice i join region g on i.region = g.region where exists (select 1 from machine x where x.region = g.region) group by g.region", "machine.kind = 'lift'", 'EXISTS (SELECT 1 FROM invoice_line JOIN rental ON invoice_line.vnr = rental.vnr JOIN machine ON rental.serial = machine.serial WHERE invoice_line.no = invoice.no AND …)'],
    [total('select 1 from claim x where x.kunnr = c.kunnr'), "claim.claim = '1'", 'EXISTS (SELECT 1 FROM claim WHERE claim.no = invoice.no AND …)'],
    [total('select 1 from tour x where x.kunnr = c.kunnr'), "tour.tour = '1'", 'EXISTS (SELECT 1 FROM tour WHERE invoice.tour = tour.tour AND …)'],
    [total('select 1 from invoice j join invoice_line l on l.no = j.no where j.kunnr = c.kunnr'), 'invoice_line.pos = 1', 'EXISTS (SELECT 1 FROM invoice_line WHERE invoice_line.no = invoice.no AND …)'],
  ] as const) {
    expect([query, found(query)!.inside, found(query)!.from]).toEqual([query, inside, null])
    expect([query, found(again(query, more))]).toEqual([query, null])
  }
  // the invoices alone, and nothing else there
  expect(found(total('select 1 from invoice j where j.kunnr = c.kunnr and j.net > 5'))!.inside).toBeNull()
  // the lines themselves are counted
  expect(found("select sum(x.price) as t from invoice_line x join invoice i on x.no = i.no join customer c on i.kunnr = c.kunnr where exists (select 1 from rental r where r.kunnr = c.kunnr)")!.inside).toBe('EXISTS (SELECT 1 FROM rental WHERE invoice_line.vnr = rental.vnr AND …)')
  // a number of the company is asked of the customers, and its orders stand nowhere
  const map = company()
  const all = askableOf({ ...map, examples: {} }, Object.keys(map.objects), () => true, ['sales'], { things: Object.keys(map.things), connections: ['crm', 'erp', 'support', 'warehouse'] })
  const query = 'SELECT customer.region, turnover FROM customer WHERE EXISTS (SELECT 1 FROM letter l WHERE l.client_ref = customer.account_no) GROUP BY customer.region'
  expect(found(query, all)).toMatchObject({ from: 'FROM order JOIN customer ON order.buyer_no = customer.account_no', inside: 'EXISTS (SELECT 1 FROM letter WHERE letter.order_ref = order.order_no AND …)' })
  expect(found(again(query, 'letter.stars = 5', all), all)).toBeNull()
})
