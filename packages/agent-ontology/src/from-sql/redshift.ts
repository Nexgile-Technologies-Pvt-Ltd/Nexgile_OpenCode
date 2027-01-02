/**
 * Reads what a Redshift says about itself. It came out of a PostgreSQL of 2005, so its catalogue is the one of that time, and it stands on the
 * machine that plans the questions alone: https://docs.aws.amazon.com/redshift/latest/dg/c_SQL_functions_leader_node_only.html (read on
 * 28 December 2026). A question of the catalogue can name no table of a company and no view that begins with `svv_`, so there are several.
 */
import { asNumber, asText, orNothing, type SqlConnection, type SqlFailed, type WhyOf } from './connection.ts'
import { digitsOf, placeOf, tableKey, type AccountReport, type ColumnDescription, type ColumnKind, type DatabaseReader, type ForeignKey, type Found, type HiddenIn, type RowCount, type TableDescription, type TableListing, type TableName } from './describe.ts'
import { countsOf, plainReader, tableIn, type Catalogue, type PlainSql } from './plain.ts'

const KINDS: Record<string, ColumnKind> = {
  'character varying': 'text', character: 'text', name: 'text', smallint: 'integer', integer: 'integer', bigint: 'integer', numeric: 'decimal', real: 'decimal', 'double precision': 'decimal', boolean: 'boolean',
  date: 'date', 'timestamp without time zone': 'moment', 'timestamp with time zone': 'moment', 'time without time zone': 'time', 'time with time zone': 'text', super: 'json', 'binary varying': 'binary',
}

const GONE = ['42P01', '42703', '3F000', '42883']
/** What a row can answer with: a value that does not fit, a number that is too large, a division by zero. It has one code for all of them. */
const isByARow = (code: string): boolean => code.startsWith('22') || code === 'XX000'
const whyOf: WhyOf = ({ code }) => (code === '42501' || code === 'no_access' ? 'no_right' : code === '57014' || code === 'timeout' ? 'too_slow' : GONE.includes(code) ? 'gone' : isByARow(code) ? 'failed' : null)
const brokenView = ({ code }: SqlFailed): string | null => {
  const what = code === '22012' ? 'it divides by zero' : GONE.includes(code) ? 'something that it uses is not there' : code === '0A000' ? 'it uses something that Redshift has not' : isByARow(code) ? 'a value in it does not fit' : null
  return what && `The database cannot read it: ${what} (${code}).`
}

const quoted = (name: string): string => `"${name.replaceAll('"', '""')}"`
/** Longer than this, a text is no value that is compared. */
const LONG = 4_000
/** It turns no yes or no into a text, and compares the largest and the smallest of them in no way. */
const yesOrNo = (name: string): string => `case when ${name} then 'true' when not ${name} then 'false' end`
const isPadded = (type: string): boolean => /^character(?! varying)/.test(type)

export const redshiftSql: PlainSql = {
  quoted,
  place: (at) => `$${at}`,
  part: ({ columns, table, where, rows, large }) => {
    const all = [...(where === null ? [] : [`(${where})`]), ...(large ? [`random() < ${(Number(large.percent) / 100).toFixed(8)}`] : [])]
    return `select ${columns} from ${tableIn({ quoted }, table)} as f${all.length === 0 ? '' : ` where ${all.join(' and ')}`} limit ${rows}`
  },
  limited: (text, rows) => `${text} limit ${rows}`,
  value: (name, { kind, type, maxLength }) =>
    kind === 'boolean' ? yesOrNo(name) : kind === 'json' ? `case when ${name} is not null then left(json_serialize(${name}), ${LONG}) end` : kind !== 'text' ? name : isPadded(type) ? `rtrim(${name})` : maxLength === undefined || maxLength > LONG ? `left(${name}, ${LONG})` : name,
  asText: (value, sort) => (sort?.kind === 'boolean' ? yesOrNo(value) : `cast(${value} as varchar)`),
  exact: (value) => `collate(cast(${value} as varchar), 'cs')`,
  hasValue: (value, { kind }) => (kind === 'text' ? `trim(${value}) <> ''` : `${value} is not null`),
  equal: (target, sort, value) => `${sort.kind === 'boolean' || sort.kind === 'json' ? redshiftSql.value(target, sort) : target} = ${value}`,
  telling: (text) => `(len(${text}) > 3 and ${text} ~ '[0-9]' and ${text} ~ '[a-zA-Z]' or ${text} ~ '.@.')`,
  length: (text) => `len(${text})`,
  dayOf: (value) => `to_char(${value}, 'YYYY-MM-DD')`,
  dayAfterTomorrow: (place) => `dateadd(day, 2, cast(${place} as date))`,
  fromNothing: '',
  joins: true,
  areDifferentOrders: (error) => /different collations?/i.test((error as Error | undefined)?.message ?? ''),
  whyOf,
}

