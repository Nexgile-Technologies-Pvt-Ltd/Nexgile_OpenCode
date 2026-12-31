import type { WayStep } from '@nexgile/agent-ontology/questions'

/** What was sent to the database for a question, for the record. */
export interface AskedDatabase {
  /** `postgresql`, `snowflake`, … */
  system: string
  /** The query that ran, as the program wrote it. A sign such as `$1`, or `:1` for documents, stands in the place of each value. */
  sql: string
  values: string[]
  /** So much it may read for one question, by its own word before it runs. Null: this database does not say it, and the time alone is the limit. */
  mostBytes: number | null
  /** For a database of documents: the steps of the query in one short line, and what each of them did, for a page that says it in words. */
  brief?: string
  way?: WayStep[]
}
