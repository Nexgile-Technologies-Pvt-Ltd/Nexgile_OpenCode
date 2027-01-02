/** How much there is of something per working day (#2215): `working_days()` is the number of working days in the time of each line. */
import { describe, expect, test } from 'bun:test'
import { holidaysOf } from '../../holidays/index.ts'
import { company } from '../../meanings/across/__tests__/company.ts'
import { type Askable, askableOf, checkQuestion, tellTables, type WorkedOn, workOnLines } from '../index.ts'
import { nameOfUnit } from '../periods.ts'
import { SAME_WEIGHT } from '../same-weight.ts'
import { SHARED_PLACE } from '../shared-place.ts'
import { ASKABLE, FIGURES, TABLES, TODAY } from './world.ts'

const word = (title: string, working_days: object) => ({ title, working_days, state: 'approved' as const, valid: { from: '2020-01-01', until: null } })
const withWords = (words: object): Askable => askableOf({ ...FIGURES, words } as Parameters<typeof askableOf>[0], TABLES, TODAY)
const ONE = withWords({ 'working-day': word('Arbeitstag', { holidays: 'de-be', days_off: ['2026-12-24'] }) })
const TWO = withWords({ 'working-day': word('Arbeitstag', { holidays: 'de-be' }), 'shop-day': word('Day in the shop', { week: ['tue', 'wed', 'thu', 'fri', 'sat'] }) })
const COMPANY = company()
/** Numbers of the company over several sources. */
const ALL = askableOf({ ...COMPANY, examples: {} }, Object.keys(COMPANY.objects), () => true, ['sales'], { things: Object.keys(COMPANY.things), connections: ['crm', 'erp', 'support', 'warehouse'] })

const check = (query: string, askable: Askable = ASKABLE, today = TODAY, limit = 1000) => checkQuestion(query, askable, { today, limit, overLines: 50_000 })
const of = (query: string, askable?: Askable, today?: string) => {
  const found = check(query, askable, today)
  if (!found.ok) throw new Error(`${query}: ${found.problems.map(({ message }) => message).join(' ')}`)
  return found.question
}
const no = (query: string, askable?: Askable): string => { const found = check(query, askable); return found.ok ? 'asked' : found.problems.map(({ message }) => message).join(' ') }
type Lines = Array<Array<string | null>>
const worked = (query: string, lines: Lines, askable?: Askable, today?: string): WorkedOn => workOnLines(of(query, askable, today), lines, false)
const rows = (...given: Parameters<typeof worked>): Lines => worked(...given).rows
const titles = (query: string, askable?: Askable): string[] => of(query, askable).columns.map(({ title }) => title)
const BY_MONTH = "SELECT date_trunc('month', order_day) AS month, turnover / working_days() AS per_day FROM order WHERE during(order_day, '2026') GROUP BY 1"

