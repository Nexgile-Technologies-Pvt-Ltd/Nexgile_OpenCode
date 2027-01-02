/** Asks a PostgreSQL about its rows for the checks. Each query only reads, and the connection gives it a limit of time. */
import { asList, asNumber, type SqlConnection } from '../from-sql/connection.ts'
import { columnOf, type TableDescription } from '../from-sql/describe.ts'
import { LARGE, ROWS } from '../from-sql/limits.ts'
import { differentTexts, quoted, tableName, valueOrNull, whyOf } from '../from-sql/postgres.ts'
import { QUESTION_SQL } from '../questions/sql.ts'
import { commonKeyQuestions } from './common-keys.ts'
import { answered, EXAMPLES, linesFrom, numberFrom, perhapsSame, withFewer, type RowQuestions, type Shown } from './rows.ts'

const kindOf = (table: TableDescription, name: string) => columnOf(table, name)?.kind ?? 'other'
/** JSON has no equality, so it is compared as the text that it is. */
const value = (table: TableDescription, name: string): string => (kindOf(table, name) === 'json' ? `f.${quoted(name)}::text` : `f.${quoted(name)}`)
/** What nobody has filled in, whether the system writes nothing there or a text without a letter, is null. */
const filledIn = (table: TableDescription, name: string): string => (kindOf(table, name) === 'text' ? valueOrNull(value(table, name)) : value(table, name))
const list = (texts: readonly string[], type: string): string => `to_json(array[${texts.join(', ')}]::${type}[])`
const examples = (names: readonly string[], from: string): string => `(select json_agg(x.e) from (select json_build_array(${names.join(', ')}) as e from ${from}${names.length > 0 ? ` order by ${names.join(', ')}` : ''} limit ${EXAMPLES}) x)`

/** Pages by chance, the same ones each time, of a table with very many rows. A view has no pages. */
const sampleOf = ({ kind, rows: { count } }: TableDescription): string => (kind === 'view' || count === null || count <= LARGE ? '' : ` tablesample system (${Math.max(0.000_001, (100 * ROWS) / count).toFixed(6)}) repeatable (1)`)

