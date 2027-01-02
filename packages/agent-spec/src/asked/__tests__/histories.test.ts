/** Tables that keep a row for each time, such as the addresses of a partner: whoever counts by one of them hears that every time counts (#2481). */
import { describe, expect, test } from 'bun:test'
import { company, link, object } from '../../meanings/across/__tests__/company.ts'
import type { MapForNumbers } from '../../meanings/index.ts'
import { askableOf, checkQuestion, EVERY_TIME, tellTables } from '../index.ts'
import { historyOf } from '../histories.ts'

const text = { type: 'string', agents_may: ['show', 'group', 'join'] } as const
const day = { ...text, format: 'date' } as const
const map = company()
map.objects['address'] = object('address', 'erp', ['buyer_no', 'valid_from'], { buyer_no: text, valid_from: { ...day, title: 'Valid from' }, valid_until: { ...day, title: 'Valid until', nullable: true }, town: text })
map.links['address-buyer'] = link('address-buyer', 'address', 'buyer_no', 'buyer', 'buyer_no')
const over = askableOf({ ...map, examples: {} } as MapForNumbers & { examples: {} }, Object.keys(map.objects), () => true, ['sales'], { things: Object.keys(map.things), connections: ['crm', 'erp', 'support', 'warehouse'] })
const notes = (query: string): string[] => {
  const found = checkQuestion(query, over, { today: '2026-12-31', limit: 100 })
  if (!found.ok) throw new Error(found.problems.map(({ message }) => message).join(' '))
  return found.question.notes.filter((one) => one.startsWith(EVERY_TIME))
}

describe('which tables keep a row for each time', () => {
  const table = (key: string[], fields: Record<string, object>) => ({ key, fields }) as unknown as Parameters<typeof historyOf>[0]
  test.each([
    ['in English', table(['no', 'valid_from'], { no: text, valid_from: day, valid_to: day }), { of: ['no'], from: 'valid_from', until: 'valid_to' }],
    ['in German', table(['partner_nr', 'gueltig_ab'], { partner_nr: text, gueltig_ab: day, gueltig_bis: day }), { of: ['partner_nr'], from: 'gueltig_ab', until: 'gueltig_bis' }],
    ['in SAP, where only the title says it', table(['kappl', 'kunnr', 'datab'], { kappl: text, kunnr: text, datab: day, x9: { ...day, title: 'Valid to' } }), { of: ['kappl', 'kunnr'], from: 'datab', until: 'x9' }],
  ])('%s', (_, one, history) => expect(historyOf(one)).toEqual(history))
  test.each([
    ['a reading for each day', table(['meter_no', 'read_on'], { meter_no: text, read_on: day, booked_on: day })],
    ['a contract with an end, which has a number of its own', table(['contract_no'], { contract_no: text, signed_on: day, ends_on: day })],
    ['one row for each day', table(['day'], { day, until: day })],
    ['two days that could be the end', table(['no', 'valid_from'], { no: text, valid_from: day, valid_to: day, end_of_notice: day })],
  ])('not %s', (_, one) => expect(historyOf(one)).toBeNull())
})

