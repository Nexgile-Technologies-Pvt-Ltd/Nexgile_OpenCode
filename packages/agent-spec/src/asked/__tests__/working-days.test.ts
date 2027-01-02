/** Questions of an agent that count working days: which days those are, what stands beside the answer, and what somebody hears who writes it in another way. */
import { describe, expect, test } from 'bun:test'
import { askableOf, type Askable, checkQuestion, inDays, tellTables } from '../index.ts'
import { ASKABLE, asked, FIGURES, read, refused, said, TABLES, TODAY } from './world.ts'

type Entries = Parameters<typeof askableOf>[0]
const word = (title: string, working_days: object, more: object = {}) => ({ title, working_days, state: 'approved' as const, valid: { from: '2020-01-01', until: null }, ...more })
const withWords = (words: object, more: Partial<Entries> = {}): Askable => askableOf({ ...FIGURES, ...more, words } as Entries, TABLES, TODAY)
const BERLIN = word('Arbeitstag', { holidays: 'de-be', days_off: ['2026-12-24'] })
const SHOP = word('Day in the shop', { week: ['tue', 'wed', 'thu', 'fri', 'sat'] })
const ONE = withWords({ 'working-day': BERLIN })
const TWO = withWords({ 'working-day': BERLIN, 'shop-day': SHOP })
const USUAL = '"mon tue wed thu fri; -; -"'
const OF_BERLIN = '"mon tue wed thu fri; de-be; 2026-12-24"'
const OF_SHOP = '"tue wed thu fri sat; -; -"'
const days = (calendar: string, first = 't0.order_day', last = 't0.shipped_day') => `(working_day_of(${last}, ${calendar}) - working_day_of(${first}, ${calendar}))`
const whole = (query: string, askable: Askable = ASKABLE) => JSON.stringify(asked(query, askable).columns)

describe('a question that counts working days', () => {
  test('goes to the source as two numbers of each row, with the days of the map', () => {
    for (const [query, askable, calendar] of [
      ['SELECT avg(working_days_between(order_day, shipped_day)) FROM order', ASKABLE, USUAL], ['SELECT avg(working_days_between(order_day, shipped_day)) FROM order', ONE, OF_BERLIN],
      ["SELECT avg(working_days_between(order_day, shipped_day, 'day in the SHOP')) FROM order", TWO, OF_SHOP],
    ] as const) expect([query, whole(query, askable).split(calendar).length - 1]).toEqual([query, 2])
    expect(read(asked('SELECT count(*) FROM order WHERE working_days_between(order_day, shipped_day) > 3', ONE).where)).toContain(`(${days(OF_BERLIN)} > 3)`)
  })

  test('from a fixed day on and up to today, in groups, conditions over sums and lines', () => {
    for (const query of [
      "SELECT count(*) FROM order WHERE shipped_day IS NULL AND working_days_between(order_day, today()) > 5", "SELECT order_no, working_days_between('2027-01-04', order_day) AS n FROM order", "SELECT order_no, working_days_between(DATE '2027-01-04', order_day) AS n FROM order",
      'SELECT region, avg(working_days_between(order_day, shipped_day)) AS n FROM order GROUP BY region HAVING n > 3 ORDER BY n DESC',
      "SELECT CASE WHEN working_days_between(order_day, shipped_day) <= 2 THEN 'fast' ELSE 'slow' END AS how, count(*) FROM order GROUP BY 1", 'SELECT max(working_days_between(order_day, shipped_day)) - min(working_days_between(order_day, shipped_day)) FROM order',
      'SELECT order_no FROM order ORDER BY working_days_between(order_day, shipped_day) DESC LIMIT 5', 'SELECT 100 * count(*) FILTER (WHERE working_days_between(order_day, shipped_day) <= 2) / count(*) FROM order',
    ]) expect([query, refused(query, ONE).map(({ message }) => message)]).toEqual([query, []])
    // the middle of them is worked out over the lines
    expect(checkQuestion('SELECT median(working_days_between(order_day, shipped_day)) FROM order', ONE, { today: TODAY, limit: 100, overLines: 100 }).ok).toBe(true)
    // the number of a fixed day stands there already
    expect(read(asked("SELECT order_no FROM order WHERE working_days_between('2027-01-04', order_day) > 2").where)).toContain(`((working_day_of(t0.order_day, ${USUAL}) - 33136) > 2)`)
  })

  test('the answer says which days were counted, and that nobody has said it', () => {
    const notes = (query: string, askable: Askable = ASKABLE) => asked(query, askable).notes.filter((note) => note.includes('orking days'))
    const QUERY = 'SELECT avg(working_days_between(order_day, shipped_day)) FROM order'
    expect(notes(QUERY)).toEqual(['Working days are Monday to Friday here, and public holidays are counted like them: the company map does not say on which days nobody works.'])
    expect(notes(QUERY, ONE)).toEqual(['Working days are counted as "Arbeitstag" says: Monday to Friday, without the public holidays of Germany, Berlin (de-be) and without one day on which the company is closed.'])
    expect([asked(QUERY).used.days, asked(QUERY, ONE).used.days?.map((day) => day?.id)]).toEqual([[null], ['working-day']])
    // both of them beside each other, each with its sentence
    expect(notes("SELECT avg(working_days_between(order_day, shipped_day, 'Arbeitstag')) AS a, avg(working_days_between(order_day, shipped_day, 'Day in the shop')) AS b FROM order", TWO).length).toBe(2)
    expect(notes('SELECT avg(days_between(order_day, shipped_day)) FROM order', ONE)).toEqual([])
    expect(asked('SELECT avg(days_between(order_day, shipped_day)) FROM order', ONE).used).not.toHaveProperty('days')
  })

  test('a number of the map that counts them brings its sentence along, also in another question', () => {
    const shipping = { ...FIGURES.numbers.turnover!, id: 'time-to-ship', title: 'Time to ship', formula: 'average(working_days_between(order_day, shipped_day))', unit: 'days', where: undefined, currency: undefined, tax: undefined }
    const askable = withWords({ 'working-day': BERLIN }, { numbers: { ...FIGURES.numbers, 'time-to-ship': shipping } as never })
    const question = asked('SELECT region, time_to_ship, turnover FROM order GROUP BY region', askable)
    expect([question.used.days?.map((day) => day?.id), question.notes.filter((note) => note.startsWith('Working days')).length, inDays(question)]).toEqual([['working-day'], 1, 'working'])
  })
})

