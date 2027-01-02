/**
 * A connection to a customer's PostgreSQL that can only read, for the drafts of the business map.
 *
 * Three things hold independently of each other: the account should have no right to write (the reader says when it has), each query runs in
 * a transaction that the database itself holds to reading, and the database ends each query after its time.
 */
import { SQL } from 'bun'
import { ConnectionLost, SqlFailed, postgresLimits, postgresReader, type SqlConnection } from '@nexgile/agent-ontology/from-sql'
import { postgresRows } from '@nexgile/agent-ontology/checks'
import { alphabetOf, ENCODING_OF_POSTGRES } from '@nexgile/agent-ontology/questions'
import { isConnectionError, sqlState } from '@nexgile/db/src/errors.ts'
import type { OpenDatabaseOptions, OpenedDatabase } from './open.ts'

const TIMEOUT_MS = 10_000

export function openPostgres(options: OpenDatabaseOptions): OpenedDatabase {
  const timeout = Math.max(1, Math.floor(options.timeoutMs ?? TIMEOUT_MS))
  // Without names for its queries, so that nothing of them stays in the database and a pool in front of it does not mind
  const sql = new SQL(options.url, { max: options.connections ?? 2, connectionTimeout: 10, idleTimeout: 30, prepare: false })
  // asked once, and again where nobody gave an answer
  let inAlphabet: ReturnType<typeof alphabetOf> | undefined
  const connection: SqlConnection = {
    async query(text, values) {
      try {
        return await sql.begin('isolation level repeatable read read only', async (tx) => {
          await tx.unsafe(postgresLimits(timeout))
          // `unsafe` without values sends the text in a way that allows several commands, and a `commit` in it would end the reading
          if (values.length === 0) return [...((await tx(asTemplate(text))) as Record<string, unknown>[])]
          if (inAlphabet === undefined) inAlphabet = alphabetOf(((await tx.unsafe(ENCODING_OF_POSTGRES)) as Array<{ encoding: string }>)[0]?.encoding)
          const written = inAlphabet?.(text, values)
          return [...((await tx.unsafe(written?.text ?? text, [...(written?.values ?? values)])) as Record<string, unknown>[])]
        })
      } catch (error) {
        throw failure(error)
      }
    },
  }
  return { reader: postgresReader(connection, options.name), rows: postgresRows(connection), connection, close: () => sql.close({ timeout: 1 }) }
}

/** One command and no more: the texts come from the reader, and PostgreSQL refuses a second command in a template. */
const asTemplate = (text: string): TemplateStringsArray => Object.defineProperty([text], 'raw', { value: [text] }) as unknown as TemplateStringsArray

function failure(error: unknown): unknown {
  const code = sqlState(error)
  // 57P01 to 57P03: the server is stopping. 08...: the connection broke. 53300: no room for one more
  if (isConnectionError(error) || (code !== undefined && /^(?:57P0[1-5]|08\w{3}|53300)$/.test(code))) return new ConnectionLost('The database does not answer any more.', { cause: error })
  if (code === undefined) return error
  return new SqlFailed(code, error instanceof Error ? error.message : 'The database refused a query.')
}
