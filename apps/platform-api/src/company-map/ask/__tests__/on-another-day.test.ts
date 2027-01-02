/** What a model hears of a number that says how things are today, and when the question is about today after all (#2481). */
import { describe, expect, test } from 'bun:test'
import { CAME_THEN, FROM_THERE_ON, NO_DAY_SAYS, OF_TODAY, ON_ANOTHER_DAY } from '@nexgile/agent-spec/asked'
import type { TableNames } from '../../across/told.ts'
import { canBeCounted, countsAllForNow, endsTooEarly, goesByToday, isAboutToday, notCountedThen, wasThereBefore } from '../on-another-day.ts'

const claims = `- open_claims (Open claims): claims without an end. ${OF_TODAY} ${ON_ANOTHER_DAY} SELECT count(DISTINCT claim_no) FROM claim_letter WHERE written_at < '2019-08-15' AND (closed_at IS NULL OR closed_at >= '2019-08-15'). Any other day in the same way, with the day after it.`
const pipeline = `- pipeline (Pipeline): what is open. ${OF_TODAY} ${NO_DAY_SAYS} "Stage" is as it is, so how many there were on a day that is over is not known here. What is of a month is counted as with any other number.`

describe('a time from some day on', () => {
  const note = `"Pipeline" goes by "Stage" as it is today. The time here goes by "Closes on"${FROM_THERE_ON}.`
  test('is how it stood then, unless the question says since, after or from', () => {
    for (const question of [
      'How much were our open opportunities worth at the end of September 2026?', 'How many were open on 1 October 2026?', 'Wie hoch war die Pipeline Ende September 2026?', 'Combien d’opportunités étaient ouvertes fin septembre 2026 ?', '2026年9月末の商談はいくつでしたか？',
    ]) expect([question, isAboutToday(note, question)]).toEqual([question, false])
    for (const question of [
      'How much are the open opportunities worth that close after September 2026?', 'Open opportunities since October 2026', 'Open opportunities from the middle of October 2026', 'Offene Chancen seit Oktober 2026', 'Offene Chancen ab Ende Oktober 2026', 'Opportunités ouvertes depuis octobre 2026',
      'Oportunidades abiertas desde octubre de 2026', 'Opportunità aperte da ottobre 2026', 'Oportunidades abertas desde outubro de 2026', '2026年10月以降の商談', '2026년 10월 이후 영업 기회', '2026年10月以来的商机', 'How much is our pipeline worth?',
    ]) expect([question, isAboutToday(note, question)]).toEqual([question, true])
  })
  test('the model hears that nobody knows how it stood', () => {
    expect(goesByToday(note, "SELECT pipeline FROM deal WHERE closes_on > '2026-09-30'", [pipeline])).toContain('nobody knows it: end with cannot_answer, missing.')
  })
})

describe('the end of each month', () => {
  test('is counted with what the number counts, and not with count(*): the letters about a claim are no claims', () => {
    expect(canBeCounted(claims, 'How did our open claims develop since January 2026, month by month?')).toContain("write one column for each of these days, and no GROUP BY: count(DISTINCT claim_no) FILTER (WHERE began < '2026-02-01' AND (ended IS NULL OR ended >= '2026-02-01')) AS january")
    expect(goesByToday('"Claim" goes by "Closed at" as it is today. The time here goes by "Written at".', "SELECT date_trunc('month', written_at) AS m, count(*) AS n FROM claim WHERE closed_at IS NULL GROUP BY 1", [])).toContain('no GROUP BY: the same count or sum with FILTER (WHERE began')
    // a state has no days, and a question without a time is about today
    expect([canBeCounted(pipeline, 'How high was the pipeline a year ago?'), canBeCounted(claims, 'How many open claims do we have?')]).toEqual([null, null])
  })
  test('what came on one day is told with how all of that day are counted', () => {
    expect(wasThereBefore(`Only what has a "Written at" from 2026-11-30 to 2026-11-30 counts here. ${CAME_THEN}`)).toContain('take all that had begun by then, whenever that was: began < the day after it AND (ended IS NULL OR ended >= the day after it)')
  })
})

