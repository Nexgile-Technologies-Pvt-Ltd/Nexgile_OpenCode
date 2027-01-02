/**
 * What is asked about the keys of a table: how many there are, and some of them. One file for each database that is asked in SQL.
 *
 * The keys that come back stay in memory and are compared there. They stand in no message, and whoever calls this gives on only what was counted.
 */
import { asNumber, SqlFailed, type SqlConnection } from '../from-sql/connection.ts'
import { appsWhyOf } from '../from-sql/apps.ts'
import { bigquerySql } from '../from-sql/bigquery.ts'
import { databricksSql } from '../from-sql/databricks.ts'
import { APP_ENGINES, type AskedEngine, columnOf, isUnique, type TableDescription } from '../from-sql/describe.ts'
import { mysqlSql } from '../from-sql/mysql.ts'
import { oracleSql } from '../from-sql/oracle.ts'
import { UNKNOWN_SORT, type ColumnSort } from '../from-sql/plain.ts'
import { whyOf as whyOfPostgres } from '../from-sql/postgres.ts'
import { redshiftSql } from '../from-sql/redshift.ts'
import { snowflakeSql } from '../from-sql/snowflake.ts'
import { whyOf as whyOfSqlServer } from '../from-sql/sqlserver.ts'
import { answered, type Answer, type NoAnswer, type OnlyWhen } from '../checks/rows.ts'
import { QUESTION_SQL } from '../questions/sql.ts'
import { canBeKey, commonKeySql } from '../questions/key-sql.ts'
import { markOf, type Mark } from './marks.ts'
import type { SideRule } from './rule.ts'
import type { RawKey } from './tried.ts'
import { KEY_SQL, LONGEST_KEY, PART_SQL } from './sql.ts'

export { LONGEST_KEY }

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
  /** Rows that one answer of this source may have. Fewer keys are compared then, and the proof says so. */
  most?: number
  count(place: KeyPlace): Promise<Answer<KeyCount>>
  /** Each key once, at most so many. */
  keys(place: KeyPlace, most: number, ends?: KeyEnds): Promise<Answer<SomeKeys>>
  /** Keys by chance, the same ones each time: the first rows of a table are its oldest ones, and keys have changed their shape since. */
  look(place: KeyPlace, most: number): Promise<Answer<RawKey[]>>
  /** The rows with these keys, at most `MOST_KEYS_AT_ONCE` of them. What stands in them becomes marks here (`marks.ts`), and no value of it goes further. */
  rows(place: KeyPlace, keys: readonly RawKey[], columns: readonly string[]): Promise<Answer<KeyRow[]>>
  /** Where no two rows have the same key: how many of them a rule makes the same as another one, and how many have a key after it. The database works it out, and no key leaves it. */
  joined(place: KeyPlace, rule: SideRule): Promise<Answer<{ rows: number; same: number }>>
  /** The newest day in each of these columns, or null where there is none. A day after `today` (`2026-03-31`) does not count: somebody planned it, or it stands for "never". */
  newest(table: TableDescription, columns: readonly string[], today: string): Promise<Answer<(string | null)[]>>
}
export const MOST_KEYS_AT_ONCE = 200
/** A key that is not different in each row can have many of them. */
const MOST_ROWS = 5_000
/** From so many rows on, the keys that show what all of them look like come out of this many rows of its pages. To put five million into an order by chance takes SQL Server 23 seconds. */
const LARGE = 1_000_000
const LOOKED_AMONG = 200_000
/** From so many rows on, rows are asked for by their keys as they stand there. */
const HAS_AN_INDEX = 50_000
/** These take the same part each time, from all over the table. */
const PART_IS_STEADY: ReadonlySet<AskedEngine> = new Set(['postgresql', 'sqlserver', 'oracle'])
/** Letters of a text that are compared. */
const LETTERS = 100

/** They let nobody write a row whose key is there already. A warehouse keeps a primary key as a note only. */
const HOLDS_KEYS: ReadonlySet<AskedEngine> = new Set(['postgresql', 'mysql', 'mariadb', 'sqlserver', 'oracle', ...APP_ENGINES])

