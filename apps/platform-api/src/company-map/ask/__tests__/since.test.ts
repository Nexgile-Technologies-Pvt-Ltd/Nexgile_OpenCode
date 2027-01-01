/** Which day a question ends with, and where its rows begin, as far as its words say it (PRV-2, #2477). */
import { expect, test } from 'bun:test'
import { beginOf, dayColumnsOf, lastDayOf } from '../since.ts'

test('the last day that a question counts, however it is written', () => {
  for (const [question, last] of [
    ["SELECT count(*) FROM parcels WHERE sent_at >= '2025-01-01' AND sent_at < '2026-01-01'", '2025-12-31'], ["SELECT 1 FROM t WHERE day <= '2025-12-31'", '2025-12-31'], ["SELECT 1 FROM t WHERE day = date '2025-03-01'", '2025-03-01'],
    ["SELECT 1 FROM t WHERE day BETWEEN '2025-01-01' AND '2025-06-30'", '2025-06-30'], ['SELECT 1 FROM t WHERE year(day) = 2022', '2022-12-31'], ['select 1 from t where extract(year from t.day) = 2022', '2022-12-31'],
    ['select 1 from t where extract(year from t.day)::int <= 2022', '2022-12-31'], ["SELECT 1 FROM t WHERE day > '2025-01-01'", null], ["SELECT 1 FROM t WHERE name = '2025'", null], ['SELECT 1 FROM t', null],
  ] as const) expect([question, lastDayOf({ question, days: '' })]).toEqual([question, last])
  expect(lastDayOf({ question: "SELECT n FROM t WHERE during('2025')", days: '"2025" is 2025-01-01 to 2025-12-31.' })).toBe('2025-12-31')
})
test('where the rows of a statement begin: of one SELECT, chosen by one day', () => {
  expect(dayColumnsOf('select 1 from t where extract(year from t.day) = 2022 and year(u.day) > 2000')).toEqual(['t.day', 'u.day'])
  for (const [statement, began] of [
    [`SELECT count(*) AS parcels FROM LOGISTICS.SHIPMENTS WHERE "SENT_AT" >= '2025-01-01' AND "SENT_AT" < '2026-01-01'`, { last: '2025-12-31', first: 'SELECT min("SENT_AT") AS first_day FROM LOGISTICS.SHIPMENTS' }],
    ['select count(*) from sales.orders o where extract(year from o.paid_at) = 2022', { last: '2022-12-31', first: 'SELECT min(o.paid_at) AS first_day FROM sales.orders o' }],
    ["select count(*) from a join b on a.id = b.id where a.day < '2022-01-01' group by 1", { last: '2021-12-31', first: 'SELECT min(a.day) AS first_day FROM a join b on a.id = b.id' }],
    // a second SELECT, two different days, no day, or only where it begins
    ["select count(*) from (select 1 from a where day < '2022-01-01') x", null], ["select count(*) from a where day < '2022-01-01' and other < '2023-01-01'", null], ['select count(*) from a', null], ["select count(*) from a where day >= '2022-01-01'", null],
  ] as const) expect([statement, beginOf(statement)]).toEqual([statement, began])
})
