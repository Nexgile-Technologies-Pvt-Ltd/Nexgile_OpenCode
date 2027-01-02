/** Reads what a Databricks says about itself. Only the tables of the catalogue that the connection names. The same answers as `postgres.ts`. */
import { asNumber, asText, orNothing, type SqlConnection, type SqlFailed, type WhyOf } from './connection.ts'
import { digitsOf, placeOf, tableKey, type AccountReport, type ColumnDescription, type ColumnKind, type DatabaseReader, type ForeignKey, type Found, type HiddenIn, type RowCount, type TableDescription, type TableListing, type TableName } from './describe.ts'
import { countsOf, plainReader, tableIn, type Catalogue, type PlainSql } from './plain.ts'

const KINDS: Record<string, ColumnKind> = {
  string: 'text', varchar: 'text', char: 'text', tinyint: 'integer', smallint: 'integer', int: 'integer', bigint: 'integer', decimal: 'decimal', float: 'decimal', double: 'decimal', boolean: 'boolean',
  date: 'date', timestamp: 'moment', timestamp_ntz: 'moment', binary: 'binary', struct: 'json', map: 'json', array: 'json', variant: 'json',
}

const GONE = ['42P01', '42703', '42704']
/** What a row can answer with: a value that does not fit, a number that is too large, a division by zero. */
const isByARow = (code: string): boolean => code.startsWith('22')
const whyOf: WhyOf = ({ code }) => (code === '42501' || code === 'no_access' ? 'no_right' : ['57KD0', '57014', 'timeout'].includes(code) ? 'too_slow' : GONE.includes(code) ? 'gone' : isByARow(code) ? 'failed' : null)
const brokenView = ({ code }: SqlFailed): string | null => {
  const what = code === '22012' ? 'it divides by zero' : GONE.includes(code) ? 'something that it uses is not there' : isByARow(code) ? 'a value in it does not fit' : null
  return what && `The database cannot read it: ${what} (${code}).`
}

const quoted = (name: string): string => `\`${name.replaceAll('`', '``')}\``
/** Longer than this, a text is no value that is compared. */
const LONG = 4_000

export const databricksSql: PlainSql = {
  quoted,
  place: (at) => `:p${at}`,
  part: ({ columns, table, where, rows, large }) => `select ${columns} from ${tableIn({ quoted }, table)}${large ? ` tablesample (${large.percent} percent)` : ''} as f${where === null ? '' : ` where ${where}`} limit ${rows}`,
  limited: (text, rows) => `${text} limit ${rows}`,
  value: (name, { kind, maxLength }) => (kind === 'json' ? `left(to_json(${name}), ${LONG})` : kind === 'text' && (maxLength === undefined || maxLength > LONG) ? `left(${name}, ${LONG})` : name),
  asText: (value) => `cast(${value} as string)`,
  exact: (value) => `collate(cast(${value} as string), 'UTF8_BINARY')`,
  hasValue: (value, { kind }) => (kind === 'text' ? `trim(${value}) <> ''` : `${value} is not null`),
  equal: (target, _, value) => `${target} = ${value}`,
  telling: (text) => `(length(${text}) > 3 and ${text} rlike '[0-9]' and ${text} rlike '[a-zA-Z]' or ${text} rlike '.@.')`,
  length: (text) => `length(${text})`,
  dayOf: (value) => `date_format(${value}, 'yyyy-MM-dd')`,
  dayAfterTomorrow: (place) => `date_add(cast(${place} as date), 2)`,
  fromNothing: '',
  joins: true,
  areDifferentOrders: () => false,
  whyOf,
}

export interface DatabricksGrant {
  /** `MODIFY`, `OWN`. */
  right: string
  /** `table`, `schema`, `catalog`. */
  on: string
  name: string
}
/** Rights with which nothing in a table can be changed. */
const HARMLESS = /^(?:USE[ _]CATALOG|USE[ _]SCHEMA|SELECT|EXECUTE|BROWSE|READ[ _]VOLUME|READ[ _]FILES)$/i
/** What an account may change: `MODIFY on table shop.orders`. */
export const changingInDatabricks = (grants: readonly DatabricksGrant[]): string[] => grants.filter(({ right }) => !HARMLESS.test(right)).map(({ right, on, name }) => (right === 'OWN' ? `owner of the ${on} ${name}` : `${right} on ${on} ${name}`))
export const databricksVersion = (said: string): string => `Databricks ${/^[\d.]+/.exec(said)?.[0] ?? said}`

/** The rights that an account has by itself and through its groups, in the order of what weighs most. An owner may do everything. */
export const RIGHTS_IN_DATABRICKS = `select r.level as \`on\`, r.name as name, r.what as what from (
    select 'catalog' as level, catalog_name as name, privilege_type as what, grantee as who from information_schema.catalog_privileges
    union all select 'schema', schema_name, privilege_type, grantee from information_schema.schema_privileges
    union all select 'table', concat(table_schema, '.', table_name), privilege_type, grantee from information_schema.table_privileges
    union all select 'catalog', catalog_name, 'OWN', catalog_owner from information_schema.catalogs where catalog_name = current_catalog()
    union all select 'schema', schema_name, 'OWN', schema_owner from information_schema.schemata where schema_name <> 'information_schema'
    union all select 'table', concat(table_schema, '.', table_name), 'OWN', table_owner from information_schema.tables where table_schema <> 'information_schema'
  ) r where r.who = session_user() or is_account_group_member(r.who)`
