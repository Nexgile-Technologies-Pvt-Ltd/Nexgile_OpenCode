/** CMP-3: made-up pairs of connections, as the one is written in Cowork and the other in a Runtime. `hosts`: the names that a relay has for the machine. */
import type { SameSource } from '../alone/index.ts'

export type Marked = { system: string; hosts?: readonly string[] } & Record<string, unknown>
export type MarkedPair = readonly [Marked, Marked]

const pg = (host: string, more: object = {}): Marked => ({ system: 'postgresql', host, database: 'crm', user: 'reader', ...more })
const ms = (host: string, more: object = {}): Marked => ({ system: 'sqlserver', host, database: 'ERP', user: 'reader', ...more })
const snow = (host: string, more: object = {}): Marked => ({ system: 'snowflake', host, warehouse: 'ASKS', database: 'SALES', user: 'READER', ...more })
const brick = (host: string, more: object = {}): Marked => ({ system: 'databricks', host, warehouse_id: 'a1b2', catalog: 'sales', client_id: 'reader', ...more })
const big = (project: string, more: object = {}): Marked => ({ system: 'bigquery', project, location: 'EU', ...more })
const red = (host: string, more: object = {}): Marked => ({ system: 'redshift', host, database: 'dev', user: 'reader', ...more })
const my = (system: 'mysql' | 'mariadb', host: string, more: object = {}): Marked => ({ system, host, database: 'shop', user: 'reader', ...more })
const ora = (host: string, more: object = {}): Marked => ({ system: 'oracle', host, database: 'ORDERS', user: 'reader', ...more })

export const SAME_PAIRS: ReadonlyArray<readonly [string, MarkedPair, SameSource | null]> = [
  ['written in the same words, with another account', [ms('erp.example.com'), ms('erp.example.com', { user: 'runtime' })], 'sure'],
  ['capitals in the name of the machine', [ms('ERP.Example.com'), ms('erp.example.com')], 'sure'],
  ['a point at the end of the name', [pg('crm.example.com.'), pg('crm.example.com')], 'sure'],
  ['the usual port is written in one of them', [pg('crm.example.com', { port: 5432 }), pg('crm.example.com')], 'sure'],
  ['SQL Server does not look at capitals in the name of a database', [ms('erp.example.com', { database: 'Erp' }), ms('erp.example.com', { database: 'ERP', port: 1433 })], 'sure'],
  ['Oracle does not look at capitals in the name of a service', [ora('ora1.example.com', { database: 'orders.example.com' }), ora('ora1.example.com', { database: 'ORDERS.EXAMPLE.COM' })], 'sure'],
  ['MySQL here and MariaDB there', [my('mysql', 'shop.example.com'), my('mariadb', 'shop.example.com', { port: 3306 })], 'sure'],
  ['the account of Snowflake over its private line', [snow('acme-eu1.snowflakecomputing.com'), snow('acme-eu1.privatelink.snowflakecomputing.com', { warehouse: 'OTHER' })], 'sure'],
  ['the account of Snowflake with "_" and with "-"', [snow('acme-eu_1.snowflakecomputing.com'), snow('ACME-EU-1.snowflakecomputing.com', { database: 'sales' })], 'sure'],
  ['Snowflake behind a name of the company, where the account is written', [snow('snow.corp.example.com', { account: 'ACME-EU1' }), snow('acme-eu1.snowflakecomputing.com')], 'sure'],
  ['two warehouses of Databricks that read one catalog', [brick('acme.cloud.databricks.com'), brick('acme.cloud.databricks.com', { warehouse_id: 'ffff', catalog: 'Sales' })], 'sure'],
  ['BigQuery by its usual address and by one of the company', [big('acme-sales-4711'), big('acme-sales-4711', { location: 'eu', host: 'bigquery.corp.example.com' })], 'sure'],
  ['a cluster of Redshift with a password and with a role', [red('asks.abc123.eu-central-1.redshift.amazonaws.com'), red('asks.abc123.eu-central-1.redshift.amazonaws.com', { user: undefined, sign_in: 'machine', port: 5439 })], 'sure'],
  ['one of the names that a relay has for it', [pg('10.1.2.3', { hosts: ['10.1.2.3', 'crm.corp.example.com'] }), pg('crm.corp.example.com')], 'sure'],
  ['two long names of a relay, and the second is the one', [ms('sql1.example.com', { hosts: ['sql1.example.com', 'erp.example.com'] }), ms('erp.example.com')], 'sure'],
  ['a short name in the own network', [ms('erp01'), ms('erp01.corp.example.com')], 'maybe'],
  ['the same short name on both sides', [pg('crm-db'), pg('crm-db')], 'maybe'],
  ['the same private address on both sides', [pg('10.20.30.40'), pg('10.20.30.40', { port: 5432 })], 'maybe'],
  ['an address of IPv6 that everybody can reach', [pg('2001:db8::17'), pg('2001:DB8::17')], 'sure'],
  // nothing that is written says it: a person joins these two by hand
  ['one machine under two names that have nothing in common', [ms('erp.example.com'), ms('sql-cluster-7.example.net')], null],
]

