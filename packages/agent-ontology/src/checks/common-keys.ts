/** What is asked about the keys of a part of a thing (CMP-2, #2434). The same for each database that is asked in SQL. */
import type { SqlConnection } from '../from-sql/connection.ts'
import { type AskedEngine, columnOf, type TableDescription } from '../from-sql/describe.ts'
import { UNKNOWN_SORT } from '../from-sql/plain.ts'
import { keyQuestions, whyOfEngine, type KeyQuestions } from '../across/keys.ts'
import { commonKeySql, keyIsOneOf } from '../questions/key-sql.ts'
import { QUESTION_SQL } from '../questions/sql.ts'
import type { KeyReading } from '@nexgile/agent-spec/key-rules'
import { answered, type Answer } from './rows.ts'

export interface CommonKeyPlace {
  table: TableDescription
  /** The fields of the key in their order, with the columns in which they lie. */
  fields: readonly { field: string; column: string }[]
  reading: KeyReading
}
export interface CommonKeyQuestions extends KeyQuestions {
  /** Those of these common keys that a row of the table has, at most `ASKED_AT_ONCE` of them. The database makes the key of each row. */
  have(place: CommonKeyPlace, keys: readonly string[]): Promise<Answer<Set<string>>>
}
/** Each one is a place beside the query, and SQL Server takes 2,100 of them. */
export const ASKED_AT_ONCE = 500

export function commonKeyQuestions(connection: SqlConnection, engine: AskedEngine, options: Parameters<typeof keyQuestions>[2] = {}): CommonKeyQuestions {
  const sql = QUESTION_SQL[engine]
  return {
    ...keyQuestions(connection, engine, options),
    have: ({ table, fields, reading }, wanted) => answered(async () => {
      if (wanted.length === 0) return new Set()
      const values: string[] = []
      const put = (value: string) => { values.push(value); return sql.place(values.length) }
      const key = commonKeySql(engine, fields.map(({ field, column }) => ({ field, name: `f.${sql.quoted(column)}`, sort: columnOf(table, column) ?? UNKNOWN_SORT })), reading, put)
      const rows = await connection.query(`select distinct k as ${sql.quoted('k')} from (select ${key} as k from ${sql.quoted(table.schema)}.${sql.quoted(table.name)} f) each_key where ${keyIsOneOf(engine, 'k', wanted.slice(0, ASKED_AT_ONCE), put)}`, values)
      return new Set(rows.map(({ k }) => String(k)))
    }, options.whyOf ?? whyOfEngine(engine)),
  }
}
