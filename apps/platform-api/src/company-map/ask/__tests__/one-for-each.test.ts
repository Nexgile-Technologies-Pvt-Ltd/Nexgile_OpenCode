import { describe, expect, test } from 'bun:test'
import { averageOfOther, oneForEach } from '../one-for-each.ts'

test('columns that are one number for one value each, by their names', () => {
  for (const [query, ...names] of [
    ["SELECT 100 * sum(turnover) FILTER (WHERE channel = '10') / sum(turnover) AS web, 100 * sum(turnover) FILTER (WHERE channel = '20') / sum(turnover) AS shop FROM order WHERE during('2026')", 'web', 'shop'],
    ["select count(*) filter (where o.state = 'open') as \"Still, open\", count(*) filter (where o.state = 'from, here') FROM order o", 'Still, open', "'from, here'"],
    ["SELECT turnover AS total, turnover FILTER (WHERE region = 'DE') AS de, turnover FILTER (WHERE region = 'FR') AS fr FROM order", 'de', 'fr'],
    ['SELECT orders FILTER (WHERE is_new = TRUE) AS new_ones, orders FILTER (WHERE is_new = FALSE) AS others FROM order', 'new_ones', 'others'],
  ] as const) expect([query, ...oneForEach(query)]).toEqual([query, ...names])
})
test('none where a query has one value, one number out of two of them, or two times', () => {
  for (const query of [
    'SELECT turnover FROM order', "SELECT 100 * turnover FILTER (WHERE channel = '10') / turnover AS share, turnover FROM order", "SELECT 100 * turnover FILTER (WHERE channel = '10') / turnover FILTER (WHERE channel = '20') AS web_to_shop, turnover FROM order",
    "SELECT turnover FILTER (WHERE during('2026')) AS now, turnover FILTER (WHERE during('2025')) AS before FROM order", "SELECT turnover FILTER (WHERE region = 'DE') AS a, orders FILTER (WHERE region = 'DE') AS b FROM order",
    "SELECT turnover FILTER (WHERE region = 'DE') AS a, turnover FILTER (WHERE channel = '10') AS b FROM order", '', "SELECT '",
  ]) expect([query, oneForEach(query)]).toEqual([query, []])
})

describe('an average for each of something else', () => {
  const TOLD = [
    '## order: Orders', 'Numbers of the company, each written as if it were a column:', '- average_order (in EUR): Worth of an order. It is sum(net_amount) / count() of the rows with state != "X".', '- turnover (in EUR): Turnover. It is sum(net_amount).',
    '## claim: Claims', 'Numbers of the company, each written as if it were a column:', '- stars: Stars of a claim. It is sum(stars) / count().', '## customer: Customer',
  ].join('\n')
  const TABLES = [{ name: 'order', words: ['order', 'Orders', 'Auftrag'], parts: [] }, { name: 'claim', words: ['claim'], parts: [] }, { name: 'customer', words: ['customer', 'Kunde'], parts: [] }]
  const of = (question: string, query = "SELECT average_order FROM order WHERE during('2026')", used = ['average_order']) => averageOfOther(TOLD, TABLES, question, query, used)
  test('is found where the question speaks of one of them', () => {
    for (const question of ['How much did a customer who ordered in 2026 buy for on average?', 'What is the average spend per customer in 2026?', 'How much did the average customer buy for?', 'Wie viel hat ein Kunde 2026 im Durchschnitt gekauft?']) {
      expect([question, of(question)]).toEqual([question, { name: 'average_order', of: 'order', each: 'customer' }])
    }
    expect(of('How many stars did a customer give on average?', 'SELECT stars FROM claim', ['stars'])).toEqual({ name: 'stars', of: 'claim', each: 'customer' })
  })
  test('is nothing where the average is the one that is asked for, or where the query works it out', () => {
    for (const question of ['What is an order worth on average?', 'What is the average order value of a customer in the North?', 'What does a customer spend on average for each order?', 'How many orders did a customer place?', 'What is the average value of all orders?', 'What was it worth per month on average?']) {
      expect([question, of(question)]).toEqual([question, null])
    }
    const ASKED = 'How much did a customer buy for on average?'
    for (const [query, used] of [
      ['SELECT turnover / buyers FROM order', ['turnover', 'buyers']], ['SELECT turnover FROM order', ['turnover']], ['SELECT avg(average_order) FROM (SELECT customer, average_order FROM order GROUP BY customer)', ['average_order']], ['SELECT average_order * orders / 5 FROM order', ['average_order']], ['SELECT count(*) FROM order', []],
    ] as const) expect([query, of(ASKED, query, [...used])]).toEqual([query, null])
  })
})
