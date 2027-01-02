/**
 * What is in a database: its tables and views with the names of their columns, for a list that is kept and shown (WIS-4). No row is read.
 *
 * The readers of `@nexgile/agent-ontology/from-sql` say much more about each table and ask much more for it, which is right for the few tables of an area
 * and not for the thousands of a warehouse. Here a few questions tell of all of them.
 */
import { asList, askingApp, asText, columnListsIn, type DatabaseReader, DOCUMENT_ENGINES, type SqlConnection, SqlFailed, type TableListing, type TableName, tableKey } from '@nexgile/agent-ontology/from-sql'
import { ASKED_SYSTEMS, type AskedSystemName } from './asked-systems.ts'

export interface ContentColumn {
  name: string
  /** As the database writes it: `numeric(10,2)`. Of a type that the company made it is what such a type holds, `numeric(12,2)` or `enum('new', 'paid')`, and `named` says how the company calls it. */
  type: string
  named?: string
  about: string | null
  /** The database makes its values out of others, by these words. An empty text: it does, and does not say how. */
  madeOf: string | null
}
/** Columns of one table whose values stand in another one. The two lists have the same order. */
export interface ContentReference {
  columns: string[]
  to: TableName
  toColumns: string[]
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
  /** As the database has them written down; most warehouses do not look whether they are true. Empty: it has none, or does not say them to this account. */
  primaryKey: string[]
  references: ContentReference[]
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
  /** False: the database did not say its keys, so that none of them stands in a table means nothing. */
  hasKeys: boolean
}

/** What one system says about some of its tables. */
interface Told {
  columns: Array<ContentColumn & { table: TableName; isReadable: boolean }>
  definitions: Map<string, string>
  uses?: Map<string, NonNullable<ContentTable['uses']>>
  parents?: Map<string, TableName[]>
  /** Of a system that says them beside the columns. */
  keys?: KeyPart[]
}
type Row = Record<string, unknown>
/** One column of a key: of the one of its table (`isPrimary`), or of one that leads to another table. */
interface KeyPart {
  table: TableName
  /** What the key is called. */
  key: string
  column: string
  isPrimary: boolean
  to?: { table: TableName; column: string }
}
type TellKeys = (connection: SqlConnection, tables: readonly TableListing[]) => Promise<KeyPart[]>
interface Asks {
  /** So many tables are asked for at once. */
  atOnce: number
  place(connection: SqlConnection): Promise<Pick<Contents, 'database' | 'schema'>>
  tell(connection: SqlConnection, tables: readonly TableListing[]): Promise<Told>
  /** The parts of the keys, each key in the order of its columns. Left out: `tell` has said them. */
  keys?: TellKeys
}

