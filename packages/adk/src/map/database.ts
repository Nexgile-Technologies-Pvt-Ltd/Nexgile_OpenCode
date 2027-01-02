/** Opens a database for the drafts, in Node.js. It is only read: how, says docs/agents/business-map.md. */
import type { Connection } from 'tedious'
import {
  ConnectionLost, postgresLimits, postgresReader, SqlFailed, sqlServerAddress, sqlServerBatch, sqlServerFailure, sqlServerReader,
  type DatabaseReader, type SqlConnection,
} from '@nexgile/agent-ontology/from-sql'
import { postgresRows, sqlServerRows, type RowQuestions } from '@nexgile/agent-ontology/checks'
import { alphabetOf, ENCODING_OF_POSTGRES } from '@nexgile/agent-ontology/questions'
import { whyNoAnswer } from '../why-no-answer.ts'
import { openMysql } from './mysql.ts'
import { openOracle } from './oracle.ts'

export interface OpenedDatabase {
  reader: DatabaseReader
  /** For the checks of the map. */
  rows: RowQuestions
  close(): Promise<void>
}

const TIMEOUT_MS = 10_000
/** The database of a customer has other work to do. */
const AT_ONCE = 2

/** Null when the address is of no database that can be read. `name` is what the drafts call it: the address is a secret. */
export async function openDatabase(url: string, name: string): Promise<OpenedDatabase | null> {
  const { protocol } = new URL(url)
  if (protocol === 'postgres:' || protocol === 'postgresql:') return openPostgres(url, name)
  if (protocol === 'sqlserver:' || protocol === 'mssql:') return openSqlServer(url, name)
  if (protocol === 'mysql:' || protocol === 'mariadb:') return openMysql(url, name, protocol === 'mysql:' ? 'mysql' : 'mariadb', TIMEOUT_MS)
  if (protocol === 'oracle:') return openOracle(url, name, TIMEOUT_MS)
  return null
}

/** The driver takes `require` as `verify-full`, and prints a warning about that at every start. */
export function withPlainMode(url: string): string {
  const address = new URL(url)
  if (!address.searchParams.has('uselibpqcompat') && ['prefer', 'require', 'verify-ca'].includes(address.searchParams.get('sslmode') ?? '')) address.searchParams.set('sslmode', 'verify-full')
  return address.href
}

async function openPostgres(url: string, name: string): Promise<OpenedDatabase> {
  const { Pool } = await import('pg')
  const pool = new Pool({ connectionString: withPlainMode(url), max: AT_ONCE, connectionTimeoutMillis: 10_000, application_name: 'nexgile-agents' })
  // without these, a connection that breaks would end the program: the first while nobody uses it, the second in the middle of a query,
  // which then fails anyway
  pool.on('error', () => {})
  pool.on('connect', (client) => client.on('error', () => {}))
  // asked once, and again where nobody gave an answer
  let inAlphabet: ReturnType<typeof alphabetOf> | undefined
  const connection: SqlConnection = {
    async query(text, values) {
      const client = await pool.connect().catch((err: unknown) => Promise.reject(postgresFailure(err)))
      let broken = false
      try {
        await client.query('begin transaction isolation level repeatable read read only')
        await client.query(postgresLimits(TIMEOUT_MS))
        if (values.length > 0 && inAlphabet === undefined) inAlphabet = alphabetOf((await client.query<{ encoding: string }>(ENCODING_OF_POSTGRES)).rows[0]?.encoding)
        const written = values.length > 0 ? inAlphabet?.(text, values) : undefined
        // `extended`: one command and no more. In the simple form, a `commit` in the text would end the reading
        const { rows } = await client.query<Record<string, unknown>>({ text: written?.text ?? text, values: written?.values ?? [...values], queryMode: 'extended' } as { text: string; values: unknown[] })
        await client.query('commit')
        return rows as Record<string, unknown>[]
      } catch (err) {
        await client.query('rollback').catch(() => (broken = true))
        throw postgresFailure(err)
      } finally {
        client.release(broken)
      }
    },
  }
  return { reader: postgresReader(connection, name), rows: postgresRows(connection), close: () => pool.end() }
}

/** A code of PostgreSQL. EPIPE and its like are of the system. */
const FIVE = /^(?!E[A-Z]{4}$)[0-9A-Z]{5}$/
function postgresFailure(err: unknown): unknown {
  const { code, message } = err as { code?: string; message?: string }
  // 57P01 to 57P05: the server is stopping. 08...: the connection broke. 53300: no room for one more
  if (code !== undefined && FIVE.test(code) && !/^(?:57P0[1-5]|08\w{3}|53300)$/.test(code)) return new SqlFailed(code, message ?? 'The database refused a query.')
  return new ConnectionLost(`Cannot reach the database: ${code !== undefined && FIVE.test(code) ? message : whyNoAnswer(code ?? '')} (${code ?? 'no code'}).`, { cause: err })
}

function openSqlServer(url: string, name: string): OpenedDatabase {
  const { server, userName, password, ...options } = sqlServerAddress(url)
  let open: Connection | null = null
  const connect = async (): Promise<Connection> => {
    const { Connection: Made } = await import('tedious')
    return new Promise((resolve, reject) => {
      const connection = new Made({
        server,
        authentication: { type: 'default', options: { userName, password } },
        options: { ...options, requestTimeout: TIMEOUT_MS, connectTimeout: TIMEOUT_MS, readOnlyIntent: true, appName: 'nexgile-agents', rowCollectionOnRequestCompletion: true, useColumnNames: true },
      })
      const gone = () => {
        if (open === connection) open = null
      }
      connection.on('error', gone)
      connection.on('end', gone)
      connection.connect((err) => {
        if (!err) return resolve((open = connection))
        connection.close()
        const failure = sqlServerFailure(err)
        // one try for each address of the name: the driver puts their errors into a list
        const cause = (err.cause ?? err) as { code?: string; errors?: Array<{ code?: string }> }
        const code = cause.code ?? cause.errors?.[0]?.code ?? 'no code'
        reject(failure instanceof ConnectionLost ? new ConnectionLost(`Cannot reach the database: ${whyNoAnswer(code)} (${code}).`, { cause: err }) : failure)
      })
    })
  }
  const run = async (text: string, values: readonly (string | number)[]): Promise<Record<string, unknown>[]> => {
    const connection = open ?? (await connect())
    const { Request, TYPES } = await import('tedious')
    return new Promise((resolve, reject) => {
      const request = new Request(sqlServerBatch(text), (err: Error | null | undefined, _count?: number, rows?: Array<Record<string, { value: unknown }>>) => {
        if (err) reject(sqlServerFailure(err, true))
        else resolve((rows ?? []).map((row) => Object.fromEntries(Object.entries(row).map(([column, cell]) => [column, cell.value]))))
      })
      values.forEach((value, index) => request.addParameter(`p${index + 1}`, typeof value === 'number' ? TYPES.BigInt : TYPES.NVarChar, value))
      connection.execSql(request)
    })
  }
  // one connection does one thing at a time
  let last: Promise<unknown> = Promise.resolve()
  const connection: SqlConnection = {
    query(text, values) {
      const next = last.then(() => run(text, values), () => run(text, values))
      last = next
      return next
    },
  }
  return { reader: sqlServerReader(connection, name), rows: sqlServerRows(connection), close: async () => open?.close() }
}
