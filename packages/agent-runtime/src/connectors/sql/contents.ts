/**
 * What is in a database: its tables and views with the names of their columns, for a list that is kept and shown (WIS-4). No row is read.
 *
 * The readers of `@nexgile/agent-ontology/from-sql` say much more about each table and ask much more for it, which is right for the few tables of an area
 * and not for the thousands of a warehouse. Here a few questions tell of all of them.
 */
import { asList, asText, type SqlConnection, type TableListing, type TableName, tableKey } from '@nexgile/agent-ontology/from-sql'
import { ASKED_SYSTEMS, type AskedSystemName } from './asked-systems.ts'

export interface ContentColumn {
  name: string
  /** As the database writes it: `numeric(10,2)`. */
  type: string
  about: string | null
  /** The database makes its values out of others, by these words. An empty text: it does, and does not say how. */
  madeOf: string | null
}
export interface ContentTable extends TableName {
  kind: 'table' | 'view'
  about: string | null
  /** So many rows, as the database believes. */
  rows: number | null
  /** Those that the account may read. */
  columns: ContentColumn[]
  /** The names of the others, which it may not, or which were too many. */
  others: string[]
  /** How a view is made, when the database says it to this account. */
  definition: string | null
  /** What a view takes its rows from, when the database keeps that itself, and else null. */
  uses: { tables: TableName[]; hasFunctions: boolean } | null
  /** The tables that show the rows of this one as theirs. */
  isPartOf: TableName[]
}
export interface Contents {
  /** What stands before the schema in the whole name of a table, exactly as the system writes it: a database, a project, a catalog. Null: nothing does. */
  database: string | null
  /** Where a name without a schema is looked for. */
  schema: string | null
  /** Every schema with something in it that the account can see, also when it may read nothing there. */
  schemas: string[]
  tables: ContentTable[]
  /** There are more tables than were asked for. */
  isCut: boolean
}

/** What one system says about some of its tables. */
interface Told {
  columns: Array<ContentColumn & { table: TableName; isReadable: boolean }>
  definitions: Map<string, string>
  uses?: Map<string, NonNullable<ContentTable['uses']>>
  parents?: Map<string, TableName[]>
}
type Row = Record<string, unknown>
interface Asks {
  /** So many tables are asked for at once. */
  atOnce: number
  place(connection: SqlConnection): Promise<Pick<Contents, 'database' | 'schema'>>
  tell(connection: SqlConnection, tables: readonly TableListing[]): Promise<Told>
}

const isYes = (value: unknown): boolean => value === true || value === 1 || value === 't' || value === 'true' || value === 'YES'
const tableOf = (row: Row): TableName => ({ schema: String(row.schema), name: String(row.table) })
const column = (row: Row, type: string): Told['columns'][number] => ({ table: tableOf(row), name: String(row.name), type, about: asText(row.about) ?? null, madeOf: isYes(row.is_made) ? (asText(row.made_of) ?? '') : null, isReadable: row.readable === undefined || isYes(row.readable) })
const valuesOf = (tables: readonly TableName[]): string[] => tables.flatMap(({ schema, name }) => [schema, name])
/** `(schema = ? and table = ?) or …`. `place` writes the place of a value, counted from 1. */
const only = (tables: readonly TableName[], schema: string, table: string, place: (at: number) => string): string => tables.map((_, at) => `(${schema} = ${place(at * 2 + 1)} and ${table} = ${place(at * 2 + 2)})`).join(' or ')
const definitionsIn = (rows: readonly Row[]): Told['definitions'] => new Map(rows.flatMap((row) => { const text = asText(row.definition); return text === undefined ? [] : [[tableKey(tableOf(row)), text] as const] }))
const placeOf = (text: string) => async (connection: SqlConnection): Promise<Pick<Contents, 'database' | 'schema'>> => {
  const [row] = await connection.query(text, [])
  return { database: asText(row?.database) ?? null, schema: asText(row?.usual) ?? null }
}
const VIEWS = (tables: readonly TableListing[]) => tables.filter(({ kind }) => kind === 'view')

