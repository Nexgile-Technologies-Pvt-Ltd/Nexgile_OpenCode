/** "Only gas" as what every bill with gas on it says of power and gas together (#2481). */
import { expect, test } from 'bun:test'
import { company } from '../../meanings/across/__tests__/company.ts'
import { askableOf, checkQuestion, EVERY_LINE } from '../index.ts'

const COMPANY = company()
const ALL = askableOf({ ...COMPANY, examples: {} }, Object.keys(COMPANY.objects), () => true, ['sales'], { things: Object.keys(COMPANY.things), connections: ['crm', 'erp', 'support', 'warehouse'] })
const notes = (query: string): string[] => {
  const found = checkQuestion(query, ALL, { today: '2026-12-31', limit: 500 })
  if (!found.ok) throw new Error(`${query}: ${found.problems.map(({ message }) => message).join(' ')}`)
  return found.question.notes.filter((note) => note.endsWith(EVERY_LINE))
}
const CLAIM = 'SELECT 1 FROM claim l WHERE l.client_ref = c.account_no'
const ORDER = 'SELECT 1 FROM order o WHERE o.buyer_no = c.buyer_no'

test('a number that adds up every row of a table says so where the question looks for some of them', () => {
  expect(notes(`SELECT claims FROM customer c WHERE EXISTS (${CLAIM} AND l.reason = 'broken')`)).toEqual([`"Claims" counts every row of "Claims" here, whatever stands in "${ALL.tables.find(({ id }) => id === 'claim')!.fields['reason']!.title ?? 'reason'}". ${EVERY_LINE}`])
  expect(notes(`SELECT turnover FROM customer c WHERE EXISTS (${ORDER} AND o.channel = 'web')`)).toHaveLength(1)
  // once, also where the same is said twice
  expect(notes(`SELECT turnover FROM customer c WHERE EXISTS (${ORDER} AND o.channel = 'web') AND EXISTS (${ORDER.replaceAll('o.', 'p.').replace('order o', 'order p')} AND p.channel = 'shop')`)).toHaveLength(1)
})
test('nothing is said where it is clear what is counted', () => {
  for (const query of [
    // of another table
    `SELECT turnover FROM customer c WHERE EXISTS (${CLAIM} AND l.reason = 'broken')`, `SELECT count(*) AS n FROM customer c WHERE EXISTS (${CLAIM} AND l.reason = 'broken')`,
    // who was there in a time, and who has none
    `SELECT turnover FROM customer c WHERE EXISTS (${ORDER} AND during(o.ordered_on, '2025'))`, `SELECT turnover FROM customer c WHERE EXISTS (${ORDER})`, `SELECT turnover FROM customer c WHERE NOT EXISTS (${ORDER} AND o.channel = 'web')`,
    // the rows themselves are chosen
    "SELECT turnover FROM order WHERE channel = 'web'", 'SELECT turnover FROM customer',
  ]) expect([query, notes(query)]).toEqual([query, []])
})

test('whoever looks with EXISTS for the one that a row belongs to hears that it is easier without, and what then is written works', () => {
  const refused = (query: string): string => { const found = checkQuestion(query, ALL, { today: '2026-12-31', limit: 500 }); return found.ok ? '' : found.problems.map(({ message }) => message).join('\n') }
  const TOLD = "It is easier without EXISTS, because a row of l belongs to one customer at most: leave EXISTS out, and put the condition into WHERE of the query itself, such as customer.region = '…'. The tables between are brought along."
  for (const link of ['c.buyer_no = l.order_no', 'c.account_no = order.buyer_no', 'c.region = c.region']) {
    const said = refused(`SELECT sum(l.pieces) AS n FROM order_line l WHERE EXISTS (SELECT 1 FROM customer c WHERE ${link} AND c.region = 'North')`)
    expect([link, said.endsWith(TOLD)]).toEqual([link, true])
  }
  expect(refused("SELECT sum(l.pieces) AS n FROM order_line l WHERE customer.region = 'North'")).toBe('')
  // what has several rows is looked for, and so is what it does not have
  expect(refused("SELECT turnover FROM customer c WHERE EXISTS (SELECT 1 FROM letter l WHERE l.reason = c.region AND l.reason = 'late')")).not.toContain('easier without EXISTS')
  expect(refused("SELECT sum(l.pieces) AS n FROM order_line l WHERE NOT EXISTS (SELECT 1 FROM customer c WHERE c.buyer_no = l.order_no AND c.region = 'North')")).not.toContain('easier without EXISTS')
})
