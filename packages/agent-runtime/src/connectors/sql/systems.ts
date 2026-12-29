/**
 * Every database that a connection can lead to. A further one needs a file with its `Session`, its settings (settings.ts), readers for the map
 * (`@nexgile/agent-ontology/from-sql` and `/checks`) and a place in this list. Nothing else knows which systems there are.
 */
import { HOST_OF_BIGQUERY } from '@nexgile/agent-connectors/secrets'
import { bigqueryRows, databricksRows, documentRows, mysqlRows, oracleRows, postgresRows, redshiftRows, snowflakeRows, sqlServerRows, type RowQuestions } from '@nexgile/agent-ontology/checks'
import { bigqueryReader, databricksReader, documentsReader, mysqlReader, oracleReader, postgresReader, redshiftReader, snowflakeReader, sqlServerReader, type DatabaseReader, type SqlConnection } from '@nexgile/agent-ontology/from-sql'
import { accountForDynamo, openDynamo } from './documents/dynamo.ts'
import { addressOf as addressOfDynamo } from './documents/dynamo-client.ts'
import { machineOfCluster, openMongo } from './documents/mongodb.ts'
import type { AccountReport, Around, Session } from './driver.ts'
import { openMysql } from './mysql.ts'
import { openOracle } from './oracle.ts'
import { openPostgres } from './postgres.ts'
import type { DatabaseSecret } from './secret.ts'
import { MOST_SECONDS, type SettingsOf, type SqlSettings, type SystemName } from './settings.ts'
import { openSqlServer } from './sqlserver.ts'
import { accountForBigQuery, openBigQuery } from './warehouse/bigquery.ts'
import { openDatabricks } from './warehouse/databricks.ts'
import { accountForRedshift, openRedshift } from './warehouse/redshift.ts'
import { openSnowflake } from './warehouse/snowflake.ts'

export interface DatabaseSystem<Name extends SystemName = SystemName> {
  title: string
  /** The port when the settings name none. */
  portOf(settings: SettingsOf<Name>): number
  /** One machine that a test can knock at, when `host` can be the name of several of them. Rejects with the code of the DNS. */
  machineOf?(settings: SettingsOf<Name>): Promise<{ host: string; port: number }>
  /** Where it answers over HTTPS, whether somebody is signed in or not: `https://acme-eu1.example.test`. Absent: it has a line of its own. */
  addressOf?(settings: SettingsOf<Name>): string
  /** Opens one connection, or rejects with a `SqlFailure`. */
  open(settings: SettingsOf<Name>, secret: DatabaseSecret, signal: AbortSignal, around: Around): Promise<Session>
  /** Of a warehouse in the cloud, which takes longer and can sleep. */
  inCloud?: {
    /** So long it works on one question. */
    readMs(settings: SettingsOf<Name>): number
  }
  /** For the drafts of the business map and the watch over it. */
  reader(connection: SqlConnection, name: string): DatabaseReader
  /** For the checks of the map. */
  rows(connection: SqlConnection): RowQuestions
  /**
   * Why no read is made with an account that can change something. Null for PostgreSQL alone: its transactions for reading hold by themselves,
   * and connections of before go on with a warning. A test of a new connection refuses such an account everywhere.
   */
  whyOnlyReading: string | null
  /** What an administrator runs in the database to make an account that can only read. The password is a word to replace. */
  accountForReading(settings: SettingsOf<Name>): string
}

const NEW_ACCOUNT = 'nexgile_reader'
const NEW_WAREHOUSE = 'nexgile_wh'
const PASSWORD = '<a long password>'

const mysql = (title: 'MySQL' | 'MariaDB'): DatabaseSystem<'mysql' | 'mariadb'> => ({
  title,
  portOf: ({ port }) => port ?? 3306,
  open: openMysql,
  reader: (connection, name) => mysqlReader(connection, name, title === 'MySQL' ? 'mysql' : 'mariadb'),
  rows: mysqlRows,
  whyOnlyReading: `A statement such as "create table" ends a transaction of ${title} that may only read, so the account must have no right to change.`,
  accountForReading: ({ database, tls }) => `create user '${NEW_ACCOUNT}'@'%' identified by '${PASSWORD}'${tls === 'off' ? '' : ' require ssl'}; grant select on \`${database}\`.* to '${NEW_ACCOUNT}'@'%';`,
})