const ASKS: Readonly<Record<AskedSystemName, Asks>> = {
  postgresql: {
    atOnce: 500,
    place: placeOf('select current_schema()::text as usual'),
    async tell(connection, tables) {
      const chosen = [JSON.stringify(tables.map(({ schema, name }) => ({ schema, name })))]
      const WANTED = 'from jsonb_to_recordset($1::text::jsonb) as w(schema text, name text) join pg_namespace n on n.nspname = w.schema join pg_class c on c.relnamespace = n.oid and c.relname = w.name'
      const HEAD = 'n.nspname::text as schema, c.relname::text as "table"'
      const columns = await connection.query(
        `select ${HEAD}, a.attname::text as name, format_type(a.atttypid, a.atttypmod) as type, col_description(c.oid, a.attnum) as about, has_column_privilege(c.oid, a.attnum, 'SELECT') as readable,
          a.attgenerated <> '' as is_made, case when a.attgenerated <> '' then pg_get_expr(d.adbin, d.adrelid) end as made_of
        ${WANTED} join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped left join pg_attrdef d on d.adrelid = c.oid and d.adnum = a.attnum order by 1, 2, a.attnum`,
        chosen,
      )
      const views = await connection.query(
        `select ${HEAD}, pg_get_viewdef(c.oid) as definition,
          (select json_agg(distinct jsonb_build_array(tn.nspname, t.relname)) from pg_rewrite r join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = r.oid and d.refclassid = 'pg_class'::regclass and d.refobjid <> c.oid
            join pg_class t on t.oid = d.refobjid and t.relkind in ('r', 'p', 'v', 'm', 'f') join pg_namespace tn on tn.oid = t.relnamespace where r.ev_class = c.oid) as uses,
          exists (select from pg_rewrite r join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = r.oid and d.refclassid in ('pg_proc'::regclass, 'pg_operator'::regclass) where r.ev_class = c.oid) as has_functions
        ${WANTED} where c.relkind in ('v', 'm')`,
        chosen,
      )
      const parents = await connection.query(`select ${HEAD}, pn.nspname::text as to_schema, p.relname::text as to_name ${WANTED} join pg_inherits i on i.inhrelid = c.oid join pg_class p on p.oid = i.inhparent join pg_namespace pn on pn.oid = p.relnamespace`, chosen)
      return {
        columns: columns.map((row) => column(row, String(row.type))),
        definitions: definitionsIn(views),
        uses: new Map(views.map((row) => [tableKey(tableOf(row)), { tables: asList<[string, string]>(row.uses).map(([schema, name]) => ({ schema, name })), hasFunctions: isYes(row.has_functions) }])),
        parents: new Map([...Map.groupBy(parents, (row) => tableKey(tableOf(row)))].map(([key, rows]) => [key, rows.map((row) => ({ schema: String(row.to_schema), name: String(row.to_name) }))])),
      }
    },
  },

  sqlserver: {
    atOnce: 300,
    place: placeOf('select schema_name() as usual'),
    async tell(connection, tables) {
      const WANTED = `from sys.objects o join sys.schemas s on s.schema_id = o.schema_id where o.type in ('U', 'V') and (${only(tables, 's.name', 'o.name', (at) => `@p${at}`)})`
      const FULL = `quotename(s.name) + '.' + quotename(o.name)`
      const columns = await connection.query(
        `select s.name as [schema], o.name as [table], c.name as name, type_name(c.system_type_id) as base, c.max_length as max_length, c.precision as precision, c.scale as scale,
          (select top (1) cast(e.value as nvarchar(4000)) from sys.extended_properties e where e.class = 1 and e.major_id = o.object_id and e.minor_id = c.column_id and e.name = 'MS_Description') as about,
          isnull(has_perms_by_name(${FULL}, 'OBJECT', 'SELECT', c.name, 'COLUMN'), 0) as readable, cast(c.is_computed as int) as is_made, m.definition as made_of
        from sys.columns c left join sys.computed_columns m on m.object_id = c.object_id and m.column_id = c.column_id join sys.objects o on o.object_id = c.object_id join sys.schemas s on s.schema_id = o.schema_id
        where c.object_id in (select o.object_id ${WANTED}) order by s.name, o.name, c.column_id`,
        valuesOf(tables),
      )
      const views = await connection.query(`select s.name as [schema], o.name as [table], object_definition(o.object_id) as definition ${WANTED} and o.type = 'V'`, valuesOf(tables))
      return { columns: columns.map((row) => column(row, typeInSqlServer(row))), definitions: definitionsIn(views) }
    },
  },

  snowflake: {
    atOnce: 200,
    place: placeOf('select current_database() as "database", current_schema() as "usual"'),
    async tell(connection, tables) {
      const HEAD = '"schema", c.table_name as "table"'
      const columns = await connection.query(
        `select c.table_schema as ${HEAD}, c.column_name as "name", c.data_type as "type", c.character_maximum_length as "max_length", c.numeric_precision as "precision", c.numeric_scale as "scale", c.comment as "about"
        from information_schema.columns c where ${only(tables, 'c.table_schema', 'c.table_name', () => '?')} order by c.table_schema, c.table_name, c.ordinal_position`,
        valuesOf(tables),
      )
      const views = VIEWS(tables)
      const made = views.length === 0 ? [] : await connection.query(`select c.table_schema as ${HEAD}, c.view_definition as "definition" from information_schema.views c where ${only(views, 'c.table_schema', 'c.table_name', () => '?')}`, valuesOf(views))
      return { columns: columns.map((row) => column(row, typeInSnowflake(row))), definitions: definitionsIn(made) }
    },
  },

  databricks: {
    atOnce: 100,
    place: placeOf('select current_catalog() as `database`, current_schema() as usual'),
    async tell(connection, tables) {
      const HEAD = '`schema`, c.table_name as `table`'
      const place = (at: number) => `:p${at}`
      const columns = await connection.query(
        `select c.table_schema as ${HEAD}, c.column_name as name, c.full_data_type as type, c.comment as about from information_schema.columns c where ${only(tables, 'c.table_schema', 'c.table_name', place)} order by c.table_schema, c.table_name, c.ordinal_position`,
        valuesOf(tables),
      )
      const views = VIEWS(tables)
      const made = views.length === 0 ? [] : await connection.query(`select c.table_schema as ${HEAD}, c.view_definition as definition from information_schema.views c where ${only(views, 'c.table_schema', 'c.table_name', place)}`, valuesOf(views))
      return { columns: columns.map((row) => column(row, String(row.type))), definitions: definitionsIn(made) }
    },
  },

  // it says at the address of each table all that there is to know of it: https://docs.cloud.google.com/bigquery/docs/reference/rest/v2/tables
  bigquery: {
    atOnce: 16,
    place: (connection) => connection.service!.place(),
    async tell(connection, tables) {
      const all = await Promise.all(tables.map(async ({ schema, name }) => {
        const said = (await connection.service!.ask({ path: `/datasets/${encodeURIComponent(schema)}/tables/${encodeURIComponent(name)}` })) as BigQueryTable | null
        return { schema, table: name, fields: said?.schema?.fields ?? [], definition: said?.view?.useLegacySql === false ? said.view.query : said?.materializedView?.query }
      }))
      return {
        columns: all.flatMap(({ schema, table, fields }) => fields.map((field) => column({ schema, table, name: field.name, about: field.description }, typeInBigQuery(field)))),
        definitions: definitionsIn(all),
      }
    },
  },

  redshift: {
    atOnce: 100,
    place: placeOf('select current_schema() as "usual"'),
    async tell(connection, tables) {
      const at = (n: number) => `$${n}`
      const columns = await connection.query(
        `select n.nspname as "schema", c.relname as "table", a.attname as "name", format_type(a.atttypid, a.atttypmod) as "type", d.description as "about"
        from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace left join pg_description d on d.objoid = a.attrelid and d.objsubid = a.attnum
        where a.attnum > 0 and not a.attisdropped and (${only(tables, 'n.nspname', 'c.relname', at)}) order by n.nspname, c.relname, a.attnum`,
        valuesOf(tables),
      )
      // a view that is bound to its tables only when somebody reads it has no columns there
      const known = new Set(columns.map((row) => tableKey(tableOf(row))))
      const late = tables.filter((table) => !known.has(tableKey(table)))
      const bound = late.length === 0 ? [] : await connection.query(
        `select cols.view_schema as "schema", cols.view_name as "table", cols.col_name as "name", cols.col_type as "type" from pg_get_late_binding_view_cols() cols(view_schema name, view_name name, col_name name, col_type varchar, col_num int)
        where ${only(late, 'cols.view_schema', 'cols.view_name', at)} order by cols.view_schema, cols.view_name, cols.col_num`,
        valuesOf(late),
      )
      const views = VIEWS(tables)
      const made = views.length === 0 ? [] : await connection.query(`select n.nspname as "schema", c.relname as "table", pg_get_viewdef(c.oid) as "definition" from pg_class c join pg_namespace n on n.oid = c.relnamespace where ${only(views, 'n.nspname', 'c.relname', at)}`, valuesOf(views))
      return { columns: [...columns, ...bound].map((row) => column(row, String(row.type))), definitions: definitionsIn(made) }
    },
  },
}

