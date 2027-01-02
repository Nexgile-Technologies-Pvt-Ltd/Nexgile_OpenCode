/**
 * Working days between two days (#2215): a word of the map says which days those are. Each question counts them on a real server, for days from 1899 to 9999, and the answer is the one that somebody gets
 * who goes through the calendar day by day.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { SqlEngine } from '@nexgile/agent-ontology/from-sql'
import { QUESTION_SQL, writeQuestion, type QuestionTable, type WrittenQuestion } from '@nexgile/agent-ontology/questions'
import { type Askable, askableOf, type CheckedQuestion, checkQuestion, everyTableOf } from '@nexgile/agent-spec/asked'
import { holidayOn } from '@nexgile/agent-spec/holidays'
import { openDatabase } from '../../connectors/sql/index.ts'
import type { OpenedDatabase } from '../../sql-reader/index.ts'
import { columnIn } from '../../testing/figures.ts'
import { plainly } from './inside-tests.ts'
import type { MeaningsServer } from './meanings-tests.ts'

type Engine = Extract<SqlEngine, 'postgresql' | 'mysql' | 'mariadb' | 'sqlserver' | 'oracle'> | 'sap'
const DAY = 86_400_000
const TODAY = '2027-01-02'
const later = (day: string, days: number): string => new Date(Date.parse(day) + days * DAY).toISOString().slice(0, 10)

export type Order = readonly [no: number, ordered: string, shipped: string | null, kind: string]
/** Around each new year, some shipped before they were ordered, some never. And days of which each system has its own idea: long ago, far away, and the last one of all. */
export const ORDERS: readonly Order[] = [
  ...Array.from({ length: 420 }, (_, at): Order => { const ordered = later('2023-11-20', at * 3); return [at, ordered, at % 11 === 5 ? null : later(ordered, ((at * 7) % 29) - 3), ['web', 'phone', 'shop'][at % 3]!] }),
  ...[['1899-12-29', '1900-01-02'], ['1999-12-20', '2000-01-10'], ['2016-03-24', '2016-03-29'], ['2017-10-27', '2017-11-02'], ['2040-12-21', '2041-01-07'], ['2026-12-23', '9999-12-31'], ['2024-02-28', '2024-03-01']].map(([from, to], at): Order => [900 + at, from!, to!, 'odd']),
]
const LINES = ORDERS.filter(([no,, shipped]) => shipped !== null && no < 900 && no % 2 === 0).flatMap(([no,, shipped]) => [[no * 10, no, later(shipped!, no % 9)] as const, [no * 10 + 1, no, later(shipped!, (no % 5) + 4)] as const])

