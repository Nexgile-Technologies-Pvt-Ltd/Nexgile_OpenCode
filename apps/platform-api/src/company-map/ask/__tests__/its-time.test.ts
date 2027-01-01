import { expect, test } from 'bun:test'
import { isOfSomeTime, isOneAtTimes } from '../its-time.ts'

const TWO = "SELECT region, turnover FILTER (WHERE during('2026-12')) AS december, complaints, december / complaints AS each, 100 * (december - complaints) FROM customer GROUP BY region"

test('a time behind the FILTER of one number is the one of that number, and of what is worked out of it', () => {
  expect([0, 1, 2, 3, 4].map((at) => isOfSomeTime(TWO, at))).toEqual([false, true, false, true, true])
  // of the whole query, when nobody knows which column is meant
  expect(isOfSomeTime(TWO)).toBe(true)
  expect(isOfSomeTime(TWO, 99)).toBe(false)
})
test('a time in WHERE, in ON and inside of EXISTS is the one of every column', () => {
  for (const query of [
    "SELECT turnover, complaints FROM customer WHERE during('last month')", "SELECT turnover, complaints FROM customer c JOIN invoice i ON i.no = c.no AND i.sent_on >= '2026-12-01'",
    "SELECT turnover, complaints FROM customer c WHERE EXISTS (SELECT 1 FROM complaint t WHERE t.no = c.no AND during(t.opened_on, '2026'))",
  ]) expect([query, [0, 1].map((at) => isOfSomeTime(query, at))]).toEqual([query, [true, true]])
})
test('a name that only begins like another one takes nothing of its time, and two that name each other end', () => {
  expect(isOfSomeTime("SELECT turnover FILTER (WHERE during('2026')) AS now, known_now AS all FROM customer", 1)).toBe(false)
  expect(isOfSomeTime('SELECT a + b AS a, a + b AS b FROM customer', 0)).toBe(false)
})
test('without any time there is none, and what nobody can read is of one when it names one', () => {
  expect(isOfSomeTime('SELECT turnover FROM customer', 0)).toBe(false)
  expect([isOfSomeTime("SELECT (((FROM during('2026')", 0), isOfSomeTime('SELECT (((', 0)]).toEqual([true, false])
})
test('a name that the query gives itself is no time, and a table of the source that is called like a year is one', () => {
  for (const query of ['SELECT turnover AS turnover_2022 FROM order', 'SELECT turnover AS "Turnover 2022" FROM order ORDER BY "Turnover 2022"', 'SELECT name, turnover AS t2022 FROM customer GROUP BY name ORDER BY t2022 DESC']) expect([query, isOfSomeTime(query), isOfSomeTime(query, 0)]).toEqual([query, false, false])
  expect(isOfSomeTime("SELECT turnover FILTER (WHERE during('2026')) AS turnover_2026, complaints AS complaints_2026 FROM customer", 0)).toBe(true)
  expect(isOfSomeTime("SELECT turnover FILTER (WHERE during('2026')) AS turnover_2026, complaints AS complaints_2026 FROM customer", 1)).toBe(false)
  expect(isOfSomeTime('SELECT count(*) FROM orders_2022')).toBe(true)
})

test('the same at two times is one number twice, and another condition, another number or a difference is none', () => {
  const two = (first: string, second: string, third = ''): string => `SELECT ${first} AS am_2026, ${second} AS am_2025${third} FROM customer WHERE country = 'FR'`
  const [now, before] = ["buyers FILTER (WHERE during('2026-12-31'))", "buyers FILTER (WHERE during('2026-12-31, a year before'))"]
  expect(isOneAtTimes(two(now, before), [0, 1])).toBe(true)
  expect(isOneAtTimes(two("count(*) FILTER (WHERE during(c.since, '2026'))", "count(*)  filter (WHERE during(c.since, '2025'))"), [0, 1])).toBe(true)
  expect(isOneAtTimes(two("count(*) FILTER (WHERE c.since >= '2026-01-01')", "count(*) FILTER (WHERE c.since >= '2025-01-01')"), [0, 1])).toBe(true)
  expect(isOneAtTimes(two(now, before.replace('buyers', 'turnover')), [0, 1])).toBe(false)
  expect(isOneAtTimes(two(now, 'buyers'), [0, 1])).toBe(false)
  expect(isOneAtTimes(two("turnover FILTER (WHERE region = 'North')", "turnover FILTER (WHERE region <> 'North')"), [0, 1])).toBe(false)
  expect(isOneAtTimes(two(now, now), [0, 1])).toBe(false)
  expect(isOneAtTimes(two(now, before, ', am_2026 - am_2025 AS more'), [0, 1, 2])).toBe(false)
  expect(isOneAtTimes(two(now, before), [0])).toBe(false)
  expect(isOneAtTimes('SELECT what nobody can read', [0, 1])).toBe(false)
})
