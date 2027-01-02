/**
 * A reader for a database whose description lies here already, and that answers only what one person could ask by hand (DRF-1, docs/cloud/company-map-drafts.md).
 *
 * The other readers ask the catalogue of the database and use its means: a table for a moment, several statements together. Whoever asks through a connection that looks at every statement has
 * none of that. So what there is comes from the description, and each question about values is one statement that only reads.
 */
import { PART_SQL } from '../across/sql.ts'
import { duckdb } from '../questions/duckdb.ts'
import { appsWhyOf } from './apps.ts'
import { bigquerySql } from './bigquery.ts'
import type { SqlConnection, WhyOf } from './connection.ts'
import { databricksSql } from './databricks.ts'
import { type AppEngine, type DatabaseEngine, type DatabaseReader, type NotRead, tableIndex, tableKey, type TableDescription, type TableName } from './describe.ts'
import { plainReader, type PlainSql } from './plain.ts'
import { differentTexts, quoted as quotedInPostgres, whyOf as whyOfPostgres } from './postgres.ts'
import { redshiftSql } from './redshift.ts'
import { snowflakeSql } from './snowflake.ts'
import { quoted as quotedInSqlServer, whyOf as whyOfSqlServer } from './sqlserver.ts'

/** Longer than this, a text is no value that is compared. */
const LONG = 4_000

/** One of a few words of its own is a text for everybody but the database, which compares it with nothing else and has no sign for it among those of a text. */
const ofWords = (value: string, { kind, type }: { kind: string; type: string }): string => (kind === 'text' && type.startsWith('enum(') ? `${value}::text` : value)
const postgres: PlainSql = {
  quoted: quotedInPostgres,
  place: (at) => `$${at}`,
  part: PART_SQL.postgresql,
  limited: (text, rows) => `${text} limit ${rows}`,
  value: (name, { kind, type, maxLength }) => (kind === 'json' ? `left(${name}::text, ${LONG})` : type.startsWith('enum(') ? ofWords(name, { kind, type }) : kind === 'text' && maxLength === undefined ? `left(${name}, ${LONG})` : name),
  asText: (value) => `${value}::text`,
  exact: (value) => `${value}::text collate "C"`,
  hasValue: (value, sort) => (sort.kind === 'text' ? `btrim(${ofWords(value, sort)}) <> ''` : `${value} is not null`),
  // the column as it is, so that its index helps
  equal: (target, sort, value) => `${sort.kind === 'json' ? `left(${target}::text, ${LONG})` : ofWords(target, sort)} = ${value}`,
  telling: (text) => `(length(${text}) > 3 and ${text} ~ '[0-9]' and ${text} ~ '[[:alpha:]]' or ${text} ~ '.@.')`,
  length: (text) => `length(${text})`,
  dayOf: (value) => `to_char(${value}, 'YYYY-MM-DD')`,
  dayAfterTomorrow: (place) => `(cast(${place} as date) + 2)`,
  fromNothing: '',
  // who sees only some rows of a table asks a list of them, in which no index helps: a query inside of a sum reads the whole list once for each value
  joins: true,
  areDifferentOrders: differentTexts,
  whyOf: whyOfPostgres,
}

/** These cannot be compared or put into groups as they are. */
const isLongText = (type: string): boolean => /^(?:n?text|xml|json)\b|\(max\)/i.test(type)
const wide = (value: string): string => `cast(${value} as nvarchar(${LONG}))`
const sqlserver: PlainSql = {
  quoted: quotedInSqlServer,
  place: (at) => `@p${at}`,
  part: PART_SQL.sqlserver,
  limited: (text, rows) => text.replace(/^select( distinct)?/, (begins) => `${begins} top (${rows})`),
  value: (name, { type }) => (isLongText(type) ? wide(name) : name),
  asText: wide,
  exact: (value) => `${wide(value)} collate Latin1_General_100_BIN2`,
  // spaces at the end count for nothing here
  hasValue: (value, { kind }) => (kind === 'text' ? `${value} <> ''` : `${value} is not null`),
  equal: (target, { type }, value) => `${isLongText(type) ? wide(target) : target} = ${value}`,
  telling: (text) => `(len(${text}) > 3 and ${text} like '%[0-9]%' and ${text} like '%[A-Za-z]%' or ${text} like '%_@_%')`,
  length: (text) => `len(${text})`,
  dayOf: (value) => `convert(varchar(10), ${value}, 23)`,
  dayAfterTomorrow: (place) => `dateadd(day, 2, cast(${place} as date))`,
  fromNothing: '',
  // a query inside of a sum is an error here
  joins: true,
  areDifferentOrders: () => false,
  whyOf: whyOfSqlServer,
}

