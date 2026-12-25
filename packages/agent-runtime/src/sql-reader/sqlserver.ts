/**
 * A connection to a customer's SQL Server for reading, for the drafts of the business map.
 *
 * SQL Server has no transaction that can only read. What holds is the account: one that may only read cannot change anything, and the reader
 * says when it may do more. Beside that, each query runs in a transaction that is always taken back, takes no locks that others wait for,
 * and is ended at the server after its time.
 */
import type { Connection, ConnectionConfiguration, Request } from 'tedious'
import { ConnectionLost, SqlFailed, sqlServerAddress, sqlServerBatch, sqlServerFailure as failure, sqlServerReader, WrongAddress, type SqlConnection } from '@nexgile/agent-ontology/from-sql'
import { sqlServerRows } from '@nexgile/agent-ontology/checks'
import type { OpenDatabaseOptions, OpenedDatabase } from './open.ts'

const TIMEOUT_MS = 10_000

export { WrongAddress }

/** `sqlserver://name:password@host:1433/database`, with `?trustServerCertificate=true` for a server whose certificate nobody signed. */
export function openSqlServer(options: OpenDatabaseOptions): OpenedDatabase {
  const config = configOf(options)
  const pool = new Pool(config, options.connections ?? 2)
  const connection: SqlConnection = { query: (text, values) => pool.use((one) => run(one, text, values)) }
  return { reader: sqlServerReader(connection, options.name), rows: sqlServerRows(connection), connection, close: () => pool.close() }
}

function configOf({ url, timeoutMs = TIMEOUT_MS }: OpenDatabaseOptions): ConnectionConfiguration {
  const { server, userName, password, ...options } = sqlServerAddress(url)
  return {
    server,
    authentication: { type: 'default', options: { userName, password } },
    options: {
      ...options,
      requestTimeout: Math.max(1, Math.floor(timeoutMs)),
      connectTimeout: 10_000,
      readOnlyIntent: true,
      appName: 'nexgile-agents',
      rowCollectionOnRequestCompletion: true,
      useColumnNames: true,
    },
  }
}

/** A few connections, opened when they are needed. One that broke is thrown away, so that the next question gets a new one. */
class Pool {
  readonly #free: Connection[] = []
  readonly #all = new Set<Connection>()
  readonly #waiting: (() => void)[] = []
  #inUse = 0
  #closed = false

  constructor(
    private readonly config: ConnectionConfiguration,
    private readonly most: number,
  ) {}

  async use<T>(work: (connection: Connection) => Promise<T>): Promise<T> {
    while (this.#inUse >= this.most) await new Promise<void>((resolve) => this.#waiting.push(resolve))
    if (this.#closed) throw new ConnectionLost('The connection is closed.')
    this.#inUse++
    let connection: Connection | undefined
    try {
      connection = this.#free.pop() ?? (await this.#open())
      const result = await work(connection)
      if (this.#all.has(connection)) this.#free.push(connection)
      return result
    } catch (error) {
      // After a refused query the connection is good. After anything else nobody knows
      if (connection) {
        if (error instanceof SqlFailed && this.#all.has(connection)) this.#free.push(connection)
        else this.#drop(connection)
      }
      throw error
    } finally {
      this.#inUse--
      this.#waiting.shift()?.()
    }
  }

  async close(): Promise<void> {
    this.#closed = true
    for (const connection of this.#all) this.#drop(connection)
  }

  #drop(connection: Connection): void {
    this.#all.delete(connection)
    connection.close()
  }

  async #open(): Promise<Connection> {
    // Only who reads a SQL Server loads its driver
    const { Connection } = await import('tedious')
    return await new Promise<Connection>((resolve, reject) => {
      const connection = new Connection(this.config)
      // Without a listener, a connection that breaks while nobody uses it would end the program
      connection.on('error', () => this.#all.delete(connection))
      connection.on('end', () => {
        this.#all.delete(connection)
        const at = this.#free.indexOf(connection)
        if (at >= 0) this.#free.splice(at, 1)
      })
      connection.connect((error) => {
        if (error) { connection.close(); reject(failure(error)); return }
        this.#all.add(connection)
        resolve(connection)
      })
    })
  }
}

async function run(connection: Connection, text: string, values: readonly (string | number)[]): Promise<Record<string, unknown>[]> {
  const { Request, TYPES } = await import('tedious')
  return await new Promise((resolve, reject) => {
    const request: Request = new Request(
      sqlServerBatch(text),
      (error: Error | null | undefined, _count?: number, rows?: Record<string, { value: unknown }>[]) => {
        if (error) reject(failure(error, true))
        else resolve((rows ?? []).map((row) => Object.fromEntries(Object.entries(row).map(([name, cell]) => [name, cell.value]))))
      },
    )
    values.forEach((value, index) => request.addParameter(`p${index + 1}`, typeof value === 'number' ? TYPES.BigInt : TYPES.NVarChar, value))
    connection.execSql(request)
  })
}
