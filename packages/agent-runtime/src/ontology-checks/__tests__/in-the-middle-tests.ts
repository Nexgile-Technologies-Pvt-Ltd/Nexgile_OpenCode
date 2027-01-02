/**
 * The one in the middle and nine of ten of each group (#2215). No two databases have the same function for it and some have none, so each is asked for how often each value is there, on a real server, and the
 * answer is the one that somebody gets who puts all rows in order and counts.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { SqlEngine } from '@nexgile/agent-ontology/from-sql'
import { QUESTION_SQL, writeQuestion, type QuestionTable, type WrittenQuestion } from '@nexgile/agent-ontology/questions'
import { type Askable, askableOf, type CheckedQuestion, checkQuestion, everyTableOf, withEveryValue, workOnLines } from '@nexgile/agent-spec/asked'
import { openDatabase } from '../../connectors/sql/index.ts'
import type { OpenedDatabase } from '../../sql-reader/index.ts'
import { columnIn } from '../../testing/figures.ts'
import type { MeaningsServer } from './meanings-tests.ts'

type Engine = Extract<SqlEngine, 'postgresql' | 'mysql' | 'mariadb' | 'sqlserver' | 'oracle'> | 'sap'
const TODAY = '2027-01-02'
const later = (day: string, days: number): string => new Date(Date.parse(day) + days * 86_400_000).toISOString().slice(0, 10)

interface Ticket { no: number; team: string | null; kind: string; customer: number; minutes: number | null; amount: number | null; opened_on: string; closed_on: string | null }
/** Most of them are answered within a day, and some lie for weeks. `amount` in cents, with a loss and a nothing among them. */
const TICKETS: readonly Ticket[] = (() => {
  let seed = 20_270_102
  const next = (below: number): number => { seed = (seed * 48_271) % 2_147_483_647; return seed % below }
  return Array.from({ length: 701 }, (_, no): Ticket => {
    const opened = later('2026-01-05', next(330))
    const days = next(12) === 0 ? 20 + next(60) : next(4)
    return {
      no, team: [null, 'north', 'south', 'west', 'north', 'south', 'north'][next(7)]!, kind: ['mail', 'phone', 'shop'][next(3)]!, customer: next(40), minutes: next(9) === 0 ? null : days > 15 ? days * 1_440 + next(900) : 5 + next(60) * 10,
      amount: next(8) === 0 ? null : next(30) === 0 ? -next(900_000) : next(5) === 0 ? 100_000 + next(9_000_000) : next(40) * 250, opened_on: opened, closed_on: next(7) === 0 ? null : later(opened, days),
    }
  })
})()
const CUSTOMERS = Array.from({ length: 38 }, (_, no) => ({ no, segment: ['key', 'web', 'store'][no % 3]! }))
export const MIDDLE_ROWS = { ticket: TICKETS, buyer: CUSTOMERS }

type Value = number | null | undefined
/** As `percentile_cont` of the standard says it, and with `isOne` as `percentile_disc`. */
function share(all: readonly Value[], at: number, isOne = false): number | null {
  const there = all.filter((one) => one != null).sort((a, b) => a - b)
  if (there.length === 0) return null
  if (isOne) return there[Math.ceil(Number((at * there.length).toFixed(9))) - 1]!
  const place = Number((at * (there.length - 1)).toFixed(9))
  const low = Math.floor(place)
  return there[low]! + ((there[low + 1] ?? there[low]!) - there[low]!) * (place - low)
}
const sum = (all: readonly Value[]): number => all.reduce((total: number, one) => total + (one ?? 0), 0)
const average = (all: readonly Value[]): number | null => { const there = all.filter((one) => one != null); return there.length === 0 ? null : sum(there) / there.length }
const most = (all: readonly Value[]): number | null => share(all, 1, true)
const daysOf = ({ opened_on: from, closed_on: to }: Ticket): number | null => (to === null ? null : (Date.parse(to) - Date.parse(from)) / 86_400_000)
const euros = ({ amount }: Ticket): number | null => (amount === null ? null : amount / 100)
const by = <K>(key: (one: Ticket) => K, all: readonly Ticket[] = TICKETS): Array<[K, Ticket[]]> => [...Map.groupBy(all, key)]
const MINUTES = (one: Ticket): number | null => one.minutes

