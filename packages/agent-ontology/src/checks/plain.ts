/** Asks a database about its rows for the checks, for every system that has no file of its own for it. The same answers as `postgres.ts`. */
import { asNumber, type SqlConnection } from '../from-sql/connection.ts'
import { columnOf, type SqlEngine, type TableDescription } from '../from-sql/describe.ts'
import { ROWS } from '../from-sql/limits.ts'
import { equalIn, inAnyOrder, largeOf, shownAs, tableIn, UNKNOWN_SORT, valueOrNull, type ColumnSort, type PartOfTable, type PlainSql } from '../from-sql/plain.ts'
import { QUESTION_SQL } from '../questions/sql.ts'
import { commonKeyQuestions } from './common-keys.ts'
import { answered, EXAMPLES, linesFrom, numberFrom, perhapsSame, withFewer, type RowQuestions, type Shown } from './rows.ts'

/** `mayRead`: the columns of a table that the account may read, by their names. A right can be for some columns only. */
export function plainRows(connection: SqlConnection, sql: PlainSql, engine: SqlEngine, mayRead: (table: TableDescription) => Promise<ReadonlySet<string>>): RowQuestions {
  const { whyOf } = sql
  const one = async (query: string, values: readonly (string | number)[] = []): Promise<Record<string, unknown>> => (await connection.query(query, values))[0]!
  const as = (name: string) => sql.quoted(name)
  const sum = (condition: string) => `sum(case when ${condition} then 1 else 0 end)`
  const sortIn = (table: TableDescription, name: string): ColumnSort => columnOf(table, name) ?? UNKNOWN_SORT
  const value = (table: TableDescription, name: string): string => sql.value(`f.${sql.quoted(name)}`, sortIn(table, name))
  /** What nobody has filled in, whether the system writes nothing there or a text without a letter, is null. */
  const filledIn = (table: TableDescription, name: string): string => valueOrNull(sql, value(table, name), sortIn(table, name))
  const onlyWhen = (table: TableDescription, when: { column: string } | undefined): string[] => (when ? [`${sql.asText(`f.${sql.quoted(when.column)}`, sortIn(table, when.column))} = ${sql.place(1)}`] : [])
  /** The first ones in the order of their texts. Without a column that may be shown, only how many there are. */
  async function examples(count: number, names: readonly string[], sorts: readonly ColumnSort[], withs: string, from: string, values: readonly string[]): Promise<Shown[]> {
    if (count === 0) return []
    if (names.length === 0) return Array.from({ length: Math.min(EXAMPLES, count) }, () => [])
    const rows = await connection.query(`with ${withs} ${sql.limited(`select ${names.map((name) => `${sql.asText(name)} as ${as(name)}`).join(', ')} from ${from} order by ${names.map((_, index) => index + 1).join(', ')}`, EXAMPLES)}`, values)
    return rows.map((row) => names.map((name, index) => shownAs(row[name], sorts[index]!)))
  }

  return {
    number: numberFrom(connection, QUESTION_SQL[engine], whyOf),
    lines: linesFrom(connection, QUESTION_SQL[engine], whyOf),
    keys: commonKeyQuestions(connection, engine),
    async fill({ table, columns, times, today }) {
      const allowed = await answered(() => mayRead(table), whyOf)
      if (!allowed.ok) return allowed
      const read = columns.filter((name) => allowed.value.has(name))
      if (read.length === 0) return { ok: false, why: 'no_right' }
      const large = largeOf(table)
      const isBinary = (name: string) => sortIn(table, name).kind === 'binary'
      const part = (names: readonly string[], limit: number) => `with part as (${sql.part({ columns: names.map((name, index) => `${isBinary(name) ? `case when f.${sql.quoted(name)} is null then null else 1 end` : filledIn(table, name)} as v${index}`).join(', '), table, where: null, rows: limit + 1, large })})`
      return withFewer(ROWS, (limit) => answered(async () => {
        const row = await one(`${part(read, limit)} select count(*) as ${as('looked')}${read.map((name, index) => {
          const text = sql.exact(`v${index}`)
          return `, ${sum(`v${index} is null`)} as ${as(`e${index}`)}${isBinary(name) ? '' : `, sum(${sql.length(sql.asText(`v${index}`))}) as ${as(`l${index}`)}, case when min(${text}) <> max(${text}) then 1 else 0 end as ${as(`d${index}`)}`}`
        }).join('')} from part`)
        const rows = asNumber(row.looked)
        const numbers = (letter: string): (number | null)[] => read.map((_, index) => (row[`${letter}${index}`] === null || row[`${letter}${index}`] === undefined ? null : asNumber(row[`${letter}${index}`])))
        const [empty, letters, varies] = [numbers('e'), numbers('l'), numbers('d')]
        const pairs = perhapsSame(read.map((name, index) => ({ name, kind: sortIn(table, name).kind, empty: empty[index] ?? 0, letters: letters[index] ?? null, varies: varies[index] === 1 })))
        const compared = [...new Set(pairs.flat())]
        const at = (name: string) => `v${compared.indexOf(name)}`
        const differs = pairs.length === 0 ? {} : await one(`${part(compared, limit)} select ${pairs.map(([left, right], index) => `sum(case when ${sql.exact(at(left))} = ${sql.exact(at(right))} or ${at(left)} is null and ${at(right)} is null then 0 else 1 end) as ${as(`x${index}`)}`).join(', ')} from part`)
        return { rows, all: large === null && rows <= limit, empty: columns.map((name) => (allowed.value.has(name) ? (empty[read.indexOf(name)] ?? 0) : null)), same: pairs.filter((_, index) => asNumber(differs[`x${index}`]) === 0), newest: await newest(table, times.map((name) => (allowed.value.has(name) ? name : null)), today) }
      }, whyOf))
    },

    async twice({ table, columns, when, show }) {
      const names = columns.map((_, index) => `v${index}`)
      const filled = names.map((name) => `${name} is not null`).join(' and ')
      const shown = show.map((name) => `v${columns.indexOf(name)}`)
      const values = when ? [when.equals] : []
      return withFewer(ROWS, (limit) => answered(async () => {
        const withs = `part as (${sql.part({ columns: columns.map((name, index) => `${filledIn(table, name)} as v${index}`).join(', '), table, where: onlyWhen(table, when)[0] ?? null, rows: limit + 1, large: null })}), many as (select ${names.join(', ')}, count(*) as n from part where ${filled} group by ${names.join(', ')} having count(*) > 1)`
        const row = await one(`with ${withs} select (select count(*) from part) as ${as('looked')}, (select count(*) from part where not (${filled})) as ${as('empty')}, (select sum(n) from many) as ${as('twice')}, (select count(*) from many) as ${as('many')}${sql.fromNothing}`, values)
        return { rows: asNumber(row.looked), all: asNumber(row.looked) <= limit, twice: asNumber(row.twice), empty: asNumber(row.empty), examples: await examples(asNumber(row.many), shown, show.map((name) => sortIn(table, name)), withs, 'many', values) }
      }, whyOf))
    },

    async partners({ from, to, when, show }) {
      const columns = from.columns.map((name, index) => ({ from: filledIn(from.table, name), sort: sortIn(from.table, name), to: { name: `t.${sql.quoted(to.columns[index]!)}`, sort: sortIn(to.table, to.columns[index]!) }, as: `v${index}` }))
      const own = columns.map((column) => column.as)
      const names = show.map((_, index) => `s${index}`)
      const sorts = show.map((name) => sortIn(from.table, name))
      const values = when ? [when.equals] : []
      const withsOf = (limit: number, large: PartOfTable['large'], plain: boolean): string => {
        const where = [...columns.map((column) => `${column.from} is not null`), ...onlyWhen(from.table, when)].join(' and ')
        return `part as (${sql.part({ columns: [...columns.map((column) => `${column.from} as ${column.as}`), ...show.map((name, index) => `${filledIn(from.table, name)} as s${index}`)].join(', '), table: from.table, where, rows: limit + 1, large })}),
          wanted as (select distinct ${own.join(', ')} from part),
          met as (select ${own.map((name) => `w.${name}`).join(', ')}, ${sum(`${columns[0]!.to.name} is not null`)} as n from wanted w left join ${tableIn(sql, to.table)} t on ${columns.map((column) => equalIn(sql, column.to, { value: `w.${column.as}`, sort: column.sort }, plain)).join(' and ')} group by ${own.map((name) => `w.${name}`).join(', ')}),
          seen as (select ${names.map((name) => `p.${name}, `).join('')}m.n from part p join met m on ${own.map((name) => `p.${name} = m.${name}`).join(' and ')})`
      }
      return withFewer(ROWS, (limit) => answered(async () => {
        const ask = (large: PartOfTable['large']) =>
          inAnyOrder(sql, async (plain) => {
            const withs = withsOf(limit, large, plain)
            const row = await one(`with ${withs} select count(*) as ${as('looked')}, ${sum('n > 0')} as ${as('found')}, ${sum('n > 1')} as ${as('several')} from seen`, values)
            return { rows: asNumber(row.looked), found: asNumber(row.found), several: asNumber(row.several), withs, isPart: large !== null }
          })
        let seen = await ask(largeOf(from.table))
        // a column that is nearly always empty can be empty in every page of the sample
        if (seen.isPart && seen.rows === 0) seen = await ask(null)
        const { rows, found, several, withs, isPart } = seen
        return {
          rows, all: !isPart && rows <= limit, found, several,
          without: await examples(rows - found, names, sorts, withs, 'seen where n = 0', values),
          withSeveral: await examples(several, names, sorts, withs, 'seen where n > 1', values),
        }
      }, whyOf))
    },
  }

  /** The newest day of each column in the whole table, because the newest row is seldom in a sample. Null when that takes too long. */
  async function newest(table: TableDescription, times: readonly (string | null)[], today: string): Promise<(string | null)[]> {
    const read = times.filter((name) => name !== null)
    if (read.length === 0) return times.map(() => null)
    const answer = await answered(() => one(`select ${read.map((name, index) => `(select ${sql.dayOf(`max(f.${sql.quoted(name)})`)} from ${tableIn(sql, table)} f where f.${sql.quoted(name)} < ${sql.dayAfterTomorrow(sql.place(index + 1), sortIn(table, name))}) as ${as(`t${index}`)}`).join(', ')}${sql.fromNothing}`, read.map(() => today)), whyOf)
    return times.map((name) => (name === null || !answer.ok ? null : ((answer.value[`t${read.indexOf(name)}`] as string | null) ?? null)))
  }
}
