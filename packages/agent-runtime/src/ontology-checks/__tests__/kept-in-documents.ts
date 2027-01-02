/** Numbers that the documents of a real MongoDB do not hold in full (#2215): the same questions as in `kept-in-tests.ts`, beside the amounts themselves. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { TableDescription } from '@nexgile/agent-ontology/from-sql'
import { writePipeline } from '@nexgile/agent-ontology/questions'
import { askableOf, checkQuestion } from '@nexgile/agent-spec/asked'
import { Decimal128, Double, Int32, Long, type Document, type MongoClient } from 'mongodb'
import { pipelineFrom } from '../../connectors/sql/documents/ask.ts'
import { AS_KEPT, docFrom } from '../../connectors/sql/documents/bson.ts'
import { cellOf } from '../../connectors/sql/documents/value.ts'
import { AMOUNT_QUESTIONS, AMOUNTS, COIN_QUESTIONS, movedBy, PLACES } from './kept-in-tests.ts'

const [TODAY, KEPT] = ['2027-01-01', 'kept_amounts']
/** A number of each sort, and a text: every document writes its cents in a way of its own. */
const WAYS = [(digits: string) => new Int32(Number(digits)), (digits: string) => new Double(Number(digits)), (digits: string) => Long.fromString(digits), (digits: string) => Decimal128.fromString(digits), (digits: string) => digits]

export function keptInDocuments(start: () => Promise<{ client: MongoClient; stop: () => Promise<void> }>): void {
  const amount = (more: object = {}) => ({ type: 'string', format: 'decimal', nullable: true, agents_may: ['show', 'group', 'add_up'], ...more })
  const fields = {
    row_no: { type: 'integer', agents_may: ['show', 'group', 'join'] }, currency: { type: 'string', agents_may: ['show', 'group'] }, bound: amount(), real: amount(), paid: amount({ column: 'real', currency_field: 'currency' }),
    cents: amount({ kept_in: 'hundredths' }), thousands: amount({ kept_in: 'thousands' }), coins: amount({ column: 'paid.coins', kept_in: 'minor_units', currency_field: 'currency' }),
  }
  const objects = { kept: { title: 'Kept', table: KEPT, key: ['row_no'], fields, questions: { connection: 'c', time_zone: 'UTC', rows: [{ who: 'all', all: true }] } } }
  const askable = askableOf({ objects, links: {}, numbers: {}, examples: {} } as never, ['kept'], () => true)

  describe('numbers that are not kept in full, in documents', () => {
    let running: Awaited<ReturnType<typeof start>>
    const collection = () => running.client.db('asked').collection<Document>(KEPT)
    beforeAll(async () => {
      running = await start()
      await collection().drop().catch(() => false)
      await collection().insertMany(AMOUNTS.map(([of, currency], at) => ({
        row_no: at, currency, bound: Decimal128.fromString('99.99'), ...(of === null ? { real: null, cents: null } : { real: Decimal128.fromString(of), cents: WAYS[at % WAYS.length]!(movedBy(of, 2)), thousands: Decimal128.fromString(movedBy(of, -3)), paid: { coins: Long.fromString(movedBy(of, PLACES[currency]!)) } }),
      })))
      await collection().createIndex({ cents: 1 })
    }, 120_000)
    afterAll(() => running?.stop())

    const ask = async (question: string): Promise<(string | null)[][]> => {
      const found = checkQuestion(question, askable, { today: TODAY, limit: 1000 })
      if (!found.ok) throw new Error(`${question}: ${found.problems[0]!.message}`)
      const table: TableDescription = { schema: 'asked', name: KEPT, kind: 'table', columns: Object.keys(fields).map((name) => ({ name, kind: 'text', type: 'string', nullable: true })), primaryKey: ['_id'], uniqueKeys: [], foreignKeys: [], rows: { count: AMOUNTS.length, how: 'statistics' }, readable: true, indexes: [['_id']] }
      const { stages, names, read, nothing } = writePipeline(found.question, new Map(found.question.tables.map(({ as }) => [as, { alias: as, fields: askable.tables[0]!.fields, table, clocks: { from: 'UTC', to: 'UTC' }, seen: null }])), { today: TODAY, person: { id: 'p', email: 'p@example.test', name: 'P', roles: [] } as never })
      const lines = await collection().aggregate(pipelineFrom(stages), { ...AS_KEPT, collation: { locale: 'simple' }, maxTimeMS: 20_000 }).toArray()
      const none = lines.length === 0 ? nothing() : null
      return none ? [none] : lines.map((line) => { const cells = docFrom(line); return read(names.map((name) => cellOf(cells.get(name)).text)) }).filter((line) => line !== null)
    }

    /** How often a number of 128 bits is written down differs, and the amount is the same. */
    const plain = (rows: (string | null)[][]): (string | null)[][] => rows.map((row) => row.map((cell) => (cell !== null && /^-?\d+\.\d+$/.test(cell) ? String(Number(Number(cell).toFixed(8))) : cell)))

    test('each answer is the one of the amounts themselves', async () => {
      for (const question of AMOUNT_QUESTIONS) {
        for (const way of ['cents', 'thousands']) expect([question, way, plain(await ask(question.replaceAll('§', way)))]).toEqual([question, way, plain(await ask(question.replaceAll('§', 'real')))])
      }
      for (const question of COIN_QUESTIONS.flatMap((one) => (one.includes('¤') ? ['EUR', 'JPY', 'KWD'].map((currency) => one.replaceAll('¤', currency)) : [one]))) {
        expect([question, plain(await ask(question.replaceAll('§', 'coins')))]).toEqual([question, plain(await ask(question.replaceAll('§', 'paid')))])
      }
    }, 120_000)
  })
}
