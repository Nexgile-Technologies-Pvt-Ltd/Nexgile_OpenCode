/** WIS-4 (#2366): how each kind of warehouse writes a name and a text, for the statements that go there. */
import type { DialectName } from '@guanmingchiu/sqlparser-ts'
import { DATA_APPS, type DataApp } from '@nexgile/platform-client'

/**
 * ACR-8 (#2463): systems that are no database. A question to them is in the SQL of DuckDB: our program reads from the system what the statement looks at, and DuckDB works the answer out
 * of it (`packages/agent-runtime/src/connectors/sql/apps`). So the four have one language here.
 */
export const DATABASE_KINDS = ['snowflake', 'bigquery', 'databricks', 'redshift', 'postgresql', 'sqlserver'] as const
export const SYSTEM_KINDS = [...DATABASE_KINDS, ...DATA_APPS] as const
export type SystemKind = (typeof SYSTEM_KINDS)[number]
/** The same for each of the four. */
export const ofApps = <T>(one: T): Readonly<Record<DataApp, T>> => ({ salesforce: one, sap: one, servicenow: one, dynamics: one })

export interface Writing {
  /** The name of its SQL in the parser. */
  dialect: DialectName
  title: string
  /** How its own language is called, for the agent. */
  language: string
  quoted(name: string): string
  text(value: string): string
  /** What a name between quotes begins with. The others are texts there. */
  nameQuotes: readonly string[]
  /** Text of any column, for one that is shown in part. */
  asText(name: string): string
  lengthOf(text: string): string
  /** What stands behind the first `@`, or null. */
  behindAt(text: string): string
}

const doubled = (quote: string, close = quote) => (name: string): string => `${quote}${name.replaceAll(close, close + close)}${close}`
/** For a system in whose texts `\` begins a sign of its own. */
const withBackslash = (value: string): string => `'${value.replaceAll('\\', '\\\\').replaceAll("'", "\\'").replaceAll('\n', '\\n').replaceAll('\r', '\\r')}'`
const plain = (value: string): string => `'${value.replaceAll("'", "''")}'`
/** SQL Server takes a text without the `N` in the letters of the database and puts a `?` for the ones that it does not have: a search for them would find nothing, and say so. */
const inAllLetters = (value: string): string => `${/^[\0-\x7f]*$/.test(value) ? '' : 'N'}${plain(value)}`
/** The same for one that stands beside a column with all letters, whatever is in it. */
export const wide = (text: string): string => (text.startsWith('N') ? text : `N${text}`)

const inDuckdb = (title: string): Writing => ({
  dialect: 'duckdb', title, language: `SQL as DuckDB writes it, which Nexgile answers out of the records of ${title}`, quoted: doubled('"'), nameQuotes: ['"'], text: plain,
  asText: (name) => `cast(${name} as varchar)`, lengthOf: (text) => `length(${text})`, behindAt: (text) => `nullif(substr(${text}, nullif(strpos(${text}, '@'), 0) + 1), '')`,
})

export const WRITING: Readonly<Record<SystemKind, Writing>> = {
  salesforce: inDuckdb('Salesforce'), sap: inDuckdb('SAP'), servicenow: inDuckdb('ServiceNow'), dynamics: inDuckdb('Microsoft Dynamics 365'),
  postgresql: {
    dialect: 'postgresql', title: 'PostgreSQL', language: 'PostgreSQL', quoted: doubled('"'), nameQuotes: ['"'],
    // with a `\` in it, the form that says how it is meant, whatever the server is set to
    text: (value) => (value.includes('\\') ? `E'${value.replaceAll('\\', '\\\\').replaceAll("'", "''")}'` : plain(value)),
    asText: (name) => `cast(${name} as text)`, lengthOf: (text) => `length(${text})`, behindAt: (text) => `nullif(substr(${text}, nullif(strpos(${text}, '@'), 0) + 1), '')`,
  },
  redshift: {
    dialect: 'redshift', title: 'Amazon Redshift', language: 'Amazon Redshift', quoted: doubled('"'), nameQuotes: ['"'],
    text: (value) => `'${value.replaceAll('\\', '\\\\').replaceAll("'", "''")}'`,
    asText: (name) => `cast(${name} as varchar(max))`, lengthOf: (text) => `length(${text})`, behindAt: (text) => `nullif(substring(${text}, nullif(strpos(${text}, '@'), 0) + 1), '')`,
  },
  snowflake: {
    dialect: 'snowflake', title: 'Snowflake', language: 'Snowflake', quoted: doubled('"'), text: withBackslash, nameQuotes: ['"'],
    asText: (name) => `to_varchar(${name})`, lengthOf: (text) => `length(${text})`, behindAt: (text) => `nullif(substr(${text}, nullif(charindex('@', ${text}), 0) + 1), '')`,
  },
  bigquery: {
    dialect: 'bigquery', title: 'Google BigQuery', language: 'GoogleSQL for BigQuery', quoted: (name) => `\`${name}\``, text: withBackslash, nameQuotes: ['`'],
    asText: (name) => `cast(${name} as string)`, lengthOf: (text) => `length(${text})`, behindAt: (text) => `nullif(substr(${text}, nullif(strpos(${text}, '@'), 0) + 1), '')`,
  },
  databricks: {
    dialect: 'databricks', title: 'Databricks', language: 'Databricks SQL', quoted: doubled('`'), text: withBackslash, nameQuotes: ['`'],
    asText: (name) => `cast(${name} as string)`, lengthOf: (text) => `length(${text})`, behindAt: (text) => `nullif(substr(${text}, nullif(charindex('@', ${text}), 0) + 1), '')`,
  },
  sqlserver: {
    dialect: 'mssql', title: 'SQL Server', language: 'Transact-SQL', quoted: doubled('[', ']'), text: inAllLetters, nameQuotes: ['"', '['],
    asText: (name) => `cast(${name} as nvarchar(max))`, lengthOf: (text) => `len(${text})`, behindAt: (text) => `nullif(substring(${text}, nullif(charindex('@', ${text}), 0) + 1, 4000), '')`,
  },
}