describe('versions of one thing that have a key of their own', () => {
  const [flag, count, moment] = [{ type: 'boolean', agents_may: ['show', 'group'] }, { type: 'integer', agents_may: ['show', 'add_up'] }, { ...text, format: 'date-time' }] as const
  const table = (name: string, key: string[], fields: Record<string, object>) => ({ name, key, fields }) as unknown as Parameters<typeof historyOf>[0]
  test.each([
    ['with a column for the newest one', table('carriers', ['carrier_key'], { carrier_key: count, carrier_no: text, region: text, valid_from: day, valid_to: day, is_current: flag }), { of: ['carrier_no'], from: 'valid_from', until: 'valid_to', isToday: 'is_current' }],
    ['whose key is only called id', table('dim_customers', ['id'], { id: count, customer_id: text, region: text, effective_date: day, expiry_date: day, current_flag: flag }), { of: ['customer_id'], from: 'effective_date', until: 'expiry_date', isToday: 'current_flag' }],
    ['without a key at all', table('kunden', [], { kundennr: text, ort: text, gueltig_ab: day, gueltig_bis: day, ist_aktuell: flag }), { of: ['kundennr'], from: 'gueltig_ab', until: 'gueltig_bis', isToday: 'ist_aktuell' }],
    ['of a thing with a name of two words', table('dim_transport_orders', ['transport_order_key'], { transport_order_key: count, transport_order_id: text, region: text, valid_from: day, valid_to: day, is_current: flag }), { of: ['transport_order_id'], from: 'valid_from', until: 'valid_to', isToday: 'is_current' }],
    ['as a tool writes them', table('customers_snapshot', ['dbt_scd_id'], { dbt_scd_id: text, customer_id: text, dbt_valid_from: moment, dbt_valid_to: moment, dbt_updated_at: moment }), { of: ['customer_id'], from: 'dbt_valid_from', until: 'dbt_valid_to' }],
    ['with a key of the warehouse, and no column for the newest one', table('dim_product', ['product_sk'], { product_sk: count, product_code: text, valid_from: day, valid_to: day }), { of: ['product_code'], from: 'valid_from', until: 'valid_to' }],
    ['with a day of something else beside them', table('dim_employee', ['employee_key'], { employee_key: count, employee_no: text, start_date: day, end_date: day, valid_from: day, valid_to: day, is_current: flag }), { of: ['employee_no'], from: 'valid_from', until: 'valid_to', isToday: 'is_current' }],
  ])('%s', (_, one, history) => expect(historyOf(one)).toEqual(history))
  test.each([
    ['contracts with a first and a last day', table('contracts', ['contract_no'], { contract_no: text, customer_no: text, valid_from: day, valid_to: day })],
    ['contracts with a number beside their id', table('contracts', ['id'], { id: count, contract_no: text, customer_no: text, valid_from: day, valid_to: day })],
    ['contracts of which some are active', table('contracts', ['id'], { id: count, contract_no: text, valid_from: day, valid_to: day, is_active: flag })],
    ['campaigns with a made-up key', table('campaigns', ['campaign_key'], { campaign_key: count, campaign_code: text, start_date: day, end_date: day })],
    ['a table that names nothing of which a row is a version', table('carriers', ['carrier_key'], { carrier_key: count, region: text, valid_from: day, valid_to: day, is_current: flag })],
    ['the newest one, without the days', table('documents', ['document_key'], { document_key: count, document_no: text, is_latest: flag, created_on: day })],
  ])('not %s', (_, one) => expect(historyOf(one)).toBeNull())
})

describe('a customer with several versions beside an amount', () => {
  const amount = { type: 'string', format: 'decimal', agents_may: ['show', 'add_up'] } as const
  const own = company()
  own.objects['carrier'] = object('carrier', 'erp', ['carrier_key'], { carrier_key: text, carrier_no: text, region: text, valid_from: day, valid_to: { ...day, nullable: true }, is_current: { type: 'boolean', agents_may: ['show', 'group'] } })
  own.objects['freight'] = object('freight', 'erp', ['bill_no'], { bill_no: text, carrier_no: text, billed_on: day, amount })
  own.links['freight-carrier'] = { ...link('freight-carrier', 'freight', 'carrier_no', 'carrier', 'carrier_no'), many: 'both' }
  const askable = askableOf({ ...own, examples: {} } as MapForNumbers & { examples: {} }, Object.keys(own.objects), () => true, ['sales'], { things: Object.keys(own.things), connections: ['crm', 'erp', 'support', 'warehouse'] })
  const check = (query: string) => checkQuestion(query, askable, { today: '2026-12-31', limit: 100 })
  const JOIN = 'SELECT c.region, sum(f.amount) FROM freight f JOIN carrier c ON f.carrier_no = c.carrier_no'
  test.each([
    ['the newest version', `${JOIN} WHERE c.is_current GROUP BY c.region`],
    ['the newest one, as a condition of the link', `${JOIN} AND c.is_current GROUP BY c.region`],
    ['the one of the day of the bill', `${JOIN} AND c.valid_from <= f.billed_on AND (c.valid_to IS NULL OR c.valid_to > f.billed_on) GROUP BY c.region`],
    ['the same, the other way round', `${JOIN} WHERE f.billed_on >= c.valid_from AND (f.billed_on < c.valid_to OR c.valid_to IS NULL) GROUP BY c.region`],
    ['that of today', `${JOIN} WHERE c.valid_from <= today() AND (c.valid_to IS NULL OR c.valid_to >= today()) GROUP BY c.region`],
    ['the one without an end', `${JOIN} WHERE c.valid_to IS NULL GROUP BY c.region`],
  ])('%s: each amount counts once', (_, query) => {
    const found = check(query)
    expect(found.ok ? [] : found.problems.map(({ message }) => message)).toEqual([])
    expect(found.ok && found.question.notes.filter((one) => one.startsWith(EVERY_TIME))).toEqual([])
  })
  test.each([
    ['every version', `${JOIN} GROUP BY c.region`],
    ['those that had begun', `${JOIN} WHERE c.valid_from <= today() GROUP BY c.region`],
    ['two different days', `${JOIN} WHERE c.valid_from <= today() AND c.valid_to >= f.billed_on GROUP BY c.region`],
    ['the versions that are over', `${JOIN} WHERE NOT c.is_current GROUP BY c.region`],
  ])('%s: refused, because an amount would count twice', (_, query) => {
    const found = check(query)
    expect(found.ok ? [] : found.problems.map(({ code }) => code)).toContain('counted_twice')
  })
  test('how many there are says that every version counts, and how it is today', () => {
    const found = check('SELECT region, count(*) FROM carrier GROUP BY region')
    expect(found.ok && found.question.notes.find((one) => one.startsWith(EVERY_TIME))).toContain('How it is today: carrier.is_current.')
    expect(tellTables(askable, ['How many carriers are there?']).text).toContain('so one carrier_no can have several. How it is today: carrier.is_current. How it was on another day: carrier.valid_from <= that day AND')
  })
})

