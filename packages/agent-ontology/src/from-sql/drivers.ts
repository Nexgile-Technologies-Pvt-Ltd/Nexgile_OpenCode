/**
 * What every program that opens a customer's database for the drafts does in the same way: the Runtime (packages/agent-runtime/src/sql-reader)
 * and the command line (packages/adk/src/map). No driver is here: this only makes and reads what one gets and gives.
 */
import { SqlFailed } from './connection.ts'
import { ConnectionLost } from './describe.ts'
import { MYSQL_TIMEOUT } from './mysql.ts'
import { ORACLE_TIMEOUT } from './oracle.ts'
import { SQLSERVER_TIMEOUT } from './sqlserver.ts'

export class WrongAddress extends Error {
  override name = 'WrongAddress'
}

/** Goes before each query on PostgreSQL, in a transaction that can only read. */
export const postgresLimits = (timeoutMs: number): string =>
  // Names of the customer's own functions and operators must not stand before those of the database
  `set local statement_timeout = ${timeoutMs}; set local lock_timeout = ${Math.min(timeoutMs, 2_000)}; set local search_path = pg_catalog, pg_temp`

export interface SqlServerAddress {
  server: string
  userName: string
  password: string
  database?: string
  /** The name of the instance, or the port. Never both. */
  instanceName?: string
  port?: number
  encrypt: boolean
  trustServerCertificate: boolean
}

/** `sqlserver://name:password@host:1433/database`, with `?trustServerCertificate=true` for a server whose certificate nobody signed. */
export function sqlServerAddress(url: string): SqlServerAddress {
  const address = new URL(url)
  const asked = (name: string): boolean | undefined => {
    const value = address.searchParams.get(name)
    if (value === null) return undefined
    if (value !== 'true' && value !== 'false') throw new WrongAddress(`"${name}" in the address of the database is true or false.`)
    return value === 'true'
  }
  for (const name of address.searchParams.keys()) if (!['encrypt', 'trustServerCertificate', 'instance'].includes(name)) throw new WrongAddress(`Nobody knows "${name}" in the address of the database. There are: encrypt, trustServerCertificate, instance.`)
  const instance = address.searchParams.get('instance')
  return {
    // Of an address in brackets, only what is inside
    server: decodeURIComponent(address.hostname).replace(/^\[(.*)\]$/, '$1'),
    userName: decodeURIComponent(address.username),
    password: decodeURIComponent(address.password),
    ...(address.pathname.length > 1 ? { database: decodeURIComponent(address.pathname.slice(1)) } : {}),
    ...(instance ? { instanceName: instance } : { port: address.port === '' ? 1433 : Number(address.port) }),
    encrypt: asked('encrypt') ?? true,
    trustServerCertificate: asked('trustServerCertificate') ?? false,
  }
}

/** One query for SQL Server. It has no transaction that can only read, so this one is always taken back, and nobody waits for its locks. */
export const sqlServerBatch = (text: string): string =>
  `set nocount on; set xact_abort on; set lock_timeout 2000; set transaction isolation level read uncommitted; begin transaction; ${text}; if @@trancount > 0 rollback transaction;`

/** What an error of the driver `tedious` means. `query`: it came as the answer of a query, and not while connecting. */
export function sqlServerFailure(error: Error & { code?: string; number?: number; class?: number; errors?: Error[] }, query = false): Error {
  // Several messages can come at once. The first one says what was wrong, and the others that nothing was done
  const first = (error.errors?.[0] ?? error) as typeof error
  // From class 20 on, the server ends the connection. 6005 and 6006: it is stopping
  const ended = (first.class ?? 0) >= 20 || first.number === 6005 || first.number === 6006
  if (first.number !== undefined && !ended) return new SqlFailed(String(first.number), first.message)
  if (query && first.code === 'ETIMEOUT') return new SqlFailed(SQLSERVER_TIMEOUT, 'The query took longer than its time.')
  if (first.code === 'ELOGIN') return new SqlFailed('18456', first.message)
  return new ConnectionLost('The database does not answer any more.', { cause: error })
}

export interface HostAddress {
  host: string
  /** Null for the one that the system has by itself. */
  port: number | null
  user: string
  password: string
  /** Of Oracle: the name of the service. */
  database: string
  encrypt: boolean
}

