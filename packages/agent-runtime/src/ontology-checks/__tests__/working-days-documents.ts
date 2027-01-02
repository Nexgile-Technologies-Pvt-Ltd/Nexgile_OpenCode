/** Working days between two days, in documents of a real MongoDB (#2215): the questions of `working-days-tests.ts` have the same answers. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { TableDescription } from '@nexgile/agent-ontology/from-sql'
import { writePipeline } from '@nexgile/agent-ontology/questions'
import { type CheckedQuestion, everyTableOf } from '@nexgile/agent-spec/asked'
import type { Document, MongoClient } from 'mongodb'
import { pipelineFrom } from '../../connectors/sql/documents/ask.ts'
import { AS_KEPT, docFrom } from '../../connectors/sql/documents/bson.ts'
import { cellOf } from '../../connectors/sql/documents/value.ts'
import { askableIn, checked, EACH_DAY_QUESTIONS, nearly, ROWS, WORKING_DAY_QUESTIONS } from './working-days-tests.ts'

export function workingDaysDocuments(start: () => Promise<{ client: MongoClient; stop: () => Promise<void> }>): void {
  describe('working days, in documents', () => {
    let running: Awaited<ReturnType<typeof start>>
    beforeAll(async () => {
      running = await start()
      for (const [name, rows] of Object.entries(ROWS)) {
        const collection = running.client.db('asked').collection<Document>(`worked_${name}`)
        await collection.drop().catch(() => false)
        // a document without a day has no field for it, or nothing in it
        await collection.insertMany(rows.map((row, at) => Object.fromEntries(Object.entries(row).flatMap(([field, value]): Array<[string, unknown]> =>
          value === null ? (at % 2 === 0 ? [[field, null]] : []) : [[field, field.endsWith('_on') ? new Date(`${value}T00:00:00Z`) : field.endsWith('_at') ? new Date(`${String(value).replace(' ', 'T')}Z`) : value]]))))
      }
    }, 120_000)
    afterAll(() => running?.stop())

    const right = async (questions: typeof WORKING_DAY_QUESTIONS, zone: string): Promise<void> => {
      for (const [map, query, wanted] of questions) {
        const askable = askableIn(map, (table) => `worked_${table}`, (field) => field)
        const question: CheckedQuestion = checked(query, askable)
        const own = (id: string) => askable.tables.find((one) => one.id === id)!
        const table = (id: string): TableDescription => ({ schema: 'asked', name: own(id).place, kind: 'table', columns: Object.keys(own(id).fields).map((name) => ({ name, kind: 'text', type: 'string', nullable: true })), primaryKey: ['_id'], uniqueKeys: [], foreignKeys: [], rows: { count: ROWS.ship_order.length, isExact: true }, indexes: [['_id'], ['no']] }) as unknown as TableDescription
        const { stages, names, read, nothing } = writePipeline(question, new Map(everyTableOf(question).map(({ as, id }) => [as, { alias: as, fields: own(id).fields, table: table(id), clocks: { from: 'UTC', to: zone }, seen: null }])), { today: '2027-01-02', person: { id: 'p', email: 'p@acme.test' } })
        const lines = await running.client.db('asked').collection<Document>(own(question.tables[0]!.id).place).aggregate(pipelineFrom(stages), { ...AS_KEPT, collation: { locale: 'simple' }, maxTimeMS: 20_000 }).toArray()
        const none = lines.length === 0 ? nothing() : null
        const rows = none ? [none] : lines.map((line) => { const cells = docFrom(line); return read(names.map((name) => cellOf(cells.get(name)).text)) }).filter((line) => line !== null)
        expect([map, query, nearly(rows as unknown[][])]).toEqual([map, query, nearly(wanted())])
      }
    }
    test('each question counts them as somebody does who goes through the calendar', () => right(WORKING_DAY_QUESTIONS, 'UTC'), 120_000)
    test('each day of forty years, and the first second and the last one of each by the clock of the company', () => right(EACH_DAY_QUESTIONS, 'Europe/Berlin'), 120_000)
  })
}