describe('how much there is per working day', () => {
  test('in each month, by the days of the map, and no source is asked for them', () => {
    expect(titles(BY_MONTH, ONE)).toEqual(['month', 'Turnover'])
    // May has 18 of them in Berlin and July 23: the same turnover each day, and a fifth less in the month
    const lines: Lines = [['2026-05', '18000.00'], ['2026-07', '23000.00'], ['2026-12', '21000.00']]
    expect(rows(BY_MONTH, lines, ONE)).toEqual([['2026-05', '1000'], ['2026-07', '1000'], ['2026-12', '1000']])
    expect(rows(BY_MONTH, lines)).toEqual([['2026-05', '857.14'], ['2026-07', '1000'], ['2026-12', '913.04']])
    expect(worked(BY_MONTH, lines, ONE).question.columns.map(({ title, kind, unit }) => [title, kind, unit])).toEqual([['month', 'month', null], ['per_day', 'number', 'EUR']])
  })

  test('the number alone, rounded, sorted by, chosen by and by its name', () => {
    const lines: Lines = [['2026-05', '19000'], ['2026-07', '23000']]
    const same: Array<[string, Lines]> = [
      ["SELECT date_trunc('month', order_day) AS month, working_days() AS days, turnover AS t, t / days AS per_day FROM order WHERE during(order_day, '2026') GROUP BY 1", [['2026-05', '18', '19000', '1055.56'], ['2026-07', '23', '23000', '1000']]],
      ["SELECT date_trunc('month', order_day) AS month, turnover AS t, round(t / working_days(), 0) AS per_day, per_day * 2 AS twice FROM order WHERE during(order_day, '2026') GROUP BY 1", [['2026-05', '19000', '1056', '2111.11'], ['2026-07', '23000', '1000', '2000']]],
      [`${BY_MONTH} ORDER BY per_day`, [['2026-07', '1000'], ['2026-05', '1055.56']]], [`${BY_MONTH} ORDER BY turnover / working_days() DESC LIMIT 1`, [['2026-05', '1055.56']]],
      [`SELECT month, per_day FROM (${BY_MONTH}) WHERE per_day > 1000`, [['2026-05', '1055.56']]], [`SELECT max(per_day) - min(per_day) AS gap FROM (${BY_MONTH})`, [['55.56']]],
      ["SELECT month, t / working_days() AS per_day FROM (SELECT date_trunc('month', order_day) AS month, turnover AS t FROM order WHERE during(order_day, '2026') GROUP BY 1)", [['2026-05', '1055.56'], ['2026-07', '1000']]],
      ["SELECT date_trunc('month', order_day) AS month, turnover / working_days() AS per_day, rank() OVER (ORDER BY per_day DESC) AS place FROM order WHERE during(order_day, '2026') GROUP BY 1", [['2026-05', '1055.56', '1'], ['2026-07', '1000', '2']]],
      // nobody wants to see the month, and its days count all the same
      ["SELECT turnover / working_days() AS per_day FROM order WHERE during(order_day, '2026') GROUP BY date_trunc('month', order_day)", [['1055.56'], ['1000']]],
    ]
    for (const [query, wanted] of same) {
      const asks = of(query, ONE).columns.map(({ kind }) => kind)
      expect([query, rows(query, lines.map(([month, turnover]) => asks.map((kind) => (kind === 'month' ? month! : turnover!))), ONE)]).toEqual([query, wanted])
    }
  })

  test('of one time alone, and the answer says how many there are and which ones', () => {
    const query = "SELECT region, count(*) / working_days() AS per_day FROM order WHERE during(order_day, '2026-05') GROUP BY region"
    const { rows: lines, notes } = worked(query, [['DE', '36'], [null, '9']], ONE)
    expect([lines, notes]).toEqual([[['DE', '2'], [null, '0.5']], ['There are 18 working days from 2026-05-01 to 2026-05-31.']])
    expect(of(query, ONE).notes).toContain('Working days are counted as "Arbeitstag" says: Monday to Friday, without the public holidays of Germany, Berlin (de-be) and without one day on which the company is closed.')
    expect(of(query, ONE).used.days?.map((one) => one?.id)).toEqual(['working-day'])
    expect([of(query).used.days, of(query).notes.filter((note) => note.startsWith('Working days are Monday to Friday here')).length]).toEqual([[null], 1])
    // written in other ways
    for (const where of ["order_day BETWEEN '2026-05-01' AND '2026-05-31'", "order_day >= '2026-05-01' AND order_day < '2026-06-01'", "during(order_day, '2026-05') AND state <> 'open'", "during(order_day, '2026') AND order_day > '2026-04-30' AND order_day <= '2026-05-31'"])
      expect([where, rows(`SELECT count(*) / working_days() AS per_day FROM order WHERE ${where}`, [['36']], ONE)]).toEqual([where, [['2']]])
  })

  test('each word of the map has its own days, and where they differ a query names one', () => {
    const query = (kind: string) => `SELECT working_days(${kind}) AS days FROM order WHERE during(order_day, '2026-05')`
    expect([rows(query("'Arbeitstag'"), [['5']], TWO), rows(query("'day in the SHOP'"), [['5']], TWO)]).toEqual([[['18']], [['22']]])
    const both = "SELECT working_days('Arbeitstag') AS a, working_days('Day in the shop') AS b FROM order WHERE during(order_day, '2026-05')"
    expect([rows(both, [['5']], TWO), of(both, TWO).notes.filter((note) => note.startsWith('Working days are counted as')).length]).toEqual([[['18', '22']], 2])
    expect(no(query(''), TWO)).toMatch(/^The map has more than one kind of working days: .+ Name the one that is meant: working_days\('Arbeitstag'\)\.$/)
    expect(no(query("'Werktag'"), TWO)).toContain('"Werktag" is none of the working days of the map.')
    expect(no(query("'Werktag'"))).toContain('so there is none to name. Write working_days(): Monday to Friday count then.')
  })
})

