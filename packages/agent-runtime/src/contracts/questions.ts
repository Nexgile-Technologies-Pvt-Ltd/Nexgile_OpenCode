/** What was sent to the database for a question, for the record. */
export interface AskedDatabase {
  /** `postgresql`, `snowflake`, … */
  system: string
  /** The query that ran, as the program wrote it. A sign such as `$1` stands in the place of each value. */
  sql: string
  values: string[]
  /** So much it may read for one question, by its own word before it runs. Null: this database does not say it, and the time alone is the limit. */
  mostBytes: number | null
}
