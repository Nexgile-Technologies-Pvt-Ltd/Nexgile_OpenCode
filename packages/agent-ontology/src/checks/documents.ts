/** Asks MongoDB and DynamoDB about their documents for the checks. It is always a part of them, because neither goes through all documents of a table for a question. */
import type { SqlConnection, SqlFailed } from '../from-sql/connection.ts'
import type { TableDescription } from '../from-sql/describe.ts'
import { askingDocuments, DOCUMENTS_SEEN, documentsWhyOf, isThere } from '../from-sql/documents.ts'
import { VALUES } from '../from-sql/limits.ts'
import type { Values } from './past.ts'
import { questionsAbout } from './records.ts'
import { answered, EXAMPLES, type NoAnswer, type OnlyWhen, type RowQuestions } from './rows.ts'

export function documentRows(connection: SqlConnection, whyOf: (error: SqlFailed) => NoAnswer | null = documentsWhyOf): RowQuestions {
  const ask = askingDocuments(connection)
  const documentsOf = async ({ schema, name }: TableDescription, columns: readonly string[], when?: OnlyWhen): Promise<{ records: Values[]; all: boolean }> => {
    const names = [...new Set([...columns, ...(when ? [when.column] : [])])]
    const { rows, all } = await ask('/rows', { table: { schema, name }, columns: names, rows: DOCUMENTS_SEEN })
    const records = rows.map((row): Values => Object.fromEntries(names.map((column, at) => [column, row[at] ?? null])))
    return { records: when ? records.filter((record) => record[when.column] === when.equals) : records, all }
  }

  return {
    fill: (question) => answered(async () => {
      const { records, all } = await documentsOf(question.table, [...question.columns, ...question.times])
      const answer = await questionsAbout(records, [records]).fill(question)
      if (!answer.ok) throw new Error('These documents are here.')
      return { ...answer.value, all }
    }, whyOf),
    twice: (question) => answered(async () => {
      const { records, all } = await documentsOf(question.table, [...question.columns, ...question.show], question.when)
      const answer = await questionsAbout(records, [records]).twice(question)
      if (!answer.ok) throw new Error('These documents are here.')
      return { ...answer.value, all }
    }, whyOf),
    partners: ({ from, to, when, show }) => answered(async () => {
      const { records, all } = await documentsOf(from.table, [...from.columns, ...show], when)
      const textAt = (record: Values, column: string): string | null => record[column] as string | null
      const keyOf = (record: Values): string => JSON.stringify(from.columns.map((column) => textAt(record, column)))
      const filled = records.filter((record) => from.columns.every((column) => isThere(textAt(record, column))))
      const keys = [...new Set(filled.map(keyOf))].slice(0, VALUES)
      const { counts } = keys.length === 0 ? { counts: [] } : await ask('/found', { table: { schema: to.table.schema, name: to.table.name }, columns: to.columns, keys: keys.map((key) => JSON.parse(key) as string[]) })
      const partners = new Map(keys.map((key, at) => [key, counts[at] ?? 0]))
      const looked = filled.filter((record) => partners.has(keyOf(record)))
      const of = (is: (count: number) => boolean) => looked.filter((record) => is(partners.get(keyOf(record))!))
      const examples = (some: Values[]) => some.slice(0, EXAMPLES).map((record) => show.map((column) => textAt(record, column)))
      const [without, withSeveral] = [of((count) => count === 0), of((count) => count > 1)]
      return { rows: looked.length, all: all && looked.length === filled.length, found: looked.length - without.length, several: withSeveral.length, without: examples(without), withSeveral: examples(withSeveral) }
    }, whyOf),
    // it counts every document, so the database does it and nobody reads them here
    number: async ({ pipeline }) => {
      const { value, ...question } = pipeline()
      const answer = await answered(() => ask('/number', question), (error) => (error.code === 'too_expensive' || error.code === 'too_much' ? 'too_much' : whyOf(error)))
      if (!answer.ok) return answer
      return answer.value === null ? { ok: false, why: 'failed' } : answer.value.isCut ? { ok: false, why: 'too_much' } : { ok: true, value: value(answer.value.rows) }
    },
  }
}