type Query = SqlConnection['query']
/** A yes comes as the letter that the line has for it. */
const isYes = (value: unknown): boolean => value === true || value === 't' || value === 'true'

/** Schemas of the system itself, and the tables in which it keeps the rows of a materialized view. */
const OWN_SCHEMAS = `left(n.nspname, 3) <> 'pg_' and n.nspname not in ('information_schema', 'catalog_history')`
const TABLES = `from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.relkind in ('r', 'v') and ${OWN_SCHEMAS} and left(c.relname, 8) <> 'mv_tbl__'`
/** A name with a schema that the account may not use is an error there and no "no". */
const mayIn = (right: string): string => `case when has_schema_privilege(n.nspname, 'usage') then has_table_privilege(quote_ident(n.nspname) || '.' || quote_ident(c.relname), '${right}') else false end`

/** Rights with which nothing can be changed. Everybody may make tables that are gone with the session (TEMP). */
const HARMLESS = /^(?:SELECT|USAGE|REFERENCES|TEMP(?:ORARY)?|EXECUTE|EXPLAIN RLS|EXPLAIN MASKING|IGNORE RLS|ACCESS SYSTEM TABLE|ACCESS CATALOG)$/i

export interface RedshiftRights {
  name: string
  isSuper: boolean
  /** The rules about rows do not hold for it. */
  isAboveRowRules: boolean
  /** What it may change: `INSERT on shop.orders`. */
  changes: string[]
  /** What it may read by a role. The functions of the catalogue know only of rights that were given to a user, a group or everybody. */
  readsByRole(table: TableName): boolean
}

/**
 * What an account may do. Two sources, because none of them has everything: the functions of the catalogue know who owns a table, and the views
 * know roles and the rights for all tables of a schema or of the database. The views show an ordinary account only what concerns itself.
 */