describe('a question that calls a number of today for a day that is over, and a query that does not look at that day', () => {
  const THINGS = [{ name: 'customer', words: ['customer', 'Customer'], parts: [] }, { name: 'claim', words: ['claim', 'Claims'], parts: [] }] as unknown as TableNames[]
  const told = (question: string, query: string): boolean => notCountedThen(claims, THINGS, question, query, '2026-12-31') !== null
  const at = (day: string): string => `written_at < '${day}' AND (closed_at IS NULL OR closed_at >= '${day}')`
  test('hears how it is counted, whatever it took in place of it', () => {
    for (const [question, query] of [
      ['How many claims were open on 1 October 2026?', "SELECT claims AS open_claims FROM claim WHERE during('2026-10-01')"],
      ['How has the number of open claims developed since January 2026, month by month?', "SELECT date_trunc('month', written_at) AS month, count(DISTINCT claim_no) AS n FROM claim_letter WHERE closed_at IS NULL OR closed_at >= written_at GROUP BY date_trunc('month', written_at) ORDER BY 1"],
      ['How has the number of open claims developed since January 2026, month by month?', "SELECT month(written_at) AS month, count(DISTINCT claim_no) FILTER (WHERE month(closed_at) > month(written_at) OR closed_at IS NULL) AS n FROM claim_letter GROUP BY 1"],
      ['How many claims were open on 1 October 2026?', "SELECT count(DISTINCT claim_no) AS n FROM claim_letter WHERE closed_at IS NULL OR closed_at >= '2026-10-02'"],
      ['How many claims were open on 1 October 2026?', "SELECT open_claims FROM claim WHERE during(closed_at, '2026-10-01') OR closed_at IS NULL"],
    ] as const) expect([query, told(question, query)]).toEqual([query, true])
  })
  test('nobody is told so who counts it for that day, who asks about now, or about another number', () => {
    for (const [question, query] of [
      ['How many claims were open on 1 October 2026?', `SELECT count(DISTINCT claim_no) AS n FROM claim_letter WHERE ${at('2026-10-02')}`],
      ['Open claims at the end of June and of August 2026', `SELECT count(DISTINCT claim_no) FILTER (WHERE ${at('2026-07-01')}) AS june, count(DISTINCT claim_no) FILTER (WHERE ${at('2026-09-01')}) AS august FROM claim_letter`],
      ['Open claims by region at the end of June 2026', `SELECT region, count(DISTINCT claim_no) AS n FROM claim_letter WHERE ${at('2026-07-01')} GROUP BY region`],
      ['How many open claims do we have?', 'SELECT open_claims FROM claim'], ['How many open claims do we have on 31 December 2026?', 'SELECT open_claims FROM claim'], ['How many claims came in October 2026?', "SELECT claims FROM claim WHERE during('2026-10')"],
    ] as const) expect([question, told(question, query)]).toEqual([question, false])
  })
  test('nor who asks for what is so today and for what others did until today: the days are those of the calls', () => {
    const asked = 'How many customers have an open claim, and nobody of us has called them in the last 90 days?'
    const of = (calls: string, also = ''): string => `SELECT count(DISTINCT c.id) AS n FROM customer c WHERE EXISTS (SELECT 1 FROM claim_letter q WHERE q.customer = c.id AND q.closed_at IS NULL${also}) AND NOT EXISTS (SELECT 1 FROM call t WHERE t.customer = c.id AND ${calls})`
    for (const calls of ["during(t.called_at, '2026-10-03 to 2026-12-31')", "t.called_at >= '2026-10-03'", "t.called_at >= '2026-10-03' AND t.called_at < '2027-01-01'"]) expect([calls, told(asked, of(calls))]).toEqual([calls, false])
    // days that are over can be meant for the claims too, and a day of the claims themselves is
    for (const query of [of("during(t.called_at, '2026-06')"), of("during(t.called_at, '2026-06-01 to 2026-06-30')"), of("t.called_at >= '2026-06-01' AND t.called_at < '2026-07-01'"), `${of("t.called_at >= '2026-10-03'")} AND during('2026-06')`, of("t.called_at >= '2026-10-03'", " AND during(q.written_at, '2026-06')")]) expect([query, told('How many open claims of June 2026 had no call?', query)]).toEqual([query, true])
  })
  test('nor who asks what somebody did in that time, or for another number that has this one in its name', () => {
    const customers = claims.replace('open_claims (Open claims): claims without an end', 'customers: Customers').replaceAll('claim', 'customer')
    const active = '- active_customers: Active customers. Those who ordered in the last 90 days.'
    for (const question of ['How many customers ordered in 2025?', 'How many customers did we win in June 2026?']) expect([question, notCountedThen(customers, THINGS, question, "SELECT count(DISTINCT no) FROM order WHERE during('2025')", '2026-12-31')]).toEqual([question, null])
    const asked = 'How many active customers did we have on 31 December 2025?'
    expect([canBeCounted(`${customers}\n${active}`, asked), canBeCounted(`${active}\n${customers}`, asked)]).toEqual([null, null])
    expect(canBeCounted(`${active}\n${customers}`, 'How many customers did we have on 31 December 2025?')).toContain('The map has customers, and both days that it takes.')
  })
})

