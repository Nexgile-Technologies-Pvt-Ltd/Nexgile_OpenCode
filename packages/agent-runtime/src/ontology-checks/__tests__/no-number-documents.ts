/** The questions of `no-number-tests.ts`, put to a real MongoDB, where a number has eight bytes in one document, is exact in the next, and somebody has written the third one as a text. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { ColumnDescription } from '@nexgile/agent-ontology/from-sql'
import { writePipeline } from '@nexgile/agent-ontology/questions'
import { Decimal128, type Document, Double, type MongoClient } from 'mongodb'
import { AS_KEPT, docFrom } from '../../connectors/sql/documents/bson.ts'
import { pipelineFrom } from '../../connectors/sql/documents/ask.ts'
import { cellOf } from '../../connectors/sql/documents/value.ts'
import { FIGURES_TODAY } from '../../testing/figures.ts'
import { wrongAmong } from './far-days-tests.ts'
import { askableNumbers, askedOfNumbers, NUMBERS, ROWS } from './no-number-tests.ts'

const KEPT = { rate: (value: string) => new Double(Number(value)), paid: (value: string) => Decimal128.fromString(value), half: (value: string) => value }

export function noNumbersOfDocumentsTests(server: string, start: () => Promise<{ client: MongoClient; stop: () => Promise<void> }>): void {
  const { askable, check } = askableNumbers('no_numbers', (field) => (field === 'row_no' ? '_id' : field))
  const columns = ['_id', 'team', ...NUMBERS].map((name): ColumnDescription => ({ name, kind: 'text', type: 'string', nullable: true }))
  const table = { schema: 'asked', name: 'no_numbers', kind: 'table' as const, columns, primaryKey: ['_id'], uniqueKeys: [], foreignKeys: [], rows: { count: ROWS.length, isExact: true }, indexes: [['_id'], ...NUMBERS.map((name) => [name])] }

  describe(`numbers that are none in documents of ${server}`, () => {
    let running: Awaited<ReturnType<typeof start>>
    const numbers = () => running.client.db('asked').collection<Document>('no_numbers')
    beforeAll(async () => {
      running = await start()
      await numbers().drop().catch(() => false)
      await numbers().insertMany(ROWS.map(({ value, team }, at) => ({ _id: at + 1, team, ...Object.fromEntries(NUMBERS.map((column) => [column, value === null ? null : KEPT[column](value)])) }) as unknown as Document))
      for (const column of NUMBERS) await numbers().createIndex({ [column]: 1 })
    }, 120_000)
    afterAll(() => running?.stop())

    for (const [column, how] of [['rate', 'eight bytes'], ['paid', 'exact'], ['half', 'a text']] as const) {
      test(`${how}: each question gives what somebody counts by hand`, async () => {
        const ask = async (query: string): Promise<string[]> => {
          const question = check(query)
          const written = writePipeline(question, new Map(question.tables.map(({ as }) => [as, { alias: as, fields: askable.tables[0]!.fields, table: table as never, clocks: { from: 'UTC', to: 'UTC' }, seen: null }])), { today: FIGURES_TODAY })
          const found = await numbers().aggregate(pipelineFrom(written.stages), { ...AS_KEPT, collation: { locale: 'simple' } }).toArray()
          const lines = found.flatMap((line) => { const cells = docFrom(line), read = written.read(written.names.map((name) => cellOf(cells.get(name)).text)); return read ? [read.map((value) => value ?? '').join('|')] : [] })
          return question.limit === 3 ? lines.slice(0, 3) : lines
        }
        expect(await wrongAmong(askedOfNumbers(column), ask)).toEqual([])
      }, 60_000)
    }
  })
}