export async function rightsInRedshift(query: Query): Promise<RedshiftRights> {
  const [who] = await query('select u.usename as name, u.usesuper as super, u.usecreatedb as creates from pg_user u where u.usename = current_user', [])
  const name = String(who?.name ?? '')
  const isSuper = isYes(who?.super)
  // it may do everything, so a list of it would name every table
  if (isSuper) return { name, isSuper, isAboveRowRules: true, changes: ['a superuser may change everything'], readsByRole: () => true }
  const tables = await query(
    `select t.* from (select n.nspname as "schema", c.relname as "name", pg_get_userbyid(c.relowner) = current_user as "own", ${['insert', 'update', 'delete', 'drop'].map((right) => `${mayIn(right)} as "${right}"`).join(', ')} ${TABLES}) t where t."own" or t."insert" or t."update" or t."delete" or t."drop"`,
    [],
  )
  const schemas = await query(`select n.nspname as "name", pg_get_userbyid(n.nspowner) = current_user as "own", has_schema_privilege(n.nspname, 'create') as "create" from pg_namespace n where ${OWN_SCHEMAS}`, [])
  const [database] = await query(`select has_database_privilege(current_database(), 'create') as "create"`, [])
  const views = {
    relation: await query(`select p.namespace_name as "schema", p.relation_name as "name", p.privilege_type as "what" from svv_relation_privileges p where left(p.namespace_name, 3) <> 'pg_' and p.namespace_name <> 'information_schema'`, []),
    schema: await query(`select p.namespace_name as "schema", p.privilege_type as "what", p.privilege_scope as "scope" from svv_schema_privileges p where left(p.namespace_name, 3) <> 'pg_' and p.namespace_name <> 'information_schema'`, []),
    database: await query('select p.privilege_type as "what", p.privilege_scope as "scope" from svv_database_privileges p where p.database_name = current_database()', []),
    system: await query('select p.system_privilege as "what" from svv_system_privileges p', []),
  }
  const whatOf = (row: Record<string, unknown>): string => String(row.what).toUpperCase()
  const isChange = (row: Record<string, unknown>): boolean => !HARMLESS.test(whatOf(row))
  const allIn = (scope: unknown): string => (scope === 'SCHEMAS' ? 'all schemas' : `all ${String(scope).toLowerCase()}`)
  const changes = [
    ...tables.flatMap((row) => {
      const place = `${String(row.schema)}.${String(row.name)}`
      return isYes(row.own) ? [`owner of the table ${place}`] : ['insert', 'update', 'delete', 'drop'].filter((right) => isYes(row[right])).map((right) => `${right.toUpperCase()} on ${place}`)
    }),
    ...schemas.flatMap((row) => (isYes(row.own) ? [`owner of the schema ${String(row.name)}`] : isYes(row.create) ? [`CREATE on the schema ${String(row.name)}`] : [])),
    ...(isYes(database?.create) ? ['CREATE on the database'] : []),
    ...(isYes(who?.creates) ? ['it can make databases'] : []),
    ...views.relation.filter(isChange).map((row) => `${whatOf(row)} on ${String(row.schema)}.${String(row.name)}`),
    ...views.schema.filter(isChange).map((row) => (row.scope === 'SCHEMA' ? `${whatOf(row)} on the schema ${String(row.schema)}` : `${whatOf(row)} on ${allIn(row.scope)} in the schema ${String(row.schema)}`)),
    ...views.database.filter(isChange).map((row) => (row.scope === 'DATABASE' ? `${whatOf(row)} on the database` : `${whatOf(row)} on ${allIn(row.scope)} of the database`)),
    ...views.system.filter(isChange).map((row) => `the right of the system ${whatOf(row)}`),
  ]
  const everywhere = (scope: string, what: string) => views.database.some((row) => row.scope === scope && whatOf(row) === what)
  const inSchema = (schema: string, scope: string, what: string) => views.schema.some((row) => row.schema === schema && row.scope === scope && whatOf(row) === what)
  return {
    name,
    isSuper,
    isAboveRowRules: views.system.some((row) => whatOf(row) === 'IGNORE RLS'),
    changes: [...new Set(changes)],
    readsByRole: ({ schema, name: table }) =>
      (inSchema(schema, 'SCHEMA', 'USAGE') || everywhere('SCHEMAS', 'USAGE')) &&
      (views.relation.some((row) => row.schema === schema && row.name === table && whatOf(row) === 'SELECT') || inSchema(schema, 'TABLES', 'SELECT') || everywhere('TABLES', 'SELECT')),
  }
}

/** `PostgreSQL 8.0.2 on …, Redshift 1.0.127393`: only the end says something. */
export const redshiftVersion = (said: string): string => /Redshift [\d.]+/.exec(said)?.[0] ?? said

const placesOf = (tables: number, schema: string, table: string): string => Array.from({ length: tables }, (_, at) => `(${schema} = $${at * 2 + 1} and ${table} = $${at * 2 + 2})`).join(' or ')
const valuesOf = (tables: readonly TableName[]): string[] => tables.flatMap(({ schema, name }) => [schema, name])

/**
 * Where the tables with these names are. Every name is in small letters there, also in quotes, unless the table was made with the setting that keeps
 * capitals: https://docs.aws.amazon.com/redshift/latest/dg/r_enable_case_sensitive_identifier.html. A name as it is written comes first.
 */