type Cell = string | number | null
/** Each question, and what somebody counts who has the rows in their hands. The lines come in any order, unless the question names one. */
export const MIDDLE_QUESTIONS: ReadonlyArray<readonly [question: string, wanted: () => Cell[][], isInOrder?: true]> = [
  ['select median(minutes) as m from ticket', () => [[share(TICKETS.map(MINUTES), 0.5)]]],
  ['select count(*) as n, median(minutes) as m, avg(minutes) as a, percentile_cont(0.9) within group (order by minutes) as nine, percentile_disc(0.9) within group (order by minutes) as one from ticket',
    () => { const all = TICKETS.map(MINUTES); return [[701, share(all, 0.5), average(all), share(all, 0.9), share(all, 0.9, true)]] }],
  ['select team, median(minutes) as m, avg(minutes) as a, percentile_disc(0.95) within group (order by minutes) as late, count(*) as n, count(minutes) as answered, max(minutes) as longest, min(minutes) as least, sum(amount) as total from ticket group by team',
    () => by(({ team }) => team).map(([team, of]) => { const all = of.map(MINUTES); return [team, share(all, 0.5), average(all), share(all, 0.95, true), of.length, all.filter((one) => one !== null).length, most(all), -most(all.map((one) => one && -one))!, sum(of.map(euros))] })],
  ["select kind, median(amount) as m, median(amount) filter (where team = 'north') as north, percentile_cont(0.1) within group (order by amount) as low from ticket group by kind order by kind",
    () => by(({ kind }) => kind).sort(([a], [b]) => (a < b ? -1 : 1)).map(([kind, of]) => [kind, share(of.map(euros), 0.5), share(of.filter(({ team }) => team === 'north').map(euros), 0.5), share(of.map(euros), 0.1)]), true],
  ["select date_trunc('month', opened_on) as month, median(days_between(opened_on, closed_on)) as days, percentile_cont(0.9) within group (order by days_between(opened_on, closed_on)) as nine from ticket where kind <> 'shop' group by 1",
    () => by(({ opened_on: day }) => day.slice(0, 7), TICKETS.filter(({ kind }) => kind !== 'shop')).map(([month, of]) => [month, share(of.map(daysOf), 0.5), share(of.map(daysOf), 0.9)])],
  // the first ones of an order that no database could make, and only some of the groups
  ["select date_trunc('month', opened_on) as month, percentile_cont(0.75) within group (order by minutes) as m, count(*) as n from ticket group by 1 having median(minutes) > 250 and count(*) > 50 order by 2 desc limit 4",
    () => by(({ opened_on: day }) => day.slice(0, 7)).filter(([, of]) => share(of.map(MINUTES), 0.5)! > 250 && of.length > 50).map(([month, of]): Cell[] => [month, share(of.map(MINUTES), 0.75), of.length]).sort((a, b) => Number(b[1]) - Number(a[1])).slice(0, 4), true],
  ['select kind, count(distinct customer) as customers, count(distinct amount) as amounts, median(amount) as m from ticket group by kind',
    () => by(({ kind }) => kind).map(([kind, of]) => [kind, new Set(of.map(({ customer }) => customer)).size, new Set(of.flatMap(({ amount }) => amount ?? [])).size, share(of.map(euros), 0.5)])],
  // what is worked out in each row, also with a division
  ['select median(amount * 2 - minutes) as m, avg(amount / 3) as a, median(amount / 3) as third, sum(amount * 2) as s from ticket',
    () => { const both = TICKETS.map((one) => (one.amount === null || one.minutes === null ? null : one.amount / 50 - one.minutes)); return [[share(both, 0.5), average(TICKETS.map(euros))! / 3, share(TICKETS.map(euros), 0.5)! / 3, sum(TICKETS.map(euros)) * 2]] }],
  ['select kind, percentile_cont(0.9) within group (order by minutes) / median(minutes) as times, 100 * count(*) filter (where minutes <= 240) / count(*) as share from ticket group by kind',
    () => by(({ kind }) => kind).map(([kind, of]) => [kind, share(of.map(MINUTES), 0.9)! / share(of.map(MINUTES), 0.5)!, (100 * of.filter(({ minutes }) => minutes !== null && minutes <= 240).length) / of.length])],
  ['select b.segment, median(t.amount) as m, avg(t.amount) as a from ticket t join buyer b on t.customer = b.no group by b.segment',
    () => by(({ customer }) => customer % 3, TICKETS.filter(({ customer }) => customer < 38)).map(([at, of]) => [['key', 'web', 'store'][at]!, share(of.map(euros), 0.5), average(of.map(euros))])],
  ["select case when customer < 10 then 'first' else 'others' end as who, year(opened_on) as y, median(minutes) as m from ticket group by 1, 2", () => by(({ customer }) => (customer < 10 ? 'first' : 'others')).map(([who, of]) => [who, 2026, share(of.map(MINUTES), 0.5)])],
  ['select team, min(opened_on) as first, max(closed_on) as last, median(minutes) as m from ticket group by team',
    () => by(({ team }) => team).map(([team, of]) => [team, of.map(({ opened_on: day }) => day).sort()[0]!, of.flatMap(({ closed_on: day }) => day ?? []).sort().at(-1)!, share(of.map(MINUTES), 0.5)])],
  // the two ends, places close to them, and groups with one row or a few
  ['select team, percentile_cont(0.0001) within group (order by amount) as least, percentile_disc(0.001) within group (order by amount) as first, percentile_cont(0.123456) within group (order by amount) as low, percentile_cont(0.9999) within group (order by amount) as most, percentile_disc(0.999) within group (order by amount) as last from ticket group by team',
    () => by(({ team }) => team).map(([team, of]) => { const all = of.map(euros); return [team, share(all, 0.0001), share(all, 0.001, true), share(all, 0.123456), share(all, 0.9999), share(all, 0.999, true)] })],
  ['select customer, kind, median(amount) as m, percentile_cont(0.9) within group (order by amount) as nine, percentile_disc(0.25) within group (order by amount) as low, sum(amount) as s, min(minutes) as quick, count(*) as n from ticket group by customer, kind',
    () => by(({ customer, kind }) => `${customer} ${kind}`).map(([, of]) => { const all = of.map(euros); return [of[0]!.customer, of[0]!.kind, share(all, 0.5), share(all, 0.9), share(all, 0.25, true), sum(all), share(of.map(MINUTES), 0), of.length] })],
  // no row at all, and no value in any of them
  ["select median(minutes) as m, count(*) as n, sum(amount) as s, avg(amount) as a from ticket where team = 'nobody'", () => [[null, 0, 0, null]]],
  ["select team, median(minutes) as m from ticket where team = 'nobody' group by team", () => []],
  ['select kind, median(minutes) as m, sum(amount) as s, avg(minutes) as a from ticket where minutes is null group by kind', () => by(({ kind }) => kind, TICKETS.filter(({ minutes }) => minutes === null)).map(([kind, of]) => [kind, null, sum(of.map(euros)), null])],
  // and what is made of these lines
  ['select max(m) as most, count(*) as teams from (select team, median(amount) as m from ticket where team is not null group by team)', () => { const all = by(({ team }) => team).filter(([team]) => team !== null).map(([, of]) => share(of.map(euros), 0.5)); return [[most(all), all.length]] }],
]

