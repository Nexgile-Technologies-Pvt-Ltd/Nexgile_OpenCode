/**
 * What is asked about the keys of a table: how many there are, and some of them. One file for each database that is asked in SQL.
 *
 * The keys that come back stay in memory and are compared there. They stand in no message, and whoever calls this gives on only what was counted.
 */
import { asNumber, type SqlConnection, type WhyOf } from '../from-sql/connection.ts'
import { bigquerySql } from '../from-sql/bigquery.ts'
import { databricksSql } from '../from-sql/databricks.ts'
import { columnOf, isUnique, type SqlEngine, type TableDescription } from '../from-sql/describe.ts'
import { mysqlSql } from '../from-sql/mysql.ts'
import { oracleSql } from '../from-sql/oracle.ts'
import { UNKNOWN_SORT } from '../from-sql/plain.ts'
import { whyOf as whyOfPostgres } from '../from-sql/postgres.ts'
import { redshiftSql } from '../from-sql/redshift.ts'
import { snowflakeSql } from '../from-sql/snowflake.ts'
import { whyOf as whyOfSqlServer } from '../from-sql/sqlserver.ts'
import { answered, type Answer, type OnlyWhen } from '../checks/rows.ts'
import { QUESTION_SQL } from '../questions/sql.ts'
import { markOf, type Mark } from './marks.ts'
import type { RawKey } from './tried.ts'
import { KEY_SQL, PART_SQL } from './sql.ts'

/** Nobody writes a longer key, and a column with texts of a megabyte is not to go through the memory of anybody. */
export const LONGEST_KEY = 200

/** Where a key lies: one column, or several that are a key together. */
export interface KeyPlace {
  table: TableDescription
  columns: readonly string[]
  /** Only rows in which another column has this value. */
  when?: OnlyWhen
  /** About so many rows of a table with very many. What was counted is counted among those. */
  part?: number
  /** That part are its first rows and not some by chance: of a view, and where a column is hidden, no system gives the others. */
  firstRows?: true
  /** A column with the day on which a row was made. With it, each key comes with its first day. */
  day?: string
}
export interface KeyCount {
  rows: number
  /** Rows in which a part of the key is empty. */
  empty: number
  /** Rows in which a part of it has more than `LONGEST_KEY` letters. That is a text and no key. */
  long: number
  /** Different keys. */
  keys: number
  /** No two rows have the same one. */
  isKey: boolean
}
/** Which keys: those that end in one of these texts of equal length, capitals or not. Two systems give the same slice of the same customers by it. */
export interface KeyEnds {
  /** The column of the key that is looked at, by its place. */
  column: number
  /** What is taken off before: what stands from this sign on, or so many letters. */
  without?: { from: string } | { letters: number }
  in: readonly string[]
}
export interface SomeKeys {
  keys: { key: RawKey; rows: number; day?: string }[]
  /** These are all that the question is about. */
  all: boolean
}

/** A row with its key, and marks of what stands in some of its columns. */
export interface KeyRow {
  key: RawKey
  values: (Mark | null)[]
}

export interface KeyQuestions {
  count(place: KeyPlace): Promise<Answer<KeyCount>>
  /** Each key once, at most so many. */
  keys(place: KeyPlace, most: number, ends?: KeyEnds): Promise<Answer<SomeKeys>>
  /** Keys by chance, the same ones each time: the first rows of a table are its oldest ones, and keys have changed their shape since. */
  look(place: KeyPlace, most: number): Promise<Answer<RawKey[]>>
  /** The rows with these keys, at most `MOST_KEYS_AT_ONCE` of them. What stands in them becomes marks here (`marks.ts`), and no value of it goes further. */
  rows(place: KeyPlace, keys: readonly RawKey[], columns: readonly string[]): Promise<Answer<KeyRow[]>>
  /** The newest day in each of these columns, or null where there is none. A day after `today` (`2026-03-31`) does not count: somebody planned it, or it stands for "never". */
  newest(table: TableDescription, columns: readonly string[], today: string): Promise<Answer<(string | null)[]>>
}
export const MOST_KEYS_AT_ONCE = 200
/** A key that is not different in each row can have many of them. */
const MOST_ROWS = 5_000
/** Letters of a text that are compared. */
const LETTERS = 100

/** They let nobody write a row whose key is there already. A warehouse keeps a primary key as a note only. */
const HOLDS_KEYS: ReadonlySet<SqlEngine> = new Set(['postgresql', 'mysql', 'mariadb', 'sqlserver', 'oracle'])

