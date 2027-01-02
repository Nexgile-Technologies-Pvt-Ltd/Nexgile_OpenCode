/** Which day a question ends with, and where its rows begin, as far as its words say it (PRV-2, #2477). */
import { expect, test } from 'bun:test'
import { dayColumnsOf, daysOfRows, lastDayOf } from '../since.ts'

test('the last day that a question counts, however it is written', () => {
  for (const [question, last] of [
    ["SELECT count(*) FROM parcels WHERE sent_at >= '2025-01-01' AND sent_at < '2026-01-01'", '2025-12-31'], ["SELECT 1 FROM t WHERE day <= '2025-12-31'", '2025-12-31'], ["SELECT 1 FROM t WHERE day = date '2025-03-01'", '2025-03-01'],
    ["SELECT 1 FROM t WHERE day BETWEEN '2025-01-01' AND '2025-06-30'", '2025-06-30'], ['SELECT 1 FROM t WHERE year(day) = 2022', '2022-12-31'], ['select 1 from t where extract(year from t.day) = 2022', '2022-12-31'],
    ['select 1 from t where extract(year from t.day)::int <= 2022', '2022-12-31'], ["SELECT 1 FROM t WHERE day > '2025-01-01'", null], ["SELECT 1 FROM t WHERE name = '2025'", null], ['SELECT 1 FROM t', null],
  ] as const) expect([question, lastDayOf({ question, days: '' })]).toEqual([question, last])
  expect(lastDayOf({ question: "SELECT n FROM t WHERE during('2025')", days: '"2025" is 2025-01-01 to 2025-12-31.' })).toBe('2025-12-31')
})
test('where the rows of a statement begin and end: of one SELECT, chosen by one day', () => {
  expect(dayColumnsOf('select 1 from t where extract(year from t.day) = 2022 and year(u.day) > 2000')).toEqual(['t.day', 'u.day'])
  for (const [statement, began] of [
    [`SELECT count(*) AS parcels FROM LOGISTICS.SHIPMENTS WHERE "SENT_AT" >= '2025-01-01' AND "SENT_AT" < '2026-01-01'`, { last: '2025-12-31', asks: 'SELECT min("SENT_AT") AS first_day, max("SENT_AT") AS last_day FROM LOGISTICS.SHIPMENTS' }],
    ['select count(*) from sales.orders o where extract(year from o.paid_at) = 2022', { last: '2022-12-31', asks: 'SELECT min(o.paid_at) AS first_day, max(o.paid_at) AS last_day FROM sales.orders o' }],
    ["select count(*) from a join b on a.id = b.id where a.day < '2022-01-01' group by 1", { last: '2021-12-31', asks: 'SELECT min(a.day) AS first_day, max(a.day) AS last_day FROM a join b on a.id = b.id' }],
    ["select count(*) from a where day >= '2022-01-01'", { last: null, asks: 'SELECT min(day) AS first_day, max(day) AS last_day FROM a' }],
    // a second SELECT, two different days, or no day
    ["select count(*) from (select 1 from a where day < '2022-01-01') x", null], ["select count(*) from a where day < '2022-01-01' and other < '2023-01-01'", null], ['select count(*) from a', null],
  ] as const) {
    const days = daysOfRows(statement)
    expect([statement, days && { last: days.last, asks: days.asks }]).toEqual([statement, began])
  }
})
test('a statement for days behind the last row of its table says where that one ends', () => {
  const said = (where: string, end: string, isPartly = false) => daysOfRows(`select count(*) from sales."orders" o where ${where}`)!.saysEnd(end, '2027-01-02', isPartly)
  expect(said('o."sold_on" >= \'2027-01-02\'', '2026-12-30')).toStartWith('The newest "sold_on" of the rows of "sales.orders" is 2026-12-30, so there is none of 2027-01-02, which was asked for. ')
  expect(said("sold_on between '2026-12-31' and '2027-01-31'", '2026-12-30', true)).toStartWith('The newest "sold_on" of the rows of "sales.orders" that this person may see is 2026-12-30, so there is none of 2026-12-31 to 2027-01-02, which was asked for. ')
  // it has rows of then, it is about days to come, or nobody can read where its days begin
  for (const [where, end] of [["sold_on >= '2026-12-29'", '2026-12-30'], ["sold_on > '2026-12-29'", '2026-12-30'], ["sold_on >= '2027-02-01'", '2026-12-30'], ["sold_on < '2027-01-01'", '2026-12-30']] as const) expect([where, said(where, end)]).toEqual([where, null])
  expect(said("sold_on > '2026-12-30'", '2026-12-30')).toContain('there is none of 2026-12-31 to 2027-01-02')
})
