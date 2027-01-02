/** Asks a SQL Server about its rows for the checks, from version 2016 on. The same answers as `postgres.ts`. */
import { asList, asNumber, SqlFailed, type SqlConnection } from '../from-sql/connection.ts'
import { columnOf, type TableDescription } from '../from-sql/describe.ts'
import { LARGE, ROWS } from '../from-sql/limits.ts'
import { quoted, tableName, valueOrNull, whyOf } from '../from-sql/sqlserver.ts'
import { QUESTION_SQL } from '../questions/sql.ts'
import { commonKeyQuestions } from './common-keys.ts'
import { answered, EXAMPLES, linesFrom, numberFrom, perhapsSame, withFewer, type RowQuestions, type Shown } from './rows.ts'

const kindOf = (table: TableDescription, name: string) => columnOf(table, name)?.kind ?? 'other'
/** These can be neither compared nor counted as they are. */
const isLong = (table: TableDescription, name: string): boolean => /^(?:text|ntext|xml|json)\b/i.test(columnOf(table, name)?.type ?? '')
const value = (alias: string, table: TableDescription, name: string): string => (isLong(table, name) ? `cast(cast(${alias}.${quoted(name)} as nvarchar(max)) as nvarchar(4000))` : `${alias}.${quoted(name)}`)
/** What nobody has filled in, whether the system writes nothing there or a text without a letter, is null. */
const filledIn = (table: TableDescription, name: string): string => valueOrNull(value('f', table, name), kindOf(table, name))
/** A text whose capitals count, also where the order of the letters of the database does not tell them apart. */
const text = (sql: string): string => `cast(${sql} as nvarchar(4000)) collate Latin1_General_100_BIN2`
/** SQL Server has no lists: the numbers of a row come as columns `c0`, `c1` and so on. */
const numbers = (row: Record<string, unknown>, letter: string, count: number): (number | null)[] => Array.from({ length: count }, (_, index) => (row[`${letter}${index}`] === null || row[`${letter}${index}`] === undefined ? null : asNumber(row[`${letter}${index}`])))
/** The first ones in the order of their texts, as in `postgres.ts`. */
const examples = (names: readonly string[], from: string, as: string): string =>
  names.length === 0
    ? `(select top (${EXAMPLES}) 1 as none from ${from} for json path) as ${as}`
    : `(select top (${EXAMPLES}) ${names.map((name) => `cast(${name} as nvarchar(4000)) as ${name}`).join(', ')} from ${from} order by ${names.map((name) => `cast(${name} as nvarchar(4000))`).join(', ')} for json path, include_null_values) as ${as}`
const shownOf = (json: unknown, names: readonly string[]): Shown[] => asList<Record<string, unknown>>(json).map((row) => names.map((name) => (row[name] === null || row[name] === undefined ? null : String(row[name]))))

/** Pages by chance, the same ones each time, of a table with very many rows. A view has no pages. */
const sampleOf = ({ kind, rows: { count } }: TableDescription): string => (kind === 'view' || count === null || count <= LARGE ? '' : ` tablesample system (${Math.max(0.000_001, (100 * ROWS) / count).toFixed(6)} percent) repeatable (1)`)
/** Two texts with different orders of letters. */
const differentOrders = (error: unknown): boolean => error instanceof SqlFailed && ['468', '457'].includes(error.code)

