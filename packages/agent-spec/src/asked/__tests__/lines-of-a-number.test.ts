/** "Rental revenue by class of machine": the number goes over invoices, and the class hangs on their lines. The refusal says where the amounts of the lines are (#2481). */
import { expect, test } from 'bun:test'
import { link, number, object, thing } from '../../meanings/across/__tests__/company.ts'
import { askableOf, checkQuestion } from '../index.ts'

type Field = Parameters<typeof object>[3][string]
const key = { type: 'string', agents_may: ['show', 'group', 'join'] } as Field
const amount = (title?: string) => ({ type: 'integer', ...(title !== undefined && { title }), agents_may: ['show', 'add_up'] }) as Field
const shown = { type: 'integer', agents_may: ['show'] } as Field

const refusal = (by: string, { lineKey = ['no', 'pos'], line = { pieces: amount(), net: amount() }, of = 'bill', formula = 'sum(net)', isTurned = false, isThing = false, isLed = false, others = {} }: { lineKey?: string[]; line?: Record<string, Field>; of?: string; formula?: string; isTurned?: boolean; isThing?: boolean; isLed?: boolean; others?: Record<string, { title: string; object: string; formula: string }> } = {}): string => {
  const objects = {
    bill: { ...object('bill', 'erp', ['no'], { no: key, buyer: key, net: amount() }), title: 'Bill' },
    buyer: { ...object('buyer', 'erp', ['id'], { id: key, net: amount() }), title: 'Buyer' },
    line: { ...object('line', 'erp', lineKey, { no: key, pos: key, product: key, ...line }), title: 'Bill line' },
    product: { ...object('product', 'erp', ['id'], { id: key, class: key, country: key, maker: key, kind: key, ref: key, brand: key }), title: 'Product' },
    maker: { ...object('maker', 'erp', ['country', 'id'], { country: key, id: key, land: key }), title: 'Maker' },
    material: { ...object('material', 'erp', ['id'], { id: key, hardness: key }), title: 'Material' },
    brand: { ...object('brand', 'erp', ['id'], { id: key, name: key, town: key }), title: 'Brand' },
    town: { ...object('town', 'erp', ['id'], { id: key, land: key }), title: 'Town' },
    complaint: { ...object('complaint', 'erp', ['id'], { id: key, bill: key, reason: key, refund: amount() }), title: 'Complaint' },
    reason: { ...object('reason', 'erp', ['id'], { id: key, kind: key }), title: 'Reason' },
  }
  const links = { a: isTurned ? { ...link('a', 'bill', 'no', 'line', 'no'), many: 'to' } : link('a', 'line', 'no', 'bill', 'no'), e: link('e', 'bill', 'buyer', 'buyer', 'id'), b: link('b', 'line', 'product', 'product', 'id'), c: link('c', 'complaint', 'bill', 'bill', 'no'), d: link('d', 'complaint', 'reason', 'reason', 'id'),
    f: { ...link('f', 'product', 'maker', 'maker', 'id'), from: { object: 'product', fields: ['country', 'maker'] }, to: { object: 'maker', fields: ['country', 'id'] } }, g: { ...link('g', 'product', 'ref', 'material', 'id'), when: { field: 'kind', equals: 'material' } }, h: isLed ? { ...link('h', 'product', 'brand', 'brand', 'id'), to: { thing: 'stuff', fields: ['name'] } } : link('h', 'product', 'brand', 'brand', 'id'), i: isThing ? { ...link('i', 'brand', 'town', 'town', 'id'), from: { thing: 'stuff', fields: ['town'] } } : link('i', 'brand', 'town', 'town', 'id') }
  const all = askableOf({ objects, links, numbers: { turnover: { ...number('turnover', { object: of, formula } as never), title: 'Turnover' }, ...Object.fromEntries(Object.entries(others).map(([id, { title, ...rest }]) => [id, { ...number(id, rest as never), title }])) }, things: isThing ? { stuff: thing('stuff', { erp: { object: 'brand', key: 'id' } }) } : {}, matches: {}, examples: {} } as never, Object.keys(objects), () => true, ['sales'], { things: isThing ? ['stuff'] : [], connections: ['erp'] } as never)
  const found = checkQuestion(`SELECT ${by}, turnover FROM ${by.slice(0, by.indexOf('.'))} GROUP BY ${by}`, all, { today: '2026-12-31', limit: 500 } as never)
  return found.ok ? 'ok' : found.problems[0]!.message
}
const LINES = ' Or add up the amounts of line ("Bill line"): each row there is a part of one "Bill" and has one of these. Write '
const own = (split: string, joins: string) => `${LINES}${joins === '' ? 'sum(line.net), and into WHERE which rows "Turnover" leaves out.' : `SELECT ${split}, sum(line.net) AS turnover FROM line JOIN ${joins} GROUP BY ${split}: that is "Turnover" by its lines.`}`
/** Somebody has to look at it: nobody knows that the amounts of the lines are parts of this number. */
const open = (split: string, joins: string, amount = 'line.net') => `${LINES}SELECT ${split}, sum(${amount}) FROM line JOIN ${joins} GROUP BY ${split}, and into WHERE which rows "Turnover" leaves out.`
const BILL = 'bill ON line.no = bill.no'
const PRODUCT = `${BILL} JOIN product ON line.product = product.id`
const BRAND = `${PRODUCT} JOIN brand ON product.brand = brand.id`

