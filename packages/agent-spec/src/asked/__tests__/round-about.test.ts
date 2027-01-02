/** Claims that are looked for by way of the orders that they name: those that name none were missing, and the card said nothing (#2556). */
import { expect, test } from 'bun:test'
import { link, object } from '../../meanings/across/__tests__/company.ts'
import { askableOf, checkQuestion, roundAbout } from '../index.ts'

const key = (title: string, more: object = {}): Record<string, unknown> => ({ type: 'string', title, agents_may: ['show', 'group', 'join'], ...more })
const objectsOf = (order: object, orders = 'erp') => ({
  customer: object('customer', 'erp', ['no'], { no: key('Customer number'), region: key('Region') }), order: object('order', orders, ['order_no'], { order_no: key('Order number'), customer: key('Customer number'), state: key('State') }),
  'order-line': object('order-line', orders, ['order_no', 'pos'], { order_no: key('Order number'), pos: key('Position'), claim: key('Claim') }),
  claim: object('claim', 'erp', ['id'], { id: key('Claim'), client: key('Client'), order_ref: key('Order', order), reason: key('Reason') }),
})
const LINKS = { a: link('a', 'order', 'customer', 'customer', 'no'), b: link('b', 'claim', 'client', 'customer', 'no'), c: link('c', 'claim', 'order_ref', 'order', 'order_no'), d: link('d', 'order-line', 'order_no', 'order', 'order_no'), e: link('e', 'order-line', 'claim', 'claim', 'id') }
const mapOf = (objects: object, links: object = LINKS) => askableOf({ objects, links, numbers: {}, things: {}, matches: {}, examples: {} } as never, Object.keys(objects), () => true, ['sales'], { things: [], connections: ['erp', 'shop'] })
const askable = mapOf(objectsOf({ nullable: true }))
const asked = (where: string, map = askable) => {
  const query = `select count(*) as n from customer c where ${where}`
  const checked = checkQuestion(query, map, { today: '2026-12-31', limit: 500 })
  if (!checked.ok) throw new Error(`${query}: ${checked.problems.map(({ message }) => message).join(' ')}`)
  const found = roundAbout(checked.question, map)
  return { found: found && [found.looked.name, found.by.name, found.to.name, found.on], says: checked.question.notes.filter((one) => one.startsWith('Not counted here')) }
}
const BY_ORDER = 'exists (select 1 from claim x join order o on x.order_ref = o.order_no where o.customer = c.no)'

test('what such a way leaves out is said, with the link that needs no order', () => {
  const found = { found: ['claim', 'order', 'customer', 'claim.client = customer.no'], says: ['Not counted here: rows of "Claims" without an entry in "Orders", because they are looked for by way of it.'] }
  expect(asked(BY_ORDER)).toEqual(found)
  // whichever stands first, and of those who sent none as well
  expect(asked("exists (select 1 from order o join claim x on x.order_ref = o.order_no where o.customer = c.no and x.reason = 'broken')")).toEqual(found)
  expect(asked(`not ${BY_ORDER}`)).toEqual(found)
  // a link can be written down from the other side
  expect(asked(BY_ORDER, mapOf(objectsOf({ nullable: true }), { ...LINKS, b: link('b', 'customer', 'no', 'claim', 'client', 'to') }))).toEqual(found)
  // in two systems any order can be missing
  expect(asked(BY_ORDER, mapOf(objectsOf({}, 'shop')))).toEqual(found)
})
test('nothing is said where the orders are needed, or none can be missing', () => {
  const silent = { found: null, says: [] }
  for (const where of [
    'exists (select 1 from claim x where x.client = c.no)', 'exists (select 1 from order o where o.customer = c.no)', "c.region = 'North'",
    "exists (select 1 from claim x join order o on x.order_ref = o.order_no where o.customer = c.no and o.state <> 'X')", "exists (select 1 from claim x join order o on x.order_ref = o.order_no and o.state = 'A' where o.customer = c.no)",
    // the lines have no customer of their own
    'exists (select 1 from order_line l join order o on l.order_no = o.order_no where o.customer = c.no)',
  ]) expect([where, asked(where)]).toEqual([where, silent])
  expect(asked(BY_ORDER, mapOf(objectsOf({})))).toEqual(silent)
  const { b: _, ...others } = LINKS
  expect(asked(BY_ORDER, mapOf(objectsOf({ nullable: true }), others))).toEqual(silent)
})
