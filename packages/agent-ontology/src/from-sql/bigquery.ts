/** Reads what a BigQuery says about itself. Only the data sets of the project that the connection names. The same answers as `postgres.ts`. */
import { asText, SqlFailed, type ServiceOf, type SqlConnection, type WhyOf } from './connection.ts'
import { digitsOf, placeOf, type AccountReport, type ColumnDescription, type ColumnKind, type DatabaseReader, type ForeignKey, type Found, type RowCount, type TableDescription, type TableListing, type TableName } from './describe.ts'
import { plainReader, tableIn, type Catalogue, type PlainSql } from './plain.ts'

/** A column as the service describes it: https://docs.cloud.google.com/bigquery/docs/reference/rest/v2/tables#TableFieldSchema */
export interface BigQueryField {
  name: string
  type: string
  mode?: 'NULLABLE' | 'REQUIRED' | 'REPEATED'
  precision?: string
  scale?: string
  maxLength?: string
  collation?: string
  description?: string
  /** A policy of who may read it. Somebody who may not is refused, or gets something else in its place. */
  policyTags?: { names?: string[] }
  dataPolicies?: { name?: string }[]
  fields?: BigQueryField[]
}
/** Google has two names for some of its types. This is the one that its answers have. */
const OTHER_NAMES: Record<string, string> = { INT64: 'INTEGER', FLOAT64: 'FLOAT', BOOL: 'BOOLEAN', STRUCT: 'RECORD' }
export const bigQueryType = ({ type }: Pick<BigQueryField, 'type'>): string => OTHER_NAMES[type.toUpperCase()] ?? type.toUpperCase()
/** And the one that stands in a query. */
const IN_A_QUERY: Record<string, string> = Object.fromEntries(Object.entries(OTHER_NAMES).map(([own, other]) => [other, own]))

const KINDS: Record<string, ColumnKind> = {
  STRING: 'text', INTEGER: 'integer', FLOAT: 'decimal', NUMERIC: 'decimal', BIGNUMERIC: 'decimal', BOOLEAN: 'boolean', DATE: 'date', TIME: 'time', DATETIME: 'moment', TIMESTAMP: 'moment', JSON: 'json', RECORD: 'json', BYTES: 'binary',
}

const isGone = (code: string): boolean => code === 'notFound' || code === 'no_table' || code === 'no_column'
/** What a row or a view can answer with, or a question that is not worth what it would read. */
const BY_A_ROW = new Set(['failed', 'bad_input', 'invalidQuery', 'resourcesExceeded'])
const whyOf: WhyOf = ({ code }) => (code === 'accessDenied' || code === 'no_access' ? 'no_right' : ['timeout', 'stopped', 'too_expensive', 'bytesBilledLimitExceeded'].includes(code) ? 'too_slow' : isGone(code) ? 'gone' : BY_A_ROW.has(code) ? 'failed' : null)
const brokenView = ({ code, message }: SqlFailed): string | null => {
  const what = isGone(code) || /Unrecognized name|Not found/i.test(message) ? 'something that it uses is not there' : BY_A_ROW.has(code) ? 'a value in it does not fit' : null
  return what && `The database cannot read it: ${what} (${code}).`
}

const quoted = (name: string): string => `\`${name.replace(/[\\`]/g, '\\$&')}\``
/** Longer than this, a text is no value that is compared. */
const LONG = 4_000

export const bigquerySql: PlainSql = {
  quoted,
  place: (at) => `@p${at}`,
  // a view has no parts of which some could be taken
  part: ({ columns, table, where, rows, large }) => `select ${columns} from ${tableIn({ quoted }, table)} as f${large ? ` tablesample system (${large.percent} percent)` : ''}${where === null ? '' : ` where ${where}`} limit ${rows}`,
  limited: (text, rows) => `${text} limit ${rows}`,
  value: (name, { kind, maxLength }) => (kind === 'json' ? `left(to_json_string(${name}), ${LONG})` : kind === 'text' && (maxLength === undefined || maxLength > LONG) ? `left(${name}, ${LONG})` : name),
  asText: (value) => `cast(${value} as string)`,
  exact: (value) => `collate(cast(${value} as string), '')`,
  hasValue: (value, { kind }) => (kind === 'text' ? `trim(${value}) <> ''` : `${value} is not null`),
  equal: (target, _, value) => `${target} = ${value}`,
  telling: (text) => `(length(${text}) > 3 and regexp_contains(${text}, '[0-9]') and regexp_contains(${text}, '[a-zA-Z]') or regexp_contains(${text}, '.@.'))`,
  length: (text) => `length(${text})`,
  // of a time with a zone it is the day in UTC, as of every time that is looked at here
  dayOf: (value) => `cast(date(${value}) as string)`,
  dayAfterTomorrow: (place, { type }) => ((day) => (type === 'TIMESTAMP' ? `timestamp(${day})` : type === 'DATETIME' ? `datetime(${day})` : day))(`date_add(cast(${place} as date), interval 2 day)`),
  fromNothing: '',
  joins: true,
  areDifferentOrders: () => false,
  whyOf,
}