describe('the time of a line', () => {
  /** The same by a program that looks at each day. */
  const counted = (from: string, to: string, isIt: (day: Date) => boolean = () => true): number => {
    let count = 0
    for (let day = new Date(`${from}T00:00:00Z`); day.toISOString().slice(0, 10) <= to; day.setUTCDate(day.getUTCDate() + 1))
      if (day.getUTCDay() % 6 !== 0 && !holidaysOf('de-be', day.getUTCFullYear()).includes(day.toISOString().slice(0, 10)) && day.toISOString().slice(0, 10) !== '2026-12-24' && isIt(day)) count += 1
    return count
  }
  test('is the part of it that is asked for: the first and the last month of a time are not whole ones', () => {
    const query = (unit: string, where: string) => `SELECT date_trunc('${unit}', order_day) AS a, working_days() AS days FROM order WHERE ${where} GROUP BY 1`
    const some = "order_day BETWEEN '2026-03-11' AND '2026-06-17'"
    expect(rows(query('month', some), [['2026-03'], ['2026-04'], ['2026-05'], ['2026-06']], ONE)).toEqual([['2026-03', String(counted('2026-03-11', '2026-03-31'))], ['2026-04', String(counted('2026-04-01', '2026-04-30'))], ['2026-05', '18'], ['2026-06', String(counted('2026-06-01', '2026-06-17'))]])
    expect(rows(query('quarter', some), [['2026-Q1'], ['2026-Q2']], ONE)).toEqual([['2026-Q1', String(counted('2026-03-11', '2026-03-31'))], ['2026-Q2', String(counted('2026-04-01', '2026-06-17'))]])
    expect(rows(query('year', some), [['2026']], ONE)).toEqual([['2026', String(counted('2026-03-11', '2026-06-17'))]])
    // the eleventh of March is a Wednesday
    expect(rows(query('week', some), [['2026-W11'], ['2026-W12'], ['2026-W14']], ONE)).toEqual([['2026-W11', '3'], ['2026-W12', '5'], ['2026-W14', '4']])
    expect(rows(query('day', some), [['2026-04-02'], ['2026-04-03'], ['2026-04-04']], ONE)).toEqual([['2026-04-02', '1'], ['2026-04-03', '0'], ['2026-04-04', '0']])
    // without a condition it is the whole unit
    expect(rows(query('month', 'region IS NOT NULL'), [['2026-03']], ONE)).toEqual([['2026-03', String(counted('2026-03-01', '2026-03-31'))]])
  })

  test('that is not over yet counts up to today, and says so', () => {
    const query = "SELECT date_trunc('month', order_day) AS month, count(*) / working_days() AS per_day FROM order WHERE during(order_day, 'this year') GROUP BY 1"
    const { rows: lines, notes } = worked(query, [['2026-11', '21'], ['2026-12', '22']], ONE, '2026-12-15')
    expect([lines, notes]).toEqual([[['2026-11', '1'], ['2026-12', '2']], ['"2026-12" is not over yet: it has 11 working days up to today, 2026-12-15, and 21 in all.']])
    const one = "SELECT count(*) / working_days() AS per_day FROM order WHERE during(order_day, 'this month')"
    expect(worked(one, [['22']], ONE, '2026-12-15')).toMatchObject({ rows: [['2']], notes: ['There are 11 working days from 2026-12-01 to today, 2026-12-15, and 21 up to the end of this time, 2026-12-31.'] })
    expect(worked(one, [['22']], ONE, '2026-12-01').notes).toEqual(['There is 1 working day from 2026-12-01 to today, 2026-12-01, and 21 up to the end of this time, 2026-12-31.'])
    expect(worked(one, [['22']], ONE, '2026-12-31').notes).toEqual(['There are 21 working days from 2026-12-01 to today, 2026-12-31.'])
    // since a day, without an end
    expect(worked("SELECT count(*) / working_days() AS per_day FROM order WHERE order_day >= '2026-12-01'", [['22']], ONE, '2026-12-15')).toMatchObject({ rows: [['2']], notes: ['There are 11 working days from 2026-12-01 to today, 2026-12-15.'] })
  })

  test('that lies ahead is there as a whole: what is promised for next month', () => {
    const next = "SELECT count(*) / working_days() AS per_day FROM order WHERE during(promised_day, 'next month')"
    expect(worked(next, [['42']], ONE, '2026-11-15')).toMatchObject({ rows: [['2']], notes: ['There are 21 working days from 2026-12-01 to 2026-12-31.'] })
    expect(rows("SELECT date_trunc('month', promised_day) AS month, working_days() AS days FROM order GROUP BY 1", [['2026-10'], ['2026-12']], ONE, '2026-11-15')).toEqual([['2026-10', '22'], ['2026-12', '21']])
  })

  test('can come back: each Monday, and the fifth month of each year', () => {
    const query = (key: string, when: string) => `SELECT ${key} AS a, working_days() AS days FROM order WHERE during(order_day, '${when}') GROUP BY 1`
    for (const [key, values, isIt] of [
      ['weekday(order_day)', ['1', '5', '6', '7'], (day: Date, value: number) => (day.getUTCDay() + 6) % 7 === value - 1], ['month(order_day)', ['2', '5', '12'], (day: Date, value: number) => day.getUTCMonth() === value - 1],
      ['quarter(order_day)', ['1', '4'], (day: Date, value: number) => Math.floor(day.getUTCMonth() / 3) === value - 1], ['day(order_day)', ['1', '24', '31'], (day: Date, value: number) => day.getUTCDate() === value],
    ] as const) expect([key, rows(query(key, '2026'), values.map((value) => [value]), ONE)]).toEqual([key, values.map((value) => [value, String(counted('2026-01-01', '2026-12-31', (day) => isIt(day, Number(value))))])])
    // of two parts of one day both hold
    const two = "SELECT year(order_day) AS y, month(order_day) AS m, working_days() AS days FROM order WHERE order_day >= '2025-01-01' GROUP BY 1, 2"
    expect(rows(two, [['2025', '5'], ['2026', '5']], ONE)).toEqual([['2025', '5', String(counted('2025-05-01', '2025-05-31'))], ['2026', '5', '18']])
    expect(worked(query('weekday(order_day)', 'this year'), [['1']], ONE, '2026-12-15').notes).toEqual(['This time is not over yet, and its working days are counted up to today, 2026-12-15.'])
  })

  test('has no number per working day where there is none, and where the rows have no day', () => {
    const query = "SELECT date_trunc('day', order_day) AS day, count(*) / working_days() AS per_day, working_days() AS days FROM order WHERE during(order_day, '2026-12') GROUP BY 1"
    expect(worked(query, [['2026-12-23', '4'], ['2026-12-25', '3'], ['2026-12-26', '2'], [null, '7']], ONE)).toMatchObject({
      rows: [['2026-12-23', '4', '1'], ['2026-12-25', null, '0'], ['2026-12-26', null, '0'], [null, null, null]], notes: ['In 2 of these 4 lines no working day lies in the time, and nothing is divided by 0 there.'],
    })
    expect(worked("SELECT count(*) / working_days() AS per_day FROM order WHERE during(order_day, '2026-12-25')", [['3']], ONE)).toMatchObject({ rows: [[null]], notes: ['There is no working day from 2026-12-25 to 2026-12-25.'] })
  })

  test('whatever is asked for, a program that looks at each day finds the same', () => {
    let seed = 20_270_102
    const next = (below: number): number => { seed = (seed * 48_271) % 2_147_483_647; return seed % below }
    const dayAt = (at: number): string => new Date(Date.UTC(2024, 0, 1 + at)).toISOString().slice(0, 10)
    const UNITS = ['day', 'week', 'month', 'quarter', 'year'] as const
    for (let round = 0; round < 400; round += 1) {
      const [first, long, now] = [next(900), next(500), next(1_500)], [from, to, today] = [dayAt(first), dayAt(first + long), dayAt(now)], unit = UNITS[next(5)]!
      const day = new Date(`${dayAt(first + next(long + 1))}T00:00:00Z`), text = day.toISOString().slice(0, 10)
      const begin = unit === 'day' ? text : unit === 'week' ? new Date(day.getTime() - ((day.getUTCDay() + 6) % 7) * 86_400_000).toISOString().slice(0, 10)
        : unit === 'month' ? `${text.slice(0, 8)}01` : unit === 'quarter' ? `${text.slice(0, 5)}${String(Math.floor(day.getUTCMonth() / 3) * 3 + 1).padStart(2, '0')}-01` : `${text.slice(0, 5)}01-01`
      const isIn = (one: Date): boolean => {
        const name = one.toISOString().slice(0, 10)
        return unit === 'day' ? name === text : unit === 'week' ? name >= begin && one.getTime() < new Date(`${begin}T00:00:00Z`).getTime() + 7 * 86_400_000 : unit === 'month' ? name.slice(0, 7) === text.slice(0, 7)
          : unit === 'quarter' ? name.slice(0, 4) === text.slice(0, 4) && Math.floor(one.getUTCMonth() / 3) === Math.floor(day.getUTCMonth() / 3) : name.slice(0, 4) === text.slice(0, 4)
      }
      const query = `SELECT date_trunc('${unit}', order_day) AS a, working_days() AS days FROM order WHERE order_day BETWEEN '${from}' AND '${to}' GROUP BY 1`
      // a time that has begun ends today, and one that lies ahead does not
      const own = begin > from ? begin : from
      const wanted = counted(from, own <= today && today < to ? today : to, isIn)
      expect([query, text, today, rows(query, [[nameOfUnit(begin, unit)]], ONE, today)[0]![1]]).toEqual([query, text, today, String(wanted)])
    }
  })

  test('of 50,000 lines is known in no time', () => {
    const query = "SELECT region, date_trunc('month', order_day) AS month, turnover / working_days() AS per_day FROM order WHERE during(order_day, '2026') GROUP BY 1, 2"
    const lines: Lines = Array.from({ length: 50_000 }, (_, at) => [`C${at % 5_000}`, `2026-${String((at % 12) + 1).padStart(2, '0')}`, String(at)])
    const begin = performance.now()
    expect(rows(query, lines, ONE).length).toBe(1000)
    expect(performance.now() - begin).toBeLessThan(5_000)
  })
})