export function sqlServerRows(connection: SqlConnection): RowQuestions {
  const one = async (query: string, values: readonly (string | number)[] = []): Promise<Record<string, unknown>> => (await connection.query(query, values))[0]!

  /** The columns that the account may read. A right can be for some columns of a table only. */
  async function mayRead(table: TableDescription, columns: readonly string[]): Promise<Set<string>> {
    const rows = await connection.query(
      `select c.name from sys.columns c join sys.objects o on o.object_id = c.object_id join sys.schemas s on s.schema_id = o.schema_id
      where s.name = @p1 and o.name = @p2 and has_perms_by_name(quotename(s.name) + '.' + quotename(o.name), 'OBJECT', 'SELECT', c.name, 'COLUMN') = 1`,
      [table.schema, table.name],
    )
    const allowed = new Set(rows.map(({ name }) => String(name)))
    return new Set(columns.filter((name) => allowed.has(name)))
  }

  return {
    number: numberFrom(connection, QUESTION_SQL.sqlserver, whyOf),
    lines: linesFrom(connection, QUESTION_SQL.sqlserver, whyOf),
    keys: commonKeyQuestions(connection, 'sqlserver'),
    async fill({ table, columns, times, today }) {
      const allowed = await answered(() => mayRead(table, [...columns, ...times]), whyOf)
      if (!allowed.ok) return allowed
      const read = columns.filter((name) => allowed.value.has(name))
      if (read.length === 0) return { ok: false, why: 'no_right' }
      const sampled = sampleOf(table)
      const part = (limit: number) => `select top (${limit + 1}) ${read.map((name, index) => `${filledIn(table, name)} as v${index}`).join(', ')} into #part from ${tableName(table)} as f${sampled};`
      return withFewer(ROWS, (limit) => answered(async () => {
        const isBinary = (name: string) => kindOf(table, name) === 'binary'
        const row = await one(`${part(limit)} select count(*) as looked, ${read.map((name, index) => `sum(case when v${index} is null then 1 else 0 end) as e${index}${isBinary(name) ? '' : `, sum(cast(len(${text(`v${index}`)}) as bigint)) as l${index}, case when min(${text(`v${index}`)}) <> max(${text(`v${index}`)}) then 1 else 0 end as d${index}`}`).join(', ')} from #part`)
        const rows = asNumber(row.looked)
        const [empty, letters, varies] = [numbers(row, 'e', read.length), numbers(row, 'l', read.length), numbers(row, 'd', read.length)]
        const pairs = perhapsSame(read.map((name, index) => ({ name, kind: kindOf(table, name), empty: empty[index] ?? 0, letters: letters[index] ?? null, varies: varies[index] === 1 })))
        const at = (name: string) => text(`v${read.indexOf(name)}`)
        const differs = pairs.length === 0 ? [] : numbers(await one(`${part(limit)} select ${pairs.map(([left, right], index) => `sum(case when ${at(left)} = ${at(right)} or v${read.indexOf(left)} is null and v${read.indexOf(right)} is null then 0 else 1 end) as x${index}`).join(', ')} from #part`), 'x', pairs.length)
        return { rows, all: sampled === '' && rows <= limit, empty: columns.map((name) => (allowed.value.has(name) ? (empty[read.indexOf(name)] ?? 0) : null)), same: pairs.filter((_, index) => differs[index] === 0), newest: await newest(table, times.map((name) => (allowed.value.has(name) ? name : null)), today) }
      }, whyOf))
    },

    async twice({ table, columns, when, show }) {
      const names = columns.map((_, index) => `v${index}`)
      const filled = names.map((name) => `${name} is not null`).join(' and ')
      const shown = show.map((name) => `v${columns.indexOf(name)}`)
      return withFewer(ROWS, (limit) => answered(async () => {
        const row = await one(`select top (${limit + 1}) ${columns.map((name, index) => `${filledIn(table, name)} as v${index}`).join(', ')} into #part from ${tableName(table)} as f${when ? ` where cast(f.${quoted(when.column)} as nvarchar(4000)) = @p1` : ''};
          select ${names.join(', ')}, count(*) as n into #many from #part where ${filled} group by ${names.join(', ')} having count(*) > 1;
          select (select count(*) from #part) as looked, (select count(*) from #part where not (${filled})) as empty, (select isnull(sum(n), 0) from #many) as twice, ${examples(shown, '#many', 'examples')}`, when ? [when.equals] : [])
        return { rows: asNumber(row.looked), all: asNumber(row.looked) <= limit, twice: asNumber(row.twice), empty: asNumber(row.empty), examples: shownOf(row.examples, shown) }
      }, whyOf))
    },

    async partners({ from, to, when, show }) {
      const sortOf = (table: TableDescription, name: string) => { const kind = kindOf(table, name); return kind === 'integer' || kind === 'decimal' ? 'number' : kind }
      const columns = from.columns.map((name, index) => ({ from: filledIn(from.table, name), to: value('t', to.table, to.columns[index]!), as: `v${index}`, sorts: [sortOf(from.table, name), sortOf(to.table, to.columns[index]!)] }))
      const own = columns.map(({ as }) => as).join(', ')
      const shown = show.map((name, index) => ({ as: `s${index}`, text: `cast(${filledIn(from.table, name)} as nvarchar(4000))` }))
      const names = shown.map(({ as }) => as)
      const sampled = sampleOf(from.table)
      // it turns a text into a number by itself and fails at the first one that is none, so two sorts are compared as texts
      const equal = ({ to: target, as, sorts: [left, right] }: (typeof columns)[number], plain: boolean): string =>
        left !== right
          ? `upper(cast(${target} as nvarchar(4000))) collate database_default = upper(cast(w.${as} as nvarchar(4000))) collate database_default`
          : left === 'text' && plain ? `${target} collate database_default = w.${as} collate database_default` : `${target} = w.${as}`
      const query = (limit: number, sample: string, plain: boolean) => `
        select top (${limit + 1}) ${[...columns.map((column) => `${column.from} as ${column.as}`), ...shown.map((column) => `${column.text} as ${column.as}`)].join(', ')} into #part from ${tableName(from.table)} as f${sample}
          where ${columns.map((column) => `${column.from} is not null`).join(' and ')}${when ? ` and cast(f.${quoted(when.column)} as nvarchar(4000)) = @p1` : ''};
        select distinct ${own} into #wanted from #part;
        select ${columns.map(({ as }) => `w.${as}`).join(', ')}, count(${columns[0]!.to}) as n into #met from #wanted w left join ${tableName(to.table)} as t on ${columns.map((column) => equal(column, plain)).join(' and ')} group by ${columns.map(({ as }) => `w.${as}`).join(', ')};
        select p.*, m.n into #seen from #part p join #met m on ${columns.map(({ as }) => `p.${as} = m.${as}`).join(' and ')};
        select (select count(*) from #seen) as looked, (select count(*) from #seen where n > 0) as found, (select count(*) from #seen where n > 1) as several, ${examples(names, '#seen where n = 0', 'without')}, ${examples(names, '#seen where n > 1', 'with_several')}`
      const values = when ? [when.equals] : []
      return withFewer(ROWS, (limit) => answered(async () => {
        const ask = async (sample: string) => {
          try {
            return await one(query(limit, sample, false), values)
          } catch (error) {
            if (!differentOrders(error)) throw error
            return await one(query(limit, sample, true), values)
          }
        }
        let [row, isSample] = [await ask(sampled), sampled !== '']
        // a column that is nearly always empty can be empty in every page of the sample
        if (isSample && asNumber(row.looked) === 0) [row, isSample] = [await ask(''), false]
        const rows = asNumber(row.looked)
        return { rows, all: !isSample && rows <= limit, found: asNumber(row.found), several: asNumber(row.several), without: shownOf(row.without, names), withSeveral: shownOf(row.with_several, names) }
      }, whyOf))
    },
  }

  /** The newest day of each column in the whole table, because the newest row is seldom in a sample. Null when that takes too long. */
  async function newest(table: TableDescription, times: readonly (string | null)[], today: string): Promise<(string | null)[]> {
    const read = times.filter((name) => name !== null)
    if (read.length === 0) return times.map(() => null)
    const answer = await answered(() => one(`select ${read.map((name, index) => `(select convert(char(10), max(f.${quoted(name)}), 23) from ${tableName(table)} as f where f.${quoted(name)} < dateadd(day, 2, cast(@p1 as date))) as t${index}`).join(', ')}`, [today]), whyOf)
    return times.map((name) => (name === null || !answer.ok ? null : ((answer.value[`t${read.indexOf(name)}`] as string | null) ?? null)))
  }
}
