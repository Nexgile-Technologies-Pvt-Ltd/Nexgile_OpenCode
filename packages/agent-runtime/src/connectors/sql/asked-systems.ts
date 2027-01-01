/**
 * The databases that a chat of Cowork can ask too, over the server of Nexgile (WIS-4): what they need is in that server's image, and the drivers of the
 * others are not (`alone/`). `systems.ts` has all of them.
 */
import { HOST_OF_BIGQUERY } from '@nexgile/agent-connectors/secrets'
import { appRows, bigqueryRows, databricksRows, postgresRows, redshiftRows, snowflakeRows, sqlServerRows } from '@nexgile/agent-ontology/checks'
import { appsReader, bigqueryReader, databricksReader, postgresReader, redshiftReader, snowflakeReader, sqlServerReader } from '@nexgile/agent-ontology/from-sql'
import { openDynamics, openSalesforce, openSap, openServiceNow } from './apps/open.ts'
import { openPostgres } from './postgres.ts'
import type { AppSystem } from './settings.ts'
import { openSqlServer } from './sqlserver.ts'
import { addressOf, type DatabaseSystem, inCloud, NEW_ACCOUNT, NO_TRANSACTION, PASSWORD } from './system.ts'
import { accountForBigQuery, openBigQuery } from './warehouse/bigquery.ts'
import { openDatabricks } from './warehouse/databricks.ts'
import { accountForRedshift, openRedshift } from './warehouse/redshift.ts'
import { openSnowflake } from './warehouse/snowflake.ts'

export type AskedSystemName = 'postgresql' | 'sqlserver' | 'snowflake' | 'databricks' | 'bigquery' | 'redshift' | AppSystem

const NEW_WAREHOUSE = 'nexgile_wh'

/** What the systems that are no database have in common (apps/). */
const app = <System extends AppSystem>(name: System, about: Pick<DatabaseSystem<System>, 'title' | 'open' | 'accountForReading'>): DatabaseSystem<System> => ({
  ...about,
  portOf: (settings) => (settings as { port?: number }).port ?? 443,
  addressOf: (settings) => addressOf(settings as never),
  inCloud: inCloud as never,
  reader: (connection, own) => appsReader(connection, own, name),
  rows: appRows(name),
  whyOnlyReading: 'Nexgile only ever reads there, and an account that can do no more is the second lock.',
  // how an account is made there stands in words, because no statement makes one
  hasNoStatement: true,
})

export const ASKED_SYSTEMS: { readonly [Name in AskedSystemName]: DatabaseSystem<Name> } = {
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
  salesforce: app('salesforce', { title: 'Salesforce', open: openSalesforce, accountForReading: () => `a user with a permission set that has "API Enabled" and, for each object that may be seen, "Read" and "View All" and nothing else. In the app that you make for Nexgile (Setup, External Client App Manager), turn on the client credentials flow and choose this user as "Run As"` }),
  sap: app('sap', { title: 'SAP', open: openSap, accountForReading: () => 'a technical user of the type "System" or "Communications Data", with a role that holds only the authorization "S_SERVICE" for the services that may be seen and display rights (activity 03) for what is behind them' }),
  servicenow: app('servicenow', { title: 'ServiceNow', open: openServiceNow, accountForReading: () => 'a user with "Web service access only", the role "snc_read_only", and the roles that read the tables that may be seen and "sys_db_object" and "sys_dictionary"' }),
  dynamics: app('dynamics', { title: 'Dynamics 365', open: openDynamics, accountForReading: () => 'an application user for your app registration (Power Platform admin center, Environments, Settings, Application users), with a security role that has only the privilege "Read" on the tables that may be seen' }),
}

const quotedIn = (name: string): string => (/^[A-Z_][A-Z0-9_$]*$/.test(name) ? name : `"${name.replaceAll('"', '""')}"`)
