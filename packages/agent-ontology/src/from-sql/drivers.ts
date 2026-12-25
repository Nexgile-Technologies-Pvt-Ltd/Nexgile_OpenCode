/**
 * What every program that opens a customer's database for the drafts does in the same way: the Runtime (packages/agent-runtime/src/sql-reader)
 * and the command line (packages/adk/src/map). No driver is here: this only makes and reads what one gets and gives.
 */
import { SqlFailed } from './connection.ts'
import { ConnectionLost } from './describe.ts'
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
