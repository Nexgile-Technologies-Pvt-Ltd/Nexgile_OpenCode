import { expect, test } from 'bun:test'
import { oneForEach } from '../one-for-each.ts'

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
