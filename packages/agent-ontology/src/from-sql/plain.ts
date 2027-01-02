/**
 * The questions about the values of a database, for every system that has no reader of its own for them. How a system writes a query stands in
 * its `PlainSql`, and what its catalogue says in its `Catalogue` (mysql.ts, oracle.ts). PostgreSQL and SQL Server were there before, and ask
 * the same with the means of their own.
 */
import { asNumber, orNull, SqlFailed, withoutBroken, type SqlConnection, type WhyOf } from './connection.ts'
import { columnOf, isAppEngine, tableKey, type AccountReport, type ColumnDescription, type AskedEngine, type DatabaseReader, type Found, type KeyAnswer, type KeyQuestion, type LinkQuestion, type Matches, type NotRead, type RowCount, type SearchAnswer, type SearchQuestion, type TableDescription, type TableListing, type TableName } from './describe.ts'
import { LARGE, ROWS, SEARCHED, VALUES } from './limits.ts'
import { MASK_ROWS, withMasks } from './masks.ts'
import { countRates, type RateQuestion } from './rates.ts'
import { countTree } from './trees.ts'
import { countDays, type DayQuestion } from './written-days.ts'

/** What a query has to know about a column. */
export type ColumnSort = Pick<ColumnDescription, 'kind' | 'type' | 'maxLength' | 'signs' | 'anyCase'>

/** Some rows of a table, with the alias `f`. */
export interface PartOfTable {
  /** `f."NO" as v0, …` */
  columns: string
  table: TableName
  where: string | null
  rows: number
  /** For a table with very many rows: a part by chance, or the newest rows, and not its oldest ones. */
  large: { percent: string; key: readonly string[] | null } | null
}

export interface PlainSql {
  quoted(name: string): string
  /** The place of a value, counted from 1. */
  place(at: number): string
  part(part: PartOfTable): string
  limited(text: string, rows: number): string
  /** A column in a form that can be compared and put into groups. A long text is its beginning. */
  value(name: string, sort: ColumnSort): string
  /** `sort`: of a column that did not go through `value()`. */
  asText(value: string, sort?: ColumnSort): string
  /** A text whose capitals count, whatever order of letters it has. */
  exact(value: string): string
  /** Whether something stands there: a text without a letter is nothing. */
  hasValue(value: string, sort: ColumnSort): string
  /** `target`, a column of a table as it is, beside `value`, which came out of `value()`. The two are of one sort. An index of the target should help. */
  equal(target: string, sort: ColumnSort, value: string): string
  /** A value that says by itself where it belongs (`TELLING`). */
  telling(text: string): string
  length(text: string): string
  /** The day of a time as `2027-03-31`. */
  dayOf(value: string): string
  /** The second day after a value that is written as `2027-03-31`, to compare a column of this sort with it. */
  dayAfterTomorrow(place: string, sort: ColumnSort): string
  /** Behind a query of which every column is a query of its own: ` from dual`. */
  fromNothing: string
  /** The system knows a query inside of a query only in "where", so values are looked for with a join. */
  joins?: true
  /** The system can show an account something else in the place of a value, and its catalogue does not say so. */
  hides?: true
  /** Two texts with different orders of letters, which the system does not compare. */
  areDifferentOrders(error: unknown): boolean
  whyOf: WhyOf
}

export interface Catalogue {
  account(): Promise<AccountReport>
  list(): Promise<TableListing[]>
  find(names: ReadonlyArray<readonly string[]>): Promise<(Found | null)[]>
  describe(tables: readonly TableName[]): Promise<{ tables: TableDescription[]; notRead: NotRead[] }>
  hides?: DatabaseReader['hides']
  /** What a person reads about a view that the database itself cannot read, or null when nothing is wrong with the view. */
  brokenView(error: SqlFailed): string | null
}

export const tableIn = (sql: Pick<PlainSql, 'quoted'>, { schema, name }: TableName): string => `${sql.quoted(schema)}.${sql.quoted(name)}`
export const valueOrNull = (sql: PlainSql, value: string, sort: ColumnSort): string => (sort.kind === 'text' ? `case when ${sql.hasValue(value, sort)} then ${value} end` : value)
export const UNKNOWN_SORT: ColumnSort = { kind: 'other', type: '' }

