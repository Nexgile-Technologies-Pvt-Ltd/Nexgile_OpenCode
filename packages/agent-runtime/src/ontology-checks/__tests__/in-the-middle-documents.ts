/** The one in the middle and nine of ten of each group, in documents of a real MongoDB (#2215): the questions of `in-the-middle-tests.ts` have the same answers. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { TableDescription } from '@nexgile/agent-ontology/from-sql'
import { writePipeline } from '@nexgile/agent-ontology/questions'
import { everyTableOf, withEveryValue, workOnLines } from '@nexgile/agent-spec/asked'
import { Decimal128, type Document, type MongoClient } from 'mongodb'
import { pipelineFrom } from '../../connectors/sql/documents/ask.ts'
import { AS_KEPT, docFrom } from '../../connectors/sql/documents/bson.ts'
import { cellOf } from '../../connectors/sql/documents/value.ts'
import { MIDDLE_LINES, MIDDLE_QUESTIONS, MIDDLE_ROWS, middleAskable, middleAsked, middleSaid, mostLines } from './in-the-middle-tests.ts'

export function inTheMiddleDocuments(start: () => Promise<{ client: MongoClient; stop: () => Promise<void> }>): void {
  const ask = async (query: string, isEvery = false): Promise<{ rows: Array<Array<string | null>>; lines: number }> => {
    const { client } = running!
    const askable = middleAskable((table) => `middle_${table}`, (field) => field)
    const own = (id: string) => askable.tables.find((one) => one.id === id)!
    const table = (id: string): TableDescription => ({ schema: 'asked', name: own(id).place, kind: 'table', columns: Object.keys(own(id).fields).map((name) => ({ name, kind: 'text', type: 'string', nullable: true })), primaryKey: ['_id'], uniqueKeys: [], foreignKeys: [], rows: { count: 700, isExact: false }, comment: null }) as unknown as TableDescription
    const asks = middleAsked(query, askable)
    const question = isEvery ? withEveryValue(asks) : asks
    const { stages, names, read, nothing } = writePipeline(question, new Map(everyTableOf(question).map(({ as, id }) => [as, { alias: as, fields: own(id).fields, table: table(id), clocks: { from: 'UTC', to: 'UTC' }, seen: null }])), { today: '2027-01-02', person: { id: 'p', email: 'p@acme.test' } })
    const found = await client.db('asked').collection<Document>(own(question.tables[0]!.id).place).aggregate(pipelineFrom(stages), { ...AS_KEPT, collation: { locale: 'simple' }, maxTimeMS: 20_000 }).toArray()
    const lines = (found.length === 0 ? [nothing()] : found.map((line) => { const cells = docFrom(line); return read(names.map((name) => cellOf(cells.get(name)).text)) })).filter((line) => line !== null)
    return { rows: workOnLines(question, lines, false).rows, lines: lines.length }
  }
  test('the one in the middle and nine of ten of each group are those of whoever puts all rows in order, in documents', async () => {
    for (const [question, wanted, isInOrder] of MIDDLE_QUESTIONS) for (const isEvery of [false, true]) {
      expect([question, middleSaid((await ask(question, isEvery)).rows, isInOrder)]).toEqual([question, middleSaid(wanted(), isInOrder)])
    }
  }, 120_000)
  test('of each group a few lines come, however many different amounts it has, in documents', async () => {
    for (const [question, groups, places] of MIDDLE_LINES) {
      const [every, few] = [await ask(question, true), await ask(question)]
      expect([question, few.rows, few.lines <= mostLines(groups, places), every.lines > 1.5 * few.lines]).toEqual([question, every.rows, true, true])
    }
  }, 120_000)
  let running: Awaited<ReturnType<typeof start>> | undefined
  beforeAll(async () => {
    running = await start()
    for (const [name, rows] of Object.entries(MIDDLE_ROWS)) {
      const collection = running.client.db('asked').collection<Document>(`middle_${name}`)
      await collection.drop().catch(() => false)
      // an amount is a decimal number in some of them and any number in the others, and what is not there has no field, or nothing in it
      await collection.insertMany(rows.map((row, at) => Object.fromEntries(Object.entries(row).flatMap(([field, value]): Array<[string, unknown]> =>
        value === null ? (at % 2 === 0 ? [[field, null]] : []) : [[field, field.endsWith('_on') ? new Date(`${String(value)}T00:00:00Z`) : field === 'amount' ? (at % 3 === 0 ? Number(value) / 100 : Decimal128.fromString((Number(value) / 100).toFixed(2))) : value]]))))
    }
  }, 120_000)
  afterAll(() => running?.stop())
}
