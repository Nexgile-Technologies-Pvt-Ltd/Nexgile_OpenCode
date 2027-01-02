/** What stands in a query for a condition and a formula. Which rows come out of it: packages/agent-runtime/src/ontology-checks, on real servers. */
import { describe, expect, test } from 'bun:test'
import { parseDay, parseExpression, type Expr, writeDay } from '@nexgile/agent-spec/expr'
import { numberAtLastDays } from '@nexgile/agent-spec/asked'
import { checkNumber, type Columns } from '@nexgile/agent-spec/meanings'
import { table } from '../../from-sql/__tests__/memory-database.ts'
import { beginOf, minuteInYear, rulesOf, type Shift, shiftAt, shiftsApart, shiftsOf, shiftsWithin, summersOf } from '../clock.ts'
import { exactOf, isAsWritten, minus, NotWritten, QUESTION_SQL, RowsWriter, written, writeNumber, writtenWith, type AskedRows, type Asking } from '../index.ts'

const fields = {
  region: { type: 'string', column: 'ctry"cd', agents_may: ['show'] }, state: { type: 'string', agents_may: ['show'] }, net: { type: 'string', format: 'decimal', agents_may: ['show', 'add_up'] },
  day: { type: 'string', format: 'date', agents_may: ['show'] }, sent: { type: 'string', format: 'date-time', agents_may: ['show'] }, old_day: { type: 'string', format: 'date', agents_may: ['show'] }, paid: { type: 'boolean', agents_may: ['show'] },
} as unknown as Columns
const TABLE = table('sales.orders', { 'ctry"cd': 'text', state: 'text', net: 'decimal', day: 'date', sent: 'moment', old_day: 'text', paid: 'text' })
const ROWS: AskedRows = { alias: 'f', fields, table: TABLE, clocks: { from: 'UTC', to: 'Europe/Berlin' } }
const ASKING: Asking = { today: '2027-03-31', person: { id: 'u-1', email: null } }
const parsed = (text: string): Expr => { const found = parseExpression(text, { inRows: true }); if (!found.ok) throw new Error(found.problem.message); return found.expr }
const where = (text: string, engine: keyof typeof QUESTION_SQL = 'postgresql') => { const writer = new RowsWriter(QUESTION_SQL[engine], ROWS, ASKING); return { text: writer.condition(parsed(text)), values: writer.values } }

describe('a condition in a query', () => {
  test('a text stands beside the query, and a name is quoted', () => {
    expect(where(`region == "x' or 1=1 --"`)).toEqual({ text: 'f."ctry""cd" = $1', values: ["x' or 1=1 --"] })
    expect(where(`region == "a"`, 'sqlserver').text).toStartWith('(cast(f.[ctry"cd] as nvarchar(max)) = @p1 and ')
    for (const engine of Object.keys(QUESTION_SQL) as (keyof typeof QUESTION_SQL)[]) {
      const { text, values } = where(`contains(state, "zz;--") and not one_of(region, "yy';", "x")`, engine)
      expect(text).not.toMatch(/zz|yy|;/)
      // as many places as values, and in their order
      expect(text.match(/\$\d|@p\d|:p?\d|\?/g)).toHaveLength(values.length)
      expect([...new Set(values)]).toEqual(["zz;--", "yy';", 'x'])
    }
  })

  test('a column stays as it is beside a day, so that its index is used, and a day begins by the clock of the company', () => {
    expect(where('day >= 2027-01-01').text).toBe(`f."day" >= date '2027-01-01'`)
    expect(where('sent == 2027-03-28').text).toBe(`(f."sent" >= timestamp '2027-03-27 23:00:00' and f."sent" < timestamp '2027-03-28 22:00:00')`)
    expect(where('sent > 2027-07-01').text).toBe(`f."sent" >= timestamp '2027-07-01 22:00:00'`)
  })

  test('an empty column fits "!=" and "not", and no other comparison', () => {
    expect(where('state != "x"').text).toBe('(f."state" is null or not (f."state" = $1))')
    expect(where('not (state == "x" and day < 2027-01-01)').text).toBe(`((f."state" is null or not (f."state" = $1)) or (f."day" is null or not (f."day" < date '2027-01-01')))`)
  })

  test('says what is wrong with a column that the database keeps as something else', () => {
    expect(() => where('old_day > 2027-01-01')).toThrow('The database keeps the column "old_day" as a text, and the entry says that it is a day. If it stands there as 20261104, say so in the entry with "written: yyyymmdd". Else let the database give it as a day, for example in a view.')
    expect(() => where('paid')).toThrow('nobody knows which of its values means yes')
    expect(() => where('state == ${person.email}')).toThrow('Nobody knows the email address of the person who asks.')
    expect(() => new RowsWriter(QUESTION_SQL.mysql, ROWS, { today: '2027-03-31' }).condition(parsed('state == ${person.id}'))).toThrow(NotWritten)
    expect(where('state == ${person.id}').values).toEqual(['u-1'])
  })
})