/** Its settings, in what all of them have in common. */
type InCloud = Pick<SettingsOf<'snowflake'>, 'port' | 'tls' | 'most_seconds'> & { host?: string | undefined }
const inCloud = { readMs: ({ most_seconds }: InCloud) => (most_seconds ?? MOST_SECONDS) * 1000 }
const addressOf = ({ host, port, tls }: InCloud) => `${tls === 'off' ? 'http' : 'https'}://${host}${port === undefined ? '' : `:${port}`}`
const NO_TRANSACTION = 'It has no transaction that can only read, so the account must have no right to change.'

export const SYSTEMS: { readonly [Name in SystemName]: DatabaseSystem<Name> } = {
  postgresql: {
    title: 'PostgreSQL',
    portOf: ({ port }) => port ?? 5432,
    open: openPostgres,
    reader: postgresReader,
    rows: postgresRows,
    whyOnlyReading: null,
    accountForReading: ({ database }) => `create role ${NEW_ACCOUNT} login password '${PASSWORD}'; grant connect on database "${database}" to ${NEW_ACCOUNT}; revoke create on schema public from public; grant usage on schema public to ${NEW_ACCOUNT}; grant select on all tables in schema public to ${NEW_ACCOUNT};`,
  },
  sqlserver: {
    title: 'SQL Server',
    portOf: ({ port }) => port ?? 1433,
    open: openSqlServer,
    reader: sqlServerReader,
    rows: sqlServerRows,
    whyOnlyReading: 'SQL Server has no transaction that can only read, so the account must have no right to change.',
    accountForReading: ({ database, sign_in: way = 'password' }) => {
      const user = (name: string, from: string) => `use [${database}]; create user ${name} ${from}; grant select on schema::dbo to ${name};`
      if (way === 'password') return `create login ${NEW_ACCOUNT} with password = '${PASSWORD}'; ${user(NEW_ACCOUNT, `for login ${NEW_ACCOUNT}`)}`
      if (way === 'kerberos') return `create login [ACME\\${NEW_ACCOUNT}] from windows; ${user(`[ACME\\${NEW_ACCOUNT}]`, `for login [ACME\\${NEW_ACCOUNT}]`)}`
      return user('[<the name of the identity in Microsoft Entra>]', 'from external provider')
    },
  },
  oracle: {
    title: 'Oracle',
    portOf: ({ port, tls }) => port ?? (tls === 'off' ? 1521 : 2484),
    open: openOracle,
    reader: oracleReader,
    rows: oracleRows,
    whyOnlyReading: 'A statement such as "create table" ends a transaction of Oracle that may only read, so the account must have no right to change.',
    accountForReading: () => `create user ${NEW_ACCOUNT} identified by "${PASSWORD}"; grant create session to ${NEW_ACCOUNT}; grant select on SHOP.ORDERS to ${NEW_ACCOUNT};`,
  },
  mysql: mysql('MySQL') as DatabaseSystem<'mysql'>,
  mariadb: mysql('MariaDB') as DatabaseSystem<'mariadb'>,
  snowflake: {
    title: 'Snowflake',
    portOf: ({ port }) => port ?? 443,
    open: openSnowflake,
    addressOf,
    inCloud,
    reader: snowflakeReader,
    rows: snowflakeRows,
    whyOnlyReading: NO_TRANSACTION,
    accountForReading: ({ database, schema = 'PUBLIC', sign_in: way }) => {
      const [role, name] = [NEW_ACCOUNT.toUpperCase(), quotedIn(database)]
      const key = way === 'oauth' ? '' : " rsa_public_key = '<the public key without its first and last line>'"
      return `create role ${role}; create warehouse ${NEW_WAREHOUSE} warehouse_size = xsmall auto_suspend = 60 initially_suspended = true statement_timeout_in_seconds = 60; grant usage on warehouse ${NEW_WAREHOUSE} to role ${role}; grant usage on database ${name} to role ${role}; grant usage on schema ${name}.${quotedIn(schema)} to role ${role}; grant select on all tables in schema ${name}.${quotedIn(schema)} to role ${role}; create user ${role} type = service default_role = ${role} default_secondary_roles = ()${key}; grant role ${role} to user ${role};`
    },
  },
  databricks: {
    title: 'Databricks',
    portOf: ({ port }) => port ?? 443,
    open: openDatabricks,
    addressOf,
    inCloud,
    reader: databricksReader,
    rows: databricksRows,
    whyOnlyReading: NO_TRANSACTION,
    accountForReading: ({ catalog, schema = 'default', client_id }) => {
      const name = (part: string) => `\`${part.replaceAll('`', '``')}\``
      return `grant use catalog on catalog ${name(catalog)} to ${name(client_id)}; grant use schema, select on schema ${name(catalog)}.${name(schema)} to ${name(client_id)};`
    },
  },
  bigquery: {
    title: 'BigQuery',
    portOf: ({ port }) => port ?? 443,
    open: openBigQuery,
    addressOf: (settings) => addressOf({ host: HOST_OF_BIGQUERY, ...settings }),
    inCloud,
    reader: bigqueryReader,
    rows: bigqueryRows,
    whyOnlyReading: NO_TRANSACTION,
    accountForReading: accountForBigQuery,
  },
  redshift: {
    title: 'Redshift',
    portOf: ({ port }) => port ?? 5439,
    open: openRedshift,
    inCloud,
    reader: redshiftReader,
    rows: redshiftRows,
    whyOnlyReading: 'A statement such as "truncate" ends a transaction of Redshift, also one that may only read, so the account must have no right to change.',
    accountForReading: accountForRedshift,
  },
  mongodb: {
    title: 'MongoDB',
    portOf: ({ port }) => port ?? 27_017,
    machineOf: machineOfCluster,
    open: openMongo,
    reader: (connection, name) => documentsReader(connection, name, 'mongodb'),
    rows: documentRows,
    whyOnlyReading: 'MongoDB has no read that could hold it back, so the account must have no right to change.',
    accountForReading: ({ database, sign_in: way = 'password', auth_database: at = 'admin' }) => {
      const roles = `roles: [{ role: "read", db: ${JSON.stringify(database)} }]`
      if (way === 'certificate') return `db.getSiblingDB("$external").runCommand({ createUser: "<the subject of the certificate, such as CN=${NEW_ACCOUNT},O=Acme>", ${roles} })`
      return `db.getSiblingDB(${JSON.stringify(at)}).createUser({ user: "${NEW_ACCOUNT}", pwd: "${PASSWORD}", ${roles} })`
    },
  },
  dynamodb: {
    title: 'DynamoDB',
    portOf: ({ port }) => port ?? 443,
    addressOf: addressOfDynamo,
    open: openDynamo,
    reader: (connection, name) => documentsReader(connection, name, 'dynamodb'),
    rows: documentRows,
    whyOnlyReading: NO_TRANSACTION,
    accountForReading: accountForDynamo,
  },
}

const quotedIn = (name: string): string => (/^[A-Z_][A-Z0-9_$]*$/.test(name) ? name : `"${name.replaceAll('"', '""')}"`)

export const systemOf = <Settings extends SqlSettings>({ system }: Settings): DatabaseSystem => SYSTEMS[system] as unknown as DatabaseSystem

/** Why this account must not be used for reads, or null. */
export function refusalOf(settings: SqlSettings, { refusal, canChange }: AccountReport): string | null {
  const { whyOnlyReading } = systemOf(settings)
  return refusal ?? (canChange === null || whyOnlyReading === null ? null : `The account can change something (${canChange}). ${whyOnlyReading} ${howToRead(settings)}`)
}

export const howToRead = (settings: SqlSettings): string => `Make an account that can only read: ${systemOf(settings).accountForReading(settings)}`