export async function findInRedshift(query: Query, names: ReadonlyArray<readonly string[]>): Promise<Array<(TableName & { readable: boolean }) | 'elsewhere' | null>> {
  const [here] = await query('select current_database() as "database", current_schema() as "usual"', [])
  const wanted = names.map((parts) => parts.toReversed())
  const last = [...new Set(wanted.map(([name = '']) => name.toLowerCase()))]
  const all = await query(`select n.nspname as "schema", c.relname as "name", ${mayIn('select')} as "readable" ${TABLES} and lower(c.relname) in (${last.map((_, at) => `$${at + 1}`).join(', ')})`, last)
  return wanted.map(([name = '', schema, database]) => {
    if (database !== undefined && database.toLowerCase() !== String(here!.database)) return 'elsewhere'
    if (schema !== undefined && /^(?:pg_|information_schema$)/i.test(schema)) return 'elsewhere'
    const inSchema = schema ?? String(here!.usual)
    const same = all.filter((row) => String(row.schema).toLowerCase() === inSchema.toLowerCase() && String(row.name).toLowerCase() === name.toLowerCase())
    const found = same.find((row) => row.schema === inSchema && row.name === name) ?? same.find((row) => row.name === name.toLowerCase()) ?? (same.length === 1 ? same[0] : undefined)
    return found ? { schema: String(found.schema), name: String(found.name), readable: isYes(found.readable) } : null
  })
}

/** A column as the catalogue has it. `type`: `character varying(100)`. */
export interface RedshiftColumn {
  table: TableName
  name: string
  type: string
  nullable: boolean
  counted: boolean
  comment?: string
}

/** A view that is bound to its tables only when somebody reads it has no columns in the catalogue. A function says them. */
export async function columnsInRedshift(query: Query, tables: readonly TableName[]): Promise<RedshiftColumn[]> {
  if (tables.length === 0) return []
  const rows = await query(
    `select n.nspname as "schema", c.relname as "table", a.attname as "name", format_type(a.atttypid, a.atttypmod) as "type", a.attnotnull as "filled", f.adsrc as "usual", d.description as "comment"
    from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
    left join pg_attrdef f on f.adrelid = a.attrelid and f.adnum = a.attnum left join pg_description d on d.objoid = a.attrelid and d.objsubid = a.attnum
    where a.attnum > 0 and not a.attisdropped and (${placesOf(tables.length, 'n.nspname', 'c.relname')}) order by n.nspname, c.relname, a.attnum`,
    valuesOf(tables),
  )
  const found = rows.map((row): RedshiftColumn => {
    const comment = asText(row.comment)
    return { table: { schema: String(row.schema), name: String(row.table) }, name: String(row.name), type: String(row.type), nullable: !isYes(row.filled), counted: /identity"?\s*\(/i.test(String(row.usual ?? '')), ...(comment ? { comment } : {}) }
  })
  const known = new Set(found.map(({ table }) => tableKey(table)))
  const late = tables.filter((table) => !known.has(tableKey(table)))
  if (late.length === 0) return found
  const bound = await query(`select cols.view_schema as "schema", cols.view_name as "table", cols.col_name as "name", cols.col_type as "type" ${LATE} where ${placesOf(late.length, 'cols.view_schema', 'cols.view_name')} order by cols.view_schema, cols.view_name, cols.col_num`, valuesOf(late))
  return [...found, ...bound.map((row): RedshiftColumn => ({ table: { schema: String(row.schema), name: String(row.table) }, name: String(row.name), type: String(row.type), nullable: true, counted: false }))]
}
const LATE = 'from pg_get_late_binding_view_cols() cols(view_schema name, view_name name, col_name name, col_type varchar, col_num int)'

/** `FOREIGN KEY (a, "B c") REFERENCES shop.orders(id)`: the names in each pair of brackets. */
export function columnListsIn(written: string): string[][] {
  return [...written.matchAll(/\(((?:"(?:[^"]|"")*"|[^()"])*)\)/g)].map(([, list]) => [...list!.matchAll(/"((?:[^"]|"")*)"|([^",\s]+)/g)].map(([, inQuotes, bare]) => inQuotes?.replaceAll('""', '"') ?? bare!))
}