/**
 * Rejects as a query of the catalogue does (`SqlFailed`, `ConnectionLost`). `mostTables`: no more are looked at, in the order of their names. `mostColumns`: of
 * one table.
 */
export async function contentsOf(system: AskedSystemName, connection: SqlConnection, { mostTables, mostColumns }: { mostTables: number; mostColumns: number }): Promise<Contents> {
  const { atOnce, place, tell } = ASKS[system]
  const listed = await ASKED_SYSTEMS[system].reader(connection, 'contents').list()
  const all = listed.filter(({ readable }) => readable)
  const chosen = all.slice(0, mostTables)
  const tables: ContentTable[] = []
  for (let from = 0; from < chosen.length; from += atOnce) {
    const some = chosen.slice(from, from + atOnce)
    const { columns, definitions, uses, parents } = await tell(connection, some)
    const columnsOf = Map.groupBy(columns, ({ table }) => tableKey(table))
    for (const { schema, name, kind, comment, rows } of some) {
      const key = tableKey({ schema, name })
      const own = columnsOf.get(key) ?? []
      const readable = own.filter(({ isReadable }) => isReadable)
      // it was taken away while it was asked for
      if (readable.length === 0) continue
      tables.push({
        schema, name, kind, about: comment ?? null, rows: rows.count,
        columns: readable.slice(0, mostColumns).map(({ name: called, type, about, madeOf }) => ({ name: called, type, about, madeOf })),
        others: [...own.filter(({ isReadable }) => !isReadable), ...readable.slice(mostColumns)].map(({ name: called }) => called),
        definition: definitions.get(key) ?? null,
        uses: uses?.get(key) ?? null,
        isPartOf: parents?.get(key) ?? [],
      })
    }
  }
  return { ...(await place(connection)), schemas: [...new Set(listed.map(({ schema }) => schema))], tables, isCut: all.length > chosen.length }
}