const isYes = (value: unknown): boolean => value === true || value === 1 || value === 't' || value === 'true' || value === 'YES'
const tableOf = (row: Row): TableName => ({ schema: String(row.schema), name: String(row.table) })
const column = (row: Row, type: string): Told['columns'][number] => ({ table: tableOf(row), name: String(row.name), type, about: asText(row.about) ?? null, madeOf: isYes(row.is_made) ? (asText(row.made_of) ?? '') : null, isReadable: row.readable === undefined || isYes(row.readable) })
/** So many letters of a type are kept (data-connections/catalogue.ts). */
const MOST_OF_A_TYPE = 280
/** `enum('new', 'it''s paid')`, as others write such a type. With too many of them it ends with `, …)`. */
function fewWords(labels: readonly string[]): string {
  const all = labels.map((label) => `'${label.replaceAll("'", "''")}'`)
  const whole = `enum(${all.join(', ')})`
  if (whole.length <= MOST_OF_A_TYPE) return whole
  let length = 'enum(…)'.length
  return `enum(${all.slice(0, all.findIndex((one) => (length += one.length + 2) > MOST_OF_A_TYPE)).map((one) => `${one}, `).join('')}…)`
}
const valuesOf = (tables: readonly TableName[]): string[] => tables.flatMap(({ schema, name }) => [schema, name])
/** `(schema = ? and table = ?) or …`. `place` writes the place of a value, counted from 1. */
const only = (tables: readonly TableName[], schema: string, table: string, place: (at: number) => string): string => tables.map((_, at) => `(${schema} = ${place(at * 2 + 1)} and ${table} = ${place(at * 2 + 2)})`).join(' or ')
const definitionsIn = (rows: readonly Row[]): Told['definitions'] => new Map(rows.flatMap((row) => { const text = asText(row.definition); return text === undefined ? [] : [[tableKey(tableOf(row)), text] as const] }))
const placeOf = (text: string) => async (connection: SqlConnection): Promise<Pick<Contents, 'database' | 'schema'>> => {
  const [row] = await connection.query(text, [])
  return { database: asText(row?.database) ?? null, schema: asText(row?.usual) ?? null }
}
const VIEWS = (tables: readonly TableListing[]) => tables.filter(({ kind }) => kind === 'view')
const isGiven = (value: unknown): value is string | number => value !== null && value !== undefined
/** Of rows with `schema`, `table`, `own`, `kind`, `name`, and for a reference `to_schema`, `to_table`, `to_name`. Where the other table is one that the account may not see, its name is null. */
const partsIn = (rows: readonly Row[], primary: string): KeyPart[] => rows.flatMap((row) => {
  const part = { table: tableOf(row), key: String(row.own), column: String(row.name), isPrimary: row.kind === primary }
  if (part.isPrimary) return [part]
  return isGiven(row.to_table) && isGiven(row.to_schema) && isGiven(row.to_name) ? [{ ...part, to: { table: { schema: String(row.to_schema), name: String(row.to_table) }, column: String(row.to_name) } }] : []
})

/** A system that is no database describes many of its objects in one answer, with the keys of each. What the account may not read, it does not name. */
const OF_APPS: Asks = {
  atOnce: 40,
  place: async (connection) => ({ ...(await connection.service!.place()), database: null }),
  async tell(connection, tables) {
    const { tables: described } = await askingApp(connection)('/described', { tables: tables.map(({ schema, name }) => ({ schema, name })) })
    return {
      columns: described.flatMap(({ schema, name, columns }) => columns.map((one) => column({ schema, table: name, name: one.name, about: one.comment }, one.type))),
      definitions: new Map(),
      keys: described.flatMap(({ schema, name, primaryKey, foreignKeys }): KeyPart[] => [
        ...(primaryKey ?? []).map((own) => ({ table: { schema, name }, key: '', column: own, isPrimary: true })),
        ...foreignKeys.flatMap(({ name: key, columns, to, toColumns }) => columns.map((own, at) => ({ table: { schema, name }, key: key ?? own, column: own, isPrimary: false, to: { table: to, column: toColumns[at]! } }))),
      ]),
    }
  },
}

