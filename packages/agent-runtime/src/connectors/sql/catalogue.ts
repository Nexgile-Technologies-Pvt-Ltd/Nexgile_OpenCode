/**
 * Opens a customer's database by its address, for the drafts of the business map. One of Oracle, MySQL or MariaDB is opened as for the reads of
 * agents, with the same three things that hold it: only the reader of the catalogue asks its own questions there.
 */
import { ConnectionLost, hostAddress, SqlFailed, WrongAddress, type SqlConnection } from '@nexgile/agent-ontology/from-sql'
import type { Session } from './driver.ts'
import { GoneBefore, SqlFailure } from './failure.ts'
import { SessionPool } from './pool.ts'
import { systemOf } from './systems.ts'
import { SqlSettingsSchema, type SystemName } from './settings.ts'
import { openPostgres, openSqlServer, type OpenDatabaseOptions, type OpenedDatabase } from '../../sql-reader/index.ts'

const TIMEOUT_MS = 10_000

const openSystem = (system: Extract<SystemName, 'oracle' | 'mysql' | 'mariadb'>) => ({ url, name, timeoutMs = TIMEOUT_MS, connections = 2 }: OpenDatabaseOptions): OpenedDatabase => {
  const { port, password, encrypt, ...address } = hostAddress(url)
  const found = SqlSettingsSchema.safeParse({ system, ...address, ...(port !== null && { port }), ...(!encrypt && { tls: 'off' }) })
  // the words name a part of the address, and never what stands there
  if (!found.success) throw new WrongAddress(`The address of the database cannot be used: ${found.error.issues.map(({ path, message }) => `${path.join('.')}: ${message}`).join(' ')}`)
  const settings = found.data
  const { open, reader, rows, title } = systemOf(settings)
  const pool = new SessionPool(connections, async (signal) => {
    const session = await open(settings, { password }, signal)
    try {
      const { refusal } = await session.inspect(signal)
      if (refusal !== null) throw new SqlFailure('refused', 'wrong_system', refusal)
      return session
    } catch (error) {
      session.destroy()
      throw error
    }
  })
  const connection: SqlConnection = {
    async query(text, values) {
      const signal = AbortSignal.timeout(TIMEOUT_MS + timeoutMs)
      // each connection that is gone is thrown away, so the last try is with a new one
      for (let left = connections; ; left--) {
        try {
          return await pool.use(signal, (session) => session.catalog(text, values, signal, timeoutMs))
        } catch (error) {
          if (error instanceof GoneBefore && left > 0) continue
          if (error instanceof SqlFailed || error instanceof ConnectionLost) throw error
          // nothing was asked yet: it says why nobody could sign in, and no value
          if (error instanceof SqlFailure) throw error.code === 'no_login' ? new SqlFailed('no_login', error.message) : new ConnectionLost(error.message, { cause: error })
          if (signal.aborted) throw new ConnectionLost(`${title} does not answer any more.`, { cause: error })
          throw error
        }
      }
    },
  }
  return { reader: reader(connection, name), rows: rows(connection), connection, close: async () => pool.close() }
}

const OPENERS: Record<string, (options: OpenDatabaseOptions) => OpenedDatabase> = {
  'postgres:': openPostgres, 'postgresql:': openPostgres, 'sqlserver:': openSqlServer, 'mssql:': openSqlServer,
  'oracle:': openSystem('oracle'), 'mysql:': openSystem('mysql'), 'mariadb:': openSystem('mariadb'),
}

/** Null when the address is of no database that can be read. */
export function openDatabase(options: OpenDatabaseOptions): OpenedDatabase | null {
  return OPENERS[new URL(options.url).protocol]?.(options) ?? null
}