interface BigQueryColumn { name: string; type: string; mode?: string; precision?: string; scale?: string; maxLength?: string; description?: string; fields?: BigQueryColumn[] }
interface BigQueryTable { schema?: { fields?: BigQueryColumn[] }; view?: { query?: string; useLegacySql?: boolean }; materializedView?: { query?: string } }
/** The names in its answers are those of its old SQL. */
const NEW_NAMES: Readonly<Record<string, string>> = { INTEGER: 'INT64', FLOAT: 'FLOAT64', BOOLEAN: 'BOOL', RECORD: 'STRUCT' }
function typeInBigQuery({ type, mode, precision, scale, maxLength, fields }: BigQueryColumn): string {
  const name = NEW_NAMES[type.toUpperCase()] ?? type.toUpperCase()
  const more = name === 'STRUCT' ? `<${(fields ?? []).map((field) => `${field.name} ${typeInBigQuery(field)}`).join(', ')}>` : precision !== undefined ? `(${precision}${scale === undefined ? '' : `, ${scale}`})` : maxLength === undefined ? '' : `(${maxLength})`
  return (mode === 'REPEATED' ? `ARRAY<${name}${more}>` : `${name}${more}`).slice(0, 300)
}

const isGiven = (value: unknown): value is string | number => value !== null && value !== undefined
/** What a text has when nobody says how long it can be. */
const MOST_LETTERS = 16_777_216
function typeInSnowflake({ type, precision, scale, max_length: letters }: Row): string {
  const name = String(type)
  if (name === 'NUMBER') return `NUMBER(${isGiven(precision) ? precision : 38},${isGiven(scale) ? scale : 0})`
  return name === 'TEXT' ? (isGiven(letters) && Number(letters) < MOST_LETTERS ? `VARCHAR(${letters})` : 'VARCHAR') : name
}
function typeInSqlServer({ base, max_length: bytes, precision, scale }: Row): string {
  // one that a program made, of which an account without a right on it does not even see the name
  if (!isGiven(base)) return 'other'
  const name = String(base)
  if (name === 'decimal' || name === 'numeric') return `${name}(${String(precision)},${String(scale)})`
  if (!/^(?:n?(?:var)?char|(?:var)?binary)$/.test(name)) return name
  // in bytes, two for each sign of an n-type. -1 is without a limit
  return `${name}(${Number(bytes) < 0 ? 'max' : name.startsWith('n') ? Number(bytes) / 2 : Number(bytes)})`
}