describe('where nobody knows which time it is', () => {
  test('the query is sent back, with what helps', () => {
    for (const [query, says] of [
      ['SELECT count(*) / working_days() AS a FROM order', 'working_days() has to know which time is meant. Say it in WHERE'], ["SELECT region, count(*) / working_days() AS a FROM order WHERE order_day < '2026-05-01' GROUP BY 1", 'has to know since when it counts'],
      ["SELECT weekday(order_day) AS d, count(*) / working_days() AS a FROM order GROUP BY 1", 'has to know since when it counts'],
      ["SELECT count(*) / working_days() AS a FROM order WHERE during(order_day, '2026') AND weekday(order_day) < 6", 'WHERE takes single days out of the time here'], ["SELECT count(*) / working_days() AS a FROM order WHERE during(order_day, '2026-05') OR during(order_day, '2026-07')", 'WHERE takes single days out of the time here'],
      ["SELECT count(*) / working_days() AS a FROM order WHERE during(order_day, '2026') AND during(shipped_day, '2026')", 'WHERE speaks of two different days'],
      ["SELECT date_trunc('month', order_day) AS a, date_trunc('month', shipped_day) AS b, count(*) / working_days() AS c FROM order GROUP BY 1, 2", 'The lines are grouped by two different days'],
      ["SELECT count(*) FILTER (WHERE during(order_day, '2026-05')) / working_days() AS a FROM order WHERE during(order_day, '2026')", 'takes only some days of this time'],
      ["SELECT CASE WHEN during(order_day, '2026-05') THEN 'May' ELSE 'others' END AS a, count(*) / working_days() AS b FROM order WHERE during(order_day, '2026') GROUP BY 1", 'A CASE about the day gives no time'],
      ["SELECT order_no, net_amount / working_days() AS a FROM order WHERE during(order_day, '2026')", 'Each line is one row here'],
      ["SELECT sum(net_amount / working_days()) AS a FROM order WHERE during(order_day, '2026')", 'it stands in no function but round'], ["SELECT region FROM order WHERE during(order_day, '2026') GROUP BY region HAVING count(*) / working_days() > 3", 'stands behind SELECT and ORDER BY alone'],
      ["SELECT region, count(*) AS n FROM order WHERE working_days() > 3 GROUP BY region", 'stands behind SELECT and ORDER BY alone'], ["SELECT count(*) / working_days(order_day) AS a FROM order WHERE during(order_day, '2026')", 'write it with nothing between its brackets'],
      ["SELECT working_days('2026-05-01', '2026-05-31') AS a FROM order WHERE during(order_day, '2026')", 'write it with nothing between its brackets'], ["SELECT DISTINCT region, working_days() AS a FROM order WHERE during(order_day, '2026')", 'SELECT DISTINCT and working_days() do not go together'],
      [`SELECT avg(t / working_days()) AS a FROM (SELECT date_trunc('month', order_day) AS m, turnover AS t FROM order WHERE during(order_day, '2026') GROUP BY 1)`, 'working_days() stands in the SELECT inside'],
      ["SELECT date_trunc('month', order_day) AS m, CASE WHEN working_days() > 20 THEN 'long' ELSE 'short' END AS a FROM order GROUP BY 1", 'and in no CASE'],
      [`SELECT sum(per_day) AS a FROM (${BY_MONTH})`, 'cannot be added up'], ['SELECT count(*) / networkdays(order_day) AS a FROM order', 'How many working days there are in the time of each line says working_days()'],
    ] as const) expect([query, no(query).includes(says) || no(query)]).toEqual([query, true])
  })

  test('the average of months says that each of them counts the same', () => {
    expect(worked(`SELECT avg(per_day) AS a FROM (${BY_MONTH})`, [['2026-05', '18'], ['2026-07', '69']], ONE)).toMatchObject({ rows: [['2']], notes: ['Worked out of 2 lines, one for each "month".', SAME_WEIGHT] })
  })
})