/** The part of a large table that is looked at. A view has no pages, and nobody knows how many rows it gives: the limit of time holds. */
export const largeOf = ({ kind, rows: { count }, primaryKey }: TableDescription): PartOfTable['large'] => (kind === 'view' || count === null || count <= LARGE ? null : { percent: Math.max(0.000_001, (100 * ROWS) / count).toFixed(6), key: primaryKey })

/** Whether two columns hold the same sort of thing. Of different sorts are compared as texts: a system that turns a text into a number by itself fails at the first one that is none, or takes it for 0. */
const sortOf = ({ kind }: ColumnSort) => (kind === 'integer' || kind === 'decimal' ? 'number' : kind === 'uuid' ? 'text' : kind)
export function equalIn(sql: PlainSql, target: { name: string; sort: ColumnSort }, from: { value: string; sort: ColumnSort }, plain: boolean): string {
  if (sortOf(target.sort) !== sortOf(from.sort)) return `upper(${sql.exact(sql.value(target.name, target.sort))}) = upper(${sql.exact(from.value)})`
  return plain && sortOf(target.sort) === 'text' ? `${sql.exact(sql.value(target.name, target.sort))} = ${sql.exact(from.value)}` : sql.equal(target.name, target.sort, from.value)
}
export async function inAnyOrder<T>(sql: PlainSql, work: (plain: boolean) => Promise<T>): Promise<T> {
  try {
    return await work(false)
  } catch (error) {
    if (!sql.areDifferentOrders(error)) throw error
    return await work(true)
  }
}

/** How many rows some tables have, for a system that counts them without reading them, or cheaply. */
export async function countsOf(connection: SqlConnection, sql: PlainSql, chosen: readonly TableName[]): Promise<Map<string, RowCount>> {
  if (chosen.length === 0) return new Map()
  try {
    const rows = await connection.query(chosen.map((one, at) => `select ${at} as ${sql.quoted('at')}, count(*) as ${sql.quoted('n')} from ${tableIn(sql, one)}`).join(' union all '), [])
    return new Map(rows.map((row) => [tableKey(chosen[asNumber(row.at)]!), { count: asNumber(row.n), how: 'counted' }]))
  } catch (error) {
    // one that may not be read stops all of them
    if (chosen.length === 1 || !(error instanceof SqlFailed) || sql.whyOf(error) === null) return new Map()
    const each: Map<string, RowCount>[] = []
    for (const one of chosen) each.push(await countsOf(connection, sql, [one]))
    return new Map(each.flatMap((one) => [...one]))
  }
}

