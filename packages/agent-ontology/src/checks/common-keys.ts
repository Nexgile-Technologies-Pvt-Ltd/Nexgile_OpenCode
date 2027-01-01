/** What is asked about the keys of a part of a thing (CMP-2, #2434). The same for each database that is asked in SQL. */
import type { SqlConnection } from '../from-sql/connection.ts'
import { type AskedEngine, columnOf, type TableDescription } from '../from-sql/describe.ts'
import { UNKNOWN_SORT } from '../from-sql/plain.ts'
import { heard, type NotHeard } from '../across/heard.ts'
import { keyQuestions, whyOfEngine, type KeyQuestions } from '../across/keys.ts'
import { commonKeySql, keyIsOneOf } from '../questions/key-sql.ts'
import { QUESTION_SQL } from '../questions/sql.ts'
import { commonKeyMaker, type KeyReading } from '@nexgile/agent-spec/key-rules'
import { answered, type Answer } from './rows.ts'

export interface CommonKeyPlace {
  table: TableDescription
  /** The fields of the key in their order, with the columns in which they lie. */
  fields: readonly { field: string; column: string }[]
  reading: KeyReading
  /** The field with the new number of a row that got one. Where a key stands in it, it is the key of the row. */
  moved?: { field: string; column: string }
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
    have: ({ table, fields, reading, moved }, wanted) => answered(async () => {
      if (wanted.length === 0) return new Set()
      const values: string[] = []
      const put = (value: string) => { values.push(value); return sql.place(values.length) }
      const at = ({ field, column }: { field: string; column: string }) => ({ field, name: `f.${sql.quoted(column)}`, sort: columnOf(table, column) ?? UNKNOWN_SORT })
      const key = commonKeySql(engine, fields.map(at), reading, put, moved && at(moved))
      const rows = await connection.query(`select distinct k as ${sql.quoted('k')} from (select ${key} as k from ${sql.quoted(table.schema)}.${sql.quoted(table.name)} f) each_key where ${keyIsOneOf(engine, 'k', wanted.slice(0, ASKED_AT_ONCE), put)}`, values)
      return new Set(rows.map(({ k }) => String(k)))
    }, options.whyOf ?? whyOfEngine(engine)),
  }
}

const isNumber = (table: TableDescription, column: string): boolean => ['integer', 'decimal'].includes(columnOf(table, column)?.kind ?? '')
/** Makes the common key of what stands in these fields of a table. */
export const makerAt = ({ table, fields, reading }: CommonKeyPlace) =>
  commonKeyMaker(fields.map(({ field }) => field), reading, new Set(fields.flatMap(({ field, column }) => (isNumber(table, column) ? [field] : []))))

/** A row that got a new number: the common key of the old one, or null when the rule leaves nothing of it, and of the new one. */
export interface Move { from: string | null; to: string }
/** The rows that got a new number, at most so many. One that names itself has not moved. */
export async function movesAt(ask: KeyQuestions, place: CommonKeyPlace & { moved: { field: string; column: string } }, most: number): Promise<{ ok: true; moves: Move[]; all: boolean } | { ok: false; why: NotHeard }> {
  const { table, fields, moved } = place
  const pairs = await heard(ask.keys({ table, columns: [...fields, moved].map(({ column }) => column) }, most))
  if (!pairs.ok) return pairs
  const [before, after] = [makerAt(place), makerAt({ ...place, fields: [moved] })]
  const moves = pairs.value.keys.flatMap(({ key }): Move[] => {
    const [from, to] = [before(key.slice(0, -1)), after(key.slice(-1))]
    return to === null || to === from ? [] : [{ from, to }]
  })
  return { ok: true, moves, all: pairs.value.all }
}
