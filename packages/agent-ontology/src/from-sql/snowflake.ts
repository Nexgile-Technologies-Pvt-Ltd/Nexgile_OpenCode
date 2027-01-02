/** Reads what a Snowflake says about itself. Only the tables of the database that the connection names. The same answers as `postgres.ts`. */
import { asNumber, asText, orNothing, type SqlConnection, type SqlFailed, type WhyOf } from './connection.ts'
import { digitsOf, placeOf, tableKey, type AccountReport, type ColumnDescription, type ColumnKind, type DatabaseReader, type ForeignKey, type Found, type HiddenIn, type RowCount, type TableDescription, type TableListing, type TableName } from './describe.ts'
import { plainReader, tableIn, type Catalogue, type PlainSql } from './plain.ts'

const KINDS: Record<string, ColumnKind> = {
  text: 'text', varchar: 'text', number: 'decimal', float: 'decimal', boolean: 'boolean', date: 'date', time: 'time', timestamp_ntz: 'moment', timestamp_ltz: 'moment', timestamp_tz: 'moment',
  variant: 'json', object: 'json', array: 'json', map: 'json', geography: 'json', geometry: 'json', vector: 'json', binary: 'binary',
}

const GONE = ['002003', '000904', '002043']
/** What a row or a view can answer with. */
const BY_A_ROW = ['100035', '100037', '100038', '100039', '100040', '100051', '100069', '100071', '100078', '100096', '100097', '100108', '002037', '001079']
const whyOf: WhyOf = ({ code }) => (code === '003001' || code === 'no_access' ? 'no_right' : ['000630', '000604', 'timeout'].includes(code) ? 'too_slow' : GONE.includes(code) ? 'gone' : BY_A_ROW.includes(code) ? 'failed' : null)
const brokenView = ({ code }: SqlFailed): string | null => {
  const what = code === '100051' ? 'it divides by zero' : GONE.includes(code) || code === '002037' ? 'something that it uses is not there' : BY_A_ROW.includes(code) ? 'a value in it does not fit' : null
  return what && `The database cannot read it: ${what} (${code}).`
}

const quoted = (name: string): string => `"${name.replaceAll('"', '""')}"`
/** Longer than this, a text is no value that is compared. */
const LONG = 4_000

export const snowflakeSql: PlainSql = {
  quoted,
  place: () => '?',
  part: ({ columns, table, where, rows, large }) => `select ${columns} from ${tableIn({ quoted }, table)} as f${large ? ` tablesample system (${large.percent})` : ''}${where === null ? '' : ` where ${where}`} limit ${rows}`,
  limited: (text, rows) => `${text} limit ${rows}`,
  value: (name, { kind, maxLength }) => (kind === 'json' ? `left(to_json(${name}), ${LONG})` : kind === 'text' && (maxLength === undefined || maxLength > LONG) ? `left(${name}, ${LONG})` : name),
  asText: (value) => `to_varchar(${value})`,
  exact: (value) => `collate(to_varchar(${value}), '')`,
  hasValue: (value, { kind }) => (kind === 'text' ? `trim(${value}) <> ''` : `${value} is not null`),
  equal: (target, _, value) => `${target} = ${value}`,
  // a pattern has to fit the whole text here
  telling: (text) => `(length(${text}) > 3 and regexp_like(${text}, '.*[0-9].*') and regexp_like(${text}, '.*[a-zA-Z].*') or regexp_like(${text}, '.*.@..*'))`,
  length: (text) => `length(${text})`,
  dayOf: (value) => `to_char(${value}, 'YYYY-MM-DD')`,
  dayAfterTomorrow: (place) => `dateadd(day, 2, cast(${place} as date))`,
  fromNothing: '',
  joins: true,
  areDifferentOrders: () => false,
  whyOf,
}

export interface SnowflakeGrant {
  /** `INSERT`, `OWNERSHIP`. */
  right: string
  /** `TABLE`, `SCHEMA`. */
  on: string
  name: string
}
/** Rights with which nothing in a table can be changed. */
const HARMLESS = /^(?:USAGE|SELECT|REFERENCES|READ|OPERATE|MONITOR.*|REFERENCE_USAGE|IMPORTED PRIVILEGES|VIEW LINEAGE|RESOLVE ALL)$/i
/** What the roles of an account let it change: `INSERT on WORLD.SHOP.ORDERS`. */
export const changingInSnowflake = (grants: readonly SnowflakeGrant[]): string[] => grants.filter(({ right }) => !HARMLESS.test(right)).map(({ right, on, name }) => `${right} on ${on.toLowerCase().replaceAll('_', ' ')} ${name}`)
export const snowflakeVersion = (said: string): string => `Snowflake ${/^[\d.]+/.exec(said)?.[0] ?? said}`