export const grantFrom = (row: Record<string, unknown>): DatabricksGrant => ({ right: String(row.what), on: String(row.on), name: String(row.name) })

export function databricksReader(connection: SqlConnection, name: string): DatabaseReader {
  const TABLES = "t.table_schema <> 'information_schema'"
  const isView = (row: Record<string, unknown>): boolean => /VIEW/i.test(String(row.kind))
  const tables = () =>
    connection.query(
      `select t.table_schema as \`schema\`, t.table_name as name, t.table_type as kind, t.comment as comment, count(c.column_name) as columns
      from information_schema.tables t left join information_schema.columns c on c.table_schema = t.table_schema and c.table_name = t.table_name where ${TABLES} group by t.table_schema, t.table_name, t.table_type, t.comment`,
      [],
    )
  const unknown: RowCount = { count: null, how: 'unknown' }

  /** Only the chosen tables, whatever their columns are called in this view of the catalogue. */
  const onlyOf = (chosen: readonly TableName[]) => (schema: string, table: string) => chosen.map((_, at) => `(${schema} = :p${at * 2 + 1} and ${table} = :p${at * 2 + 2})`).join(' or ')
  /** The two name the function that hides something, and not what it does for this account. */
  async function hidingIn(chosen: readonly TableName[]): Promise<{ masks: Record<string, unknown>[]; filters: Record<string, unknown>[] }> {
    if (chosen.length === 0) return { masks: [], filters: [] }
    const [only, values] = [onlyOf(chosen), chosen.flatMap((one) => [one.schema, one.name])]
    const masks = await orNothing(() => connection.query(`select m.table_schema as \`schema\`, m.table_name as \`table\`, m.column_name as name from information_schema.column_masks m where ${only('m.table_schema', 'm.table_name')}`, values))
    const filters = await orNothing(() => connection.query(`select f.table_schema as \`schema\`, f.table_name as \`table\` from information_schema.row_filters f where ${only('f.table_schema', 'f.table_name')}`, values))
    return { masks, filters }
  }

  const catalogue: Catalogue = {
    brokenView,

    async account(): Promise<AccountReport> {
      const [who] = await connection.query('select session_user() as name', [])
      return { name: String(who?.name), tooMuch: changingInDatabricks((await connection.query(RIGHTS_IN_DATABRICKS, [])).map(grantFrom)).map((change) => (change.startsWith('owner') ? `The account is the ${change}.` : `The account has the right ${change}.`)) }
    },

    async list(): Promise<TableListing[]> {
      return (await tables())
        .map((row): TableListing => {
          const comment = asText(row.comment)
          return { schema: String(row.schema), name: String(row.name), kind: isView(row) ? 'view' : 'table', columns: asNumber(row.columns), rows: unknown, readable: true, ...(comment ? { comment } : {}) }
        })
        .sort((a, b) => (placeOf(a) < placeOf(b) ? -1 : 1))
    },

    // every name is kept in small letters there
    async find(names) {
      const all = await connection.query('select t.table_catalog as `database`, t.table_schema as `schema`, t.table_name as name, current_schema() as usual from information_schema.tables t', [])
      return names.map((parts): Found | null => {
        const [one, schema, database] = parts.toReversed().map((part) => part.toLowerCase())
        if (database !== undefined && database !== all[0]?.database) return 'elsewhere'
        const found = all.find((row) => row.name === one && row.schema === (schema ?? all[0]?.usual))
        return found === undefined ? null : found.schema === 'information_schema' ? 'elsewhere' : { schema: String(found.schema), name: String(found.name), readable: true }
      })
    },

    async hides(wanted) {
      const { masks, filters } = await hidingIn(wanted)
      const isOf = ({ schema, name: table }: TableName) => (row: Record<string, unknown>): boolean => row.schema === schema && row.table === table
      return wanted.map((one) => ({ someRows: filters.some(isOf(one)), masked: masks.filter(isOf(one)).map((row) => ({ name: String(row.name), isText: false, masked: 'maybe' as const })) }))
    },

    async describe(wanted) {
      const heads = new Map((await tables()).map((row) => [tableKey({ schema: String(row.schema), name: String(row.name) }), row]))
      const there = wanted.filter((one) => heads.has(tableKey(one)))
      const chosen = there.flatMap((one) => [one.schema, one.name])
      const only = onlyOf(there)
      const about = (text: string) => (there.length === 0 ? Promise.resolve([]) : connection.query(text, chosen))
      const columns = await about(
        `select c.table_schema as \`schema\`, c.table_name as \`table\`, c.column_name as name, c.full_data_type as type, c.is_nullable as nullable, c.is_identity as counted, c.comment as comment
        from information_schema.columns c where ${only('c.table_schema', 'c.table_name')} order by c.table_schema, c.table_name, c.ordinal_position`,
      )
      // it keeps keys and does not look at them. The key of a link stands in the same place of the other key
      const keys = await about(
        `select k.table_schema as \`schema\`, k.table_name as \`table\`, k.constraint_name as own, k.constraint_type as kind, u.column_name as name, o.table_schema as to_schema, o.table_name as to_table, o.column_name as to_name
        from information_schema.table_constraints k
        join information_schema.key_column_usage u on u.constraint_schema = k.constraint_schema and u.constraint_name = k.constraint_name and u.table_schema = k.table_schema and u.table_name = k.table_name
        left join information_schema.referential_constraints r on r.constraint_schema = k.constraint_schema and r.constraint_name = k.constraint_name and k.constraint_type = 'FOREIGN KEY'
        left join information_schema.key_column_usage o on o.constraint_catalog = r.unique_constraint_catalog and o.constraint_schema = r.unique_constraint_schema and o.constraint_name = r.unique_constraint_name and o.ordinal_position = u.position_in_unique_constraint
        where ${only('k.table_schema', 'k.table_name')} order by k.table_schema, k.table_name, k.constraint_name, u.ordinal_position`,
      )
      const { masks, filters } = await hidingIn(there)
      // the catalogue knows no number of rows. It answers "how many" out of what it keeps about the files of a table, without reading them
      const counted = await countsOf(connection, databricksSql, there.filter((one) => heads.get(tableKey(one))!.kind !== 'FOREIGN' && !isView(heads.get(tableKey(one))!)))
      const described = there.map((one): TableDescription => {
        const head = heads.get(tableKey(one))!
        const comment = asText(head.comment)
        const isOf = (row: Record<string, unknown>): boolean => row.schema === one.schema && row.table === one.name
        const own = keys.filter(isOf)
        const primary = own.filter((row) => row.kind === 'PRIMARY KEY').map((row) => String(row.name))
        const links = [...Map.groupBy(own.filter((row) => row.kind === 'FOREIGN KEY' && row.to_name !== null), (row) => row.own).entries()].map(([link, rows]): ForeignKey => ({
          name: String(link), columns: rows.map((row) => String(row.name)), to: { schema: String(rows[0]!.to_schema), name: String(rows[0]!.to_table) }, toColumns: rows.map((row) => String(row.to_name)),
        }))
        return {
          ...one,
          kind: isView(head) ? 'view' : 'table',
          ...(comment ? { comment } : {}),
          rows: counted.get(tableKey(one)) ?? unknown,
          readable: true,
          ...(filters.some(isOf) ? { someRowsOnly: true as const } : {}),
          columns: columns.filter(isOf).map(columnFrom).map((column) => (masks.some((row) => isOf(row) && row.name === column.name) ? { ...column, masked: 'maybe' as const } : column)),
          primaryKey: primary.length > 0 ? primary : null,
          uniqueKeys: [],
          foreignKeys: links,
        }
      })
      return { tables: described, notRead: wanted.filter((one) => !heads.has(tableKey(one))).map((one) => ({ table: { schema: one.schema, name: one.name }, why: 'gone', message: `There is no table "${placeOf(one)}" any more, or the account may not see it.` })) }
    },
  }

  return plainReader(connection, name, 'databricks', databricksSql, catalogue)
}