describe('two times held against each other, and the ends of months', () => {
  const then = "count(DISTINCT claim_no) FILTER (WHERE written_at < '2026-10-01' AND (closed_at IS NULL OR closed_at >= '2026-10-01')) AS before"
  const all = (query: string, lines: string[] = []): boolean => countsAllForNow(query, lines, '2026-12-31') !== null
  test('"now" without a condition is everything that there ever was', () => {
    expect(all(`SELECT ${then}, count(DISTINCT claim_no) AS open_now FROM claim_letter`)).toBe(true)
    for (const now of [
      'count(DISTINCT claim_no) FILTER (WHERE closed_at IS NULL) AS open_now', 'count(DISTINCT claim_no) FILTER (WHERE is_missing(closed_at)) AS open_now', "count(DISTINCT claim_no) FILTER (WHERE closed_at IS NULL OR closed_at >= '2027-01-01') AS open_now",
      "count(DISTINCT claim_no) FILTER (WHERE written_at < '2026-12-31' AND (closed_at IS NULL OR closed_at >= '2026-12-31')) AS open_now",
    ]) expect([now, all(`SELECT ${then}, ${now} FROM claim_letter`), all(`SELECT ${now}, ${then} FROM claim_letter`)]).toEqual([now, false, false])
    expect([all(`SELECT ${then}, open_claims FROM claim`, [claims]), all('SELECT count(*) AS a, count(DISTINCT client) AS b FROM claim_letter')]).toEqual([false, false])
  })
  test('the last day of a month with < and >= is the evening before it', () => {
    const at = (day: string): string => `SELECT count(*) FILTER (WHERE written_at < '${day}' AND (closed_at IS NULL OR closed_at >= '${day}')) AS n FROM claim_letter`
    for (const day of ['2026-01-31', '2026-02-28', '2028-02-29', '2026-12-31']) expect([day, endsTooEarly(claims, at(day))]).toEqual([day, expect.stringContaining(`began < '${day}' leaves out what began on that day`)])
    expect(endsTooEarly(claims, at('2026-12-31'))).toContain("write '2027-01-01' in both places")
    for (const day of ['2026-02-01', '2028-02-28', '2026-01-30']) expect([day, endsTooEarly(claims, at(day))]).toEqual([day, null])
    // "a year ago" as anybody who was there on that day, one more than in the evening
    expect(endsTooEarly(claims, "SELECT count(*) AS n FROM claim WHERE written_at < '2026-01-01' AND (is_missing(closed_at) OR claim.closed_at >= '2025-12-31')")).toContain("has '2026-01-01' in both places")
    // a contract runs on its last day too, and the map says so. Of a column that stands in no number nobody knows it
    const running = claims.replaceAll('written_at', 'begins_on').replace("closed_at >= '2019-08-15'", "ends_on >= '2019-08-14'")
    for (const first of ['2026-01-01', '2025-12-31']) expect([first, endsTooEarly(running, `SELECT count(*) AS n FROM contract WHERE begins_on < '${first}' AND (ends_on IS NULL OR ends_on >= '2025-12-31')`)]).toEqual([first, null])
    // the whole of a month, the evening of that day, and two days of other questions
    expect(endsTooEarly(claims, "SELECT count(*) AS n FROM claim WHERE written_at < '2027-01-01' AND (closed_at IS NULL OR closed_at >= '2026-12-01')")).toBeNull()
    for (const query of ["SELECT count(*) AS n FROM c WHERE written_at <= '2026-01-31' AND (closed_at IS NULL OR closed_at > '2026-01-31')", "SELECT turnover FROM invoice WHERE sent_on >= '2026-01-01' AND sent_on < '2026-01-31'"]) expect([query, endsTooEarly(claims, query)]).toEqual([query, null])
  })
})