export function redshiftReader(connection: SqlConnection, name: string): DatabaseReader {
  const query: Query = (text, values) => connection.query(text, values)
  let known: Promise<RedshiftRights> | null = null
  const rights = () => (known ??= rightsInRedshift(query))
  const unknown: RowCount = { count: null, how: 'unknown' }
  const isView = (row: Record<string, unknown>): boolean => row.kind === 'v'
  /** A table that nobody has counted yet has a number below one. */
  const believed = (row: Record<string, unknown>): RowCount => (isView(row) || asNumber(row.rows) < 1 ? unknown : { count: Math.round(asNumber(row.rows)), how: 'statistics' })
  const heads = (more = '', values: readonly string[] = []) =>
    query(
      `select n.nspname as "schema", c.relname as "name", c.relkind as "kind", c.reltuples as "rows", obj_description(c.oid, 'pg_class') as "comment", ${mayIn('select')} as "readable",
        (select count(*) from pg_attribute a where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped) as "columns" ${TABLES}${more}`,
      values,
    )
  const mayRead = async (row: Record<string, unknown>): Promise<boolean> => isYes(row.readable) || (await rights()).readsByRole({ schema: String(row.schema), name: String(row.name) })

  // The plan of a question says that something is added to it, and not what (https://docs.aws.amazon.com/redshift/latest/dg/r_EXPLAIN.html). Of masks it says nothing to an ordinary account
  const hasRules = async (one: TableName): Promise<boolean> => (await orNothing(() => query(`explain select 1 from ${tableIn({ quoted }, one)}`, []))).some((row) => /\b(?:RLS|LF) SecureScan\b/.test(Object.values(row).join(' ')))

  const catalogue: Catalogue = {
    brokenView,

    async account(): Promise<AccountReport> {
      const { name: who, isSuper, isAboveRowRules, changes } = await rights()
      if (isSuper) return { name: who, tooMuch: ['The account is a superuser: it may read, change and delete everything.'] }
      return {
        name: who,
        tooMuch: [
          ...changes.map((change) => (change.startsWith('owner') ? `The account is the ${change}.` : change.startsWith('it can') ? `The account: ${change}.` : `The account has ${change.startsWith('the right') ? change : `the right ${change}`}.`)),
          ...(isAboveRowRules ? ['The account passes by the rules that hide rows from other accounts.'] : []),
        ],
      }
    },

    async list(): Promise<TableListing[]> {
      const rows = await heads()
      // of these the catalogue knows no column
      const late = rows.some((row) => isView(row) && asNumber(row.columns) === 0) ? await query(`select cols.view_schema as "schema", cols.view_name as "name", count(*) as "columns" ${LATE} group by cols.view_schema, cols.view_name`, []) : []
      const columnsOf = new Map(late.map((row) => [tableKey({ schema: String(row.schema), name: String(row.name) }), asNumber(row.columns)]))
      const listed: TableListing[] = []
      for (const row of rows) {
        const one = { schema: String(row.schema), name: String(row.name) }
        const comment = asText(row.comment)
        listed.push({ ...one, kind: isView(row) ? 'view' : 'table', columns: asNumber(row.columns) || (columnsOf.get(tableKey(one)) ?? 0), rows: believed(row), readable: await mayRead(row), ...(comment ? { comment } : {}) })
      }
      return listed.sort((a, b) => (placeOf(a) < placeOf(b) ? -1 : 1))
    },

    async find(names) {
      const found: (Found | null)[] = []
      for (const one of await findInRedshift(query, names)) found.push(one === null || one === 'elsewhere' ? one : { schema: one.schema, name: one.name, readable: one.readable || (await rights()).readsByRole(one) })
      return found
    },

    hides: async (wanted) => { const found: HiddenIn[] = []; for (const one of wanted) found.push({ someRows: await hasRules(one), masked: [] }); return found },

    async describe(wanted) {
      const about = new Map((wanted.length === 0 ? [] : await heads(` and (${placesOf(wanted.length, 'n.nspname', 'c.relname')})`, valuesOf(wanted))).map((row) => [tableKey({ schema: String(row.schema), name: String(row.name) }), row]))
      const there = wanted.filter((one) => about.has(tableKey(one)))
      const columns = Map.groupBy(await columnsInRedshift(query, there), ({ table }) => tableKey(table))
      // it keeps keys and does not look at them
      const keys = there.length === 0 ? [] : await query(
        `select n.nspname as "schema", c.relname as "table", k.conname as "own", k.contype as "kind", pg_get_constraintdef(k.oid) as "written", tn.nspname as "to_schema", tc.relname as "to_table"
        from pg_constraint k join pg_class c on c.oid = k.conrelid join pg_namespace n on n.oid = c.relnamespace left join pg_class tc on tc.oid = k.confrelid left join pg_namespace tn on tn.oid = tc.relnamespace
        where k.contype in ('p', 'u', 'f') and (${placesOf(there.length, 'n.nspname', 'c.relname')}) order by n.nspname, c.relname, k.conname`,
        valuesOf(there),
      )
      const readable = new Map<string, boolean>()
      for (const one of there) readable.set(tableKey(one), await mayRead(about.get(tableKey(one))!))
      const counted = await countsOf(connection, redshiftSql, there.filter((one) => { const head = about.get(tableKey(one))!; return !isView(head) && believed(head) === unknown && readable.get(tableKey(one)) }))
      const ruled = new Set<string>()
      for (const one of there) if (readable.get(tableKey(one)) && (await hasRules(one))) ruled.add(tableKey(one))
      const described = there.map((one): TableDescription => {
        const head = about.get(tableKey(one))!
        const comment = asText(head.comment)
        const own = keys.filter((row) => row.schema === one.schema && row.table === one.name)
        const listOf = (kind: string) => own.filter((row) => row.kind === kind).map((row) => columnListsIn(String(row.written))[0] ?? [])
        return {
          ...one,
          kind: isView(head) ? 'view' : 'table',
          ...(comment ? { comment } : {}),
          rows: counted.get(tableKey(one)) ?? believed(head),
          readable: readable.get(tableKey(one))!,
          ...(ruled.has(tableKey(one)) ? { someRowsOnly: true as const } : {}),
          columns: (columns.get(tableKey(one)) ?? []).map(columnFrom),
          primaryKey: listOf('p')[0] ?? null,
          uniqueKeys: listOf('u'),
          foreignKeys: own.filter((row) => row.kind === 'f' && row.to_table !== null).map((row): ForeignKey => {
            const [from = [], to = []] = columnListsIn(String(row.written))
            return { name: String(row.own), columns: from, to: { schema: String(row.to_schema), name: String(row.to_table) }, toColumns: to }
          }),
        }
      })
      return { tables: described, notRead: wanted.filter((one) => !about.has(tableKey(one))).map((one) => ({ table: { schema: one.schema, name: one.name }, why: 'gone', message: `There is no table "${placeOf(one)}" any more, or the account may not see it.` })) }
    },
  }

  return plainReader(connection, name, 'redshift', redshiftSql, catalogue)
}