/** The columns of a table that the account may read, for the checks: a right there is for whole tables. */
export async function databricksMayRead(connection: SqlConnection, table: TableName): Promise<Set<string>> {
  const rows = await connection.query('select c.column_name as name from information_schema.columns c where c.table_schema = :p1 and c.table_name = :p2', [table.schema, table.name])
  return new Set(rows.map((row) => String(row.name)))
}

function columnFrom(row: Record<string, unknown>): ColumnDescription {
  const [type, base = '', first, second] = /^(\w+)(?:\((\d+)(?:,\s*(\d+))?\))?/.exec(String(row.type).toLowerCase()) ?? [String(row.type)]
  const [length, scale] = [first, second].map((one) => (one === undefined ? null : Number(one))) as [number | null, number | null]
  const kind: ColumnKind = base === 'decimal' && (scale ?? 0) === 0 ? 'integer' : (KINDS[base] ?? 'other')
  const comment = asText(row.comment)
  return {
    name: String(row.name),
    kind,
    type: kind === 'json' ? String(row.type) : type.toUpperCase(),
    nullable: String(row.nullable).toUpperCase() !== 'NO',
    ...(kind === 'text' && length !== null ? { maxLength: length } : {}),
    ...(base === 'bigint' || (kind === 'integer' && base === 'decimal' && (length ?? 10) > 15) ? { big: true } : {}),
    ...(base === 'decimal' ? digitsOf(kind, scale) : {}),
    ...(String(row.counted).toUpperCase() === 'YES' ? { counted: true } : {}),
    ...(comment ? { comment } : {}),
  }
}
