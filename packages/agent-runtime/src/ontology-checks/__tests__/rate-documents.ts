/** The exchange rate in each document of a real MongoDB (#2215): the same questions as in `rate-tests.ts`, beside the amounts in euros. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { TableDescription } from '@nexgile/agent-ontology/from-sql'
import { writePipeline } from '@nexgile/agent-ontology/questions'
import { askableOf, checkQuestion } from '@nexgile/agent-spec/asked'
import { Decimal128, Double, type Document, type MongoClient } from 'mongodb'
import { pipelineFrom } from '../../connectors/sql/documents/ask.ts'
import { AS_KEPT, docFrom } from '../../connectors/sql/documents/bson.ts'
import { cellOf } from '../../connectors/sql/documents/value.ts'
import { IN_EUROS, nearly, RATE_COLUMNS, RATE_QUESTIONS, RATED, rateFields } from './rate-tests.ts'

const PLACE = 'rated_amounts'
const TEXTS = new Set(['currency', 'home'])

export function rateDocuments(start: () => Promise<{ client: MongoClient; stop: () => Promise<void> }>): void {
  const objects = { rated: { title: 'Rated', table: PLACE, key: ['row_no'], fields: rateFields((field) => field), questions: { connection: 'c', time_zone: 'UTC', rows: [{ who: 'all', all: true }] } } }
  const askable = askableOf({ objects, links: {}, numbers: {}, examples: {} } as never, ['rated'], () => true)

  describe('an exchange rate in each row, in documents', () => {
    let running: Awaited<ReturnType<typeof start>>
    const collection = () => running.client.db('asked').collection<Document>(PLACE)
    beforeAll(async () => {
      running = await start()
      await collection().drop().catch(() => false)
      // what is nothing stands there as null in one document, and does not stand there in the next one
      await collection().insertMany(RATED.map((row, at) => Object.fromEntries([['row_no', at], ['bound', Decimal128.fromString('9.5')], ...row.flatMap((value, index): Array<[string, unknown]> => {
        const name = RATE_COLUMNS[index]!
        if (value === null) return at % 2 === 0 ? [[name, null]] : []
        return [[name, TEXTS.has(name) ? value : name === 'approx' ? new Double(Number(value)) : Decimal128.fromString(value)]]
      })])))
    }, 120_000)
    afterAll(() => running?.stop())

    const ask = async (question: string): Promise<(string | null)[][]> => {
      const found = checkQuestion(question, askable, { today: '2027-01-01', limit: 1000 })
      if (!found.ok) throw new Error(`${question}: ${found.problems[0]!.message}`)
      const table: TableDescription = { schema: 'asked', name: PLACE, kind: 'table', columns: Object.keys(objects.rated.fields).map((name) => ({ name, kind: 'text', type: 'string', nullable: true })), primaryKey: ['_id'], uniqueKeys: [], foreignKeys: [], rows: { count: null, how: 'unknown' }, readable: true }
      const { stages, names, read, nothing } = writePipeline(found.question, new Map(found.question.tables.map(({ as }) => [as, { alias: as, fields: askable.tables[0]!.fields, table, clocks: { from: 'UTC', to: 'UTC' }, seen: null }])), { today: '2027-01-01' })
      const lines = await collection().aggregate(pipelineFrom(stages), { ...AS_KEPT, collation: { locale: 'simple' }, maxTimeMS: 20_000 }).toArray()
      const none = lines.length === 0 ? nothing() : null
      return none ? [none] : lines.map((line) => { const cells = docFrom(line); return read(names.map((name) => cellOf(cells.get(name)).text)) }).filter((line) => line !== null)
    }

    test('each answer is the one of the amounts in euros', async () => {
      for (const question of RATE_QUESTIONS) {
        for (const way of ['kurs', 'turned', 'factor', 'approx', 'below'] as const) expect([question, way, nearly(await ask(question.replaceAll('§', IN_EUROS[way])))]).toEqual([question, way, nearly(await ask(question.replaceAll('§', 'euros')))])
      }
    }, 120_000)

    test('into the currency of each company code', async () => {
      for (const question of ['select home, sum(§) as total from rated group by home order by home', 'select row_no, § as amount from rated order by row_no']) {
        expect([question, nearly(await ask(question.replaceAll('§', 'net * to_home')))]).toEqual([question, nearly(await ask(question.replaceAll('§', 'in_home')))])
      }
    }, 60_000)
  })
}
