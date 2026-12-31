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

/** A field by the id of its business object and its own name. */
type FieldOfMap = [table: string, field: string]
/** `text`: the place of the text among the values of the question. A number and a day stand here as they are. */
interface WayValue {
  text?: number
  value?: string
}
/** What a question to documents did, step by step, by the names of the map. `agent-ontology` makes it, where each of these is described. */
export type WayStep =
  | { is: 'rows' | 'beside' | 'perhaps_beside'; table: string }
  | ({ is: 'only'; field: FieldOfMap; how: 'is' | 'is_not' | 'less' | 'at_most' | 'more' | 'at_least' | 'holds' | 'begins' | 'missing' | 'there' | 'yes' | 'no' } & WayValue)
  | { is: 'one_of'; field: FieldOfMap; values: WayValue[] }
  | { is: 'times'; field: FieldOfMap; spans: Array<[from: string, to: string]> }
  | { is: 'conditions'; count: number }
  | { is: 'lines'; by: Array<{ field: FieldOfMap; part?: string } | { is: 'choice' | 'number' }> }
  | { is: 'order'; column: number; isDescending: boolean }
  | { is: 'first'; count: number }