const MOST_ROLES = 100

export function snowflakeReader(connection: SqlConnection, name: string): DatabaseReader {
  const TABLES = "t.table_schema <> 'INFORMATION_SCHEMA'"
  const isView = (row: Record<string, unknown>): boolean => /VIEW/i.test(String(row.kind))
  const rowsOf = (row: Record<string, unknown>): RowCount => (isView(row) || row.rows === null || row.rows === undefined ? { count: null, how: 'unknown' } : { count: asNumber(row.rows), how: 'statistics' })
  const tables = () =>
    connection.query(
      `select t.table_schema as "schema", t.table_name as "name", t.table_type as "kind", t.row_count as "rows", t.comment as "comment", count(c.column_name) as "columns"
      from information_schema.tables t left join information_schema.columns c on c.table_schema = t.table_schema and c.table_name = t.table_name where ${TABLES} group by t.table_schema, t.table_name, t.table_type, t.row_count, t.comment`,
      [],
    )

  const catalogue: Catalogue = {
    brokenView,

    async account(): Promise<AccountReport> {
      const [who] = await connection.query('select current_user() as "name", current_role() as "role", current_secondary_roles() as "secondary", current_available_roles() as "available"', [])
      const roles = [String(who?.role), 'PUBLIC', ...(/"value"\s*:\s*"ALL"/i.test(String(who?.secondary)) ? (JSON.parse(String(who?.available ?? '[]')) as string[]) : [])]
      const seen = new Set<string>()
      const grants: SnowflakeGrant[] = []
      for (const role of roles) {
        if (seen.has(role) || seen.size >= MOST_ROLES) continue
        seen.add(role)
        for (const row of await connection.query(`show grants to role ${quoted(role)}`, [])) {
          if (row.granted_on === 'ROLE' && row.privilege === 'USAGE') roles.push(String(row.name))
          else grants.push({ right: String(row.privilege), on: String(row.granted_on), name: String(row.name) })
        }
      }
      if (seen.has('ACCOUNTADMIN')) return { name: String(who?.name), tooMuch: ['The account is an administrator of Snowflake: it may read, change and delete everything, also in other databases.'] }
      return { name: String(who?.name), tooMuch: changingInSnowflake(grants).map((change) => `The account has the right ${change}.`) }
    },

    async list(): Promise<TableListing[]> {
      return (await tables())
        .map((row): TableListing => {
          const comment = asText(row.comment)
          return { schema: String(row.schema), name: String(row.name), kind: isView(row) ? 'view' : 'table', columns: asNumber(row.columns), rows: rowsOf(row), readable: true, ...(comment ? { comment } : {}) }
        })
        .sort((a, b) => (placeOf(a) < placeOf(b) ? -1 : 1))
    },

    // as a read finds a table: exactly so, and else in capitals
    async find(names) {
      const all = await connection.query(`select t.table_catalog as "database", t.table_schema as "schema", t.table_name as "name", current_schema() as "usual" from information_schema.tables t`, [])
      return names.map((parts): Found | null => {
        for (const [one, schema, database] of [parts.toReversed(), parts.toReversed().map((part) => part.toUpperCase())]) {
          const usual = String(all[0]?.usual ?? '') || 'PUBLIC'
          if (database !== undefined && database !== all[0]?.database) return 'elsewhere'
          const found = all.find((row) => row.name === one && row.schema === (schema ?? usual))
          if (found) return found.schema === 'INFORMATION_SCHEMA' ? 'elsewhere' : { schema: String(found.schema), name: String(found.name), readable: true }
        }
        return null
      })
    },

    // whose mask it is, it says, and not whether this account gets the value
    hides: async (wanted) => { const found: HiddenIn[] = []; for (const one of wanted) found.push({ someRows: false, masked: (await maskedIn(one)).map((name) => ({ name, isText: false, masked: 'maybe' })) }); return found },

    async describe(wanted) {
      const heads = new Map((await tables()).map((row) => [tableKey({ schema: String(row.schema), name: String(row.name) }), row]))
      const there = wanted.filter((one) => heads.has(tableKey(one)))
      const chosen = there.flatMap((one) => [one.schema, one.name])
      const columns = there.length === 0 ? [] : await connection.query(
        `select c.table_schema as "schema", c.table_name as "table", c.column_name as "name", c.data_type as "type", c.character_maximum_length as "max_length", c.numeric_precision as "precision", c.numeric_scale as "scale", c.is_nullable as "nullable", c.is_identity as "counted", c.comment as "comment"
        from information_schema.columns c where ${there.map(() => '(c.table_schema = ? and c.table_name = ?)').join(' or ')} order by c.table_schema, c.table_name, c.ordinal_position`,
        chosen,
      )
      const described: TableDescription[] = []
      for (const one of there) {
        const head = heads.get(tableKey(one))!
        const comment = asText(head.comment)
        const keys = isView(head) ? { primary: null, unique: [], links: [] } : await keysOf(one)
        // it names the policy of a column, and not what the policy does for this account. Of rules for rows it tells an ordinary account nothing
        const masked = new Set(await maskedIn(one))
        described.push({
          ...one,
          kind: isView(head) ? 'view' : 'table',
          ...(comment ? { comment } : {}),
          rows: rowsOf(head),
          readable: true,
          columns: columns.filter((row) => row.schema === one.schema && row.table === one.name).map(columnFrom).map((column) => (masked.has(column.name) ? { ...column, masked: 'maybe' as const } : column)),
          primaryKey: keys.primary,
          uniqueKeys: keys.unique,
          foreignKeys: keys.links,
        })
      }
      return { tables: described, notRead: wanted.filter((one) => !heads.has(tableKey(one))).map((one) => ({ table: { schema: one.schema, name: one.name }, why: 'gone', message: `There is no table "${placeOf(one)}" any more, or the account may not see it.` })) }
    },
  }

  const maskedIn = async (one: TableName): Promise<string[]> => (await orNothing(() => connection.query(`describe table ${tableIn({ quoted }, one)}`, []))).filter((row) => asText(row['policy name'])).map((row) => String(row.name))

  /** Snowflake keeps the keys of a table and does not look at them, except at those that must not be empty. */
  async function keysOf(table: TableName): Promise<{ primary: string[] | null; unique: string[][]; links: ForeignKey[] }> {
    const place = tableIn({ quoted }, table)
    const sorted = (rows: Record<string, unknown>[]) => rows.toSorted((a, b) => asNumber(a.key_sequence) - asNumber(b.key_sequence))
    const primary = sorted(await connection.query(`show primary keys in table ${place}`, [])).map((row) => String(row.column_name))
    const unique = [...Map.groupBy(sorted(await connection.query(`show unique keys in table ${place}`, [])), (row) => row.constraint_name).values()].map((rows) => rows.map((row) => String(row.column_name)))
    const links = [...Map.groupBy(sorted(await connection.query(`show imported keys in table ${place}`, [])), (row) => row.fk_name).entries()].map(([own, rows]): ForeignKey => ({
      name: String(own), columns: rows.map((row) => String(row.fk_column_name)), to: { schema: String(rows[0]!.pk_schema_name), name: String(rows[0]!.pk_table_name) }, toColumns: rows.map((row) => String(row.pk_column_name)),
    }))
    return { primary: primary.length > 0 ? primary : null, unique, links }
  }

  return plainReader(connection, name, 'snowflake', snowflakeSql, catalogue)
}