export const DIFFERENT_PAIRS: ReadonlyArray<readonly [string, MarkedPair]> = [
  ['the same name of a database on two machines', [ms('erp.example.com'), ms('erp2.example.com')]],
  ['the real one and the copy for tests', [pg('db.live.example.com'), pg('db.test.example.com')]],
  ['two databases on one machine', [pg('crm.example.com'), pg('crm.example.com', { database: 'crm_test' })]],
  ['two that differ in capitals, where PostgreSQL has both', [pg('crm.example.com'), pg('crm.example.com', { database: 'CRM' })]],
  ['two instances on one machine, at two ports', [pg('crm.example.com'), pg('crm.example.com', { port: 5433 })]],
  ['two systems behind one name', [pg('data.example.com', { port: 5439, database: 'dev' }), red('data.example.com')]],
  ['"localhost" of two machines', [pg('localhost'), pg('localhost')]],
  ['127.0.0.1 and ::1, each on its own machine', [pg('127.0.0.1'), pg('127.0.0.1')]],
  ['the name of a container host', [pg('host.docker.internal'), pg('host.docker.internal')]],
  ['two accounts of Snowflake with a database of one name', [snow('acme-eu1.snowflakecomputing.com'), snow('acme-us1.snowflakecomputing.com')]],
  ['two databases of one account of Snowflake', [snow('acme-eu1.snowflakecomputing.com'), snow('acme-eu1.snowflakecomputing.com', { database: 'SALES_TEST' })]],
  ['two catalogs of one workspace of Databricks', [brick('acme.cloud.databricks.com'), brick('acme.cloud.databricks.com', { catalog: 'sales_test' })]],
  ['two projects of BigQuery', [big('acme-sales-4711'), big('acme-sales-test')]],
  ['one project of BigQuery in two places', [big('acme-sales-4711'), big('acme-sales-4711', { location: 'US' })]],
  ['two clusters of Redshift', [red('asks.abc123.eu-central-1.redshift.amazonaws.com'), red('live.abc123.eu-central-1.redshift.amazonaws.com')]],
  ['two private addresses', [pg('10.20.30.40'), pg('10.20.30.41')]],
  ['a short name that is only the beginning of another word', [ms('erp'), ms('erp01.corp.example.com')]],
  ['two tables stores of Amazon whose account nobody said', [{ system: 'dynamodb', region: 'eu-central-1' }, { system: 'dynamodb', region: 'eu-central-1' }]],
  ['two accounts of Amazon in one region', [{ system: 'dynamodb', region: 'eu-central-1', role: 'arn:aws:iam::111111111111:role/asks' }, { system: 'dynamodb', region: 'eu-central-1', role: 'arn:aws:iam::222222222222:role/asks' }]],
  ['a part of an address with numbers, which is no short name', [pg('10'), pg('10.20.30.40')]],
]
