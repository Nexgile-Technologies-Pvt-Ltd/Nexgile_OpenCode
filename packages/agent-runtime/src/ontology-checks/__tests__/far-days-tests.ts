/**
 * Days that are none: "valid until 31.12.9999", `infinity`, 01.01.0001 where nobody has entered one, "0000-00-00" of MySQL, and the year 22 of somebody who has typed 01.03.22. They stand in nearly every
 * table that has grown for some years, and one of them must not end a question, move to another year by the clock of the company, or count as a day that it is not.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { SqlEngine } from '@nexgile/agent-ontology/from-sql'
import { QUESTION_SQL, writeQuestion, type QuestionTable } from '@nexgile/agent-ontology/questions'
import { askableOf, checkQuestion, type Askable, type CheckedQuestion } from '@nexgile/agent-spec/asked'
import { openDatabase } from '../../connectors/sql/index.ts'
import type { OpenedDatabase } from '../../sql-reader/index.ts'
import { columnIn, FIGURES_TODAY } from '../../testing/figures.ts'
import type { MeaningsServer } from './meanings-tests.ts'

type Engine = Extract<SqlEngine, 'postgresql' | 'mysql' | 'mariadb' | 'sqlserver' | 'oracle'>
export const COLUMNS = ['day', 'at', 'exact'] as const
export type FarColumn = (typeof COLUMNS)[number]
export interface Zones { from: string; to: string }
/** A day alone, a time by the clock of the database, and one that knows its zone, which is UTC here. */
const TYPES: Record<Engine, Record<FarColumn, string>> = {
  postgresql: { day: 'date', at: 'timestamp', exact: 'timestamptz' },
  mysql: { day: 'date', at: 'datetime', exact: 'timestamp null' },
  mariadb: { day: 'date', at: 'datetime', exact: 'timestamp null' },
  sqlserver: { day: 'date', at: 'datetime2', exact: 'datetimeoffset' },
  oracle: { day: 'date', at: 'timestamp', exact: 'timestamp with time zone' },
}

const [FIRST, LAST] = ['0001-01-01', '9999-12-31']
/** The rows by their number. Null: nobody has entered anything. */
export const KEPT: Readonly<Record<number, string | null>> = {
  1: '2027-03-15 10:00:00', 2: `${LAST} 23:59:59`, 3: `${FIRST} 00:00:00`, 4: null, 5: `${LAST} 00:00:00`, 6: '9999-12-30 23:30:00', 7: '0001-01-02 12:00:00', 8: '2027-03-15 23:30:00', 9: '2026-07-01 01:00:00', 10: '0022-03-01 12:00:00',
}
/** What only some systems have, and what it counts as. */
export const BEYOND: Readonly<Record<number, { counts: string }>> = { 11: { counts: `${LAST} 23:59:59` }, 12: { counts: `${FIRST} 00:00:00` }, 13: { counts: `${LAST} 23:59:59` }, 14: { counts: `${FIRST} 00:00:00` } }
const BEYOND_POSTGRESQL: Readonly<Record<number, string>> = { 11: 'infinity', 12: '-infinity', 13: '12000-06-01 10:00:00', 14: '0044-03-15 10:00:00 BC' }
const ZERO = 15

/** By how many minutes these clocks are ahead of UTC on the days above. */
function ahead(zone: string, day: string): number {
  const isSummer = day === '2026-07-01' || (zone === 'America/New_York' && day === '2027-03-15')
  return { UTC: 0, 'Asia/Tokyo': 540, 'Europe/Berlin': isSummer ? 120 : 60, 'America/New_York': isSummer ? -240 : -300 }[zone]!
}
export const ZONES: readonly Zones[] = [{ from: 'UTC', to: 'UTC' }, { from: 'UTC', to: 'Europe/Berlin' }, { from: 'UTC', to: 'America/New_York' }, { from: 'Asia/Tokyo', to: 'America/New_York' }]