/** How many groups each of them has, and of how many places a source has to tell. A place has one value or the two between which it lies, and what is before, between and behind them comes together. */
export const MIDDLE_LINES: ReadonlyArray<readonly [question: string, groups: number, places: number]> = [
  ['select median(amount) as m, sum(amount) as s, count(*) as n from ticket', 1, 1],
  ['select team, median(amount) as m, avg(amount) as a from ticket group by team', 4, 1],
  ["select team, kind, median(amount) as m, percentile_disc(0.9) within group (order by amount) as nine, median(amount) filter (where customer < 20) as first from ticket group by team, kind", 12, 3],
]
/** The lines of a group: with nothing in the value, before the first place, and for each place its two values and what is behind them. */
export const mostLines = (groups: number, places: number): number => groups * (2 + 3 * places)

const objectsIn = (place: (table: string) => string, columnOf: (field: string) => string) => {
  const field = (name: string, more: object) => ({ column: columnOf(name), agents_may: ['show', 'group', 'join', 'add_up'], ...more })
  const [whole, day] = [{ type: 'integer' }, { type: 'string', format: 'date' }]
  const questions = { connection: 'c', time_zone: 'UTC', rows: [{ who: 'role:every', all: true }] }
  return {
    ticket: {
      title: 'Ticket', table: place('ticket'), key: ['no'], questions,
      fields: {
        no: field('no', whole), team: field('team', { type: 'string', nullable: true }), kind: field('kind', { type: 'string' }), customer: field('customer', whole), minutes: field('minutes', { ...whole, nullable: true }),
        amount: field('amount', { type: 'string', format: 'decimal', unit: 'EUR', nullable: true }), opened_on: field('opened_on', day), closed_on: field('closed_on', { ...day, nullable: true }),
      },
    },
    buyer: { title: 'Buyer', table: place('buyer'), key: ['no'], questions, fields: { no: field('no', whole), segment: field('segment', { type: 'string' }) } },
  }
}
const LINKS = { 'ticket-of': { title: 'writes', from: { object: 'ticket', fields: ['customer'] }, to: { object: 'buyer', fields: ['no'] }, many: 'from' } }
export const middleAskable = (place: (table: string) => string, columnOf: (field: string) => string): Askable => {
  const objects = objectsIn(place, columnOf)
  return { ...askableOf({ objects, links: LINKS, numbers: {}, examples: {} } as never, Object.keys(objects), () => true), isAcross: true }
}
/** What the database is asked for. `workOnLines` makes the answer of its lines. */
export const middleAsked = (question: string, askable: Askable): CheckedQuestion => {
  const found = checkQuestion(question, askable, { today: TODAY, limit: 1000, overLines: 50_000 })
  if (!found.ok) throw new Error(`${question}: ${found.problems[0]!.message}`)
  return found.toAsk
}
// half a cent goes away from zero, also where a number of JavaScript lies a little below it
const rounded = (cell: Cell | undefined): string | null => (cell == null ? null : typeof cell === 'string' && !/^-?\d+(?:\.\d+)?$/.test(cell) ? cell : String((Math.sign(Number(cell)) * Math.round(Math.abs(Number(cell)) * 100 + 1e-6)) / 100))
/** With two digits, which is what an answer has for an amount. */
export const middleSaid = (rows: ReadonlyArray<ReadonlyArray<Cell | undefined>>, isInOrder = false): Array<Array<string | null>> => {
  const all = rows.map((row) => row.map(rounded))
  return isInOrder ? all : all.sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1))
}