/** So many data sets are looked at for a right that is too much, at one table of each. */
export const MOST_SETS = 50
/** With one of these somebody can change a table: https://docs.cloud.google.com/bigquery/docs/access-control */
export const CHANGING_IN_BIGQUERY = ['bigquery.tables.updateData', 'bigquery.tables.update', 'bigquery.tables.delete']

interface Resource {
  type?: string
  description?: string
  numRows?: string
  schema?: { fields?: BigQueryField[] }
  tableConstraints?: {
    primaryKey?: { columns?: string[] }
    foreignKeys?: Array<{ name?: string; referencedTable: { projectId?: string; datasetId: string; tableId: string }; columnReferences: Array<{ referencingColumn: string; referencedColumn: string }> }>
  }
}

const addressOf = ({ schema, name }: TableName): string => `/datasets/${encodeURIComponent(schema)}/tables/${encodeURIComponent(name)}`
const isView = (kind: unknown): boolean => /VIEW/i.test(String(kind))

/** What the service says about a table, or null when it is not there or the account may not look at it. */
async function resourceOf(service: ServiceOf, table: TableName): Promise<Resource | null> {
  try {
    return (await service.ask({ path: addressOf(table) })) as Resource | null
  } catch (error) {
    if (error instanceof SqlFailed && whyOf(error) === 'no_right') return null
    throw error
  }
}

/** For so many tables of a data set is asked whether the account may read them. The others are taken for readable, and the read itself says no. */
const MOST_ASKED = 200
const AT_ONCE = 8
async function each<T, U>(all: readonly T[], work: (one: T, at: number) => Promise<U>): Promise<U[]> {
  const made: U[] = []
  for (let from = 0; from < all.length; from += AT_ONCE) made.push(...(await Promise.all(all.slice(from, from + AT_ONCE).map((one, at) => work(one, from + at)))))
  return made
}

/** All pages of a list. */
async function listOf<T>(service: ServiceOf, path: string, name: string): Promise<T[]> {
  const all: T[] = []
  let token: string | undefined
  do {
    const page = (await service.ask({ path, query: { maxResults: '1000', ...(token !== undefined && { pageToken: token }) } })) as Record<string, unknown> | null
    all.push(...((page?.[name] ?? []) as T[]))
    token = page?.nextPageToken as string | undefined
  } while (token !== undefined)
  return all
}

const serviceOf = (connection: SqlConnection): ServiceOf => {
  if (!connection.service) throw new Error('BigQuery says at its addresses what is in it, and this connection has no way to them.')
  return connection.service
}

