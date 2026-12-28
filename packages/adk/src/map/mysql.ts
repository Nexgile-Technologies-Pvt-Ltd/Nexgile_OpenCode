/** Opens a MySQL or a MariaDB for the drafts, in Node.js. It is only read: how, says docs/agents/business-map.md. */
import { mysqlRows } from '@nexgile/agent-ontology/checks'
import { ConnectionLost, hostAddress, mysqlBegin, mysqlFailure, mysqlReader, WrongAddress, wrongMysql } from '@nexgile/agent-ontology/from-sql'
import type { Connection, RowDataPacket } from 'mysql2/promise'
import { whyNoAnswer } from '../why-no-answer.ts'
import type { OpenedDatabase } from './database.ts'
import { oneConnection } from './one-connection.ts'

export function openMysql(url: string, name: string, engine: 'mysql' | 'mariadb', timeoutMs: number): OpenedDatabase {
  const { host, port, user, password, database, encrypt } = hostAddress(url)
  const { connection, close } = oneConnection<Connection>({
    async connect() {
      const { createConnection } = await import('mysql2/promise')
      const options = {
        host, port: port ?? 3306, user, password, database,
        ssl: encrypt ? { rejectUnauthorized: true, verifyIdentity: true, minVersion: 'TLSv1.2' } : undefined,
        // only a server on the same machine may be asked for its key without encryption
        allowPublicKeyRetrieval: !encrypt,
        connectTimeout: timeoutMs, charset: 'utf8mb4', connectAttributes: { program_name: 'nexgile-agents' },
        // for the lines of `mysqlBegin` alone. The server takes no second statement in one that is prepared, as those of the reader are
        multipleStatements: true,
        supportBigNumbers: true, bigNumberStrings: true, dateStrings: true, jsonStrings: true,
      }
      const made = await createConnection(options as Parameters<typeof createConnection>[0]).catch((err: Error & { code?: string }) => {
        const failure = mysqlFailure(err)
        throw failure instanceof ConnectionLost ? new ConnectionLost(`Cannot reach the database: ${whyNoAnswer(err.code ?? '')} (${err.code ?? 'no code'}).`, { cause: err }) : failure
      })
      // without it, a connection that breaks while nobody uses it would end the program
      made.on('error', () => {})
      const [[row]] = await made.query<RowDataPacket[]>('select version() as version')
      const wrong = wrongMysql(String(row?.version), engine)
      if (wrong === null) return made
      made.destroy()
      throw new WrongAddress(wrong)
    },
    // not `end`: after a query that took too long, the server would be waited for
    close: (made) => made.destroy(),
    async run(made, text, values) {
      try {
        await made.query(mysqlBegin(engine, timeoutMs))
        const [rows] = await made.execute<RowDataPacket[]>({ sql: text, values: values.map(String), timeout: timeoutMs + 2_000 })
        return rows
      } catch (err) {
        throw mysqlFailure(err as Error)
      } finally {
        await made.query('rollback').catch(() => {})
      }
    },
  })
  return { reader: mysqlReader(connection, name, engine), rows: mysqlRows(connection), close }
}