describe('numbers of the company over several sources', () => {
  test('have the working days of their time too, and not of two times', () => {
    const query = "SELECT date_trunc('month') AS month, turnover / working_days() AS per_day WHERE during('2026') GROUP BY 1"
    expect(rows(query, [['2026-05', '21000'], ['2026-07', '23000']], ALL)).toEqual([['2026-05', '1000'], ['2026-07', '1000']])
    expect(worked("SELECT orders / working_days() AS per_day WHERE during('2026-07')", [['46']], ALL)).toMatchObject({ rows: [['2']], notes: ['There are 23 working days from 2026-07-01 to 2026-07-31.'] })
    expect(no("SELECT orders FILTER (WHERE during('2026-05')) / working_days() AS a, orders FILTER (WHERE during('2026-07')) AS b", ALL)).toContain('The numbers here are of different times')
    expect(no('SELECT orders / working_days() AS a', ALL)).toContain('has to know since when it counts')
  })
  test('go by another day of the same rows too, which the query names', () => {
    const sent = (where: string) => `SELECT orders / working_days() AS per_day FROM order WHERE ${where}`
    for (const where of ["during(sent_on, '2026-07')", "sent_on >= '2026-07-01' AND sent_on < '2026-08-01'", "during(ordered_on, '2026-07')"]) {
      expect([where, worked(sent(where), [['46']], ALL)]).toMatchObject([where, { rows: [['2']], notes: ['There are 23 working days from 2026-07-01 to 2026-07-31.'] }])
    }
    expect(rows("SELECT date_trunc('month', sent_on) AS month, orders / working_days() AS per_day FROM order WHERE during(sent_on, '2026') GROUP BY 1", [['2026-07', '46'], ['2026-08', '42']], ALL)).toEqual([['2026-07', '2'], ['2026-08', '2']])
    // ordered and sent in July are other orders than those that were sent in July
    for (const where of ["during(sent_on, '2026-07') AND during('2026-07')", "during('2026-07') AND sent_on >= '2026-06-01'"]) expect([where, no(sent(where), ALL)]).toEqual([where, expect.stringContaining('WHERE speaks of two different days of the same rows')])
    expect(no("SELECT orders FILTER (WHERE during(sent_on, '2026-05')) / working_days() AS a, orders FILTER (WHERE during(sent_on, '2026-07')) AS b FROM order", ALL)).toContain('The numbers here are of different times')
    expect(no(sent("during(sent_on, '2026-07') AND weekday(sent_on) < 6"), ALL)).toContain('The numbers here are of different times, or of single days in them')
  })
  test('the day of other rows says which ones count, and not when', () => {
    const since = (where: string) => `SELECT orders / working_days() AS per_day FROM order WHERE ${where}`
    expect(worked(since("during('2026-07') AND during(customer.since, '2025')"), [['46']], ALL)).toMatchObject({ rows: [['2']], notes: ['There are 23 working days from 2026-07-01 to 2026-07-31.'] })
  })
})