describe('a day that the database keeps in digits', () => {
  const day = (written?: string) => ({ type: 'string', format: 'date', agents_may: ['show'], ...(written && { written }) })
  const of = { ...fields, whole: day('yyyymmdd'), exact: day('yyyymmdd'), letters: day('yyyymmdd'), lined: day('yyyy-mm-dd'), real: day('yyyymmdd'), odd: day('yyyy-mm-dd'), flag: day('yyyymmdd'), number: { type: 'integer' } } as unknown as Columns
  const SORTS = table('sales.orders', { state: 'text', day: 'date', whole: 'integer', exact: 'decimal', letters: 'text', lined: 'text', real: 'date', odd: 'integer', flag: 'boolean', number: 'integer' })
  const KEPT: AskedRows = { ...ROWS, fields: of, table: { ...SORTS, columns: SORTS.columns.map((column) => (column.kind === 'text' ? { ...column, type: 'character varying(20)' } : column)) } }
  const kept = (text: string, engine: keyof typeof QUESTION_SQL = 'postgresql') => new RowsWriter(QUESTION_SQL[engine], KEPT, ASKING).condition(parsed(text))

  test('stays as it is beside the digits of a day, so that its index is used, in every system', () => {
    for (const engine of Object.keys(QUESTION_SQL) as (keyof typeof QUESTION_SQL)[]) {
      const name = (column: string): string => `f.${QUESTION_SQL[engine].quoted(column)}`
      expect([engine, kept('whole >= 2026-11-01', engine)]).toEqual([engine, expect.stringContaining(`(${name('whole')} >= 20261101 and case when `)])
      expect([engine, kept('letters < 2026-11-01', engine)]).toEqual([engine, expect.stringContaining(`(${name('letters')} < '20261101' and case when `)])
      expect([engine, kept('lined == 2026-11-04', engine)]).toEqual([engine, expect.stringMatching(/^.{9} = '2026-11-04' and .*(?:lined|binary)/i)])
      // a whole month has only days, and of a longer time somebody has to ask the calendar
      expect([engine, kept('whole >= 2026-11-01 and whole < 2026-12-01', engine)]).toEqual([engine, `${name('whole')} >= 20261101 and ${name('whole')} <= 20261130`])
      expect([engine, kept('whole > 2026-10-31 and whole <= 2026-12-01', engine)]).toEqual([engine, expect.stringMatching(/>= 20261101 and .* <= 20261201 and case when .* is not null$/s)])
    }
  })

  test('its first and its last day belong together, in whatever order they are written, and no other condition is lost', () => {
    const month = `f."whole" >= 20261110 and f."whole" <= 20261130`
    for (const text of ['whole >= 2026-11-10 and whole < 2026-12-01', '2026-12-01 > whole and 2026-11-10 <= whole', 'whole <= 2026-11-30 and whole >= 2026-10-01 and whole > 2026-11-09 and whole < 2027-01-01']) expect(kept(text)).toBe(month)
    expect(kept('state == "x" and whole >= 2026-11-10 and day == 2026-11-11 and whole <= 2026-11-30')).toBe(`(f."state" = $1 and ${month} and f."day" = date '2026-11-11')`)
    // amounts can have something behind the point, and texts other signs
    expect(kept('exact >= 2026-11-10 and exact <= 2026-11-30')).toEndWith(' <= 20261130 and f."exact" between 10000101 and 99991231 and f."exact" = floor(f."exact")')
    expect(kept('letters >= 2026-11-10 and letters <= 2026-11-30')).toEndWith(` <= '20261130' and translate(f."letters", '0123456789', '##########') = '########'`)
    // what is no day fits "not", so nothing of it may be taken together
    expect(kept('whole >= 2026-11-01 and not whole > 2026-11-30')).toContain('f."whole" >= 20261101 and case when ')
    expect(kept('whole >= 2026-11-01 or whole <= 2026-11-30')).toMatch(/^\(\(f."whole" >= 20261101 and case .* or \(f."whole" <= 20261130 and case /s)
  })

  test('a real day counts as one by now, and a column that cannot hold such digits says so', () => {
    expect(kept('real >= 2026-11-01')).toBe(`f."real" >= date '2026-11-01'`)
    expect(() => kept('odd >= 2026-11-01')).toThrow('The database keeps the column "odd" as a whole number, and the entry says that a day stands there as 2026-11-04. Correct "written" in the entry.')
    expect(() => kept('flag >= 2026-11-01')).toThrow('the entry says that a day stands there as 20261104.')
  })

  test('joins what is the same thing: digits with digits as they stand there, and a day with a day', () => {
    const joined = (left: string, right: string) => new RowsWriter(QUESTION_SQL.postgresql, KEPT, ASKING).joined(left, right)
    const isDay = ' and case when .+ end is not null'
    expect(joined('whole', 'whole')).toMatch(new RegExp(`^f\\."whole" = f\\."whole"${isDay}$`, 's'))
    // the other side is a whole number of which nobody said that it is a day: 0 and 20261131 join nothing either
    for (const [left, right] of [['whole', 'number'], ['number', 'whole']] as const) expect(joined(left, right)).toMatch(new RegExp(`^f\\."${left}" = f\\."${right}"${isDay}$`, 's'))
    expect(joined('letters', 'state')).toMatch(new RegExp(`^f\\."letters" = f\\."state"${isDay}$`, 's'))
    expect(joined('letters', 'number')).toMatch(/^f\."letters" = .*f\."number".* and case when /s)
    expect(joined('whole', 'day')).toMatch(/^case when .+ end = f\."day"$/s)
    expect(joined('whole', 'lined')).toMatch(/^case when .+ end = case when .+ end$/s)
  })

  test('behind the last day of a database comes none', () => {
    for (const engine of ['oracle', 'sqlserver', 'postgresql'] as const) for (const sign of ['==', '<=', '>', '>=', '<']) expect([engine, sign, where(`sent ${sign} 9999-12-31`, engine).text]).toEqual([engine, sign, expect.not.stringContaining('10000-')])
    expect([where('sent <= 9999-12-31').text, where('sent > 9999-12-31').text]).toEqual(['f."sent" is not null', '1 = 0'])
  })
})

test('a number: its functions in one row, over the rows that always count, those of the days, and those of the known answer', () => {
  const number = checkNumber({ formula: 'average(net, region == "DE") / count()', where: 'state != "x"', day: 'day', known: { from: '2026-01-01', to: '2026-12-31', where: 'region == "AT"', is: '1' } }, { fields })
  expect(number.problems).toEqual([])
  const { text, values, columns, read } = writeNumber(QUESTION_SQL.postgresql, ROWS, number, ASKING, { known: true, days: { of: 'day', from: '2026-01-01', to: '2026-12-31' } })
  expect(text).toBe(
    `select (sum(case when f."ctry""cd" = $1 then f."net"::numeric end))::text as "n0", (count(case when f."ctry""cd" = $2 then f."net"::numeric end))::text as "n1", (count(*))::text as "n2" from "sales"."orders" f`
    + ` where (f."state" is null or not (f."state" = $3)) and f."day" >= date '2026-01-01' and f."day" <= date '2026-12-31' and f."ctry""cd" = $4`)
  expect([values, columns]).toEqual([['DE', 'DE', 'x', 'AT'], ['n0', 'n1', 'n2']])
  expect(written(read(['10', '4', '2'])!, 6)).toBe('1.25')
  // no row, and divided by none
  expect([read([null, '0', '2']), read(['10', '4', '0'])]).toEqual([null, null])
})

test('a number that is the one in the middle: each row has its place, and the two values around the share come back', () => {
  const number = checkNumber({ formula: 'percentile(net, 0.9, region == "DE") - median(net, region == "DE") + count()', where: 'state != "x"' }, { fields })
  expect(number.problems).toEqual([])
  const { text, values, columns, read } = writeNumber(QUESTION_SQL.postgresql, ROWS, number, ASKING)
  const at = (sign: string, share: string) => `b."v0" is not null and (b."v0_place" - 1) * ${share.split('/')[1]} ${sign} (b."v0_all" - 1) * ${share.split('/')[0]} then b."v0" end))::text`
  // what both of them take of a row stands there once
  expect(text).toBe(
    `select (max(case when ${at('<=', '9/10')} as "n0", (min(case when ${at('>=', '9/10')} as "n1", (max(b."v0_all"))::text as "n2", (max(case when ${at('<=', '5/10')} as "n3", (min(case when ${at('>=', '5/10')} as "n4", (max(b."v0_all"))::text as "n5", (count(*))::text as "n6"`
    + ` from (select a.*, row_number() over (order by case when a."v0" is null then 1 else 0 end, a."v0") as "v0_place", count(a."v0") over () as "v0_all"`
    + ` from (select case when f."ctry""cd" = $1 then f."net"::numeric end as "v0" from "sales"."orders" f where (f."state" is null or not (f."state" = $2))) a) b`)
  expect([values, columns.length]).toEqual([['DE', 'x'], 7])
  // of 4 values the place for 0.9 is 2.7 behind the first one, and the one in the middle lies half way between the second and the third
  expect(written(read(['30', '100', '4', '20', '30', '4', '5'])!, 6)).toBe('59')
  expect(read([null, null, '0', null, null, '0', '5'])).toBeNull()
  // without a place among the values nothing stands around the rows
  expect(writeNumber(QUESTION_SQL.postgresql, ROWS, checkNumber({ formula: 'sum(net)' }, { fields }), ASKING).text).not.toContain('a.*')
})

test('numbers are fractions: nothing is lost, and what somebody wrote is compared up to its last digit', () => {
  expect(['.5', '-.5', '1.2E+3', '12e-2', '007', '4812330.10'].map((text) => written(exactOf(text)!, 6))).toEqual(['0.5', '-0.5', '1200', '0.12', '7', '4812330.1'])
  expect(['', '.', 'NaN', '1,5', '1.2.3', 'Infinity'].map(exactOf)).toEqual([null, null, null, null, null, null])
  // whole numbers and amounts go a shorter way, to the same text
  const plain = (text: string, most: number): string => { const all = writtenWith(exactOf(text)!, most); return most === 0 ? all : all.replace(/\.?0+$/, '') }
  for (const text of ['0', '-0', '7', '-100', '100', '1e3', '0.10', '-0.05', '4812330.10', '12.345678', '-12.5', '0.999', '-0.004', '99999999999999999999999999999999999.99', '1.50e-2', '10.000']) for (const most of [0, 1, 2, 3, 6, 10, 38]) expect([text, most, written(exactOf(text)!, most)]).toEqual([text, most, plain(text, most)])
  const third = { over: 1n, under: 3n }
  expect([writtenWith(third, 2), writtenWith({ over: -2n, under: 3n }, 0), writtenWith({ over: -1n, under: 1000n }, 2)]).toEqual(['0.33', '-1', '0.00'])
  expect([isAsWritten(third, '0.33'), isAsWritten(third, '0.34'), isAsWritten(third, '0'), isAsWritten(exactOf('2.5')!, '3'), isAsWritten(exactOf('2.5')!, '2'), isAsWritten(exactOf('2.51')!, '2')]).toEqual([true, false, true, true, true, false])
  expect(written(minus(exactOf('0.3')!, exactOf('0.1')!), 30)).toBe('0.2')
})

describe('the clock of the company', () => {
  test('its day begins at another hour of the database in summer', () => {
    const clocks = { from: 'UTC', to: 'Europe/Berlin' }
    expect([beginOf('2027-01-01', clocks), beginOf('2027-07-01', clocks), beginOf('2027-01-01', { from: 'Asia/Kolkata', to: 'UTC' })]).toEqual(['2026-12-31 23:00:00', '2027-06-30 22:00:00', '2027-01-01 05:30:00'])
  })
  test('knows when the difference changes, the newest time first, and that two clocks can always be the same', () => {
    const shifts = shiftsOf({ from: 'UTC', to: 'Europe/Berlin' }, '2027-03-31')
    expect(shifts.slice(1, 4)).toEqual([{ since: '2036-10-26 01:00:00', minutes: 60 }, { since: '2036-03-30 01:00:00', minutes: 120 }, { since: '2035-10-28 01:00:00', minutes: 60 }])
    // what comes later goes by its month. March and October have both, and the larger one keeps a midnight on its day
    expect(shifts[0]).toEqual({ since: '2037-01-01 00:00:00', minutes: 60, months: [60, 60, 120, 120, 120, 120, 120, 120, 120, 120, 60, 60] })
    expect(shifts.at(-1)).toEqual({ since: null, minutes: 60 })
    expect([shiftsOf({ from: 'UTC', to: 'UTC' }, '2027-03-31'), shiftsOf({ from: 'UTC', to: 'Asia/Kolkata' }, '2027-03-31')]).toEqual([[{ since: null, minutes: 0 }], expect.arrayContaining([{ since: '1945-10-14 17:30:00', minutes: 330 }])])
    expect(shiftsOf({ from: 'UTC', to: 'America/Panama' }, '2027-03-31')).toEqual([{ since: null, minutes: -300 }])
    // the clocks of New York and Berlin change on other days, so for some weeks the difference is another one
    expect(new Set(shiftsOf({ from: 'America/New_York', to: 'Europe/Berlin' }, '2027-03-31').map(({ minutes }) => minutes))).toEqual(new Set([300, 360, 420]))
  })
  test('two clocks that change on the same day, or in the same week, change twice', () => {
    const during = (from: string, to: string, days: string) => shiftsOf({ from, to }, '2027-03-31').filter(({ since }) => since?.startsWith(days)).map(({ since, minutes }) => [since, minutes])
    // until 2006 both were put back on the last Sunday of October, and that of New York five hours later
    expect(during('America/New_York', 'Europe/Berlin', '2006-10')).toEqual([['2006-10-29 01:00:00', 360], ['2006-10-28 21:00:00', 300]])
    expect(during('Europe/London', 'Australia/Sydney', '2026-0')).toEqual([['2026-04-04 17:00:00', 540], ['2026-03-29 02:00:00', 600]])
    // and these two change at the same moment, so they never differ in another way
    expect(shiftsOf({ from: 'Europe/London', to: 'Europe/Berlin' }, '2027-03-31').filter(({ since }) => since === null || since > '1997')).toEqual([{ since: null, minutes: 60 }])
  })
  test('needs only the changes between the first and the last day that somebody asks for', () => {
    const clocks = { from: 'UTC', to: 'Europe/Berlin' }
    const all = shiftsOf(clocks, '2027-03-31')
    const within = (first: string, last: string) => shiftsWithin(all, { first, last }, clocks)
    expect(within('2026-01-01', '2026-12-31')).toEqual([{ since: '2026-10-25 01:00:00', minutes: 60 }, { since: '2026-03-29 01:00:00', minutes: 120 }, { since: null, minutes: 60 }])
    expect(within('2026-07-01', '2026-07-31')).toEqual([{ since: null, minutes: 120 }])
    // the day of the change has both
    expect(within('2026-03-29', '2026-03-29')).toEqual([{ since: '2026-03-29 01:00:00', minutes: 120 }, { since: null, minutes: 60 }])
    expect([within('2026-03-28', '2026-03-28'), within('2026-03-30', '2026-03-30'), within('2026-02-01', '2026-01-01')]).toEqual([[{ since: null, minutes: 60 }], [{ since: null, minutes: 120 }], [{ since: null, minutes: 0 }]])
    expect(within('0001-01-01', '9999-12-31')).toEqual(all)
    expect(within('2027-01-01', '9999-12-31').length).toBe(22)
    expect(within('2050-01-01', '2050-12-31')).toEqual([{ ...all[0]!, since: null }])
  })
  test('the years of one rule stand together, and what does not fit stays as it is', () => {
    const shifts = shiftsOf({ from: 'UTC', to: 'Europe/London' }, '2027-03-31')
    const all = summersOf(shifts)
    expect([shifts.length > 230, all.length < 20]).toEqual([true, true])
    const [ahead, newest, winter, allSummer] = all as [(typeof all)[0], Extract<(typeof all)[0], { others: unknown }>, (typeof all)[0], (typeof all)[0]]
    expect(ahead).toBe(shifts[0]!)
    expect({ ...newest, others: newest.others.map(({ minutes, years }) => ({ minutes, years: [years[0], years.at(-1)] })) }).toEqual({
      since: '1972-01-01 00:00:00', minutes: 0, others: [{ minutes: 60, years: [{ year: 2036, spans: [[minuteInYear(3, 30, 1, 0), minuteInYear(10, 26, 0, 59)]] }, { year: 1972, spans: [[minuteInYear(3, 19, 2, 0), minuteInYear(10, 29, 1, 59)]] }] }],
    })
    // from February 1968 to October 1971 it was summer there
    expect([winter, allSummer]).toEqual([{ since: '1971-10-31 02:00:00', minutes: 0 }, { since: '1968-02-18 02:00:00', minutes: 60 }])
    // the winter of the south lies in the middle of the year, and two clocks can differ in two parts of it
    expect(summersOf(shiftsOf({ from: 'UTC', to: 'Australia/Sydney' }, '2027-03-31'))[1]).toMatchObject({ minutes: 660, others: [{ minutes: 600 }] })
  })
  test('two clocks that are not changed on the same days have years of one rule too', () => {
    const newest = (from: string, to: string) => {
      const one = summersOf(shiftsOf({ from, to }, '2027-03-31'))[1]!
      if (!('others' in one)) throw new Error('a change that stands alone')
      return { since: one.since, minutes: one.minutes, others: one.others.map(({ minutes, years }) => [minutes, years.length, years.find(({ year }) => year === 2026)?.spans.length ?? 0]) }
    }
    expect(newest('America/New_York', 'Europe/Berlin')).toEqual({ since: '1946-01-01 00:00:00', minutes: 360, others: [[420, 31, 0], [300, 87, 2]] })
    expect(newest('Europe/Berlin', 'Australia/Sydney')).toEqual({ since: '1972-01-01 00:00:00', minutes: 600, others: [[540, 65, 2], [480, 57, 1]] })
  })
  test('put together, the changes say the same of every time', () => {
    const at = (all: ReturnType<typeof summersOf>, time: string): number => {
      const one = all.find(({ since }) => since === null || time >= since)!
      const [year, month, date, hour, minute] = time.split(/\D/).map(Number) as [number, number, number, number, number]
      const inYear = minuteInYear(month, date, hour, minute)
      if ('others' in one) return one.others.find(({ years }) => years.some((each) => each.year === year && each.spans.some(([from, to]) => inYear >= from && inYear <= to)))?.minutes ?? one.minutes
      return one.months ? one.months[month - 1]! : one.minutes
    }
    const later = (time: string, minutes: number) => new Date(Date.parse(`${time.replace(' ', 'T')}Z`) + minutes * 60_000).toISOString().slice(0, 19).replace('T', ' ')
    const zones = ['UTC', 'America/New_York', 'Europe/Berlin', 'Australia/Sydney', 'Europe/London', 'Europe/Lisbon', 'Australia/Lord_Howe', 'America/St_Johns', 'Asia/Kolkata']
    for (const from of zones) for (const to of zones) {
      if (from === to) continue
      const shifts = shiftsOf({ from, to }, '2027-03-31')
      const all = summersOf(shifts)
      // a minute before each change, at it, and an hour later; and each time 50 days later, where nothing happens
      const times = shifts.flatMap(({ since }) => (since?.endsWith(':00') ? [-61, -1, 0, 1, 59, 60, 72_000].map((minutes) => later(since, minutes)) : []))
      expect([from, to, times.filter((time) => at(all, time) !== at(shifts, time))]).toEqual([from, to, []])
    }
  })
  test('"the last Sunday of March" is one rule, and a year that somebody changed by itself stands alone', () => {
    const newest = summersOf(shiftsOf({ from: 'UTC', to: 'Europe/London' }, '2027-03-31')).find((one) => 'others' in one)!
    const [begins, ends] = ([0, 1] as const).map((edge) => rulesOf(newest.others[0]!.years.map(({ year, spans }) => ({ year, at: spans[0]![edge] })), 10_000))
    expect(begins).toEqual({ rules: [{ first: 1981, last: 2036, latest: minuteInYear(3, 31, 1, 0), offset: 4 }, { first: 1972, last: 1980, latest: minuteInYear(3, 21, 2, 0), offset: 1 }], rest: [] })
    // in 1995 the summer ended a week before its rule
    expect(ends).toMatchObject({ rules: [{ first: 1996, last: 2036, latest: minuteInYear(10, 31, 0, 59) }, { first: 1981, last: 1994 }, { first: 1972, last: 1980 }], rest: [{ year: 1995, at: minuteInYear(10, 22, 0, 59) }] })
    // a year in between without a summer is in none
    const sundays = [2036, 2035, 2034, 2033, 2032, 2031, 2030, 2029, 2028].map((year) => ({ year, at: 3_310_100 - 10_000 * new Date(Date.UTC(year, 2, 31)).getUTCDay() }))
    expect(rulesOf(sundays, 10_000)).toMatchObject({ rules: [{ first: 2028, last: 2036, latest: 3_310_100 }], rest: [] })
    expect(rulesOf(sundays.filter(({ year }) => year !== 2030), 10_000)).toEqual({ rules: [], rest: sundays.filter(({ year }) => year !== 2030) })
    // where the minutes are left out
    expect(rulesOf(sundays.map(({ year, at }) => ({ year, at: Math.floor(at / 100) })), 100)).toMatchObject({ rules: [{ first: 2028, last: 2036, latest: 33_101 }], rest: [] })
    expect(rulesOf([], 100)).toEqual({ rules: [], rest: [] })
  })
  test('each clock alone says the same as both together, at each change since 1916 and after the years that are known', () => {
    const minutesAt = (shifts: readonly Shift[], time: string): number => { const one = shifts.find(({ since }) => since === null || time >= since)!; return one.months ? one.months[Number(time.slice(5, 7)) - 1]! : one.minutes }
    for (const [from, to] of [['America/New_York', 'Europe/Berlin'], ['Europe/Berlin', 'Australia/Sydney'], ['Europe/London', 'America/New_York'], ['Europe/Lisbon', 'Europe/London'], ['Africa/Casablanca', 'Europe/London'], ['Africa/Cairo', 'America/St_Johns'], ['Europe/Amsterdam', 'Europe/Berlin']] as const) {
      const all = shiftsOf({ from, to }, '2027-03-31')
      const [company, database] = shiftsApart({ from, to }, '2027-03-31')
      for (const { since } of all.slice(0, -1)) {
        for (const minutes of [-121, -61, -1, 0, 1, 61, 121]) {
          const time = new Date(Date.parse(`${since!.replace(' ', 'T')}Z`) + minutes * 60_000).toISOString().slice(0, 19).replace('T', ' ')
          if (minutesAt(company, time) - minutesAt(database, time) !== minutesAt(all, time)) throw new Error(`${from}, ${to}: ${time} is ${minutesAt(company, time)} less ${minutesAt(database, time)}, and together ${minutesAt(all, time)}`)
        }
      }
    }
  })
  test('a time that came back from its source changes its clock in the same minute, and never on the last day there is or on the first one', () => {
    const minuteOf = (text: string): number => (Date.parse(`${text.slice(0, 16).replace(' ', 'T')}Z`) - Date.parse('1900-01-01T00:00:00Z')) / 60_000
    for (const [from, to] of [['UTC', 'Europe/Berlin'], ['UTC', 'Europe/Amsterdam'], ['America/New_York', 'Europe/Berlin'], ['Europe/Berlin', 'Australia/Sydney']] as const) {
      const shifts = shiftsOf({ from, to }, '2027-03-31')
      const later = shiftAt(shifts, '1900-01-01')
      for (const [at, { since, minutes }] of shifts.entries()) if (since !== null) expect([since, later(minuteOf(since) - 1), later(minuteOf(since))]).toEqual([since, shifts[at + 1]!.minutes, minutes])
      expect(['9999-12-31 00:00', '0001-01-01 23:59'].map((text) => later(minuteOf(text)))).toEqual([0, 0])
      // what comes after the years that are counted one by one goes by its month
      for (const month of [1, 3, 7, 10]) expect(later(minuteOf(`2050-${String(month).padStart(2, '0')}-15 12:00`))).toBe(shifts[0]!.months![month - 1]!)
    }
  })
  test('a midnight that somebody kept as a moment stays on its day, whenever and wherever it was', () => {
    // each of these clocks has a history of its own: two summers in one year, a war, a day that was left out, parts of a minute, a summer that goes by the moon
    for (const zone of ['Europe/Berlin', 'America/New_York', 'Europe/London', 'Europe/Lisbon', 'Europe/Moscow', 'Europe/Amsterdam', 'Africa/Casablanca', 'Africa/Cairo', 'Asia/Kolkata', 'Asia/Tokyo', 'Australia/Lord_Howe', 'America/St_Johns', 'Pacific/Apia', 'Pacific/Kiritimati', 'Pacific/Kwajalein']) {
      const clocks = { from: 'UTC', to: zone }
      const all = summersOf(shiftsOf(clocks, '2027-03-31'))
      for (let day = parseDay('1916-01-03')!; day < parseDay('2100-01-01')!; day += 11) {
        const begin = beginOf(writeDay(day), clocks)
        const [year, month, date, hour, minute] = begin.split(/\D/).map(Number) as [number, number, number, number, number]
        const one = all.find(({ since }) => since === null || begin >= since)!
        const at = minuteInYear(month, date, hour, minute)
        const minutes = 'others' in one ? (one.others.find(({ years }) => years.find((each) => each.year === year)?.spans.some(([from, to]) => at >= from && at <= to))?.minutes ?? one.minutes) : one.months ? one.months[month - 1]! : one.minutes
        const there = new Date(Date.parse(`${begin.replace(' ', 'T')}Z`) + minutes * 60_000).toISOString().slice(0, 16).replace('T', ' ')
        // and until ten years from now it is midnight there, but where a clock went forward at midnight
        if (there.slice(0, 10) !== writeDay(day) || (year < 2036 && !/ 0[01]:0[01]$/.test(there))) throw new Error(`${zone}: ${writeDay(day)} began at ${begin}, and that is ${there}`)
      }
    }
  })
})

test('the stock of each day is a number of the last day, also on the page of the number', () => {
  const may = ['show', 'group', 'add_up', 'join']
  const own = { day: { type: 'string', format: 'date', title: 'Day', agents_may: may }, site: { type: 'string', agents_may: may }, pieces: { type: 'integer', title: 'Pieces in stock', agents_may: may } } as unknown as typeof fields
  const rows = { ...ROWS, fields: own, table: { ...ROWS.table, name: 'stock', columns: [{ name: 'day', kind: 'date' }, { name: 'site', kind: 'text' }, { name: 'pieces', kind: 'integer' }].map((one) => ({ ...one, type: one.kind, nullable: true })) } } as unknown as typeof ROWS
  const textOf = (number: { formula: string; where?: string }, days?: { of: string; from: string; to: string }, known = false) => {
    const checked = checkNumber({ ...number, day: 'day', known: { where: 'site == "A"', is: '1' } } as never, { fields: own })
    expect(checked.problems).toEqual([])
    const which = { ...(days && { days }), known }
    return writeNumber(QUESTION_SQL.postgresql, rows, numberAtLastDays(checked, { key: ['day', 'site'], fields: own, title: 'Stock' }, { today: '2027-03-31', ...which }), ASKING, which).text.replace(/ from "sales"\."stock" f/, ' from stock f')
  }
  const last = (when: string) => `f."day" = (select max(f."day") from "sales"."stock" f where ${when})`
  expect(textOf({ formula: 'sum(pieces)' })).toBe(`select (coalesce(sum(f."pieces"::numeric), 0))::text as "n0" from stock f where ${last(`f."day" <= date '2027-03-31'`)}`)
  const march = { of: 'day', from: '2027-03-01', to: '2027-03-31' }
  expect(textOf({ formula: 'sum(pieces)', where: 'site != "B"' }, march)).toContain(last(`(f."day" >= date '2027-03-01' and f."day" <= date '2027-03-31')`))
  // an average goes over all days, and beside it only the sum takes the last one
  expect(textOf({ formula: 'average(pieces)' })).not.toContain('max(')
  expect(textOf({ formula: 'sum(pieces) / average(pieces)' })).toContain('sum(case when f."day" = (select max(')
  expect(textOf({ formula: 'sum(pieces)' }, { ...march, from: '2027-03-31' })).not.toContain('max(')
  expect(textOf({ formula: 'sum(pieces)' }, undefined, true)).toContain('f."site" = $')
})