export function bigqueryReader(connection: SqlConnection, name: string): DatabaseReader {
  const service = serviceOf(connection)
  const sets = async (): Promise<string[]> => (await listOf<{ datasetReference: { datasetId: string } }>(service, '/datasets', 'datasets')).map(({ datasetReference }) => datasetReference.datasetId)
  const tablesOf = async (schema: string): Promise<Array<{ schema: string; name: string; type: string }>> =>
    (await listOf<{ tableReference: { tableId: string }; type?: string }>(service, `/datasets/${encodeURIComponent(schema)}/tables`, 'tables')).map(({ tableReference, type = 'TABLE' }) => ({ schema, name: tableReference.tableId, type }))
  /** Those of the rights that the account has at a table. */
  const rightsOf = async (table: TableName, permissions: readonly string[]): Promise<string[]> =>
    ((await service.ask({ path: `${addressOf(table)}:testIamPermissions`, body: { permissions } })) as { permissions?: string[] } | null)?.permissions ?? []
  const mayRead = async (table: TableName): Promise<boolean> => (await rightsOf(table, ['bigquery.tables.getData'])).length > 0
  const rowsOf = ({ type, numRows }: Resource): RowCount => (numRows === undefined || isView(type) ? { count: null, how: 'unknown' } : { count: Number(numRows), how: 'statistics' })

  const catalogue: Catalogue = {
    brokenView,

    async account(): Promise<AccountReport> {
      const [who] = await connection.query('select session_user() as name', [])
      const tooMuch: string[] = []
      for (const schema of (await sets()).slice(0, MOST_SETS)) {
        const { tables: [one] = [] } = ((await service.ask({ path: `/datasets/${encodeURIComponent(schema)}/tables`, query: { maxResults: '1' } })) ?? {}) as { tables?: Array<{ tableReference: { tableId: string } }> }
        if (!one) continue
        const permissions = await rightsOf({ schema, name: one.tableReference.tableId }, CHANGING_IN_BIGQUERY)
        if (permissions.length > 0) tooMuch.push(`The account has the right ${permissions[0]} on ${schema}.${one.tableReference.tableId}.`)
      }
      return { name: String(who?.name), tooMuch }
    },

    // one question for each data set: the service lists its tables without their columns
    async list(): Promise<TableListing[]> {
      const all: TableListing[] = []
      for (const schema of await sets()) {
        const there = await tablesOf(schema)
        if (there.length === 0) continue
        const counted = await connection.query(`select c.table_name as name, count(*) as columns from ${quoted(schema)}.INFORMATION_SCHEMA.COLUMNS c group by c.table_name`, [])
        const columns = new Map(counted.map((row) => [String(row.name), Number(row.columns)]))
        // whoever may see the names of a data set may still not read each table of it
        const readable = await each(there, async ({ name: table }, at) => at >= MOST_ASKED || (await mayRead({ schema, name: table })))
        for (const [at, { name: table, type }] of there.entries()) if (columns.has(table)) all.push({ schema, name: table, kind: isView(type) ? 'view' : 'table', columns: columns.get(table)!, rows: { count: null, how: 'unknown' }, readable: readable[at]! })
      }
      return all.sort((a, b) => (placeOf(a) < placeOf(b) ? -1 : 1))
    },

    // the names of data sets and tables look at capitals
    async find(names) {
      const { database, schema: usual } = await service.place()
      return await Promise.all(names.map(async (parts): Promise<Found | null> => {
        const [one, schema = usual, inProject = database] = parts.toReversed()
        if (inProject !== database || /^INFORMATION_SCHEMA$/i.test(schema ?? '')) return 'elsewhere'
        if (schema === null || (await resourceOf(service, { schema, name: one! })) === null) return null
        return { schema, name: one!, readable: await mayRead({ schema, name: one! }) }
      }))
    },

    async describe(wanted) {
      const found = await Promise.all(wanted.map(async (one) => ({ one, resource: await resourceOf(service, one), readable: await mayRead(one) })))
      const { database } = await service.place()
      const tables = found.flatMap(({ one, resource, readable }): TableDescription[] => {
        if (resource === null) return []
        const { description, schema, tableConstraints: keys, type } = resource
        const links = (keys?.foreignKeys ?? []).filter(({ referencedTable }) => (referencedTable.projectId ?? database) === database).map(({ name: own, referencedTable, columnReferences }): ForeignKey => ({
          name: own ?? '', columns: columnReferences.map(({ referencingColumn }) => referencingColumn), to: { schema: referencedTable.datasetId, name: referencedTable.tableId }, toColumns: columnReferences.map(({ referencedColumn }) => referencedColumn),
        }))
        const comment = asText(description)
        return [{
          ...one,
          kind: isView(type) ? 'view' : 'table',
          ...(comment ? { comment } : {}),
          rows: rowsOf(resource),
          readable,
          columns: (schema?.fields ?? []).map(columnFrom),
          primaryKey: keys?.primaryKey?.columns ?? null,
          uniqueKeys: [],
          foreignKeys: links,
        }]
      })
      return { tables, notRead: found.filter(({ resource }) => resource === null).map(({ one }) => ({ table: { schema: one.schema, name: one.name }, why: 'gone', message: `There is no table "${placeOf(one)}" any more, or the account may not see it.` })) }
    },
  }

  return plainReader(connection, name, 'bigquery', bigquerySql, catalogue)
}

/** The columns of a table that the account may read, for the checks. One that a policy hides is refused by the question itself. */
export async function bigqueryMayRead(connection: SqlConnection, table: TableName): Promise<Set<string>> {
  return new Set((await resourceOf(serviceOf(connection), table))?.schema?.fields?.map((field) => field.name) ?? [])
}

function columnFrom(field: BigQueryField): ColumnDescription {
  const base = bigQueryType(field)
  const isList = field.mode === 'REPEATED'
  const inQuery = IN_A_QUERY[base] ?? base
  const [precision, length] = [field.precision, field.maxLength].map((one) => (one === undefined ? null : Number(one))) as [number | null, number | null]
  const isNumeric = base === 'NUMERIC' || base === 'BIGNUMERIC'
  // without a word about its digits, a number has nine of them behind the point, or 38
  const scale = isNumeric ? (precision === null ? (base === 'NUMERIC' ? 9 : 38) : Number(field.scale ?? 0)) : null
  const kind: ColumnKind = isList ? 'json' : isNumeric && scale === 0 ? 'integer' : (KINDS[base] ?? 'other')
  const comment = asText(field.description)
  const said = precision !== null ? `${inQuery}(${precision}${field.scale ? `, ${field.scale}` : ''})` : length !== null ? `${inQuery}(${length})` : inQuery
  return {
    name: field.name,
    kind,
    type: isList ? `ARRAY<${said}>` : said,
    nullable: field.mode !== 'REQUIRED',
    ...(kind === 'text' && length !== null ? { maxLength: length } : {}),
    ...(kind === 'integer' ? { big: true } : {}),
    ...(isNumeric && precision !== null ? digitsOf(kind, scale) : {}),
    ...(comment ? { comment } : {}),
    // whether it was so for this account says the answer of a question (`hides` in packages/agent-runtime/src/connectors/sql/driver.ts)
    ...((field.policyTags?.names ?? []).length + (field.dataPolicies ?? []).length > 0 ? { masked: 'maybe' as const } : {}),
  }
}