test('the lines of an invoice have an amount of their own, and the refusal writes how to ask for it', () => {
  expect(refusal('product.class')).toBe(`"Turnover" cannot be split by "class". One row of "Bill" can have several of "Bill line", so it would count once for each of them. Ask for it without "class", or split it by something else.${own('product.class', PRODUCT)}`)
  expect(refusal('line.product')).toEndWith(own('line.product', BILL))
  expect(refusal('product.class', { isTurned: true })).toEndWith(own('product.class', PRODUCT.replace('line.no = bill.no', 'bill.no = line.no')))
  // over one more table, and along a key of two columns
  expect(refusal('maker.land')).toEndWith(own('maker.land', `${PRODUCT} JOIN maker ON product.country = maker.country AND product.maker = maker.id`))
  expect(refusal('town.land')).toEndWith(own('town.land', `${BRAND} JOIN town ON brand.town = town.id`))
  // where a link counts for some rows only, or belongs to a thing that several systems have, no way is written
  expect(refusal('material.hardness')).toEndWith(own('', ''))
  expect(refusal('town.land', { isThing: true })).toEndWith(own('', ''))
  expect(refusal('brand.town', { isThing: true, isLed: true })).toEndWith(own('', ''))
  // without a name that says money the first one that is added up
  expect(refusal('product.class', { line: { weight: shown, pieces: amount() } })).toEndWith(open('product.class', PRODUCT, 'line.pieces'))
  expect(refusal('product.class', { line: { pieces: amount(), x1: amount('Net amount') } })).toEndWith(own('product.class', PRODUCT).replace('line.net', 'line.x1'))
})
test('and where there is none, or the table only leads to the invoice, it says nothing of it', () => {
  const plain = (by: string, more = {}) => refusal(by, more).includes('Or add up the amounts')
  // a line of an invoice is no part of the customer who got it
  expect(refusal('product.class', { of: 'buyer' })).toStartWith('"Turnover" cannot be split by "class".')
  expect(plain('product.class', { of: 'buyer' })).toBe(false)
  // the amount of a complaint is no turnover
  expect(refusal('reason.kind')).toStartWith('"Turnover" cannot be split by "kind".')
  expect([plain('reason.kind'), plain('product.class', { lineKey: ['pos'] }), plain('product.class', { lineKey: ['no'] }), plain('product.class', { lineKey: ['product', 'pos'] }), plain('product.class', { line: { weight: shown } })]).toEqual([false, false, false, false, false])
})
test('how many invoices there are is counted in the lines, and an average or a share has no such way', () => {
  const split = 'product.class'
  expect(refusal(split, { formula: 'count()' })).toEndWith(` Or count them in line ("Bill line"): each row there is a part of one "Bill" and has one of these. One that has several of them counts in each, so these lines are no parts of a whole. Write SELECT ${split}, count(DISTINCT line.no) AS turnover FROM line JOIN ${PRODUCT} GROUP BY ${split}: that is "Turnover" by its lines.`)
  for (const formula of ['sum(net) / count()', 'count_different(buyer)', 'max(net)', 'count(net > 5)']) expect([formula, refusal(split, { formula })]).toEqual([formula, expect.stringMatching(/^"Turnover" cannot be split by "class"\..* Ask for it without "class", or split it by something else\.$/)])
  expect(refusal(split, { formula: 'sum(net) - sum(net)' })).toEndWith(own(split, PRODUCT).replace('sum(line.net)', 'sum(line.net) - sum(line.net)'))
})
test('another number of the company that can be split by it is named in place of the lines', () => {
  const others = { of_lines: { title: 'Turnover of lines', object: 'line', formula: 'sum(net)' }, refunds: { title: 'Refunds', object: 'line', formula: 'sum(net)' }, of_buyers: { title: 'Turnover of buyers', object: 'buyer', formula: 'sum(net)' }, lines: { title: 'Turnover, its lines', object: 'line', formula: 'count()' } }
  expect(refusal('product.class', { others })).toEndWith(' or split it by something else. This can be split by it: of_lines ("Turnover of lines").')
  const { of_lines: _, ...rest } = others
  expect(refusal('product.class', { others: rest })).toEndWith(own('product.class', PRODUCT))
})