const ASKS: Readonly<Record<AskedSystemName, Asks>> = {
  salesforce: OF_APPS, sap: OF_APPS, servicenow: OF_APPS, dynamics: OF_APPS,

  postgresql: {
    atOnce: 500,
    place: placeOf('select current_schema()::text as usual'),
    async tell(connection, tables) {
      const chosen = [JSON.stringify(tables.map(({ schema, name }) => ({ schema, name })))]
      const WANTED = 'from jsonb_to_recordset($1::text::jsonb) as w(schema text, name text) join pg_namespace n on n.nspname = w.schema join pg_class c on c.relnamespace = n.oid and c.relname = w.name'
      const HEAD = 'n.nspname::text as schema, c.relname::text as "table"'
      // "shop.euros" is a number: what stands in a column of a type with a check (a domain) is what the type below it holds. And "order_state" is one of a few words, which nobody but the database knows
      const BEHIND = `cross join lateral (with recursive behind as (select t.oid, t.typtype, t.typbasetype, case when t.typtype = 'd' then t.typtypmod else a.atttypmod end as mod from pg_type t where t.oid = a.atttypid
          union all select t.oid, t.typtype, t.typbasetype, case when t.typtype = 'd' then t.typtypmod else behind.mod end from behind join pg_type t on t.oid = behind.typbasetype where behind.typtype = 'd')
          select behind.oid, mod, case when t.typcategory = 'A' then '[]' else '' end as many,
            (select json_agg(l.enumlabel order by l.enumsortorder) from pg_enum l where l.enumtypid = case when t.typcategory = 'A' then t.typelem else t.oid end) as labels from behind join pg_type t on t.oid = behind.oid where behind.typtype <> 'd') b`
      const columns = await connection.query(
        `select ${HEAD}, a.attname::text as name, format_type(b.oid, b.mod) as type, b.labels, b.many, format_type(a.atttypid, a.atttypmod) as named, col_description(c.oid, a.attnum) as about, has_column_privilege(c.oid, a.attnum, 'SELECT') as readable,
          a.attgenerated <> '' as is_made, case when a.attgenerated <> '' then pg_get_expr(d.adbin, d.adrelid) end as made_of
        ${WANTED} join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped ${BEHIND} left join pg_attrdef d on d.adrelid = c.oid and d.adnum = a.attnum order by 1, 2, a.attnum`,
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
        columns: columns.map((row) => {
          const labels = asList<string>(row.labels)
          const type = labels.length === 0 ? String(row.type) : `${fewWords(labels)}${String(row.many)}`
          return { ...column(row, type), ...(type !== String(row.named) && { named: String(row.named) }) }
        }),
        definitions: definitionsIn(views),
        uses: new Map(views.map((row) => [tableKey(tableOf(row)), { tables: asList<[string, string]>(row.uses).map(([schema, name]) => ({ schema, name })), hasFunctions: isYes(row.has_functions) }])),
        parents: new Map([...Map.groupBy(parents, (row) => tableKey(tableOf(row)))].map(([key, rows]) => [key, rows.map((row) => ({ schema: String(row.to_schema), name: String(row.to_name) }))])),
      }
    },
    keys: async (connection, tables) => partsIn(await connection.query(
      `select n.nspname::text as schema, c.relname::text as "table", k.conname::text as own, k.contype::text as kind, a.attname::text as name, tn.nspname::text as to_schema, tc.relname::text as to_table, ta.attname::text as to_name
      from jsonb_to_recordset($1::text::jsonb) as w(schema text, name text) join pg_namespace n on n.nspname = w.schema join pg_class c on c.relnamespace = n.oid and c.relname = w.name
      join pg_constraint k on k.conrelid = c.oid and k.contype in ('p', 'f') cross join lateral unnest(k.conkey) with ordinality o(num, at) join pg_attribute a on a.attrelid = c.oid and a.attnum = o.num
      left join pg_class tc on tc.oid = k.confrelid left join pg_namespace tn on tn.oid = tc.relnamespace left join pg_attribute ta on ta.attrelid = tc.oid and ta.attnum = k.confkey[o.at] order by 1, 2, 3, o.at`,
      [JSON.stringify(tables.map(({ schema, name }) => ({ schema, name })))],
    ), 'p'),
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
    async keys(connection, tables) {
      const PLACE = 's.name as [schema], o.name as [table]'
      const WANTED = `join sys.schemas s on s.schema_id = o.schema_id where o.type = 'U' and (${only(tables, 's.name', 'o.name', (at) => `@p${at}`)})`
      const primary = await connection.query(
        `select ${PLACE}, i.name as own, 'p' as kind, col_name(k.object_id, k.column_id) as name from sys.indexes i join sys.index_columns k on k.object_id = i.object_id and k.index_id = i.index_id and k.key_ordinal > 0
        join sys.objects o on o.object_id = i.object_id ${WANTED} and i.is_primary_key = 1 order by s.name, o.name, k.key_ordinal`,
        valuesOf(tables),
      )
      const links = await connection.query(
        `select ${PLACE}, f.name as own, 'f' as kind, col_name(k.parent_object_id, k.parent_column_id) as name, object_schema_name(f.referenced_object_id) as to_schema, object_name(f.referenced_object_id) as to_table,
          col_name(k.referenced_object_id, k.referenced_column_id) as to_name
        from sys.foreign_keys f join sys.foreign_key_columns k on k.constraint_object_id = f.object_id join sys.objects o on o.object_id = f.parent_object_id ${WANTED} and f.is_disabled = 0 order by s.name, o.name, f.name, k.constraint_column_id`,
        valuesOf(tables),
      )
      return partsIn([...primary, ...links], 'p')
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
    // its catalogue has the names of the keys and not their columns, and this says both, of a whole schema at once: https://docs.snowflake.com/en/sql-reference/sql/show-primary-keys
    async keys(connection, tables) {
      const wanted = new Set(tables.map(tableKey))
      const all: Row[] = []
      const inOrder = (rows: readonly Row[]) => rows.toSorted((one, other) => Number(one.key_sequence) - Number(other.key_sequence))
      for (const schema of new Set(tables.map((table) => table.schema))) {
        const place = `in schema "${schema.replaceAll('"', '""')}"`
        const primary = inOrder(await connection.query(`show primary keys ${place}`, [])).map((row) => ({ schema: row.schema_name, table: row.table_name, own: row.constraint_name, kind: 'p', name: row.column_name }))
        const links = inOrder(await connection.query(`show imported keys ${place}`, [])).map((row) => ({
          schema: row.fk_schema_name, table: row.fk_table_name, own: row.fk_name, kind: 'f', name: row.fk_column_name, to_schema: row.pk_schema_name, to_table: row.pk_table_name, to_name: row.pk_column_name,
        }))
        all.push(...primary, ...links)
      }
      return partsIn(all, 'p').filter(({ table }) => wanted.has(tableKey(table)))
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
    keys: async (connection, tables) => partsIn(await connection.query(
      `select k.table_schema as \`schema\`, k.table_name as \`table\`, k.constraint_name as own, k.constraint_type as kind, u.column_name as name, o.table_schema as to_schema, o.table_name as to_table, o.column_name as to_name
      from information_schema.table_constraints k
      join information_schema.key_column_usage u on u.constraint_schema = k.constraint_schema and u.constraint_name = k.constraint_name and u.table_schema = k.table_schema and u.table_name = k.table_name
      left join information_schema.referential_constraints r on r.constraint_schema = k.constraint_schema and r.constraint_name = k.constraint_name and k.constraint_type = 'FOREIGN KEY'
      left join information_schema.key_column_usage o on o.constraint_catalog = r.unique_constraint_catalog and o.constraint_schema = r.unique_constraint_schema and o.constraint_name = r.unique_constraint_name and o.ordinal_position = u.position_in_unique_constraint
      where ${only(tables, 'k.table_schema', 'k.table_name', (at) => `:p${at}`)} order by k.table_schema, k.table_name, k.constraint_name, u.ordinal_position`,
      valuesOf(tables),
    ), 'PRIMARY KEY'),
  },

  // it says at the address of each table all that there is to know of it: https://docs.cloud.google.com/bigquery/docs/reference/rest/v2/tables
  bigquery: {
    atOnce: 16,
    place: (connection) => connection.service!.place(),
    async tell(connection, tables) {
      const { database } = await connection.service!.place()
      const all = await Promise.all(tables.map(async ({ schema, name }) => {
        const said = (await connection.service!.ask({ path: `/datasets/${encodeURIComponent(schema)}/tables/${encodeURIComponent(name)}` })) as BigQueryTable | null
        return { schema, table: name, fields: said?.schema?.fields ?? [], definition: said?.view?.useLegacySql === false ? said.view.query : said?.materializedView?.query, keys: keysInBigQuery({ schema, name }, said?.tableConstraints, database) }
      }))
      return {
        columns: all.flatMap(({ schema, table, fields }) => fields.map((field) => column({ schema, table, name: field.name, about: field.description }, typeInBigQuery(field)))),
        definitions: definitionsIn(all),
        keys: all.flatMap(({ keys }) => keys),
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
    // its leader gives no list of columns as a list, so they are read out of the words of the key
    async keys(connection, tables) {
      const rows = await connection.query(
        `select n.nspname as "schema", c.relname as "table", k.conname as "own", k.contype as "kind", pg_get_constraintdef(k.oid) as "written", tn.nspname as "to_schema", tc.relname as "to_table"
        from pg_constraint k join pg_class c on c.oid = k.conrelid join pg_namespace n on n.oid = c.relnamespace left join pg_class tc on tc.oid = k.confrelid left join pg_namespace tn on tn.oid = tc.relnamespace
        where k.contype in ('p', 'f') and (${only(tables, 'n.nspname', 'c.relname', (at) => `$${at}`)}) order by n.nspname, c.relname, k.conname`,
        valuesOf(tables),
      )
      return partsIn(rows.flatMap((row) => {
        const [from = [], to = []] = columnListsIn(String(row.written))
        return from.map((name, at) => ({ ...row, name, to_name: to[at] ?? null }))
      }), 'p')
    },
  },
}

/**
 * Rejects as a query of the catalogue does (`SqlFailed`, `ConnectionLost`). `mostTables`: no more are looked at, in the order of their names. `mostColumns`: of
 * one table.
 */
export async function contentsOf(system: AskedSystemName, connection: SqlConnection, { mostTables, mostColumns }: { mostTables: number; mostColumns: number }): Promise<Contents> {
  const { atOnce, place, tell, keys: tellKeys } = ASKS[system]
  const listed = await ASKED_SYSTEMS[system].reader(connection, 'contents').list()
  const all = listed.filter(({ readable }) => readable)
  const chosen = all.slice(0, mostTables)
  const tables: ContentTable[] = []
  let hasKeys = true
  for (let from = 0; from < chosen.length; from += atOnce) {
    const some = chosen.slice(from, from + atOnce)
    const { columns, definitions, uses, parents, keys: toldKeys } = await tell(connection, some)
    const keys = toldKeys ?? (await keysOr(connection, some, tellKeys))
    hasKeys &&= keys !== null
    const keysOf = Map.groupBy(keys ?? [], ({ table }) => tableKey(table))
    const columnsOf = Map.groupBy(columns, ({ table }) => tableKey(table))
    for (const { schema, name, kind, comment, rows } of some) {
      const key = tableKey({ schema, name })
      const own = columnsOf.get(key) ?? []
      const readable = own.filter(({ isReadable }) => isReadable)
      // it was taken away while it was asked for
      if (readable.length === 0) continue
      tables.push({
        schema, name, kind, about: comment ?? null, rows: rows.count,
        columns: readable.slice(0, mostColumns).map(({ name: called, type, named, about, madeOf }) => ({ name: called, type, ...(named !== undefined && { named }), about, madeOf })),
        others: [...own.filter(({ isReadable }) => !isReadable), ...readable.slice(mostColumns)].map(({ name: called }) => called),
        definition: definitions.get(key) ?? null,
        uses: uses?.get(key) ?? null,
        isPartOf: parents?.get(key) ?? [],
        ...keysIn(keysOf.get(key) ?? [], new Set(readable.slice(0, mostColumns).map(({ name: called }) => called))),
      })
    }
  }
  return { ...(await place(connection)), schemas: [...new Set(listed.map(({ schema }) => schema))], tables, isCut: all.length > chosen.length, hasKeys }
}

export const isAskedSystem = (system: string): system is AskedSystemName => Object.hasOwn(ASKED_SYSTEMS, system)

/** Each of these asks more of a database than `contentsOf` does, and one that keeps documents looks at some of them, so fewer tables are described. */
const MOST_DESCRIBED = { tables: 2_000, collections: 200, atOnce: 50 }
/** The same of a system for which there are no questions here (Oracle, MySQL, MongoDB, DynamoDB), in the words of its reader for the drafts of the map. */
export async function describedContents(reader: Pick<DatabaseReader, 'engine' | 'list' | 'describe'>, signal: AbortSignal): Promise<Pick<Contents, 'tables' | 'isCut' | 'hasKeys'>> {
  const ofDocuments = (DOCUMENT_ENGINES as readonly string[]).includes(reader.engine)
  const all = (await reader.list()).filter(({ readable }) => readable)
  const chosen = all.slice(0, ofDocuments ? MOST_DESCRIBED.collections : MOST_DESCRIBED.tables)
  const tables: ContentTable[] = []
  for (let from = 0; from < chosen.length; from += MOST_DESCRIBED.atOnce) {
    signal.throwIfAborted()
    const described = await reader.describe(chosen.slice(from, from + MOST_DESCRIBED.atOnce))
    // a list inside of documents is no table of its own here
    for (const { schema, name, kind, comment, rows, columns, primaryKey, foreignKeys, list } of described.tables) {
      if (list) continue
      tables.push({
        schema, name, kind, about: comment ?? null, rows: rows.count,
        columns: columns.map((column) => ({ name: column.name, type: column.type, about: column.comment ?? null, madeOf: null })),
        others: [], definition: null, uses: null, isPartOf: [],
        primaryKey: primaryKey ?? [], references: foreignKeys.map(({ columns: own, to, toColumns }) => ({ columns: own, to, toColumns })),
      })
    }
  }
  return { tables, isCut: all.length > chosen.length, hasKeys: !ofDocuments }
}

/** Null: the database does not say its keys to this account, and is read without them. */
async function keysOr(connection: SqlConnection, tables: readonly TableListing[], tell: TellKeys | undefined): Promise<KeyPart[] | null> {
  const some = tables.filter(({ kind }) => kind === 'table')
  if (some.length === 0 || !tell) return []
  try {
    return await tell(connection, some)
  } catch (error) {
    if (error instanceof SqlFailed) return null
    throw error
  }
}

/** A key with a column that the account may not read is none for whoever asks with it, and its name is not said. */
function keysIn(parts: readonly KeyPart[], readable: ReadonlySet<string>): Pick<ContentTable, 'primaryKey' | 'references'> {
  const primary = parts.filter(({ isPrimary }) => isPrimary).map((part) => part.column)
  const links = [...Map.groupBy(parts.filter(({ to }) => to !== undefined), ({ key }) => key).values()]
  const references = links.map((some): ContentReference => ({ columns: some.map((part) => part.column), to: some[0]!.to!.table, toColumns: some.map(({ to }) => to!.column) }))
  const isReadable = (names: readonly string[]) => names.every((name) => readable.has(name))
  return { primaryKey: isReadable(primary) ? primary : [], references: references.filter((one) => isReadable(one.columns)) }
}

interface BigQueryColumn { name: string; type: string; mode?: string; precision?: string; scale?: string; maxLength?: string; description?: string; fields?: BigQueryColumn[] }
interface BigQueryKeys {
  primaryKey?: { columns?: string[] }
  foreignKeys?: Array<{ name?: string; referencedTable: { projectId?: string; datasetId: string; tableId: string }; columnReferences: Array<{ referencingColumn: string; referencedColumn: string }> }>
}
function keysInBigQuery(table: TableName, { primaryKey, foreignKeys = [] }: BigQueryKeys = {}, project: string | null): KeyPart[] {
  const own = (primaryKey?.columns ?? []).map((name): KeyPart => ({ table, key: '', column: name, isPrimary: true }))
  // one of another project is a table of another database
  const links = foreignKeys.filter(({ referencedTable: { projectId = project } }) => projectId === project).flatMap(({ name, referencedTable, columnReferences }, nth) => columnReferences.map((pair): KeyPart => ({
    table, key: `${nth} ${name ?? ''}`, column: pair.referencingColumn, isPrimary: false, to: { table: { schema: referencedTable.datasetId, name: referencedTable.tableId }, column: pair.referencedColumn },
  })))
  return [...own, ...links]
}
interface BigQueryTable { tableConstraints?: BigQueryKeys; schema?: { fields?: BigQueryColumn[] }; view?: { query?: string; useLegacySql?: boolean }; materializedView?: { query?: string } }
/** The names in its answers are those of its old SQL. */
const NEW_NAMES: Readonly<Record<string, string>> = { INTEGER: 'INT64', FLOAT: 'FLOAT64', BOOLEAN: 'BOOL', RECORD: 'STRUCT' }
function typeInBigQuery({ type, mode, precision, scale, maxLength, fields }: BigQueryColumn): string {
  const name = NEW_NAMES[type.toUpperCase()] ?? type.toUpperCase()
  const more = name === 'STRUCT' ? `<${(fields ?? []).map((field) => `${field.name} ${typeInBigQuery(field)}`).join(', ')}>` : precision !== undefined ? `(${precision}${scale === undefined ? '' : `, ${scale}`})` : maxLength === undefined ? '' : `(${maxLength})`
  return (mode === 'REPEATED' ? `ARRAY<${name}${more}>` : `${name}${more}`).slice(0, 300)
}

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