/** The columns of a table that the account may read, for the checks: a right there is for whole tables. */
export async function snowflakeMayRead(connection: SqlConnection, table: TableName): Promise<Set<string>> {
  const rows = await connection.query('select c.column_name as "name" from information_schema.columns c where c.table_schema = ? and c.table_name = ?', [table.schema, table.name])
  return new Set(rows.map((row) => String(row.name)))
}

/** What a text has when nobody says how long it can be. */
const MOST_LETTERS = 16_777_216

function columnFrom(row: Record<string, unknown>): ColumnDescription {
  const base = String(row.type).toLowerCase()
  const [precision, scale, length] = [row.precision, row.scale, row.max_length].map((one) => (one === null || one === undefined ? null : asNumber(one))) as [number | null, number | null, number | null]
  const kind: ColumnKind = base === 'number' && (scale ?? 0) === 0 ? 'integer' : (KINDS[base] ?? 'other')
  const comment = asText(row.comment)
  const isLimited = kind === 'text' && length !== null && length < MOST_LETTERS
  return {
    name: String(row.name),
    kind,
    type: base === 'number' ? `NUMBER(${precision ?? 38},${scale ?? 0})` : kind === 'text' ? (isLimited ? `VARCHAR(${length})` : 'VARCHAR') : String(row.type),
    nullable: String(row.nullable).toUpperCase() !== 'NO',
    ...(isLimited ? { maxLength: length } : {}),
    ...(kind === 'integer' && (precision ?? 38) > 15 ? { big: true } : {}),
    ...(base === 'number' ? digitsOf(kind, scale) : {}),
    ...(String(row.counted).toUpperCase() === 'YES' ? { counted: true } : {}),
    ...(comment ? { comment } : {}),
  }
}
