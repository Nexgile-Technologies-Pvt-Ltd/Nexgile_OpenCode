import { describe, expect, test } from 'bun:test'
import { asksPerWorkingDay, dividesByWhat, leavesDaysOut, perDay, takesEveryDay, takesMondayToFriday, withoutWeekends, workingDaysIn } from '../working-days.ts'

const [DECEMBER, TODAY] = [[{ from: '2026-12-01', to: '2026-12-31' }], '2027-01-02']
const EACH_DAY = "SELECT avg(jobs) FROM (SELECT date_trunc('day', finished_at) AS day, jobs FROM job WHERE during(finished_at, '2026-12') GROUP BY 1)"

describe('a question about working days (#2557)', () => {
  test('is heard in each language, and "every day" and "how many days" are none', () => {
    for (const question of [
      'How many field jobs do we finish per working day in December 2026?', 'Orders per business day', 'Calls on weekdays', 'Revenue per workday', 'Wie viele Aufträge schaffen wir pro Arbeitstag?', 'Umsatz je Werktag', 'Umsatz an Werktagen',
      'Combien de commandes par jour ouvré ?', 'Commandes par jour ouvrable', '¿Cuántos pedidos por día laborable?', 'Pedidos por día hábil', 'Pedidos por dia útil', 'Ordini per giorno lavorativo', 'Orders per werkdag', '営業日あたりの注文数は？', '每个工作日有多少订单？', '영업일당 주문 수는?',
    ]) expect([question, takesEveryDay(question, EACH_DAY, DECEMBER, TODAY)]).toEqual([question, true])
    for (const question of ['How many jobs do we finish per day?', 'How many days were we working on it?', 'Wie viele Tage arbeiten wir?', 'Which day had the most jobs?', 'Which weekday had the most jobs?', 'Jobs by weekday', 'How many jobs work today?']) expect([question, takesEveryDay(question, EACH_DAY, DECEMBER, TODAY)]).toEqual([question, false])
  })
  test('and answered by a query that knows them, or a number that does', () => {
    const question = 'How many jobs do we finish per working day in December 2026?'
    for (const query of [
      "SELECT jobs FILTER (WHERE during(finished_at, '2026-12')) / 23.0 AS a_day FROM job", "SELECT jobs FROM job WHERE during('2026-12') AND weekday(finished_at) BETWEEN 1 AND 5", "SELECT jobs_per_working_day FROM job WHERE during('2026-12')",
      "SELECT count(*) FROM job WHERE is_working_day",
    ]) expect([query, takesEveryDay(question, query, DECEMBER, TODAY)]).toEqual([query, false])
    expect(takesEveryDay(question, 'SELECT daily_jobs FROM job', DECEMBER, TODAY, ['{"title":"Daily jobs","description":"Jobs of each business day."}'])).toBe(false)
    expect(takesEveryDay(question, 'SELECT daily_jobs FROM job', DECEMBER, TODAY, ['{"title":"Daily jobs"}'])).toBe(true)
  })
  test('but not by one that only calls its own column so, or divides by another number (#2557)', () => {
    const question = 'How much do we turn over per working day in December 2026?'
    for (const [query, is] of [
      // a small real model wrote this one, and all of a month lay on one Sunday
      ["SELECT sum(turnover) / count(*) AS turnover_per_workday FROM (SELECT sent_on, sum(turnover) AS turnover FROM invoice WHERE during('2026-12') GROUP BY sent_on)", true],
      ['SELECT turnover / 31.0 AS "per working day" FROM invoice', true], ['SELECT turnover / 30.4 FROM invoice', true], ['SELECT sum(cents) / 100.0 AS per_day FROM invoice', true], ['SELECT turnover / 4.0 FROM invoice', true],
      // less two holidays, and euros out of cents
      ['SELECT turnover / 21.0 FROM invoice', false], ['SELECT sum(cents) / 100.0 / 23.0 FROM invoice', false], ['SELECT sum(cents) / 23 / 100 FROM invoice', false],
      // a column of the map has that name, and the query calls it otherwise
      ['SELECT turnover_per_workday AS turnover FROM invoice', false],
    ] as const) expect([query, takesEveryDay(question, query, DECEMBER, TODAY)]).toEqual([query, is])
    // of two months nobody can say by how many it has to be
    const both = [...DECEMBER, { from: '2026-11-01', to: '2026-11-30' }]
    expect([takesEveryDay(question, 'SELECT turnover / 44.0 FROM invoice', both, TODAY), takesEveryDay(question, 'SELECT turnover / 44.0 FROM invoice', [], TODAY), takesEveryDay(question, 'SELECT turnover / 44.0 FROM invoice', [...DECEMBER, ...DECEMBER], TODAY)]).toEqual([false, false, true])
    // the month that goes on has had five of them
    expect([5, 23].map((by) => takesEveryDay(question, `SELECT turnover / ${by}.0 FROM invoice`, DECEMBER, '2026-12-07'))).toEqual([false, true])
  })
  test('the card says that they are Monday to Friday only when they are', () => {
    const december = DECEMBER
    for (const [query, periods, is] of [
      ['SELECT jobs / 23.0 AS a_day FROM job', december, true], ['SELECT jobs / 23 AS a_day FROM job', december, true], ['SELECT sum(cents) / 100.0 / 23.0 AS a_day FROM job', december, true], ['SELECT jobs FROM job WHERE weekday(finished_at) BETWEEN 1 AND 5', [], true],
      // without two holidays, or of two months
      ['SELECT jobs / 21.0 AS a_day FROM job', december, false], ['SELECT jobs / 23.0 AS a_day FROM job', [...december, { from: '2026-11-01', to: '2026-11-30' }], false], [EACH_DAY, december, false],
    ] as const) expect([query, takesMondayToFriday('Jobs per working day', query, periods, '2027-01-02')]).toEqual([query, is])
    for (const [chosen, is] of [['weekday(finished_at) <= 5', true], ['weekday(finished_at) < 6', true], ['weekday(finished_at) IN (1, 2, 3, 4, 5)', true], ['weekday(finished_at) NOT IN (6, 7)', true], ['weekday(finished_at) = 1', false], ['weekday(finished_at) IN (1, 2)', false]] as const)
      expect([chosen, takesMondayToFriday('Jobs on weekdays', `SELECT jobs FROM job WHERE ${chosen}`, december, '2027-01-02')]).toEqual([chosen, is])
    // a line for each of the seven days
    expect(takesMondayToFriday('Which weekdays had the most jobs?', 'SELECT weekday(finished_at) AS day, jobs FROM job GROUP BY 1', december, '2027-01-02')).toBe(false)
    expect(takesMondayToFriday('Jobs on Mondays', 'SELECT jobs FROM job WHERE weekday(finished_at) = 1', december, '2027-01-02')).toBe(false)
  })
  test('the model hears how many there are, up to today', () => {
    expect([workingDaysIn({ from: '2026-12-01', to: '2026-12-31' }, '2027-01-02'), workingDaysIn({ from: '2026-12-01', to: '2026-12-31' }, '2026-12-07'), workingDaysIn({ from: '2026-12-05', to: '2026-12-06' }, '2027-01-02')]).toEqual([23, 5, 0])
    expect(withoutWeekends('"finished_at" is 2026-12-01 to 2026-12-31.', '2027-01-02')).toContain('divide the number of the whole time by them: from 2026-12-01 to 2026-12-31 there are 23 days from Monday to Friday, so write / 23.0, and leave none of it out for its day of the week.')
    for (const days of ['', undefined, '"a" is 2026-12-01 to 2026-12-31. "b" is 2026-11-01 to 2026-11-30.']) expect(withoutWeekends(days, '2027-01-02')).toContain('divide the number of the whole time by them, and leave none of it out for its day of the week. For a line')
  })
  test('how much there is per day is no mean of each row, and the days without a row belong to it (#2564)', () => {
    const isDay = (column: string) => ['sent_on', 'finished_at'].includes(column)
    const DAYS = 'SELECT count(*) / count(DISTINCT sent_on) AS a_day FROM invoice'
    for (const question of ['Invoices per day in May', 'How many invoices do we send each day?', 'How many a day?', 'What do we turn over daily?', 'Orders per working day', 'Calls every business day', 'Umsatz pro Tag', 'Wie viele Aufträge je Arbeitstag?', 'Was setzen wir täglich um?', 'Combien de commandes par jour ?',
      'Combien chaque jour ouvré ?', '¿Cuántos pedidos al día?', 'Pedidos por día laborable', 'Pedidos por dia útil', 'Quanti ordini al giorno?', 'Ordini per giorno lavorativo', 'Orders per dag', '1日あたりの注文数', '1営業日あたりの注文数', '每天多少订单？', '每个工作日多少订单？', '하루에 주문이 몇 개야?', '일평균 매출', '영업일당 주문 수',
    ]) expect([question, dividesByWhat(question, DAYS, isDay)]).toEqual([question, { by: 'days', day: 'sent_on' }])
    for (const question of ['How many days did we send invoices?', 'Invoices on working days', 'Invoices of today', 'Umsatz heute', 'What is the average invoice?', 'Orders by weekday', 'Umsatz an Werktagen', 'On how many days of May did we send an invoice?', 'Tagesumsatz im Mai', 'How many were late by a few days?']) expect([question, dividesByWhat(question, DAYS, isDay)]).toEqual([question, null])

    expect(['Turnover per working day in May', 'Umsatz pro Arbeitstag', 'How many working days lie between order and delivery?', 'Turnover per day in May'].map(asksPerWorkingDay)).toEqual([true, true, false, false])

    const question = 'How much do we turn over per workday in October 2026?'
    for (const [query, what] of [
      // all of these a small real model wrote
      ["SELECT sum(turnover) FILTER (WHERE weekday(sent_on) BETWEEN 1 AND 5) / count(*) FILTER (WHERE weekday(sent_on) BETWEEN 1 AND 5) AS a FROM invoice WHERE during(sent_on, '2026-10')", { by: 'rows' }],
      ["SELECT count(*) / count(DISTINCT sent_on) AS a FROM invoice WHERE during(sent_on, '2026-05') AND weekday(sent_on) BETWEEN 1 AND 5", { by: 'days', day: 'sent_on' }],
      ['SELECT turnover / 22.0 AS a FROM invoice', null], ["SELECT sum(turnover) / count(*) AS a FROM (SELECT sent_on, turnover FROM invoice GROUP BY sent_on)", { by: 'lines', day: 'sent_on' }], ["SELECT date_trunc('day', sent_on) AS day, turnover FROM invoice GROUP BY 1", null],
      // other ways to write them
      ['SELECT sum(amount) / nullif(count(no), 0) FROM invoice', { by: 'rows' }], ['SELECT avg(amount) FROM invoice', { by: 'rows' }], ["SELECT avg(a) FROM (SELECT date_trunc('day', i.sent_on) AS d, sum(amount) AS a FROM invoice i GROUP BY 1)", { by: 'lines', day: 'sent_on' }],
      ["SELECT sum(amount) / count(DISTINCT date_trunc('day', i.finished_at)) FROM invoice i", { by: 'days', day: 'finished_at' }], ['SELECT sum(amount) / (COUNT(DISTINCT CAST("sent_on" AS date))) FROM invoice', { by: 'days', day: 'sent_on' }],
      // of each customer, and not of each day
      ["SELECT sum(turnover) / count(DISTINCT CASE WHEN weekday(sent_on) BETWEEN 1 AND 5 THEN sent_on END) AS a FROM invoice WHERE during('2026-10')", { by: 'days', day: 'sent_on' }], ['SELECT sum(amount) / count(DISTINCT sent_on', { by: 'days', day: 'sent_on' }],
      ['SELECT sum(amount) / count(DISTINCT customer_no) FROM invoice', null], ['SELECT avg(a) FROM (SELECT customer_no, sum(amount) AS a FROM invoice GROUP BY customer_no)', null], ["SELECT date_trunc('day', sent_on) AS day, avg(amount) FROM invoice GROUP BY 1", null], ['SELECT count(DISTINCT sent_on) FROM invoice', null],
    ] as const) expect([query, dividesByWhat(question, query, isDay)]).toEqual([query, what])

    // of lines for each day the answer knows for which there is none, unless only some days of the week are in them
    const LINES = "SELECT avg(a) FROM (SELECT sent_on, sum(amount) AS a FROM invoice GROUP BY sent_on)"
    const [lines, MISSING] = [dividesByWhat(question, LINES, isDay), 'Nothing was found for 30 of 31 from "2026-05-01" to "2026-05-31", so they have no line.']
    expect([leavesDaysOut(lines, LINES, []), leavesDaysOut(lines, LINES, [MISSING]), leavesDaysOut(lines, LINES, ['Nothing was found for "2026-05-03".']), leavesDaysOut(lines, `${LINES} WHERE weekday(sent_on) BETWEEN 1 AND 5`, [])]).toEqual([false, true, true, true])
    expect([leavesDaysOut({ by: 'days', day: 'sent_on' }, DAYS, []), leavesDaysOut({ by: 'rows' }, DAYS, [MISSING]), leavesDaysOut(null, DAYS, [MISSING])]).toEqual([true, false, false])

    const [may, mays] = ['"sent_on" is 2026-05-01 to 2026-05-31.', '"sent_on" is 2026-05-01 to 2026-05-31. "b" is 2026-11-01 to 2026-11-30.']
    expect(perDay({ by: 'days', day: 'sent_on' }, 'Invoices per working day', may, TODAY)).toContain('From 2026-05-01 to 2026-05-31 there are 21 days from Monday to Friday: divide the number of the whole time by them, so write / 21.0.')
    expect(perDay({ by: 'lines', day: 'sent_on' }, 'Invoices per day', may, TODAY)).toContain('a line for each sent_on leaves out every day on which nothing happened')
    expect(perDay({ by: 'rows' }, 'Invoices per day', may, '2026-05-10')).toContain('From 2026-05-01 to 2026-05-10 there are 10 days: divide the number of the whole time by them, so write / 10.0.')
    for (const days of ['', undefined, mays]) expect(perDay({ by: 'rows' }, 'Invoices per day', days, TODAY)).toContain('Divide the number of the whole time by how many days it has.')
  })
})