/** DuckDB works it out for the systems that are no database. A question that would need too many calls is refused before it is asked, and is one without an answer. */
const ofApp = (engine: AppEngine): PlainSql => ({
  quoted: duckdb.quoted,
  place: duckdb.place,
  part: PART_SQL[engine],
  limited: duckdb.limited,
  value: (name, { kind, maxLength }) => (kind === 'text' && maxLength === undefined ? `left(${name}, ${LONG})` : name),
  asText: (value) => `cast(${value} as varchar)`,
  exact: (value) => `cast(${value} as varchar)`,
  hasValue: duckdb.hasValue,
  equal: (target, _sort, value) => `${target} = ${value}`,
  telling: (text) => `(length(${text}) > 3 and regexp_matches(${text}, '[0-9]') and regexp_matches(${text}, '[A-Za-z]') or ${text} like '%_@_%')`,
  length: (text) => `length(${text})`,
  dayOf: (value) => `cast(cast(${value} as date) as varchar)`,
  dayAfterTomorrow: (place) => `(cast(${place} as date) + 2)`,
  fromNothing: '',
  joins: true,
  areDifferentOrders: () => false,
  whyOf: (error) => { const why = appsWhyOf(error); return why === 'too_much' ? 'too_slow' : why },
})

/** The systems that are asked through a connection of Cowork. */
const STORED_SQL = {
  postgresql: postgres, sqlserver, snowflake: snowflakeSql, bigquery: bigquerySql, databricks: databricksSql, redshift: redshiftSql, salesforce: ofApp('salesforce'), sap: ofApp('sap'), servicenow: ofApp('servicenow'), dynamics: ofApp('dynamics'),
} as const satisfies Partial<Record<DatabaseEngine, PlainSql>>
export type StoredEngine = keyof typeof STORED_SQL

export interface StoredDatabase {
  /** As the source of a draft names it. */
  name: string
  engine: StoredEngine
  /** What the person may see of it: without closed tables and hidden columns. */
  tables: readonly TableDescription[]
  /** Tables of which nobody may take a part by chance, because something of them is hidden. Their first rows are a part as well. */
  firstRows?(table: TableName): boolean
  /** Why a question was refused, for a connection whose failures have codes of its own. */
  whyOf?: WhyOf
  /** For such a connection: the two sides of a question could not be compared as they are, so it is asked again with texts. */
  areDifferent?(error: unknown): boolean
}

export function storedReader(connection: SqlConnection, { name, engine, tables, firstRows = () => false, whyOf, areDifferent }: StoredDatabase): DatabaseReader {
  const known = tableIndex(tables)
  const sql: PlainSql = {
    ...STORED_SQL[engine], part: (part) => PART_SQL[engine](firstRows(part.table) ? { ...part, large: null } : part), ...(whyOf && { whyOf }), ...(areDifferent && { areDifferentOrders: areDifferent }),
  }
  const describe = (wanted: readonly TableName[]): Promise<{ tables: TableDescription[]; notRead: NotRead[] }> => {
    const notRead = wanted.filter((one) => !known.has(tableKey(one))).map((one): NotRead => ({ table: { schema: one.schema, name: one.name }, why: 'gone', message: `There is no table "${one.schema}.${one.name}" here.` }))
    return Promise.resolve({ tables: wanted.flatMap((one) => structuredClone(known.get(tableKey(one))) ?? []), notRead })
  }
  const reader = plainReader(connection, name, engine, sql, {
    account: () => Promise.resolve({ name: '', tooMuch: [] }),
    list: () => Promise.resolve(tables.map(({ schema, name: table, kind, columns, rows, readable, comment }) => ({ schema, name: table, kind, columns: columns.length, rows, readable, ...(comment === undefined ? {} : { comment }) }))),
    find: (names) => Promise.resolve(names.map((parts) => {
      const fits = tables.filter((table) => table.name === parts.at(-1) && (parts.length === 1 || table.schema === parts.at(-2)))
      return fits.length === 1 ? { schema: fits[0]!.schema, name: fits[0]!.name, readable: fits[0]!.readable } : null
    })),
    describe,
    brokenView: () => null,
  })
  // no view is tried with all of its columns first. One that cannot be read says so as soon as it is asked
  return { ...reader, describe }
}
