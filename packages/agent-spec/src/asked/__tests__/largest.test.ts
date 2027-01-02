/** "Which were our ten largest orders?" in a company that sells in several currencies: 90,000 yen stand above 900 euros and are less (#2215). */
import { expect, test } from 'bun:test'
import { company } from '../../meanings/across/__tests__/company.ts'
import type { MapForNumbers } from '../../meanings/index.ts'
import { askableOf, checkQuestion } from '../index.ts'

const map = company()
const askable = askableOf({ ...(map as unknown as MapForNumbers), examples: {} }, Object.keys(map.objects), () => true, ['sales'])
const said = (query: string): string[] => {
  const found = checkQuestion(query, askable, { today: '2026-12-31', limit: 500 })
  if (!found.ok) throw new Error(`${query}: ${found.problems.map(({ message }) => message).join(' ')}`)
  return found.question.notes.filter((one) => one.includes('currency'))
}
const HIDDEN = (title: string, where: string): string => `Each line of "${title}" has a currency of its own, and this answer does not show it: it stands in ${where}.`
const ORDER = (title: string): string => `The lines are in the order of "${title}", whatever currency each of them has. So the first one need not be the most.`

test('the largest orders are in no order of value, and the answer says so', () => {
  expect(said('SELECT order_no, currency, net_amount FROM "order" ORDER BY net_amount DESC LIMIT 10')).toEqual([ORDER('net_amount')])
  expect(said('SELECT order_no, net_amount AS net FROM "order" ORDER BY net DESC LIMIT 10')).toEqual([HIDDEN('net', 'currency'), ORDER('net')])
  // nobody sees the amount, and the order is the same
  expect(said('SELECT order_no, buyer_no FROM "order" ORDER BY net_amount DESC LIMIT 10')).toEqual([ORDER('net_amount')])
  expect(said('SELECT order_no, currency, net_amount * 1.19 AS gross FROM "order" ORDER BY 3 DESC LIMIT 10')).toEqual([ORDER('gross')])
})

test('and so are the customers who bought the most, with one line for each currency', () => {
  expect(said('SELECT buyer_no, currency, sum(net_amount) AS net FROM "order" GROUP BY buyer_no, currency ORDER BY net DESC LIMIT 10')).toEqual([ORDER('net')])
  expect(said('SELECT buyer_no, currency, count(*) AS n FROM "order" GROUP BY buyer_no, currency ORDER BY sum(net_amount) DESC LIMIT 10')).toEqual([ORDER('net_amount')])
  expect(said('SELECT buyer_no, currency, sum(net_amount) AS net FROM "order" GROUP BY buyer_no, currency ORDER BY buyer_no')).toEqual([])
})

test('the currency can stand in another table, and the answer says in which one', () => {
  expect(said('SELECT order_no, line_no, net_amount FROM order_line LIMIT 10')).toEqual([HIDDEN('net_amount', 'order.currency')])
  expect(said('SELECT l.line_no, l.net_amount, o.currency FROM order_line l JOIN "order" o ON o.order_no = l.order_no LIMIT 10')).toEqual([])
})

test('nothing is said where one currency is chosen, where there is only one, and where the lines stand in another order', () => {
  for (const query of [
    `SELECT order_no, net_amount FROM "order" WHERE currency = 'EUR' ORDER BY net_amount DESC LIMIT 10`,
    `SELECT buyer_no, sum(net_amount) AS net FROM "order" WHERE currency = 'EUR' GROUP BY buyer_no ORDER BY net DESC LIMIT 10`,
    'SELECT order_no, shipping FROM "order" ORDER BY shipping DESC LIMIT 10',
    'SELECT order_no, currency, net_amount FROM "order" ORDER BY ordered_on DESC LIMIT 10',
    'SELECT order_no, currency, net_amount FROM "order" ORDER BY currency, net_amount DESC LIMIT 10',
    'SELECT order_no, ordered_on FROM "order" ORDER BY ordered_on DESC LIMIT 10',
  ]) expect([query, said(query).filter((one) => !one.startsWith('Only amounts in EUR'))]).toEqual([query, []])
})

test('the column that names the currency says so, for an answer of one row', () => {
  const columns = (query: string): Array<[string, string | undefined, string | undefined]> => {
    const found = checkQuestion(query, askable, { today: '2026-12-31', limit: 500 })
    if (!found.ok) throw new Error(query)
    return found.question.columns.map(({ title, currencyFrom, namesFor }) => [title, currencyFrom, namesFor])
  }
  expect(columns('SELECT order_no, currency, net_amount FROM "order"')).toEqual([['order_no', undefined, undefined], ['currency', undefined, 't0.currency'], ['net_amount', 't0.currency', undefined]])
  expect(columns('SELECT currency, sum(net_amount) AS net FROM "order" GROUP BY currency')).toEqual([['currency', undefined, 't0.currency'], ['net', 't0.currency', undefined]])
  expect(columns('SELECT currency, shipping FROM "order"')).toEqual([['currency', undefined, undefined], ['shipping', undefined, undefined]])
})