const dayNumber = (day: string): number => Date.parse(`${day}T00:00:00Z`) / 86_400_000
/** What somebody reads in this column, counted by hand: `2027-03-15 11:00`, or `2027-03-15` of a day alone. */
export function shownIn(kept: string | null, column: FarColumn, { from, to }: Zones): string | null {
  if (kept === null) return null
  const [day, time] = kept.split(' ') as [string, string]
  if (column === 'day') return day
  if (day === FIRST || day === LAST) return `${day} ${time.slice(0, 5)}`
  const moved = ahead(to, day) - (column === 'at' ? ahead(from, day) : 0)
  return new Date(Date.parse(`${day}T${time}Z`) + moved * 60_000).toISOString().slice(0, 16).replace('T', ' ')
}

interface Asked {
  query: string
  /** The lines in any order, each with `|` between its cells. */
  lines: string[]
}
const cell = (value: string | number | null): string => String(value ?? '')
function grouped(values: Array<string | number | null>): string[] {
  const counts = new Map<string, number>()
  for (const value of values) counts.set(cell(value), (counts.get(cell(value)) ?? 0) + 1)
  return [...counts].map(([value, count]) => `${value}|${count}`)
}
/** The year and the week of a day, as calendars write them. */
function weekOf(day: string): string {
  const thursday = Math.floor((dayNumber(day) + 3) / 7) * 7
  const year = new Date(thursday * 86_400_000).toISOString().slice(0, 4)
  return `${year}-W${String(Math.floor((thursday - dayNumber(`${year}-01-01`)) / 7) + 1).padStart(2, '0')}`
}
/** `isOldCalendar`: what was before 1582 has other days of the week, so nobody compares them. */
export function askedOf(column: FarColumn, rows: ReadonlyMap<number, string | null>, { isOldCalendar = false } = {}): Asked[] {
  const all = [...rows]
  const days = all.map(([no, shown]): [number, string | null] => [no, shown?.slice(0, 10) ?? null])
  const there = days.flatMap(([, day]) => day ?? []).sort()
  const byPart = (ask: string, of: (day: string) => string | number, since = ''): Asked => ({
    query: `select ${ask} as part, count(*) as n from far${since && ` where ${column} >= '${since}' or ${column} is null`} group by ${ask}`,
    lines: grouped(days.flatMap(([, day]) => (day === null ? [null] : day >= since ? [of(day)] : []))),
  })
  const since = isOldCalendar ? '1900-01-01' : ''
  const where = (condition: string, fits: (day: string | null) => boolean): Asked => ({ query: `select row_no from far where ${condition}`, lines: days.filter(([, day]) => fits(day)).map(([no]) => String(no)) })
  const number = (day: string, from: number, to: number) => Number(day.slice(from, to))
  return [
    // the clock of the world was another one before there were zones, by some minutes
    { query: `select row_no, ${column} from far where ${column} >= '1990-01-01' and ${column} < '${LAST}'`, lines: all.filter(([, shown]) => shown !== null && shown >= '1990' && shown < LAST).map(([no, shown]) => `${no}|${shown}`) },
    { query: `select row_no, ${column} from far where ${column} = '${LAST}' or ${column} = '${FIRST}'`, lines: all.filter(([, shown]) => shown !== null && (shown >= LAST || shown < '0001-01-02')).map(([no, shown]) => `${no}|${shown}`) },
    { query: `select count(*) as a, count(${column}) as b, count(distinct ${column}) as c, min(${column}) as d, max(${column}) as e from far`, lines: [[all.length, there.length, new Set(there).size, there[0]!, there.at(-1)!].join('|')] },
    { query: `select row_no, date_trunc('day', ${column}) as day from far order by ${column} desc`, lines: days.map(([no, day]) => `${no}|${cell(day)}`) },
    byPart(`date_trunc('day', ${column})`, (day) => day),
    byPart(`date_trunc('week', ${column})`, weekOf, since),
    byPart(`date_trunc('month', ${column})`, (day) => day.slice(0, 7)),
    byPart(`date_trunc('quarter', ${column})`, (day) => `${day.slice(0, 4)}-Q${Math.ceil(number(day, 5, 7) / 3)}`),
    byPart(`date_trunc('year', ${column})`, (day) => day.slice(0, 4)),
    byPart(`month(${column})`, (day) => number(day, 5, 7)),
    byPart(`weekday(${column})`, (day) => new Date(`${day}T00:00:00Z`).getUTCDay() || 7, since),
    where(`${column} is null`, (day) => day === null),
    where(`${column} is not null`, (day) => day !== null),
    ...[FIRST, '0001-01-02', '2027-03-15', '9999-12-30', LAST].flatMap((other) => [
      where(`${column} = '${other}'`, (day) => day === other),
      where(`${column} <> '${other}'`, (day) => day !== other),
      where(`${column} < '${other}'`, (day) => day !== null && day < other),
      where(`${column} <= '${other}'`, (day) => day !== null && day <= other),
      where(`${column} > '${other}'`, (day) => day !== null && day > other),
      where(`${column} >= '${other}'`, (day) => day !== null && day >= other),
      where(`not (${column} < '${other}')`, (day) => day === null || day >= other),
      where(`not (${column} >= '${other}')`, (day) => day === null || day < other),
    ]),
    // still valid today
    where(`${column} > current_date or ${column} is null`, (day) => day === null || day > FIGURES_TODAY),
    { query: `select row_no, days_between(${column}, current_date) as days from far where ${column} is null or ${column} >= '1900-01-01'`, lines: days.filter(([, day]) => day === null || day >= '1900').map(([no, day]) => `${no}|${day === null ? '' : dayNumber(FIGURES_TODAY) - dayNumber(day)}`) },
  ]
}
/** The questions whose answer is another one, and both answers. */
export async function wrongAmong(asked: readonly Asked[], ask: (query: string) => Promise<string[]>): Promise<unknown[]> {
  const wrong: unknown[] = []
  for (const { query, lines } of asked) {
    const answer = await ask(query).catch((error: unknown) => [`ended with: ${(error as Error).message.slice(0, 200)}`])
    if (answer.toSorted().join('\n') !== lines.toSorted().join('\n')) wrong.push({ query, right: lines.toSorted(), answer: answer.toSorted() })
  }
  return wrong
}