test('a model reads before its query that one partner can have several rows, and how it is today', () => {
  expect(tellTables(over, ['How many orders are there in each town?']).text).toContain('One row for each buyer_no, valid_from. Each row says what held from valid_from until valid_until, so one buyer_no can have several. How it is today: address.valid_from <= today() AND (address.valid_until IS NULL OR address.valid_until >= today()).')
})

describe('an answer says that every time counts', () => {
  const said = `${EVERY_TIME} "Addresss" counts here, also of a time that is over: each of them says what held from "Valid from" until "Valid until". How it is today: address.valid_from <= today() AND (address.valid_until IS NULL OR address.valid_until >= today()).`
  const ORDERS = 'FROM order o JOIN buyer b ON o.buyer_no = b.buyer_no JOIN address a ON a.buyer_no = b.buyer_no'
  test.each([
    ['orders in each town in which a partner has ever been', `SELECT a.town, count(DISTINCT o.order_no) ${ORDERS} GROUP BY a.town`],
    ['orders of one such town', `SELECT count(DISTINCT o.order_no) ${ORDERS} WHERE a.town = 'Bonn'`],
    ['its rows themselves', 'SELECT count(*) FROM address'],
    ['the partners in one such town', "SELECT count(DISTINCT buyer_no) FROM address WHERE town = 'Bonn'"],
    ['a partner who was ever there', "SELECT count(*) FROM buyer b WHERE EXISTS (SELECT 1 FROM address a WHERE a.buyer_no = b.buyer_no AND a.town = 'Bonn')"],
  ])('%s', (_, query) => expect(notes(query)).toEqual([said]))
  test.each([
    ['how it is today', `SELECT a.town, count(DISTINCT o.order_no) ${ORDERS} WHERE a.valid_from <= today() AND (a.valid_until IS NULL OR a.valid_until >= today()) GROUP BY a.town`],
    ['only those that have no end', "SELECT count(DISTINCT buyer_no) FROM address WHERE town = 'Bonn' AND valid_until IS NULL"],
    ['how many partners there are', 'SELECT count(DISTINCT buyer_no) FROM address'],
    ['the partners that have an address at all', 'SELECT count(*) FROM buyer b WHERE EXISTS (SELECT 1 FROM address a WHERE a.buyer_no = b.buyer_no)'],
    ['its rows are shown, and nothing is counted', 'SELECT buyer_no, town FROM address'],
    ['a table without times', 'SELECT b.country, count(DISTINCT o.order_no) FROM order o JOIN buyer b ON o.buyer_no = b.buyer_no GROUP BY b.country'],
  ])('not %s', (_, query) => expect(notes(query)).toEqual([]))
})
