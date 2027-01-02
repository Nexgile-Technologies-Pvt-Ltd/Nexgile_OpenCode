import { describe, expect, test } from 'bun:test'
import { isByAge, isOfSomeTime, isOneAtTimes, looksInAllDays, twoAtOnce, timeLeftOut, withoutWhichOfThem } from '../its-time.ts'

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
test('a time that only puts the rows in order, or chooses them, is not the one of the number beside them', () => {
  const ever = (rest: string, shown = 'turnover') => isOfSomeTime(`SELECT name, ${shown} FROM customer GROUP BY name ${rest}`, 1)
  const then = "turnover FILTER (WHERE during('2025'))"
  for (const rest of [`ORDER BY ${then} DESC LIMIT 5`, `HAVING ${then} > 1000`, `HAVING ${then} > 1000 ORDER BY ${then} DESC, name`]) {
    expect([rest, ever(rest)]).toEqual([rest, false])
    expect([rest, ever(rest, then)]).toEqual([rest, true])
  }
  expect(isOfSomeTime(`SELECT name, turnover FROM customer WHERE during('2026') GROUP BY name ORDER BY ${then} DESC`, 1)).toBe(true)
  // by the name of a column beside it
  expect(isOfSomeTime(`SELECT name, turnover, ${then} AS of_2025 FROM customer GROUP BY name ORDER BY of_2025 DESC`, 1)).toBe(false)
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

describe('two times in a question, and one of them in the query', () => {
  const TABLES = [{ name: 'customer' }, { name: 'complaint', hasDays: true as const }, { name: 'visit', hasDays: true as const }]
  const QUESTION = 'What was the turnover in the fourth quarter of 2026 with customers who complained in 2026?'
  const withInside = (inside: string, outside = "during('2026-Q4')"): string => `SELECT turnover FROM customer c WHERE ${outside} AND EXISTS (SELECT 1 FROM complaint t WHERE t.no = c.no${inside})`
  const always = (query: string, question = QUESTION) => looksInAllDays(TABLES, question, query)
  test('names the table whose rows of all years choose', () => {
    expect(always(withInside(''))).toBe('complaint')
    expect(always(withInside(" AND t.state = 'open (again)'"))).toBe('complaint')
    expect(always(withInside('', "c.sent_on >= '2026-10-01' AND c.sent_on <= '2026-12-31'"))).toBe('complaint')
    expect(always("SELECT turnover FROM customer c WHERE during('2026-Q4') AND c.no IN (SELECT t.no FROM Complaint t)")).toBe('complaint')
    // of two it is the one without a time
    expect(always(`${withInside(" AND during(t.opened_on, '2026')")} AND EXISTS (SELECT 1 FROM visit v WHERE v.no = c.no)`, `${QUESTION} And whom did we visit in 2025?`)).toBe('visit')
    expect(always(withInside(''), 'Umsatz im letzten Quartal mit Kunden, die 2026 reklamiert haben?')).toBe('complaint')
  })
  test('and nothing where each time has its place, where the question names one, or where a table is looked at that has no day', () => {
    for (const inside of [" AND during(t.opened_on, '2026')", " AND t.opened_on >= '2026-01-01'"]) expect([inside, always(withInside(inside))]).toEqual([inside, null])
    expect(always(withInside(''), 'What was the turnover in 2026 with customers who have a complaint?')).toBeNull()
    expect(always(withInside(''), 'And without any time?')).toBeNull()
    // December and the one before are both of the turnover
    expect(always(withInside('', "(during('2026-12') OR during('2025-12'))"), 'Turnover of December 2026 and December 2025 with customers who have a complaint?')).toBeNull()
    expect(always(withInside('', "during('2025-01-01 to 2026-12-31')"), 'Turnover of 2025 and 2026 with customers who have a complaint?')).toBeNull()
    expect(always("SELECT count(*) FROM complaint t WHERE during(t.opened_on, '2026-Q4') AND EXISTS (SELECT 1 FROM customer c WHERE c.no = t.no)")).toBeNull()
    expect(always("SELECT turnover FROM customer WHERE during('2026-Q4')")).toBeNull()
    // the time of the number itself is missing: another sentence says so
    expect(always(withInside(" AND during(t.opened_on, '2026')", 'c.no > 0'))).toBeNull()
  })
})

test('two times in which one row cannot lie at once', () => {
  const both = (where: string) => twoAtOnce(`SELECT count(DISTINCT v.patient_no) AS n FROM visit v WHERE ${where}`)
  expect([both("during(v.held_on, '2024') AND during(v.held_on, '2025') AND NOT v.is_test"), both("during('2026-Q1') AND during('2026-Q2')"), both("during(v.held_on, '2026-03') AND during(v.held_on, '2026-04')")]).toEqual([['2024', '2025'], ['2026-Q1', '2026-Q2'], ['2026-03', '2026-04']])
  for (const where of ["during(v.held_on, '2026')", "during(v.held_on, '2026') AND during(v.held_on, '2026-03')", "during('2026-Q1') AND during('2026-03')", "during(v.held_on, '2024') OR during(v.held_on, '2025')", "during(v.held_on, '2025') AND NOT during(v.held_on, '2024')",
    "during(v.held_on, '2025') AND during(v.paid_on, '2026')", "during(v.held_on, '2025') AND EXISTS (SELECT 1 FROM bill b WHERE b.visit = v.no AND during(b.sent_on, '2026'))", "v.note = 'during(2024) and during(2025)'", 'NOT v.is_test']) expect([where, both(where)]).toEqual([where, null])
  expect(twoAtOnce("SELECT visits FILTER (WHERE during('2025')) AS a, visits FILTER (WHERE during('2026')) AS b FROM visit WHERE during('2026')")).toBeNull()
})

test('"more than 30 days ago" is chosen by the age of a row, and no other time is', () => {
  const OLD = 'SELECT late_parcels FROM parcel WHERE days_between(sent_on, today()) > 30'
  for (const meant of ['30 days ago', 'two weeks ago', 'vor zwei Wochen', 'il y a deux semaines', 'hace un mes', 'due settimane fa', 'três meses atrás', '3か月前', '两周前', '3개월 전', 'तीन महीने पहले', 'قبل شهرين']) expect([meant, isByAge(meant, OLD)]).toEqual([meant, true])
  expect(isByAge('30 days ago', 'SELECT parcels FROM parcel WHERE sent_on < today() - 30')).toBe(true)
  for (const [meant, query] of [['last year', OLD], ['2026', OLD], ['先月', OLD], ['30 days ago', 'SELECT parcels FROM parcel'], ['30 days ago', 'SELECT avg(days_between(sent_on, today())) FROM parcel']] as const) expect([meant, query, isByAge(meant, query)]).toEqual([meant, query, false])
})
test('a time of the question that the query never names is found, and no age, no day of today and no name is taken for one (#2556)', () => {
  const left = (question: string, query = 'SELECT claims FROM claim', today = '2026-12-31') => timeLeftOut(question, query, today)
  for (const [question, time] of [['How many claims did we get in 2026?', '2026'], ['Claims last month', 'last month'], ['Wie viele Reklamationen gab es letzten Monat?', 'letzten Monat']] as const) expect([question, left(question)]).toEqual([question, time])
  for (const [question, query] of [
    ['How many claims did we get?', undefined], ['How many claims did we get in 2026?', "SELECT claims FROM claim WHERE during('2026')"], ['How many claims did we get in 2026?', "SELECT count(*) FROM claim WHERE written_at >= '2026-01-01'"],
    ['How many parcels left us more than 30 days ago and have not arrived?', 'SELECT lost_parcels FROM parcel'], ['How much is overdue on 31 December 2026?', 'SELECT overdue FROM invoice'], ['What did the project of 2026 cost?', "SELECT cost FROM project WHERE name = 'Vision 2026'"],
  ] as const) expect([question, left(question, query)]).toEqual([question, null])
})

describe('"the invoices of the third quarter that are paid" has the time of the invoices (#2558)', () => {
  test.each([
    ['How many days did customers take on average to pay the invoices of the third quarter of 2026 that are paid?', 'How many days did customers take on average to pay the invoices of the third quarter of 2026'],
    ['Orders of December that were shipped', 'Orders of December'], ['Orders from last month which were shipped, by region', 'Orders from last month'],
    ['Aufträge vom Dezember 2026, die versendet wurden', 'Aufträge vom Dezember 2026'], ['Die Rechnungen des dritten Quartals 2026, die bezahlt sind', 'Die Rechnungen des dritten Quartals 2026'],
    ['Les factures du troisième trimestre 2026 qui sont payées', 'Les factures du troisième trimestre 2026'], ["Les factures d'octobre 2026 qui sont payées", "Les factures d'octobre 2026"],
    ['Las facturas de 2026 que están pagadas', 'Las facturas de 2026'], ['Le fatture di ottobre 2026 che sono pagate', 'Le fatture di ottobre 2026'],
  ])('%s', (question, without) => { expect(withoutWhichOfThem(question)).toBe(without) })
  test('the whole question where the time can be that of the other day', () => {
    for (const question of [
      'How many jobs were finished in December 2026?', 'How many invoices were paid in the third quarter of 2026?', 'Invoices in May 2026 that were paid', 'How many of our orders were shipped in December 2026?',
      'How many invoices of customers were paid in May 2026 that we had sent?', 'Invoices of 2025 that were paid in 2026', 'Invoices of May that were paid in June', 'Which invoices that are paid are of 2026?', 'How many invoices of 2026 are paid?', 'Who often paid in 2026 that much?',
      'Wie viele Rechnungen wurden im Mai 2026 bezahlt?', 'Umsatz 2026', 'Which customers?', '',
    ]) expect(withoutWhichOfThem(question)).toBe(question)
  })
})
