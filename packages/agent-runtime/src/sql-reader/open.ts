/** What every opened database of a customer has, whatever engine it is. `openDatabase` of the connector opens one by its address. */
import type { RowQuestions } from '@nexgile/agent-ontology/checks'
import type { DatabaseReader, SqlConnection } from '@nexgile/agent-ontology/from-sql'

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
