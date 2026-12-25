/** Opens a customer's database by its address, whatever engine it is. */
import type { RowQuestions } from '@nexgile/agent-ontology/checks'
import type { DatabaseReader, SqlConnection } from '@nexgile/agent-ontology/from-sql'
import { openPostgres } from './postgres.ts'
import { openSqlServer } from './sqlserver.ts'

export interface OpenDatabaseOptions {
  /** The address, with the account. A secret: it stands in no message and in no draft. */
  url: string
  /** What the drafts call this database, such as the name of the connection. */
  name: string
  /** The longest time of one query, in the database itself. */
  timeoutMs?: number
  /** Connections side by side. The database of a customer has other work to do. */
  connections?: number
}

export interface OpenedDatabase {
  reader: DatabaseReader
  /** For the checks of the map. */
  rows: RowQuestions
  connection: SqlConnection
  close(): Promise<void>
}

const OPENERS: Record<string, (options: OpenDatabaseOptions) => OpenedDatabase> = { 'postgres:': openPostgres, 'postgresql:': openPostgres, 'sqlserver:': openSqlServer, 'mssql:': openSqlServer }

/** Null when the address is of no database that can be read. */
export function openDatabase(options: OpenDatabaseOptions): OpenedDatabase | null {
  return OPENERS[new URL(options.url).protocol]?.(options) ?? null
}