export function inTheMiddleTests(engine: Engine, start: () => Promise<MeaningsServer>): void {
  const sql = QUESTION_SQL[engine]
  const column = (field: string): string => columnIn(engine as SqlEngine, field)
  const askable = middleAskable((table) => `x.${column(table)}`, column)
  let server: MeaningsServer
  let opened: OpenedDatabase
  const tables = new Map<string, QuestionTable['table']>()
  beforeAll(async () => {
    server = await start()
    const isOracle = engine === 'oracle'
    const text = isOracle ? 'varchar2(20)' : 'varchar(20)'
    const value = (one: string | number | null, name: string): string => (one === null ? 'null' : name === 'amount' ? (Number(one) / 100).toFixed(2) : typeof one === 'number' ? String(one) : isOracle && name.endsWith('_on') ? `date '${one}'` : `'${one}'`)
    const make = async (table: keyof typeof MIDDLE_ROWS, columns: Record<string, string>): Promise<void> => {
      const place = `${sql.quoted(server.schema)}.${sql.quoted(column(table))}`
      await server.run(`create table ${place} (${Object.entries(columns).map(([name, type]) => `${sql.quoted(column(name))} ${type}`).join(', ')})`)
      const rows = MIDDLE_ROWS[table].map((row) => Object.entries(row).map(([name, one]) => value(one as string | number | null, name)).join(', '))
      for (let at = 0; at < rows.length; at += 500) await server.run(`insert into ${place} ${isOracle ? rows.slice(at, at + 500).map((row) => `select ${row} from dual`).join(' union all ') : `values ${rows.slice(at, at + 500).map((row) => `(${row})`).join(', ')}`}`)
    }
    await make('ticket', { no: 'int not null primary key', team: text, kind: text, customer: 'int', minutes: 'int', amount: isOracle ? 'number(12,2)' : 'decimal(12,2)', opened_on: 'date not null', closed_on: 'date' })
    await make('buyer', { no: 'int not null primary key', segment: text })
    opened = typeof server.url === 'string' ? openDatabase({ url: server.url, name: 'made-up' })! : server.url()
    const found = await opened.reader.describe(['ticket', 'buyer'].map((name) => ({ schema: server.schema, name: column(name) })))
    expect(found.notRead).toEqual([])
    for (const table of found.tables) tables.set(table.name, table)
  }, 300_000)
  afterAll(async () => { await opened?.close(); await server?.close() }, 60_000)

  const ask = async (query: string, isEvery = false): Promise<{ rows: Array<Array<string | null>>; lines: number }> => {
    const asks = middleAsked(query, askable)
    const question = isEvery ? withEveryValue(asks) : asks
    const own = (id: string) => askable.tables.find((one) => one.id === id)!
    const asked: WrittenQuestion = writeQuestion(sql, question, new Map(everyTableOf(question).map(({ as, id }) => [as, { alias: as, fields: own(id).fields, table: tables.get(own(id).place.slice(2))!, clocks: { from: 'UTC', to: 'UTC' }, seen: null }])), { today: TODAY, person: { id: 'p', email: 'p@acme.test' } })
    const text = asked.parts.map((part) => (typeof part === 'string' ? part : sql.place(part + 1))).join('')
    const rows = await opened.connection.query(text, asked.values)
    const lines = rows.map((row) => asked.read(asked.names.map((one) => { const cell = row[one] ?? row[one.toUpperCase()]; return cell === null || cell === undefined ? null : String(cell) })))
    return { rows: workOnLines(question, lines, false).rows, lines: lines.length }
  }

  test(`the one in the middle and nine of ten of each group are those of whoever puts all rows in order, on ${engine}`, async () => {
    for (const [question, wanted, isInOrder] of MIDDLE_QUESTIONS) for (const isEvery of [false, true]) {
      expect([question, middleSaid((await ask(question, isEvery)).rows, isInOrder)]).toEqual([question, middleSaid(wanted(), isInOrder)])
    }
  }, 300_000)
  test(`of each group a few lines come, however many different amounts it has, on ${engine}`, async () => {
    for (const [question, groups, places] of MIDDLE_LINES) {
      const [every, few] = [await ask(question, true), await ask(question)]
      expect([question, few.rows, few.lines <= mostLines(groups, places), every.lines > 1.5 * few.lines]).toEqual([question, every.rows, true, true])
    }
  }, 300_000)
  // where the database has the function itself, it says the same of each group
  if (engine === 'postgresql') test('as percentile_cont and percentile_disc of PostgreSQL itself', async () => {
    for (const [function_, at] of [['cont', '0.5'], ['cont', '0.9'], ['cont', '0.333'], ['disc', '0.5'], ['disc', '0.9'], ['disc', '0.01']] as const) for (const value of ['minutes', 'amount', 'amount * minutes']) {
      const own = `percentile_${function_}(${at}) within group (order by ${value})`
      const rows = await opened.connection.query(`select team, (${own.replace(/amount|minutes/g, (name) => `${sql.quoted(column(name))}::numeric`)})::text as m from ${sql.quoted(server.schema)}.${sql.quoted(column('ticket'))} group by team`, [])
      expect([own, middleSaid((await ask(`select team, ${own} as m from ticket group by team`)).rows)]).toEqual([own, middleSaid(rows.map((row) => [row.team as string | null, row.m as string | null]))])
    }
  })
}