const field = (format?: 'date' | 'date-time'): Record<string, unknown> => ({ type: format ? 'string' : 'integer', ...(format && { format }), nullable: true, agents_may: ['show', 'group'] })
/** The map of the table. `named`: what the database calls a column. */
export function askableFar(table: string, named: (field: string) => string): { askable: Askable; check: (query: string) => CheckedQuestion } {
  const fields = Object.fromEntries(Object.entries({ row_no: field(), day: field('date'), at: field('date-time'), exact: field('date-time') }).map(([name, of]) => [name, { ...of, column: named(name) }]))
  const far = { title: 'Far', table, key: ['row_no'], fields, questions: { connection: 'c', time_zone: 'UTC', rows: [{ who: 'all', all: true }] } }
  const askable = askableOf({ objects: { far }, links: {}, numbers: {}, examples: {} } as never, ['far'], () => true)
  return {
    askable,
    check: (query) => {
      const found = checkQuestion(query, askable, { today: FIGURES_TODAY, limit: 100 })
      if (!found.ok) throw new Error(`${query}: ${found.problems[0]!.message}`)
      return found.question
    },
  }
}

export function farDaysTests(engine: Engine, start: () => Promise<MeaningsServer>): void {
  const sql = QUESTION_SQL[engine]
  const name = columnIn(engine, 'far_days')
  const isMysql = engine === 'mysql' || engine === 'mariadb'
  const { askable, check } = askableFar(`x.${name}`, (column) => columnIn(engine, column))
  /** What stands in a row. The times of MySQL that know their zone end in the year 2038. */
  const keptIn = (no: number, column: FarColumn): string | null => {
    const kept = BEYOND[no]?.counts ?? KEPT[no] ?? null
    return isMysql && column === 'exact' && !/^20[0-3]/.test(kept ?? '') ? null : kept
  }
  const numbers = [...Object.keys(KEPT), ...(engine === 'postgresql' ? Object.keys(BEYOND) : []), ...(isMysql ? [ZERO] : [])].map(Number)
  const literal = (no: number, column: FarColumn): string => {
    const kept = (engine === 'postgresql' && BEYOND_POSTGRESQL[no]) || (no === ZERO ? '0000-00-00 00:00:00' : keptIn(no, column))
    if (kept === null) return 'null'
    if (engine === 'oracle') return column === 'day' ? `date '${kept.slice(0, 10)}'` : `timestamp '${kept}${column === 'exact' ? ' +00:00' : ''}'`
    if (column === 'day') return `'${/^\d{4}-/.test(kept) ? kept.slice(0, 10) + (kept.endsWith('BC') ? ' BC' : '') : kept.split(' ')[0]}'`
    return `'${kept}${column === 'exact' && !isMysql && !kept.includes('infinity') && !kept.endsWith('BC') ? '+00:00' : ''}'`
  }

  describe(`days that are none on a real ${engine}`, () => {
    let server: MeaningsServer
    let opened: OpenedDatabase
    let table: QuestionTable['table']
    beforeAll(async () => {
      server = await start()
      const place = `${sql.quoted(server.schema)}.${sql.quoted(name)}`
      const quoted = (column: string): string => sql.quoted(columnIn(engine, column))
      await server.run(`create table ${place} (${quoted('row_no')} int, ${COLUMNS.map((column) => `${quoted(column)} ${TYPES[engine][column]}`).join(', ')})`)
      for (const no of numbers) {
        const row = `insert into ${place} values (${no}, ${COLUMNS.map((column) => literal(no, column)).join(', ')})`
        await server.run(no === ZERO ? `set session sql_mode = ''; ${row}; set session sql_mode = default` : row)
      }
      for (const column of COLUMNS) await server.run(`create index ${engine === 'oracle' ? `"${server.schema}".` : ''}far_by_${column} on ${place} (${quoted(column)})`)
      opened = openDatabase({ url: server.url as string, name: 'made-up' })!
      const found = await opened.reader.describe([{ schema: server.schema, name }])
      expect(found.notRead).toEqual([])
      table = found.tables[0]!
    }, 240_000)
    afterAll(async () => {
      await opened?.close()
      await server?.close()
    }, 60_000)

    const ask = async (query: string, clocks: Zones): Promise<string[]> => {
      const question = check(query)
      const written = writeQuestion(sql, question, new Map(question.tables.map(({ as }) => [as, { alias: as, fields: askable.tables[0]!.fields, table, clocks, seen: null }])), { today: FIGURES_TODAY })
      const lines = await opened.connection.query(written.parts.map((part) => (typeof part === 'string' ? part : sql.place(part + 1))).join(''), written.values)
      return lines.map((line) => written.read(written.names.map((one) => { const value = (line as Record<string, unknown>)[one]; return value === null || value === undefined ? null : String(value) })).map((value) => cell(value)).join('|'))
    }

    for (const zones of ZONES) {
      test(`each question gives what somebody counts by hand, with the clock of ${zones.from} in the database and that of ${zones.to} in the company`, async () => {
        for (const column of COLUMNS) {
          const rows = new Map(numbers.map((no) => [no, shownIn(no === ZERO ? null : keptIn(no, column), column, zones)]))
          expect({ column, wrong: await wrongAmong(askedOf(column, rows, { isOldCalendar: engine === 'oracle' }), (query) => ask(query, zones)) }).toEqual({ column, wrong: [] })
        }
      }, 120_000)
    }

    test('the newest and the oldest rows, the first week of all, and the hours to a day without an end', async () => {
      const zones = { from: 'UTC', to: 'Europe/Berlin' }
      const days = async (query: string): Promise<string[]> => (await ask(query, zones)).slice(0, 2)
      expect(await days("select date_trunc('day', at) as day from far order by at desc limit 2")).toEqual([LAST, LAST])
      expect(await days("select date_trunc('day', at) as day from far order by at limit 2")).toEqual([FIRST, engine === 'postgresql' ? FIRST : '0001-01-02'])
      expect(await ask(`select date_trunc('week', day) as week, count(*) as n from far where day = '${FIRST}' group by date_trunc('week', day)`, zones)).toEqual([`0001-W01|${engine === 'postgresql' ? 3 : 1}`])
      expect(await ask(`select row_no, minutes_between(at, exact) as m from far where row_no <= ${isMysql ? 1 : 10} and at is not null`, { from: 'UTC', to: 'Europe/Berlin' })).toEqual((isMysql ? [1] : [1, 2, 3, 5, 6, 7, 8, 9, 10]).map((no) => `${no}|0`))
    }, 60_000)
  })
}