const WEEK = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
interface Days { week?: string[]; holidays?: string; days_off?: string[] }
const word = (id: string, title: string, working_days: Days) => [id, { id, title, description: 'The days on which we work.', working_days, state: 'approved', source: { kind: 'person', ref: 'The head of logistics' }, owner: 'role:logistics', valid: { from: '2020-01-01', until: null } }] as const
const BERLIN: Days = { holidays: 'de-be', days_off: ['2024-12-24', '2024-12-31', '2025-12-24', '2025-12-31', '2026-12-24', '2026-12-31', '2026-12-28', '2026-12-29', '2026-12-30'] }
const SHOP: Days = { week: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'], holidays: 'at' }
const SOUTH: Days = { week: ['sun', 'mon', 'tue', 'wed', 'thu'] }
/** What the map of the company says. */
export const MAPS = { nobody: {}, one: Object.fromEntries([word('working-day', 'Working day', BERLIN)]), two: Object.fromEntries([word('shop-day', 'Day of the shop', SHOP), word('day-south', "Day of 'South'", SOUTH)]) } as const

const known = new Map<string, boolean>()
const isWorked = (day: string, { week = ['mon', 'tue', 'wed', 'thu', 'fri'], holidays, days_off: off = [] }: Days): boolean => {
  const name = `${day} ${week.join()} ${holidays}`
  const at = Date.parse(day)
  const isOn = known.get(name) ?? (week.includes(WEEK[new Date(at).getUTCDay()]!) && !(holidays && day >= '2000-01-01' && day <= '2040-12-31' && holidayOn(holidays, at)))
  known.set(name, isOn)
  return isOn && !off.includes(day)
}
/** From Friday to Monday it is 1, and back it is -1. */
export function between(first: string, last: string, days: Days): number {
  if (last < first) return -between(last, first, days)
  let count = 0
  const week = days.week?.length ?? 5
  let day = first
  // nothing is free so far away, and five days of each week are worked
  const far = Math.floor((Date.parse(last) - Date.parse('2042-01-01')) / DAY / 7)
  const end = far > 0 ? later(last, -7 * far) : last
  while (day < end) { day = later(day, 1); if (isWorked(day, days)) count += 1 }
  return count + Math.max(far, 0) * week
}
const shipped = (days: Days): Array<readonly [Order, number]> => ORDERS.flatMap((one) => (one[2] === null ? [] : [[one, between(one[1], one[2], days)] as const]))
const average = (all: readonly number[]): string => String(Math.round((all.reduce((sum, one) => sum + one, 0) / all.length) * 1e6) / 1e6)
const USUAL: Days = {}
const near = (all: Array<readonly [Order, number]>) => all.filter(([[no]]) => no < 900)

/** Each day of the forty years of which the public holidays are known, with its first second and its last one by the clock of the company. */
const EVERY_DAY: readonly string[] = (() => { const days: string[] = []; for (let day = '1999-11-28'; day < '2041-02-10'; day = later(day, 1)) days.push(day); return days })()
const inUtc = (day: string): string => new Date(Date.parse(`${day}T00:00:00Z`) - offsetOf(day) * 3_600_000).toISOString().slice(0, 19).replace('T', ' ')
/** Two hours from the last Sunday of March on until the last one of October, and one in the other months. */
function offsetOf(day: string): 1 | 2 {
  const lastSunday = (month: number): string => { const last = new Date(Date.UTC(Number(day.slice(0, 4)), month, 0)); return new Date(last.getTime() - last.getUTCDay() * DAY).toISOString().slice(0, 10) }
  return day > lastSunday(3) && day <= lastSunday(10) ? 2 : 1
}
const MOMENTS: ReadonlyArray<readonly [no: number, day: string, at: string]> = EVERY_DAY.flatMap((day, no) => [[no * 2, day, inUtc(day)] as const, [no * 2 + 1, day, inUtc(later(day, 1)).replace(/^.*$/, (next) => new Date(Date.parse(`${next.replace(' ', 'T')}Z`) - 1_000).toISOString().slice(0, 19).replace('T', ' '))] as const])
/** How many working days lie between the first Monday of 2000 and each day, added up for each year. */
const byYear = (days: Days, times: number): string[][] => {
  const sums = new Map<string, number>()
  let count = -between('1999-11-28', '2000-01-03', days)
  for (const day of EVERY_DAY) { if (day !== EVERY_DAY[0] && isWorked(day, days)) count++; sums.set(day.slice(0, 4), (sums.get(day.slice(0, 4)) ?? 0) + count * times) }
  return [...sums].map(([year, sum]) => [year, String(sum)])
}

type Asked = readonly [map: keyof typeof MAPS, question: string, wanted: () => unknown[][]]
const EACH = (name = ''): string => `select no, working_days_between(ordered_on, shipped_on${name}) as days from ship_order where shipped_on is not null order by no`
const each = (days: Days) => () => shipped(days).map(([[no], count]) => [String(no), String(count)])
export const WORKING_DAY_QUESTIONS: readonly Asked[] = [
  ['nobody', EACH(), each(USUAL)],
  ['one', EACH(), each(BERLIN)],
  ['one', EACH(", 'working DAY'"), each(BERLIN)],
  ['two', EACH(", 'Day of the shop'"), each(SHOP)],
  ['two', EACH(", 'Day of ''South'''"), each(SOUTH)],
  ['one', 'select count(*) as n from ship_order where working_days_between(ordered_on, shipped_on) > 3', () => [[String(shipped(BERLIN).filter(([, count]) => count > 3).length)]]],
  ['one', "select round(avg(working_days_between(ordered_on, shipped_on)), 6) as days, min(working_days_between(ordered_on, shipped_on)) as least, max(working_days_between(ordered_on, shipped_on)) as most from ship_order where no < 900",
    () => { const all = near(shipped(BERLIN)).map(([, count]) => count); return [[average(all), String(Math.min(...all)), String(Math.max(...all))]] }],
  ['one', 'select kind, round(avg(working_days_between(ordered_on, shipped_on)), 6) as days from ship_order where no < 900 group by kind order by kind',
    () => ['phone', 'shop', 'web'].map((kind) => [kind, average(near(shipped(BERLIN)).filter(([[,,, one]]) => one === kind).map(([, count]) => count))])],
  ['one', "select case when working_days_between(ordered_on, shipped_on) <= 2 then 'fast' when working_days_between(ordered_on, shipped_on) <= 10 then 'usual' else 'slow' end as how, count(*) as n from ship_order where shipped_on is not null group by 1 order by 1",
    () => { const all = Map.groupBy(shipped(BERLIN), ([, count]) => (count <= 2 ? 'fast' : count <= 10 ? 'usual' : 'slow')); return (['fast', 'usual', 'slow'] as const).map((how) => [how, String(all.get(how)!.length)]) }],
  // to a fixed day, and from one
  ['one', 'select no, working_days_between(ordered_on, today()) as days from ship_order where shipped_on is null order by no', () => ORDERS.filter(([,, to]) => to === null).map(([no, from]) => [String(no), String(between(from, TODAY, BERLIN))])],
  ['one', "select no, working_days_between('2024-12-20', ordered_on) as days from ship_order where no < 420 order by no", () => ORDERS.filter(([no]) => no < 420).map(([no, from]) => [String(no), String(between('2024-12-20', from, BERLIN))])],
  ['one', "select count(*) as n from ship_order where working_days_between('2024-12-20', ordered_on) between 0 and 5", () => [[String(ORDERS.filter(([, from]) => { const count = between('2024-12-20', from, BERLIN); return count >= 0 && count <= 5 }).length)]]],
  // a time of day counts as the day of it
  ['one', 'select no, working_days_between(booked_at, shipped_on) as days from ship_order where shipped_on is not null and no < 60 order by no', () => shipped(BERLIN).filter(([[no]]) => no < 60).map(([[no], count]) => [String(no), String(count)])],
  // from a row to one of another table
  ['one', 'select count(*) as n, round(avg(working_days_between(o.ordered_on, p.arrived_on)), 6) as days from ship_order o join parcel p on p.order_no = o.no',
    () => [[String(LINES.length), average(LINES.map(([, order, arrived]) => between(ORDERS[order]![1], arrived, BERLIN)))]]],
  // numbers of the map
  ['one', 'select days_to_ship, late_orders, in_time from ship_order', () => { const all = near(shipped(BERLIN)).map(([, count]) => count).filter((count) => count >= 0); return [[average(all), String(all.filter((count) => count > 5).length), average(all.map((count) => (count <= 5 ? 100 : 0)))]] }],
]
/** By the clock of Berlin. The changes of a clock are known for ten years from today, and what comes later goes by its month (`clock.ts`), so the times end there. */
export const EACH_DAY_QUESTIONS: readonly Asked[] = ([['nobody', '', USUAL], ['one', '', BERLIN], ['two', ", 'Day of the shop'", SHOP]] as const).flatMap(([map, name, days]) => [
  [map, `select year(day_on) as y, sum(working_days_between('2000-01-03', day_on${name})) as days from each_day group by 1 order by 1`, () => byYear(days, 2)] as const,
  [map, `select year(day_on) as y, sum(working_days_between('2000-01-03', booked_at${name})) as days from each_day where day_on < '2037-01-01' group by 1 order by 1`, () => byYear(days, 2).filter(([year]) => Number(year) < 2037)] as const,
])
const NUMBERS = {
  'days-to-ship': { title: 'Days to ship', object: 'ship-order', formula: 'average(working_days_between(ordered_on, shipped_on))', where: 'no < 900 and working_days_between(ordered_on, shipped_on) >= 0', unit: 'working days' },
  'late-orders': { title: 'Late orders', object: 'ship-order', formula: 'count(working_days_between(ordered_on, shipped_on) > 5)', where: 'no < 900', unit: 'orders' },
  'in-time': { title: 'In time', object: 'ship-order', formula: '100 * count(working_days_between(ordered_on, shipped_on) <= 5) / count()', where: 'no < 900 and working_days_between(ordered_on, shipped_on) >= 0', unit: '%' },
}
const objectsIn = (place: (table: string) => string, columnOf: (field: string) => string) => {
  const field = (name: string, more: object) => ({ column: columnOf(name), agents_may: ['show', 'group', 'join', 'add_up'], ...more })
  const day = { type: 'string', format: 'date' }
  const questions = { connection: 'c', time_zone: 'UTC', rows: [{ who: 'role:every', all: true }] }
  return {
    'ship-order': {
      title: 'Order', table: place('ship_order'), key: ['no'], questions,
      fields: { no: field('no', { type: 'integer' }), ordered_on: field('ordered_on', day), shipped_on: field('shipped_on', { ...day, nullable: true }), booked_at: field('booked_at', { type: 'string', format: 'date-time' }), kind: field('kind', { type: 'string' }) },
    },
    'each-day': { title: 'Each day', table: place('each_day'), key: ['no'], questions: { ...questions, time_zone: 'Europe/Berlin' }, fields: { no: field('no', { type: 'integer' }), day_on: field('day_on', day), booked_at: field('booked_at', { type: 'string', format: 'date-time' }) } },
    parcel: { title: 'Parcel', table: place('parcel'), key: ['no'], questions, fields: { no: field('no', { type: 'integer' }), order_no: field('order_no', { type: 'integer' }), arrived_on: field('arrived_on', day) } },
  }
}
const LINKS = { 'parcel-of-order': { title: 'brings', from: { object: 'parcel', fields: ['order_no'] }, to: { object: 'ship-order', fields: ['no'] }, many: 'from' } }
export const askableIn = (map: keyof typeof MAPS, place: (table: string) => string, columnOf: (field: string) => string): Askable => {
  const objects = objectsIn(place, columnOf)
  return { ...askableOf({ objects, links: LINKS, numbers: Object.fromEntries(Object.entries(NUMBERS).map(([id, one]) => [id, { id, ...one }])), examples: {}, words: MAPS[map] } as never, Object.keys(objects), () => true), isAcross: true }
}
/** With four digits, as an average of the map has them: a server writes more. */
export const nearly = (rows: unknown[][]): unknown[][] => plainly(rows).map((row) => row.map((cell) => (typeof cell === 'string' && /^-?\d+\.\d{5,}$/.test(cell) ? String(Math.round(Number(cell) * 1e4) / 1e4) : cell)))
export const checked = (question: string, askable: Askable): CheckedQuestion => {
  const found = checkQuestion(question, askable, { today: TODAY, limit: 1000 })
  if (!found.ok) throw new Error(`${question}: ${found.problems[0]!.message}`)
  return found.question
}
export const ROWS = {
  each_day: MOMENTS.map(([no, day, at]) => ({ no, day_on: day, booked_at: at })),
  ship_order: ORDERS.map(([no, ordered, sent, kind]) => ({ no, ordered_on: ordered, shipped_on: sent, booked_at: `${ordered} ${no % 2 === 0 ? '00:00:00' : '23:59:59'}`, kind })),
  parcel: LINES.map(([no, order, arrived]) => ({ no, order_no: order, arrived_on: arrived })),
}

export function workingDaysTests(engine: Engine, start: () => Promise<MeaningsServer>): void {
  const sql = QUESTION_SQL[engine]
  const column = (field: string): string => columnIn(engine as SqlEngine, field)
  let server: MeaningsServer
  let opened: OpenedDatabase
  const tables = new Map<string, QuestionTable['table']>()
  beforeAll(async () => {
    server = await start()
    const isOracle = engine === 'oracle'
    const time = { postgresql: 'timestamp', mysql: 'datetime', mariadb: 'datetime', sqlserver: 'datetime2', oracle: 'timestamp', sap: 'timestamp' }[engine]
    const value = (one: string | number | null, name: string): string =>
      one === null ? 'null' : typeof one === 'number' ? String(one) : isOracle && name.endsWith('_on') ? `date '${one}'` : isOracle && name.endsWith('_at') ? `timestamp '${one}'` : `'${one}'`
    const make = async (table: keyof typeof ROWS, columns: Record<string, string>): Promise<void> => {
      const place = `${sql.quoted(server.schema)}.${sql.quoted(column(table))}`
      await server.run(`create table ${place} (${Object.entries(columns).map(([name, type]) => `${sql.quoted(column(name))} ${type}`).join(', ')})`)
      const rows = ROWS[table].map((row) => Object.entries(row).map(([name, one]) => value(one, name)).join(', '))
      for (let at = 0; at < rows.length; at += 500) await server.run(`insert into ${place} ${isOracle ? rows.slice(at, at + 500).map((row) => `select ${row} from dual`).join(' union all ') : `values ${rows.slice(at, at + 500).map((row) => `(${row})`).join(', ')}`}`)
    }
    await make('ship_order', { no: 'int not null primary key', ordered_on: 'date not null', shipped_on: 'date', booked_at: time, kind: isOracle ? 'varchar2(20)' : 'varchar(20)' })
    await make('parcel', { no: 'int not null primary key', order_no: 'int', arrived_on: 'date' })
    await make('each_day', { no: 'int not null primary key', day_on: 'date not null', booked_at: time })
    opened = typeof server.url === 'string' ? openDatabase({ url: server.url, name: 'made-up' })! : server.url()
    const found = await opened.reader.describe(['ship_order', 'parcel', 'each_day'].map((name) => ({ schema: server.schema, name: column(name) })))
    expect(found.notRead).toEqual([])
    for (const table of found.tables) tables.set(table.name, table)
  }, 300_000)
  afterAll(async () => { await opened?.close(); await server?.close() }, 60_000)

  const ask = async (map: keyof typeof MAPS, query: string, zone = 'UTC'): Promise<unknown[][]> => {
    const askable = askableIn(map, (table) => `x.${column(table)}`, column)
    const question = checked(query, askable)
    const own = (id: string) => askable.tables.find((one) => one.id === id)!
    const asked: WrittenQuestion = writeQuestion(sql, question, new Map(everyTableOf(question).map(({ as, id }) => [as, { alias: as, fields: own(id).fields, table: tables.get(own(id).place.slice(2))!, clocks: { from: 'UTC', to: zone }, seen: null }])), { today: TODAY, person: { id: 'p', email: 'p@acme.test' } })
    const text = asked.parts.map((part) => (typeof part === 'string' ? part : sql.place(part + 1))).join('')
    const rows = await opened.connection.query(text, asked.values)
    return rows.map((row) => asked.read(asked.names.map((one) => { const cell = row[one] ?? row[one.toUpperCase()]; return cell === null || cell === undefined ? null : String(cell) })) as unknown[])
  }

  describe(`working days, on ${engine}`, () => {
    test('each question counts them as somebody does who goes through the calendar', async () => {
      // the made-up SAP keeps a time as a text
      for (const [map, question, wanted] of WORKING_DAY_QUESTIONS) if (engine !== 'sap' || !question.includes('booked_at')) expect([map, question, nearly(await ask(map, question))]).toEqual([map, question, nearly(wanted())])
    }, 300_000)

    test('each day of forty years, and the first second and the last one of each by the clock of the company', async () => {
      for (const [map, question, wanted] of EACH_DAY_QUESTIONS) if (engine !== 'sap' || !question.includes('booked_at')) expect([map, question, await ask(map, question, 'Europe/Berlin')]).toEqual([map, question, wanted()])
    }, 300_000)
  })
}
