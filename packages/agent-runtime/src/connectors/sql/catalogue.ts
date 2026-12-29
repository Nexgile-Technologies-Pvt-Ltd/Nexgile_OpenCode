/**
 * Opens a customer's database by its address, for the drafts of the business map. One of Oracle, MySQL, MariaDB or MongoDB is opened as for the reads of
 * agents, with the same three things that hold it: only the reader of the catalogue asks its own questions there.
 */
import { hostAddress, WrongAddress } from '@nexgile/agent-ontology/from-sql'
import { askOver } from './asking.ts'
import { SqlFailure } from './failure.ts'
import { SessionPool } from './pool.ts'
import { systemOf } from './systems.ts'
import { SqlSettingsSchema, type SystemName } from './settings.ts'
import { openPostgres, openSqlServer, type OpenDatabaseOptions, type OpenedDatabase } from '../../sql-reader/index.ts'

const TIMEOUT_MS = 10_000

const openSystem = (system: Extract<SystemName, 'oracle' | 'mysql' | 'mariadb' | 'mongodb'>, more: Record<string, unknown> = {}) => ({ url, name, timeoutMs = TIMEOUT_MS, connections = 2 }: OpenDatabaseOptions): OpenedDatabase => {
  const { port, password, encrypt, ...address } = hostAddress(url)
  const found = SqlSettingsSchema.safeParse({ system, ...address, ...more, ...(port !== null && { port }), ...(!encrypt && { tls: 'off' }) })
  // the words name a part of the address, and never what stands there
  if (!found.success) throw new WrongAddress(`The address of the database cannot be used: ${found.error.issues.map(({ path, message }) => `${path.join('.')}: ${message}`).join(' ')}`)
  const settings = found.data
  const { open, reader, rows, title } = systemOf(settings)
  const around = { fetch: globalThis.fetch, now: () => new Date(), kept: new Map(), area: 'none' }
  const pool = new SessionPool(connections, async (signal) => {
    const session = await open(settings, { password }, signal, around)
    try {
      const { refusal } = await session.inspect(signal)
      if (refusal !== null) throw new SqlFailure('refused', 'wrong_system', refusal)
      return session
    } catch (error) {
      session.destroy()
      throw error
    }
  })
  const connection = askOver(pool, { connections, timeoutMs, waitMs: TIMEOUT_MS, title })
  return { reader: reader(connection, name), rows: rows(connection), connection, close: async () => pool.close() }
}

/** `mongodb://name:password@host:27017/database`, with `?authSource=` for the database in which the account was made, as the programs of MongoDB write it. */
const openDocuments = (options: OpenDatabaseOptions): OpenedDatabase => {
  const address = new URL(options.url)
  const source = address.searchParams.get('authSource')
  address.searchParams.delete('authSource')
  return openSystem('mongodb', { ...(source !== null && { auth_database: source }), ...(address.protocol === 'mongodb+srv:' && { srv: true }) })({ ...options, url: address.href })
}

const OPENERS: Record<string, (options: OpenDatabaseOptions) => OpenedDatabase> = {
  'postgres:': openPostgres, 'postgresql:': openPostgres, 'sqlserver:': openSqlServer, 'mssql:': openSqlServer,
  'oracle:': openSystem('oracle'), 'mysql:': openSystem('mysql'), 'mariadb:': openSystem('mariadb'),
  'mongodb:': openDocuments, 'mongodb+srv:': openDocuments,
}

/** Null when the address is of no database that can be read. */
export function openDatabase(options: OpenDatabaseOptions): OpenedDatabase | null {
  return OPENERS[new URL(options.url).protocol]?.(options) ?? null
}