describe('whether a question counts the days between two days', () => {
  test('working days, each of them, or none', () => {
    for (const [query, wanted] of [
      ['SELECT avg(working_days_between(order_day, shipped_day)) FROM order', 'working'], ['SELECT avg(days_between(order_day, shipped_day)) FROM order', 'all'], ['SELECT count(*) FROM order WHERE days_between(order_day, shipped_day) > 3', 'all'],
      ['SELECT avg(shipped_day - order_day) FROM order', 'all'], ['SELECT count(*) FROM order', null], ["SELECT date_trunc('week', order_day) AS week, count(*) FROM order GROUP BY 1", null], ["SELECT turnover FROM order WHERE during('last month')", null],
      ['SELECT avg(days_between(order_day, today())) FROM order', 'all'], ['SELECT avg(days_between(today(), shipped_day)) FROM order', 'all'], ["SELECT count(*) FROM order WHERE days_between('2024-01-01', order_day) / 7 < 10", null],
      ['SELECT avg(working_days_between(order_day, shipped_day)) AS a, avg(days_between(order_day, shipped_day)) AS b FROM order', 'working'],
    ] as const) expect([query, inDays(asked(query))]).toEqual([query, wanted])
  })
})

describe('what somebody hears who writes it in another way', () => {
  const first = (query: string, askable: Askable = ASKABLE) => said(query, askable)[0] ?? 'right'
  test('a name of another program, the name of no word, and two words that say different things', () => {
    for (const name of ['networkdays', 'business_days_between', 'workdays_between', 'weekdays_between']) expect([name, first(`SELECT avg(${name}(order_day, shipped_day)) FROM order`)]).toEqual([name, expect.stringContaining(`unknown_function: There is no function "${name}" here. Write working_days_between(first_day, last_day)`)])
    expect(first('SELECT avg(working_days_between(order_day, shipped_day)) FROM order', TWO)).toContain('The map has more than one kind of working days: "Arbeitstag" (Monday to Friday, without the public holidays')
    expect(first("SELECT avg(working_days_between(order_day, shipped_day, 'Banktag')) FROM order", TWO)).toContain('"Banktag" is none of the working days of the map.')
    expect(first("SELECT avg(working_days_between(order_day, shipped_day, 'Banktag')) FROM order")).toContain('so there is none to name')
  })

  test('too few values, too many, one that is no day, and the same column twice', () => {
    for (const [query, why] of [
      ['SELECT avg(working_days_between(order_day)) FROM order', 'Write working_days_between(first_day, last_day)'], ['SELECT avg(working_days_between(order_day, shipped_day, 5)) FROM order', 'Write working_days_between(first_day, last_day)'],
      ["SELECT avg(working_days_between(order_day, shipped_day, 'Arbeitstag', 'x')) FROM order", 'Write working_days_between(first_day, last_day)'], ['SELECT avg(working_days_between(order_day, region)) FROM order', 'has to stand here'],
      ['SELECT avg(working_days_between(order_day, order_day)) FROM order', 'order_day'], ['SELECT working_days_between(order_day, shipped_day) + net_amount FROM order', 'right'],
    ] as const) expect([query, first(query, ONE)]).toEqual([query, expect.stringContaining(why)])
  })
})

describe('what an agent is told', () => {
  const told = (askable: Askable, ...words: string[]) => tellTables(askable, words).text
  test('the days of the company where the map says them, and else only when somebody speaks of them', () => {
    expect(told(ONE, 'Umsatz pro Region')).toContain('"Arbeitstag": Monday to Friday, without the public holidays of Germany, Berlin (de-be) and without one day on which the company is closed.')
    expect(told(TWO, 'Umsatz pro Region')).toContain("name one as the third value, and as the only one of working_days: 'Arbeitstag'")
    expect(told(ASKABLE, 'Umsatz pro Region')).not.toContain('public holiday')
    expect(told(ASKABLE, 'Wie viele Arbeitstage brauchen wir?')).toContain('no public holiday is left out')
  })

  test('a word that nobody has approved, or that no longer holds, says nothing', () => {
    expect(withWords({ old: word('Old', {}, { valid: { from: '2020-01-01', until: '2025-12-31' } }), draft: word('Draft', { week: ['mon'] }, { state: 'draft' }) }).workingDays).toBeUndefined()
  })
})