type WhyNot = (error: SqlFailed) => NoAnswer | null
const WHY_OF: Readonly<Record<AskedEngine, WhyNot>> = {
  postgresql: whyOfPostgres, sqlserver: whyOfSqlServer, mysql: mysqlSql.whyOf, mariadb: mysqlSql.whyOf, oracle: oracleSql.whyOf, snowflake: snowflakeSql.whyOf, databricks: databricksSql.whyOf, bigquery: bigquerySql.whyOf, redshift: redshiftSql.whyOf,
  salesforce: appsWhyOf, sap: appsWhyOf, servicenow: appsWhyOf, dynamics: appsWhyOf,
}

export const whyOfEngine = (engine: AskedEngine): WhyNot => WHY_OF[engine]

/** `20260331` as `2026-03-31` */
const dayFrom = (value: unknown): string => String(asNumber(value)).padStart(8, '0').replace(/^(\d{4})(\d\d)(\d\d)$/, '$1-$2-$3')

/** `most`: rows that one answer of the connection may have, where it has such a limit. `whyOf`: for a connection whose failures have codes of its own. */
export function keyQuestions(connection: SqlConnection, engine: AskedEngine, { most, whyOf = WHY_OF[engine] }: { most?: number; whyOf?: WhyNot } = {}): KeyQuestions {
  const [sql, keySql] = [QUESTION_SQL[engine], KEY_SQL[engine]]
  const as = (name: string) => sql.quoted(name)
  const isOnce = ({ table, columns }: KeyPlace): boolean => HOLDS_KEYS.has(engine) && isUnique(table, columns)
  const sortOf = (table: TableDescription, name: string) => columnOf(table, name) ?? UNKNOWN_SORT
  /** The keys of all rows as `k0`, `k1`. `values`: what stands beside the query. */
  const all = ({ table, columns, when, day, part, firstRows }: KeyPlace, values: string[], withDay = false, more: readonly string[] = [], only: readonly string[] = []): string => {
    const tests = [...(when === undefined ? [] : [`${keySql.key(`f.${sql.quoted(when.column)}`, sortOf(table, when.column))} = ${place(values, when.equals)}`]), ...only]
    const where = tests.length === 0 ? null : tests.join(' and ')
    const keys = columns.map((name) => keySql.key(`f.${sql.quoted(name)}`, sortOf(table, name)))
    const isLong = (key: string) => `${keySql.letters(key)} > ${LONGEST_KEY}`
    const shown = `${keys.map((key, at) => `case when ${isLong(key)} then null else ${key} end as k${at}`).join(', ')}, case when ${keys.map(isLong).join(' or ')} then 1 else 0 end as l${withDay && day !== undefined ? `, ${dayIn(table, day) ?? dayOf(`f.${sql.quoted(day)}`)} as d` : ''}${more.map((text) => `, ${text}`).join('')}`
    if (part === undefined) return `all_keys as (select ${shown} from ${sql.quoted(table.schema)}.${sql.quoted(table.name)} f${where === null ? '' : ` where ${where}`})`
    const percent = Math.min(100, Math.max(0.000_001, (100 * part) / Math.max(1, table.rows.count ?? 0)))
    return `all_keys as (${PART_SQL[engine]({ columns: shown, table, where, rows: part, large: firstRows || table.kind === 'view' || table.rows.count === null ? null : { percent: percent.toFixed(6), key: table.primaryKey } })})`
  }
  /** A day as a number, `20260331`: each system writes a day as a text in a way of its own. */
  const dayOf = (name: string): string => `(${sql.part('year', name)} * 10000 + ${sql.part('month', name)} * 100 + ${sql.part('day', name)})`
  /** The day of a column, or null for one that holds none. Some systems keep it in digits. */
  const dayIn = (table: TableDescription, name: string): string | null => {
    const [column, { kind, type, maxLength, written }] = [`f.${sql.quoted(name)}`, columnOf(table, name) ?? { ...UNKNOWN_SORT, written: undefined, maxLength: undefined }]
    return written ? dayOf(sql.writtenDay(column, { kind, type, ...(maxLength !== undefined && { maxLength }) }, written.as).day) : kind === 'date' || kind === 'moment' ? dayOf(column) : null
  }
  const place = (values: string[], value: string): string => { values.push(value); return sql.place(values.length) }
  const namesOf = ({ columns }: KeyPlace): string[] => columns.map((_, at) => `k${at}`)
  const filled = (names: readonly string[]): string => names.map((name) => keySql.filled(name)).join(' and ')
  const keyOf = (row: Record<string, unknown>, names: readonly string[]): RawKey => names.map((name) => { const value = row[name]; return value === null || value === undefined ? null : String(value) })
  const shown = (names: readonly string[]) => names.map((name) => `${name} as ${as(name)}`).join(', ')

  /** A text in the sort of the column beside which it stands. SQL Server would turn the whole column into the sort of the text, and then no index helps. */
  const sameSort = (value: string, { type }: ColumnSort): string => (engine === 'sqlserver' && /^(?:var)?char\(\d+\)$/i.test(type) ? `cast(${value} as ${type})` : value)
  const canBeAsked = (kind: ColumnSort['kind'], values: readonly string[]): boolean => kind === 'text' || (kind === 'integer' && values.every((value) => /^-?\d{1,9}$/.test(value)))

  return {
    ...(most === undefined ? {} : { most }),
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
      const [names, count] = [namesOf(at), at.table.rows.count ?? 0]
      const own = names.join(', ')
      const keysOf = async (place: KeyPlace): Promise<RawKey[]> => {
        const values: string[] = []
        const rows = await connection.query(`with ${all(place, values)}, each_key as (select ${own} from all_keys where ${filled(names)}${isOnce(at) ? '' : ` group by ${own}`}) ${sql.limited(`select ${shown(names)} from each_key order by ${keySql.mixed(names.at(-1)!)}`, most)}`, values)
        return rows.map((row) => keyOf(row, names))
      }
      if (count < LARGE || at.part !== undefined || at.firstRows || !PART_IS_STEADY.has(engine)) return keysOf(at)
      // what the catalogue says of the number of rows can be old: a part with next to nothing in it says so
      const some = await keysOf({ ...at, part: LOOKED_AMONG })
      return some.length >= most / 2 ? some : keysOf(at)
    }, whyOf),

    rows: (at, wanted, columns) => answered(async () => {
      const [names, keys] = [namesOf(at), wanted.slice(0, MOST_KEYS_AT_ONCE)]
      const lists = names.map((_, index) => [...new Set(keys.map((key) => key[index]!))])
      const rowsWith = async (asTheyAre: boolean): Promise<KeyRow[]> => {
        const values: string[] = []
        const only = asTheyAre ? at.columns.map((name, index) => `f.${sql.quoted(name)} in (${lists[index]!.map((value) => sameSort(place(values, value), sortOf(at.table, name))).join(', ')})`) : []
        const withs = all(at, values, false, columns.map((name, index) => `${valueOf(at.table, name)} as c${index}`), only)
        const isWanted = names.map((name, index) => `${name} in (${lists[index]!.map((value) => place(values, value)).join(', ')})`).join(' and ')
        const rows = await connection.query(`with ${withs} ${sql.limited(`select ${shown([...names, ...columns.map((_, index) => `c${index}`)])} from all_keys where ${isWanted}${sql.anyOrder === '' ? '' : ` ${sql.anyOrder}`}`, Math.min(MOST_ROWS, most ?? MOST_ROWS))}`, values)
        return rows.map((row) => ({ key: keyOf(row, names), values: columns.map((_, index) => { const value = row[`c${index}`]; return value === null || value === undefined ? null : markOf(String(value)) }) }))
      }
      // The keys came out of this table without the blanks around them. Asked for as they are, a table of millions finds them in its index and need not be gone through, which took 20 seconds.
      // Where many have such blanks, few come back: then it is gone through
      if ((at.table.rows.count ?? 0) >= HAS_AN_INDEX && HOLDS_KEYS.has(engine) && at.columns.every((name, index) => canBeAsked(sortOf(at.table, name).kind, lists[index]!))) {
        const quick = await rowsWith(true)
        if (new Set(quick.map(({ key }) => JSON.stringify(key))).size >= keys.length / 2) return quick
      }
      return await rowsWith(false)
    }, whyOf),

    joined: (at, rule) => answered(async () => {
      const alike = await rowsInOneShape(at, rule)
      if (alike !== null) return { rows: alike, same: 0 }
      const values: string[] = []
      const places = rule.columns ?? at.columns.map((_, place) => place)
      const columns = places.map((place) => ({ field: String(place), name: `f.${sql.quoted(at.columns[place]!)}`, sort: sortOf(at.table, at.columns[place]!) }))
      if (!columns.every(({ sort }) => canBeKey(sort))) throw new SqlFailed('no_key', 'not a column of keys')
      const key = commonKeySql(engine, columns, rule, (value) => place(values, value))
      const [row] = await connection.query(`with ${all(at, values, false, [`${key} as c`])}, each_key as (select c, count(*) as n from all_keys where c is not null group by c) select count(*) as ${as('keys')}, sum(n) as ${as('rows')} from each_key`, values)
      const rows = asNumber(row!.rows ?? 0)
      return { rows, same: rows - asNumber(row!.keys) }
    }, whyOf),

    newest: (table, columns, today) => answered(async () => {
      const last = Number(today.replaceAll('-', ''))
      const days = columns.map((name, at) => `${dayIn(table, name) ?? 'null'} as d${at}`)
      const [row] = await connection.query(`with each_day as (select ${days.join(', ')} from ${sql.quoted(table.schema)}.${sql.quoted(table.name)} f) select ${columns.map((_, at) => `max(case when d${at} <= ${last} then d${at} end) as ${as(`d${at}`)}`).join(', ')} from each_day`, [])
      return columns.map((_, at) => { const day = row?.[`d${at}`]; return day === null || day === undefined ? null : dayFrom(day) })
    }, whyOf),
  }

  /**
   * To make the common key of each row and to put them into groups takes SQL Server twelve seconds for a million. Mostly nobody has to: where all keys are equally long and begin alike,
   * such as `C-004711`, no two of them become one when that beginning or the zeros in front go. Gives how many rows there are then, and null where it is not so.
   */
  async function rowsInOneShape(at: KeyPlace, rule: SideRule): Promise<number | null> {
    const { columns = at.columns.map((_, place) => place), numbers: _, join: _join, strip = '', strip_end: end = '', zeros: _zeros, ...more } = rule
    if (columns.length !== 1 || Object.values(more).some((one) => one !== undefined) || /\p{L}/u.test(end)) return null
    const values: string[] = []
    const key = `k${columns[0]}`
    const of = (test: string) => `sum(case when ${test} then 1 else 0 end)`
    const [row] = await connection.query(`with ${all(at, values)} select count(*) as ${as('rows')}, min(${keySql.letters(key)}) as ${as('shortest')}, max(${keySql.letters(key)}) as ${as('longest')}, ${of(keySql.plain(key))} as ${as('plain')}`
      + `, ${strip === '' ? '0' : of(`${keySql.first(key, strip.length)} = ${place(values, strip)}`)} as ${as('starts')}, ${end === '' ? '0' : of(`${keySql.end(key, end.length)} = ${place(values, end)}`)} as ${as('ends')} from all_keys where ${filled([key])}`, values)
    const [rows, shortest, longest, plain, starts, ends] = ['rows', 'shortest', 'longest', 'plain', 'starts', 'ends'].map((name) => asNumber(row![name] ?? 0)) as [number, number, number, number, number, number]
    const allOrNone = (count: number) => count === 0 || count === rows
    return shortest === longest && plain === rows && allOrNone(starts) && allOrNone(ends) ? rows : null
  }

  function valueOf(table: TableDescription, name: string): string {
    const [column, sort] = [`f.${sql.quoted(name)}`, sortOf(table, name)]
    const day = dayIn(table, name)
    if (day !== null) return day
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