export function plainReader(connection: SqlConnection, name: string, engine: AskedEngine, sql: PlainSql, catalogue: Catalogue): DatabaseReader {
  const known = new Map<string, TableDescription>()
  const about = async (one: TableName): Promise<TableDescription | undefined> => {
    if (!known.has(tableKey(one))) remember(await catalogue.describe([one]))
    return known.get(tableKey(one))
  }
  const remember = <T extends { tables: TableDescription[] }>(answer: T): T => {
    for (const table of answer.tables) known.set(tableKey(table), table)
    return answer
  }
  const sortIn = (table: TableDescription | undefined, column: string): ColumnSort => (table && columnOf(table, column)) ?? UNKNOWN_SORT
  const as = (name: string) => sql.quoted(name)
  const sum = (condition: string) => `sum(case when ${condition} then 1 else 0 end)`
  const one = async (text: string, values: readonly (string | number)[] = []): Promise<Record<string, unknown>> => (await connection.query(text, values))[0]!

  return {
    engine,
    name,
    account: () => catalogue.account(),
    list: () => catalogue.list(),
    find: (names) => (names.length === 0 ? Promise.resolve([]) : catalogue.find(names)),
    ...(catalogue.hides && { hides: catalogue.hides }),
    async describe(wanted) {
      if (wanted.length === 0) return { tables: [], notRead: [] }
      // every column is read, so that each of them has to work
      const look = async (view: TableName): Promise<void> => {
        const columns = known.get(tableKey(view))!.columns
        await connection.query(`select count(*) as ${as('done')}${columns.map((column, index) => `, count(${sql.value(sql.quoted(column.name), column)}) as ${as(`v${index}`)}`).join('')} from (${sql.limited(`select * from ${tableIn(sql, view)}`, 1)}) f`, [])
      }
      const answer = await withoutBroken(remember(await catalogue.describe(wanted)), (table) => table.kind === 'view', look, catalogue.brokenView)
      if (!sql.hides) return answer
      const tables: TableDescription[] = []
      const masks = (table: TableDescription) => ({ quoted: as, value: (column: ColumnDescription) => sql.value(sql.quoted(column.name), column), rows: (columns: string) => sql.limited(`select ${columns} from ${tableIn(sql, table)}`, MASK_ROWS) })
      for (const table of answer.tables) tables.push(table.readable ? await withMasks(connection, table, masks(table)) : table)
      return remember({ ...answer, tables })
    },

    async matches({ from, to, when }: LinkQuestion): Promise<Matches | null> {
      return await orNull(async () => {
        const [left, right] = [await about(from), await about(to)]
        const columns = from.columns.map((column, index) => ({ name: `f.${sql.quoted(column)}`, sort: sortIn(left, column), to: { name: `t.${sql.quoted(to.columns[index]!)}`, sort: sortIn(right, to.columns[index]!) }, as: `v${index}` }))
        const where = [...columns.map((column) => sql.hasValue(sql.value(column.name, column.sort), column.sort)), ...(when ? [`${sql.asText(`f.${sql.quoted(when.column)}`, sortIn(left, when.column))} = ${sql.place(1)}`] : [])].join(' and ')
        const own = columns.map((column) => column.as).join(', ')
        const telling = sum(columns.map((column) => sql.telling(sql.asText(`s.${column.as}`))).join(' or '))
        const run = (large: PartOfTable['large']): Promise<Matches> =>
          inAnyOrder(sql, async (plain) => {
            const on = columns.map((column) => equalIn(sql, column.to, { value: `s.${column.as}`, sort: column.sort }, plain)).join(' and ')
            const withs = `with part as (${sql.part({ columns: columns.map((column) => `${sql.value(column.name, column.sort)} as ${column.as}`).join(', '), table: from, where, rows: ROWS + 1, large })}), picked as (${sql.limited(`select distinct ${own} from part`, VALUES + 1)})`
            const met = `met as (select ${columns.map(({ as: name }) => `s.${name}`).join(', ')}, max(case when ${columns[0]!.to.name} is not null then 1 else 0 end) as has from picked s left join ${tableIn(sql, to)} t on ${on} group by ${columns.map(({ as: name }) => `s.${name}`).join(', ')})`
            const row = await one(
              sql.joins
                ? `${withs}, ${met} select (select count(*) from part) as ${as('looked')}, count(*) as ${as('picked')}, sum(s.has) as ${as('found')}, ${telling} as ${as('telling')} from met s`
                : `${withs}
              select max((select count(*) from part)) as ${as('looked')}, count(*) as ${as('picked')}, ${sum(`exists (select 1 from ${tableIn(sql, to)} t where ${on})`)} as ${as('found')}, ${telling} as ${as('telling')} from picked s`,
              when ? [when.equals] : [],
            )
            const [looked, count] = [asNumber(row.looked), asNumber(row.picked)]
            return { values: count, found: asNumber(row.found), all: large === null && looked <= ROWS && count <= VALUES, telling: asNumber(row.telling) }
          })
        const large = left ? largeOf(left) : null
        const first = await run(large)
        // A column that is nearly always empty can be empty in every page of the sample
        return large !== null && first.values === 0 ? await run(null) : first
      }, sql.whyOf)
    },

    async search({ from, to }: SearchQuestion): Promise<SearchAnswer | null> {
      return await orNull(async () => {
        const left = await about(from)
        const sort = sortIn(left, from.column)
        const value = sql.value(`f.${sql.quoted(from.column)}`, sort)
        const targets: { table: TableName; name: string; sort: ColumnSort }[] = []
        for (const target of to) targets.push({ table: target, name: `t.${sql.quoted(target.column)}`, sort: sortIn(await about(target), target.column) })
        return await inAnyOrder(sql, async (plain) => {
          const withs = `with part as (${sql.part({ columns: `${value} as v`, table: from, where: sql.hasValue(value, sort), rows: ROWS, large: left ? largeOf(left) : null })}), picked as (${sql.limited('select distinct v from part', SEARCHED)})`
          const on = (target: (typeof targets)[number]) => equalIn(sql, target, { value: 's.v', sort }, plain)
          // one table after the other, and each step keeps what the ones before it found
          const met = targets.map((target, index) => {
            const before = ['s.v', ...targets.slice(0, index).map((_, other) => `s.t${other}`)].join(', ')
            return `, met${index} as (select ${before}, max(case when ${target.name} is not null then 1 else 0 end) as t${index} from ${index === 0 ? 'picked' : `met${index - 1}`} s left join ${tableIn(sql, target.table)} t on ${on(target)} group by ${before})`
          })
          const row = await one(
            `${withs}${sql.joins ? met.join('') : ''}
            select count(*) as ${as('picked')}, ${sum(sql.telling(sql.asText('s.v')))} as ${as('telling')}${targets.map((target, index) => `, ${sql.joins ? `sum(s.t${index})` : sum(`exists (select 1 from ${tableIn(sql, target.table)} t where ${on(target)})`)} as ${as(`t${index}`)}`).join('')} from ${sql.joins && targets.length > 0 ? `met${targets.length - 1}` : 'picked'} s`,
          )
          return { values: asNumber(row.picked), found: targets.map((_, index) => asNumber(row[`t${index}`])), telling: asNumber(row.telling) }
        })
      }, sql.whyOf)
    },

    async isKey({ schema, name: table, columns }: KeyQuestion): Promise<KeyAnswer | null> {
      return await orNull(async () => {
        const here = await about({ schema, name: table })
        const list = columns.map((column, index) => ({ as: `v${index}`, text: valueOrNull(sql, sql.value(`f.${sql.quoted(column)}`, sortIn(here, column)), sortIn(here, column)) }))
        const own = list.map((column) => column.as).join(', ')
        const row = await one(
          `with part as (${sql.part({ columns: list.map((column) => `${column.text} as ${column.as}`).join(', '), table: { schema, name: table }, where: null, rows: ROWS + 1, large: null })}), together as (select ${own}, count(*) as n from part group by ${own})
          select sum(n) as ${as('looked')}, count(*) as ${as('different')}, sum(case when ${list.map((column) => `${column.as} is null`).join(' or ')} then n else 0 end) as ${as('empty')} from together`,
        )
        return { rows: asNumber(row.looked), different: asNumber(row.different), empty: asNumber(row.empty), all: asNumber(row.looked) <= ROWS }
      }, sql.whyOf)
    },

    async examples(table: TableName, column: string, limit: number): Promise<string[] | null> {
      return await orNull(async () => {
        const here = await about(table)
        const sort = sortIn(here, column)
        const value = sql.value(`f.${sql.quoted(column)}`, sort)
        const rows = await connection.query(
          `with part as (${sql.part({ columns: `${value} as v`, table, where: sql.hasValue(value, sort), rows: ROWS, large: here ? largeOf(here) : null })}), picked as (${sql.limited('select distinct v from part', Math.floor(limit) + 1)}) select ${sql.asText('v')} as ${as('v')} from picked`,
          [],
        )
        return rows.length > limit ? null : rows.map((row) => shownAs(row.v, sort)!).sort()
      }, sql.whyOf)
    },

    // the other apps have a type for a day, and what is asked there costs calls
    ...((!isAppEngine(engine) || engine === 'sap') && {
      writtenDays: (table: TableDescription, asked: readonly DayQuestion[]) => orNull(() => countDays(connection, engine, asked, (columns) => sql.part({ columns, table, where: null, rows: ROWS, large: largeOf(table) })), sql.whyOf),
      exchangeRates: (table: TableDescription, asked: RateQuestion) => orNull(() => countRates(connection, engine, asked, (columns) => sql.part({ columns, table, where: null, rows: ROWS, large: largeOf(table) }), sql.limited), sql.whyOf),
      treeShape: (table: TableDescription, from: string, to: string) => orNull(() => countTree(connection, engine, from, to, (columns) => sql.part({ columns, table, where: null, rows: ROWS, large: largeOf(table) })), sql.whyOf),
    }),
  }
}

/** A value as a person reads it. Some systems write a number below 1 without its 0. */
export const shownAs = (value: unknown, { kind }: ColumnSort): string | null => (value === null || value === undefined ? null : kind === 'decimal' || kind === 'integer' ? String(value).replace(/^(-?)\./, '$10.') : String(value))
