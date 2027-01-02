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