export function postgresRows(connection: SqlConnection): RowQuestions {
  const one = async (text: string, values: readonly (string | number)[] = []): Promise<Record<string, unknown>> => (await connection.query(text, values))[0]!

  /** The columns that the account may read. A right can be for some columns of a table only. */
  async function mayRead(table: TableDescription, columns: readonly string[]): Promise<Set<string>> {
    const rows = await connection.query(
      `select a.attname::text as name from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = $1 and c.relname = $2 and a.attnum > 0 and not a.attisdropped and has_column_privilege(c.oid, a.attnum, 'SELECT')`,
      [table.schema, table.name],
    )
    const allowed = new Set(rows.map(({ name }) => String(name)))
    return new Set(columns.filter((name) => allowed.has(name)))
  }

  return {
    number: numberFrom(connection, QUESTION_SQL.postgresql, whyOf),
    lines: linesFrom(connection, QUESTION_SQL.postgresql, whyOf),
    keys: commonKeyQuestions(connection, 'postgresql'),
    async fill({ table, columns, times, today }) {
      const allowed = await answered(() => mayRead(table, [...columns, ...times]), whyOf)
      if (!allowed.ok) return allowed
      const read = columns.filter((name) => allowed.value.has(name))
      if (read.length === 0) return { ok: false, why: 'no_right' }
      const sampled = sampleOf(table)
      const part = (names: readonly string[], limit: number) => `part as materialized (select ${names.map((name, index) => `${filledIn(table, name)} as v${index}`).join(', ')} from ${tableName(table)} f${sampled} limit ${limit + 1})`
      return withFewer(ROWS, (limit) => answered(async () => {
        const isBinary = (name: string) => kindOf(table, name) === 'binary'
        const row = await one(`with ${part(read, limit)} select count(*)::int as rows,
          ${list(read.map((_, index) => `count(*) filter (where v${index} is null)`), 'int')} as empty,
          ${list(read.map((name, index) => (isBinary(name) ? 'null' : `sum(length(v${index}::text))`)), 'float8')} as letters,
          ${list(read.map((name, index) => (isBinary(name) ? 'false' : `coalesce(min(v${index}::text) <> max(v${index}::text), false)`)), 'bool')} as varies from part`)
        const [rows, empty, letters, varies] = [asNumber(row.rows), asList<number>(row.empty), asList<number | null>(row.letters), asList<boolean>(row.varies)]
        const pairs = perhapsSame(read.map((name, index) => ({ name, kind: kindOf(table, name), empty: empty[index]!, letters: letters[index] ?? null, varies: varies[index]! })))
        const compared = [...new Set(pairs.flat())]
        const at = (name: string) => `v${compared.indexOf(name)}::text`
        const differs = pairs.length === 0 ? [] : asList<number>((await one(`with ${part(compared, limit)} select ${list(pairs.map(([left, right]) => `count(*) filter (where ${at(left)} is distinct from ${at(right)})`), 'int')} as differs from part`)).differs)
        return { rows, all: sampled === '' && rows <= limit, empty: columns.map((name) => (allowed.value.has(name) ? empty[read.indexOf(name)]! : null)), same: pairs.filter((_, index) => differs[index] === 0), newest: await newest(table, times.map((name) => (allowed.value.has(name) ? name : null)), today) }
      }, whyOf))
    },

    async twice({ table, columns, when, show }) {
      const names = columns.map((_, index) => `v${index}`)
      const filled = names.map((name) => `${name} is not null`).join(' and ')
      return withFewer(ROWS, (limit) => answered(async () => {
        const row = await one(`with part as materialized (select ${columns.map((name, index) => `${filledIn(table, name)} as v${index}`).join(', ')} from ${tableName(table)} f${when ? ` where f.${quoted(when.column)}::text = $1` : ''} limit ${limit + 1}),
          many as materialized (select ${names.join(', ')}, count(*) as n from part where ${filled} group by ${names.join(', ')} having count(*) > 1)
          select (select count(*)::int from part) as rows, (select count(*)::int from part where not (${filled})) as empty, (select coalesce(sum(n), 0)::int from many) as twice, ${examples(show.map((name) => `v${columns.indexOf(name)}::text`), 'many')} as examples`, when ? [when.equals] : [])
        return { rows: asNumber(row.rows), all: asNumber(row.rows) <= limit, twice: asNumber(row.twice), empty: asNumber(row.empty), examples: asList<Shown>(row.examples) }
      }, whyOf))
    },

    async partners({ from, to, when, show }) {
      const columns = from.columns.map((name, index) => ({ from: filledIn(from.table, name), to: value(to.table, to.columns[index]!).replace(/^f\./, 't.'), as: `v${index}` }))
      const own = columns.map(({ as }) => as).join(', ')
      const shown = show.map((name, index) => ({ text: `(${filledIn(from.table, name)})::text`, as: `s${index}` }))
      const names = shown.map(({ as }) => as)
      const sampled = sampleOf(from.table)
      const query = (limit: number, sample: string, asTexts: boolean) => `
        with part as materialized (select ${[...columns.map((column) => `${column.from} as ${column.as}`), ...shown.map(({ text, as }) => `${text} as ${as}`)].join(', ')} from ${tableName(from.table)} f${sample}
          where ${columns.map((column) => `${column.from} is not null`).join(' and ')}${when ? ` and f.${quoted(when.column)}::text = $1` : ''} limit ${limit + 1}),
        met as materialized (select ${columns.map(({ as }) => `w.${as}`).join(', ')}, count(${columns[0]!.to}) as n from (select distinct ${own} from part) w
          left join ${tableName(to.table)} t on ${columns.map((column) => (asTexts ? `${column.to}::text collate "C" = w.${column.as}::text collate "C"` : `${column.to} = w.${column.as}`)).join(' and ')} group by ${columns.map(({ as }) => `w.${as}`).join(', ')}),
        seen as materialized (select p.*, m.n from part p join met m on ${columns.map(({ as }) => `p.${as} = m.${as}`).join(' and ')})
        select count(*)::int as rows, count(*) filter (where n > 0)::int as found, count(*) filter (where n > 1)::int as several, ${examples(names, 'seen where n = 0')} as without, ${examples(names, 'seen where n > 1')} as with_several from seen`
      const values = when ? [when.equals] : []
      return withFewer(ROWS, (limit) => answered(async () => {
        const ask = async (sample: string) => {
          try {
            return await one(query(limit, sample, false), values)
          } catch (error) {
            // a number in a text column, or two texts with different orders of letters
            if (!differentTexts(error)) throw error
            return await one(query(limit, sample, true), values)
          }
        }
        let [row, isSample] = [await ask(sampled), sampled !== '']
        // a column that is nearly always empty can be empty in every page of the sample
        if (isSample && asNumber(row.rows) === 0) [row, isSample] = [await ask(''), false]
        const rows = asNumber(row.rows)
        return { rows, all: !isSample && rows <= limit, found: asNumber(row.found), several: asNumber(row.several), without: asList<Shown>(row.without), withSeveral: asList<Shown>(row.with_several) }
      }, whyOf))
    },
  }

  /** The newest day of each column in the whole table, because the newest row is seldom in a sample. Null when that takes too long. */
  async function newest(table: TableDescription, times: readonly (string | null)[], today: string): Promise<(string | null)[]> {
    const read = times.filter((name) => name !== null)
    if (read.length === 0) return times.map(() => null)
    const answer = await answered(() => one(`select ${list(read.map((name) => `(select to_char(max(f.${quoted(name)}), 'YYYY-MM-DD') from ${tableName(table)} f where f.${quoted(name)} < $1::text::date + 2)`), 'text')} as newest`, [today]), whyOf)
    const found = answer.ok ? asList<string | null>(answer.value.newest) : []
    return times.map((name) => (name === null ? null : (found[read.indexOf(name)] ?? null)))
  }
}