/** `mysql://name:password@host:3306/database` and `oracle://name:password@host:1521/SERVICE`, with `?encrypt=false` for a database on the same machine. */
export function hostAddress(url: string): HostAddress {
  const address = new URL(url)
  for (const name of address.searchParams.keys()) if (name !== 'encrypt') throw new WrongAddress(`Nobody knows "${name}" in the address of the database. There is: encrypt.`)
  const encrypt = address.searchParams.get('encrypt')
  if (encrypt !== null && encrypt !== 'true' && encrypt !== 'false') throw new WrongAddress('"encrypt" in the address of the database is true or false.')
  const database = decodeURIComponent(address.pathname.slice(1))
  if (database === '') throw new WrongAddress(`The address of the database ends with the name of the ${address.protocol === 'oracle:' ? 'service' : 'database'}: ${address.protocol}//name:password@host/${address.protocol === 'oracle:' ? 'ORDERS' : 'orders'}.`)
  // the two stand in one text for the driver of Oracle, where a bracket would begin another part
  if (address.protocol === 'oracle:' && !/^[\w.$#-]+$/.test(database)) throw new WrongAddress('The name of the service in the address of the database has signs that no service has.')
  return {
    // of an address in brackets, only what is inside
    host: decodeURIComponent(address.hostname).replace(/^\[(.*)\]$/, '$1'),
    port: address.port === '' ? null : Number(address.port),
    user: decodeURIComponent(address.username),
    password: decodeURIComponent(address.password),
    database,
    encrypt: encrypt !== 'false',
  }
}

/** What the driver of Oracle takes in place of an address. */
export const oracleConnectText = ({ host, port, database, encrypt }: Pick<HostAddress, 'host' | 'port' | 'database' | 'encrypt'>, seconds: number): string =>
  `(DESCRIPTION=(CONNECT_TIMEOUT=${seconds})(TRANSPORT_CONNECT_TIMEOUT=${seconds})(RETRY_COUNT=0)(ADDRESS=(PROTOCOL=${encrypt ? 'tcps' : 'tcp'})(HOST=${host})(PORT=${port ?? (encrypt ? 2484 : 1521)}))(CONNECT_DATA=(SERVICE_NAME=${database}))${encrypt ? '(SECURITY=(SSL_SERVER_DN_MATCH=yes))' : ''})`

/** What Oracle writes, whatever the settings of the account are. Goes before everything else of a session. */
export const ORACLE_FORMS = `alter session set nls_language = 'AMERICAN' nls_territory = 'AMERICA' nls_numeric_characters = '.,' nls_comp = 'BINARY' nls_sort = 'BINARY' nls_length_semantics = 'CHAR' nls_date_format = 'YYYY-MM-DD HH24:MI:SS' nls_timestamp_format = 'YYYY-MM-DD HH24:MI:SS.FF' nls_timestamp_tz_format = 'YYYY-MM-DD HH24:MI:SS.FFTZH:TZM' time_zone = '+00:00'`

/**
 * What a session of MySQL and MariaDB has, whatever the settings of the server are: no silent change of a value, UTC, and limits. Then the
 * transaction that can only read. `quotes`: a name can stand in double quotes. Never `NO_BACKSLASH_ESCAPES`: with it MySQL cannot open a table with a
 * check or a calculated column that has a quote in a text.
 */
export const mysqlBegin = (engine: 'mysql' | 'mariadb', timeoutMs: number, { quotes = false, rows }: { quotes?: boolean; rows?: number } = {}): string => {
  const time = engine === 'mariadb' ? `max_statement_time = ${(timeoutMs / 1000).toFixed(3)}` : `max_execution_time = ${Math.max(1, Math.ceil(timeoutMs))}`
  return `set names utf8mb4; set session sql_mode = '${quotes ? 'ANSI_QUOTES,' : ''}PIPES_AS_CONCAT,ONLY_FULL_GROUP_BY,STRICT_TRANS_TABLES,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION', time_zone = '+00:00', lock_wait_timeout = ${Math.max(1, Math.ceil(timeoutMs / 1000))}, sql_select_limit = ${rows ?? 'default'}, ${time}; set session transaction isolation level repeatable read; set session transaction read only; start transaction read only`
}

/** `8.4.3`, or `10.6.18-MariaDB-log`. An old driver sees "5.5.5-" before the version of MariaDB. */
export function mysqlVersion(said: string): { isMariaDb: boolean; version: string; isOldEnough: boolean } {
  const isMariaDb = /mariadb/i.test(said)
  const version = /\d+\.\d+(\.\d+)?/.exec(isMariaDb ? said.replace(/^5\.5\.5-/, '') : said)?.[0] ?? said
  const [major = 0, minor = 0] = version.split('.').map(Number)
  return { isMariaDb, version, isOldEnough: isMariaDb ? major > 10 || (major === 10 && minor >= 6) : major >= 8 }
}

/** Why this server is not the one that somebody named, or too old. */
export function wrongMysql(said: string, engine: 'mysql' | 'mariadb'): string | null {
  const { isMariaDb, isOldEnough } = mysqlVersion(said)
  const [is, not] = isMariaDb ? ['MariaDB', 'MySQL'] : ['MySQL', 'MariaDB']
  if (is.toLowerCase() !== engine) return `This database is ${is} and not ${not}. Name it "${is.toLowerCase()}": as the system in the settings of a connection, or at the begin of an address.`
  return isOldEnough ? null : `This connection needs ${isMariaDb ? 'MariaDB 10.6' : 'MySQL 8.0'} or later.`
}

const NO_ANSWER = 'The database does not answer any more.'

/** The server ended the connection, or has no room for one more. */
const MYSQL_LOST = [1040, 1053, 1077, 1079, 1080, 1152, 1153, 1158, 1159, 1160, 1161, 1184, 1203, 1927, 4031]
/** What an error of the driver `mysql2` means. */
export function mysqlFailure(error: Error & { errno?: number; code?: string }): Error {
  if (error instanceof SqlFailed || error instanceof ConnectionLost) return error
  // 1317: it was ended from another connection, as it is done when its time is over
  if (error.errno === 1317) return new SqlFailed(MYSQL_TIMEOUT, 'The query took longer than its time.')
  // errors of the system have a number below zero
  if (error.errno === undefined || error.errno < 1000 || MYSQL_LOST.includes(error.errno)) return new ConnectionLost(NO_ANSWER, { cause: error })
  return new SqlFailed(String(error.errno), error.message)
}

/** The driver has codes of its own, beginning with "NJS", and puts the one of the server behind them. */
export const oracleCode = (error: unknown): string => {
  const { code = '', message = '' } = (error ?? {}) as { code?: string; message?: string }
  return /^(?:ORA|NJS)-\d+$/.test(code) ? code : (/\b(?:ORA|NJS)-\d+/.exec(message)?.[0] ?? code)
}
/** The time was over, or somebody ended the query. */
const ORACLE_SLOW = ['NJS-123', 'ORA-01013', 'ORA-00040', 'ORA-03136', 'ORA-03156']
const ORACLE_LOST = ['ORA-00018', 'ORA-00020', 'ORA-00028', 'ORA-01012', 'ORA-01033', 'ORA-01034', 'ORA-01089', 'ORA-01092', 'ORA-02391', 'ORA-02396', 'ORA-03113', 'ORA-03114', 'ORA-03135', 'ORA-12514', 'ORA-12516', 'ORA-12519', 'ORA-12520', 'ORA-12537', 'ORA-12547', 'ORA-12570']
/** What an error of the driver `oracledb` means. */
export function oracleFailure(error: Error): Error {
  if (error instanceof SqlFailed || error instanceof ConnectionLost) return error
  const code = oracleCode(error)
  if (ORACLE_SLOW.includes(code)) return new SqlFailed(ORACLE_TIMEOUT, 'The query took longer than its time.')
  if (ORACLE_LOST.includes(code) || !code.startsWith('ORA-')) return new ConnectionLost(NO_ANSWER, { cause: error })
  // the first line, without the address of a help page
  return new SqlFailed(code, error.message.split('\n')[0]!.replace(/^(?:ORA|NJS)-\d+:\s*/, ''))
}

/** For the help of the commands: the databases that a draft can be read from, and how their addresses are written. */
export const DATABASES = 'PostgreSQL, SQL Server, Oracle, MySQL or MariaDB'
export const ADDRESSES = 'postgres://name:password@host/database, and in the same way sqlserver://, oracle:// (with the service in place of the database), mysql:// or mariadb://'
/** The codes with which they say that the name or the password is wrong, or that the account may not sign in. */
export const isNoLogin = ({ code }: SqlFailed): boolean => /^(?:28\w{3}|18456|1045|1698|1862|4151|ORA-01017|ORA-01045|ORA-2800[0-9]|no_login)$/.test(code)
