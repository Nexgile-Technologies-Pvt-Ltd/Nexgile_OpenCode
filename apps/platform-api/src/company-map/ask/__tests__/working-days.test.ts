import { describe, expect, test } from 'bun:test'
import { takesEveryDay, takesMondayToFriday, withoutWeekends, workingDaysIn } from '../working-days.ts'

const EACH_DAY = "SELECT avg(jobs) FROM (SELECT date_trunc('day', finished_at) AS day, jobs FROM job WHERE during(finished_at, '2026-12') GROUP BY 1)"

describe('a question about working days (#2557)', () => {
  test('is heard in each language, and "every day" and "how many days" are none', () => {
    for (const question of [
      'How many field jobs do we finish per working day in December 2026?', 'Orders per business day', 'Calls on weekdays', 'Revenue per workday', 'Wie viele Aufträge schaffen wir pro Arbeitstag?', 'Umsatz je Werktag', 'Umsatz an Werktagen',
      'Combien de commandes par jour ouvré ?', 'Commandes par jour ouvrable', '¿Cuántos pedidos por día laborable?', 'Pedidos por día hábil', 'Pedidos por dia útil', 'Ordini per giorno lavorativo', 'Orders per werkdag', '営業日あたりの注文数は？', '每个工作日有多少订单？', '영업일당 주문 수는?',
    ]) expect([question, takesEveryDay(question, EACH_DAY)]).toEqual([question, true])
    for (const question of ['How many jobs do we finish per day?', 'How many days were we working on it?', 'Wie viele Tage arbeiten wir?', 'Which day had the most jobs?', 'Which weekday had the most jobs?', 'Jobs by weekday', 'How many jobs work today?']) expect([question, takesEveryDay(question, EACH_DAY)]).toEqual([question, false])
  })
  test('and answered by a query that knows them, or a number that does', () => {
    const question = 'How many jobs do we finish per working day in December 2026?'
    for (const query of [
      "SELECT jobs FILTER (WHERE during(finished_at, '2026-12')) / 23.0 AS a_day FROM job", "SELECT jobs FROM job WHERE during('2026-12') AND weekday(finished_at) BETWEEN 1 AND 5", "SELECT jobs_per_working_day FROM job WHERE during('2026-12')",
      "SELECT count(*) FROM job WHERE is_working_day",
    ]) expect([query, takesEveryDay(question, query)]).toEqual([query, false])
    expect(takesEveryDay(question, 'SELECT daily_jobs FROM job', ['{"title":"Daily jobs","description":"Jobs of each business day."}'])).toBe(false)
    expect(takesEveryDay(question, 'SELECT daily_jobs FROM job', ['{"title":"Daily jobs"}'])).toBe(true)
  })
  test('the card says that they are Monday to Friday only when they are', () => {
    const december = [{ from: '2026-12-01', to: '2026-12-31' }]
    for (const [query, periods, is] of [
      ['SELECT jobs / 23.0 AS a_day FROM job', december, true], ['SELECT jobs / 23 AS a_day FROM job', december, true], ['SELECT jobs FROM job WHERE weekday(finished_at) BETWEEN 1 AND 5', [], true],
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
})
