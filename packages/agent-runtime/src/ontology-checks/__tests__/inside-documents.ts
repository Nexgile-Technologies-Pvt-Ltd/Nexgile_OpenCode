/** Groups that lie in groups, in documents of a real MongoDB (#2215): the questions of `inside-tests.ts` have the same answers. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { TableDescription } from '@nexgile/agent-ontology/from-sql'
import { writePipeline } from '@nexgile/agent-ontology/questions'
import { type Askable, askableOf, type CheckedQuestion, checkQuestion, everyTableOf } from '@nexgile/agent-spec/asked'
import { Decimal128, type Document, type MongoClient } from 'mongodb'
import { pipelineFrom } from '../../connectors/sql/documents/ask.ts'
import { AS_KEPT, docFrom } from '../../connectors/sql/documents/bson.ts'
import { cellOf } from '../../connectors/sql/documents/value.ts'
import { expectNotes, GROUPS, INSIDE_LINKS, INSIDE_QUESTIONS, insideObjects, plainly, SALES } from './inside-tests.ts'

export function insideDocuments(start: () => Promise<{ client: MongoClient; stop: () => Promise<void> }>): void {
  const objects = insideObjects((table) => `inside_${table}`, (field) => field)
  const askable: Askable = { ...askableOf({ objects, links: INSIDE_LINKS, numbers: {}, examples: {} } as never, Object.keys(objects), () => true), isAcross: true }

  describe('groups that lie in groups, in documents', () => {
    let running: Awaited<ReturnType<typeof start>>
    beforeAll(async () => {
      running = await start()
      const make = async (name: string, all: Document[]): Promise<void> => { const collection = running.client.db('asked').collection<Document>(name); await collection.drop().catch(() => false); await collection.insertMany(all) }
      // what is nothing stands there as null in one document, and does not stand there in the next one
      await make('inside_product_group', GROUPS.map(([no, title, upper], at) => ({ no, title, ...(upper !== null || at % 2 === 0 ? { upper_no: upper } : {}) })))
      await make('inside_sale', SALES.map(([no, group, amount]) => ({ no, group_no: group, amount: Decimal128.fromString(String(amount)) })))
    }, 120_000)
    afterAll(() => running?.stop())

    const answerTo = async (question: CheckedQuestion): Promise<unknown[][]> => {
      const own = (id: string) => askable.tables.find((one) => one.id === id)!
      const table = (id: string): TableDescription => ({ schema: 'asked', name: own(id).place, kind: 'table', columns: Object.keys(own(id).fields).map((name) => ({ name, kind: 'text', type: 'string', nullable: true })), primaryKey: ['_id'], uniqueKeys: [], foreignKeys: [], rows: { count: 30, isExact: true }, indexes: [['_id'], ['no']] }) as unknown as TableDescription
      const { stages, names, read, nothing } = writePipeline(question, new Map(everyTableOf(question).map(({ as, id }) => [as, { alias: as, fields: own(id).fields, table: table(id), clocks: { from: 'UTC', to: 'UTC' }, seen: null }])), { today: '2027-01-01', person: { id: 'p', email: 'p@acme.test' } })
      const begun = question.tables[0]!
      const lines = await running.client.db('asked').collection<Document>(own(begun.id).place).aggregate(pipelineFrom(stages), { ...AS_KEPT, collation: { locale: 'simple' }, maxTimeMS: 20_000 }).toArray()
      const none = lines.length === 0 ? nothing() : null
      return none ? [none] : lines.map((line) => { const cells = docFrom(line); return read(names.map((name) => cellOf(cells.get(name)).text)) }).filter((line) => line !== null)
    }

    test('whoever asks for one group hears what lies below it', () => expectNotes(askable, answerTo), 60_000)
    test('a group with everything below it, and the main group of each row', async () => {
      for (const [question, wanted] of INSIDE_QUESTIONS) {
        const found = checkQuestion(question, askable, { today: '2027-01-01', limit: 1000 })
        if (!found.ok) throw new Error(`${question}: ${found.problems[0]!.message}`)
        // the plan asks a database of documents for the rows that choose in a question of their own
        if (found.question.chosen) { await expect(answerTo(found.question)).rejects.toThrow('cannot choose its rows by those of another collection'); continue }
        expect([question, plainly(await answerTo(found.question))]).toEqual([question, plainly(wanted())])
      }
    }, 120_000)
  })
}
