/**
 * Every database that a connection can lead to. A further one needs a file with its `Session`, its settings (settings.ts), readers for the map
 * (`@nexgile/agent-ontology/from-sql` and `/checks`) and a place in this list. Nothing else knows which systems there are.
 */
import { documentRows, mysqlRows, oracleRows } from '@nexgile/agent-ontology/checks'
import { documentsReader, mysqlReader, oracleReader } from '@nexgile/agent-ontology/from-sql'
import { ASKED_SYSTEMS } from './asked-systems.ts'
import { accountForDynamo, openDynamo } from './documents/dynamo.ts'
import { addressOf as addressOfDynamo } from './documents/dynamo-client.ts'
import { machineOfCluster, openMongo } from './documents/mongodb.ts'
import type { AccountReport } from './driver.ts'
import { openMysql } from './mysql.ts'
import { openOracle } from './oracle.ts'
import type { SqlSettings, SystemName } from './settings.ts'
import { type DatabaseSystem, howToReadWith, NEW_ACCOUNT, NO_TRANSACTION, PASSWORD, refusalWith } from './system.ts'

export type { DatabaseSystem } from './system.ts'

const mysql = (title: 'MySQL' | 'MariaDB'): DatabaseSystem<'mysql' | 'mariadb'> => ({
  title,
  portOf: ({ port }) => port ?? 3306,
  open: openMysql,
  reader: (connection, name) => mysqlReader(connection, name, title === 'MySQL' ? 'mysql' : 'mariadb'),
  rows: mysqlRows,
  whyOnlyReading: `A statement such as "create table" ends a transaction of ${title} that may only read, so the account must have no right to change.`,
  accountForReading: ({ database, tls }) => `create user '${NEW_ACCOUNT}'@'%' identified by '${PASSWORD}'${tls === 'off' ? '' : ' require ssl'}; grant select on \`${database}\`.* to '${NEW_ACCOUNT}'@'%';`,
})

export const SYSTEMS: { readonly [Name in SystemName]: DatabaseSystem<Name> } = {
  ...ASKED_SYSTEMS,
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
  mongodb: {
    title: 'MongoDB',
    portOf: ({ port }) => port ?? 27_017,
    machineOf: machineOfCluster,
    open: openMongo,
    reader: (connection, name) => documentsReader(connection, name, 'mongodb'),
    rows: documentRows,
    whyOnlyReading: 'MongoDB has no read that could hold it back, so the account must have no right to change.',
    whenNothingIsChecked: 'So this MongoDB checks no rights, and whoever reaches it can change everything. Turn its access control on ("authorization: enabled" below "security" in its settings, or "--auth"), and test again.',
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

export const systemOf = <Settings extends SqlSettings>({ system }: Settings): DatabaseSystem => SYSTEMS[system] as unknown as DatabaseSystem

/** Why this account must not be used for reads, or null. */
export const refusalOf = (settings: SqlSettings, report: AccountReport): string | null => refusalWith(systemOf(settings), settings, report)

export const howToRead = (settings: SqlSettings): string => howToReadWith(systemOf(settings), settings)