describe('only the first lines', () => {
  test('are asked for where each of them is worked out alone, and all of them where it is sorted by what comes out', () => {
    const first = "SELECT region, turnover / working_days() AS per_day FROM order WHERE during(order_day, '2026') GROUP BY region ORDER BY turnover DESC LIMIT 3"
    expect([of(first).limit, of(first).over!.isOfAll]).toEqual([3, false])
    expect(workOnLines(of(first), [['CH', '783'], ['DE', '522'], ['AT', '261']], true)).toMatchObject({ rows: [['CH', '3'], ['DE', '2'], ['AT', '1']], more: true })
    // the one behind the last has as much as it
    const beside = first.replace('SELECT region,', 'SELECT region, turnover,'), three: Lines = [['CH', '783'], ['DE', '522'], ['AT', '261']]
    expect([['FR', '261'], ['FR', '260']].map((next) => workOnLines(of(beside), three, true, next).notes.includes(SHARED_PLACE))).toEqual([true, false])
    const sorted = first.replace('ORDER BY turnover', 'ORDER BY per_day')
    expect([of(sorted).limit, of(sorted).over!.isOfAll]).toEqual([50_000, true])
  })
})

test('a model hears of it where somebody speaks of working days, or the map has a word for them', () => {
  const told = (question: string, askable: Askable) => tellTables(askable, [question]).text
  const how = 'For how much there is of something per working day divide by working_days().'
  expect([told('orders per working day', ASKABLE).includes(how), told('Umsatz je Arbeitstag', ASKABLE).includes(how), told('orders', ONE).includes(how), told('orders', ASKABLE).includes(how)]).toEqual([true, true, true, false])
})