const WHY_OF: Readonly<Record<SqlEngine, WhyOf>> = {
  postgresql: whyOfPostgres, sqlserver: whyOfSqlServer, mysql: mysqlSql.whyOf, mariadb: mysqlSql.whyOf, oracle: oracleSql.whyOf, snowflake: snowflakeSql.whyOf, databricks: databricksSql.whyOf, bigquery: bigquerySql.whyOf, redshift: redshiftSql.whyOf,
}

export const whyOfEngine = (engine: SqlEngine): WhyOf => WHY_OF[engine]

/** `20260331` as `2026-03-31` */
const dayFrom = (value: unknown): string => String(asNumber(value)).padStart(8, '0').replace(/^(\d{4})(\d\d)(\d\d)$/, '$1-$2-$3')

export function keyQuestions(connection: SqlConnection, engine: SqlEngine): KeyQuestions {
  const [sql, keySql, whyOf] = [QUESTION_SQL[engine], KEY_SQL[engine], WHY_OF[engine]]
  const as = (name: string) => sql.quoted(name)
  const isOnce = ({ table, columns }: KeyPlace): boolean => HOLDS_KEYS.has(engine) && isUnique(table, columns)
  const sortOf = (table: TableDescription, name: string) => columnOf(table, name) ?? UNKNOWN_SORT
  /** The keys of all rows as `k0`, `k1`. `values`: what stands beside the query. */
  const all = ({ table, columns, when, day, part, firstRows }: KeyPlace, values: string[], withDay = false, more: readonly string[] = []): string => {
    const where = when === undefined ? null : `${keySql.key(`f.${sql.quoted(when.column)}`, sortOf(table, when.column))} = ${place(values, when.equals)}`
    const keys = columns.map((name) => keySql.key(`f.${sql.quoted(name)}`, sortOf(table, name)))
    const isLong = (key: string) => `${keySql.letters(key)} > ${LONGEST_KEY}`
    const shown = `${keys.map((key, at) => `case when ${isLong(key)} then null else ${key} end as k${at}`).join(', ')}, case when ${keys.map(isLong).join(' or ')} then 1 else 0 end as l${withDay && day !== undefined ? `, ${dayOf(`f.${sql.quoted(day)}`)} as d` : ''}${more.map((text) => `, ${text}`).join('')}`
    if (part === undefined) return `all_keys as (select ${shown} from ${sql.quoted(table.schema)}.${sql.quoted(table.name)} f${where === null ? '' : ` where ${where}`})`
    const percent = Math.min(100, Math.max(0.000_001, (100 * part) / Math.max(1, table.rows.count ?? 0)))
    return `all_keys as (${PART_SQL[engine]({ columns: shown, table, where, rows: part, large: firstRows || table.kind === 'view' || table.rows.count === null ? null : { percent: percent.toFixed(6), key: table.primaryKey } })})`
  }
  /** A day as a number, `20260331`: each system writes a day as a text in a way of its own. */
  const dayOf = (name: string): string => `(${sql.part('year', name)} * 10000 + ${sql.part('month', name)} * 100 + ${sql.part('day', name)})`
  const place = (values: string[], value: string): string => { values.push(value); return sql.place(values.length) }
  const namesOf = ({ columns }: KeyPlace): string[] => columns.map((_, at) => `k${at}`)
  const filled = (names: readonly string[]): string => names.map((name) => keySql.filled(name)).join(' and ')
  const keyOf = (row: Record<string, unknown>, names: readonly string[]): RawKey => names.map((name) => { const value = row[name]; return value === null || value === undefined ? null : String(value) })
  const shown = (names: readonly string[]) => names.map((name) => `${name} as ${as(name)}`).join(', ')

  return {
    count: (at) => answered(async () => {
      const [names, values]: [string[], string[]] = [namesOf(at), []]
      const own = names.join(', ')
      const shownAs = `sum(n) as ${as('rows')}, sum(case when l = 0 and has = 0 then n else 0 end) as ${as('empty')}, sum(case when l = 1 then n else 0 end) as ${as('long')}, sum(has) as ${as('keys')}, max(case when has = 1 then n else 0 end) as ${as('most')}`
      const has = `case when ${filled(names)} then 1 else 0 end as has`
      // the rows of a table of millions are put into groups only where the database does not know already that each key is there once
      const from = isOnce(at) ? `select 1 as n, l, ${has} from all_keys` : `select ${own}, l, count(*) as n, ${has} from all_keys group by ${own}, l`
      const [row] = await connection.query(`with ${all(at, values)}, each_key as (${from}) select ${shownAs} from each_key`, values)
      return { rows: asNumber(row!.rows), empty: asNumber(row!.empty), long: asNumber(row!.long), keys: asNumber(row!.keys), isKey: asNumber(row!.most) <= 1 }
    }, whyOf),

    keys: (at, most, ends) => answered(async () => {
      const [names, values]: [string[], string[]] = [namesOf(at), []]
      const own = names.join(', ')
      const [withs, hasDay] = [all(at, values, true), at.day !== undefined]
      let only = ''
      if (ends) {
        const key = `k${ends.column}`
        const base = ends.without === undefined ? key : 'from' in ends.without ? beforeSign(key, ends.without.from, values) : keySql.cut(key, ends.without.letters)
        only = ` and ${keySql.end(base, ends.in[0]!.length)} in (${ends.in.map((end) => place(values, end.toUpperCase())).join(', ')})`
      }
      const rows = await connection.query(`with ${withs}, each_key as (select ${own}, count(*) as n${hasDay ? ', min(d) as d' : ''} from all_keys where ${filled(names)}${only} group by ${own}) ${sql.limited(`select ${shown(names)}, n as ${as('n')}${hasDay ? `, d as ${as('d')}` : ''} from each_key${sql.anyOrder === '' ? '' : ` ${sql.anyOrder}`}`, most + 1)}`, values)
      return { keys: rows.slice(0, most).map((row) => ({ key: keyOf(row, names), rows: asNumber(row.n), ...(row.d === null || row.d === undefined ? {} : { day: dayFrom(row.d) }) })), all: rows.length <= most }
    }, whyOf),

    look: (at, most) => answered(async () => {
      const [names, values]: [string[], string[]] = [namesOf(at), []]
      const own = names.join(', ')
      const rows = await connection.query(`with ${all(at, values)}, each_key as (select ${own} from all_keys where ${filled(names)}${isOnce(at) ? '' : ` group by ${own}`}) ${sql.limited(`select ${shown(names)} from each_key order by ${keySql.mixed(names.at(-1)!)}`, most)}`, values)
      return rows.map((row) => keyOf(row, names))
    }, whyOf),

    rows: (at, wanted, columns) => answered(async () => {
      const values: string[] = []
      const [names, last] = [namesOf(at), at.columns.length - 1]
      const ends = [...new Set(wanted.slice(0, MOST_KEYS_AT_ONCE).map((key) => key[last]!))]
      const withs = all(at, values, false, columns.map((name, index) => `${valueOf(at.table, name)} as c${index}`))
      const rows = await connection.query(`with ${withs} ${sql.limited(`select ${shown([...names, ...columns.map((_, index) => `c${index}`)])} from all_keys where k${last} in (${ends.map((end) => place(values, end)).join(', ')})${sql.anyOrder === '' ? '' : ` ${sql.anyOrder}`}`, MOST_ROWS)}`, values)
      return rows.map((row) => ({ key: keyOf(row, names), values: columns.map((_, index) => { const value = row[`c${index}`]; return value === null || value === undefined ? null : markOf(String(value)) }) }))
    }, whyOf),

    newest: (table, columns, today) => answered(async () => {
      const last = Number(today.replaceAll('-', ''))
      const days = columns.map((name, at) => `${dayOf(`f.${sql.quoted(name)}`)} as d${at}`)
      const [row] = await connection.query(`with each_day as (select ${days.join(', ')} from ${sql.quoted(table.schema)}.${sql.quoted(table.name)} f) select ${columns.map((_, at) => `max(case when d${at} <= ${last} then d${at} end) as ${as(`d${at}`)}`).join(', ')} from each_day`, [])
      return columns.map((_, at) => { const day = row?.[`d${at}`]; return day === null || day === undefined ? null : dayFrom(day) })
    }, whyOf),
  }

  function valueOf(table: TableDescription, name: string): string {
    const [column, sort] = [`f.${sql.quoted(name)}`, sortOf(table, name)]
    if (sort.kind === 'date' || sort.kind === 'moment') return dayOf(column)
    const text = keySql.key(column, sort)
    return `case when ${keySql.letters(text)} > ${LETTERS} then ${keySql.first(text, LETTERS)} else ${text} end`
  }

  /** The sign stands in the query three times, and some systems count the places of values, so each one has its own. */
  function beforeSign(key: string, sign: string, values: string[]): string {
    let text = keySql.before(key, '\0')
    while (text.includes('\0')) text = text.replace('\0', () => place(values, sign))
    return text
  }
}