/** The columns of a table that the account may read, for the checks: a right is for the whole table. */
export async function redshiftMayRead(connection: SqlConnection, table: TableName): Promise<Set<string>> {
  return new Set((await columnsInRedshift((text, values) => connection.query(text, values), [table])).map(({ name }) => name))
}

export const typeInRedshift = (said: string): { base: string; numbers: number[] } => {
  const [, base = '', list = '', rest = ''] = /^([a-z ]+?)\s*(?:\(([\d,\s]+)\))?((?: with(?:out)? time zone)?)$/i.exec(said.trim()) ?? [said, said]
  return { base: `${base}${rest}`.toLowerCase(), numbers: list === '' ? [] : list.split(',').map(Number) }
}

function columnFrom({ name, type, nullable, counted, comment }: RedshiftColumn): ColumnDescription {
  const { base, numbers: [first, second] } = typeInRedshift(type)
  const scale = base === 'numeric' ? (second ?? 0) : null
  const kind: ColumnKind = base === 'numeric' && scale === 0 ? 'integer' : (KINDS[base] ?? 'other')
  return {
    name, kind, type, nullable,
    ...(kind === 'text' && first !== undefined ? { maxLength: first } : {}),
    ...(base === 'bigint' || (kind === 'integer' && base === 'numeric' && (first ?? 18) > 15) ? { big: true } : {}),
    ...(base === 'numeric' ? digitsOf(kind, scale) : {}),
    ...(counted ? { counted: true } : {}),
    ...(comment ? { comment } : {}),
  }
}
