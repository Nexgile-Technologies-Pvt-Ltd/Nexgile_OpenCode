/** Days in digits in the documents of a real MongoDB (#2513), where each document writes them in a way of its own: the same questions as in `written-days-tests.ts`, beside real days. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { TableDescription } from '@nexgile/agent-ontology/from-sql'
import { writePipeline } from '@nexgile/agent-ontology/questions'
import { askableOf, checkQuestion } from '@nexgile/agent-spec/asked'
import { Decimal128, Double, Int32, Long, type Document, type MongoClient } from 'mongodb'
import { pipelineFrom } from '../../connectors/sql/documents/ask.ts'
import { AS_KEPT, docFrom } from '../../connectors/sql/documents/bson.ts'
import { cellOf } from '../../connectors/sql/documents/value.ts'
import { DAY_QUESTIONS, DAYS, NO_DAY } from './written-days-tests.ts'

const [TODAY, KEPT] = ['2027-01-01', 'kept_days']
/** A number of each sort, and a text. */
const WAYS = [(digits: string) => new Int32(Number(digits)), (digits: string) => new Double(Number(digits)), (digits: string) => Long.fromString(digits), (digits: string) => Decimal128.fromString(digits), (digits: string) => digits]
// a text with its lines is a day in documents, whatever the map says
const NONE = [...[...NO_DAY.numbers, ...NO_DAY.amounts].map((text) => (text === null ? null : new Double(Number(text)))), ...[...NO_DAY.letters, ...NO_DAY.signs].filter((text) => text !== '2026-11-04'), true, new Double(NaN), new Double(Infinity), { day: 20261104 }]

export function writtenDaysOfDocuments(start: () => Promise<{ client: MongoClient; stop: () => Promise<void> }>): void {
  const day = (more: object = {}) => ({ type: 'string', format: 'date', nullable: true, agents_may: ['show', 'group'], ...more })
  const fields = { row_no: { type: 'integer', agents_may: ['show', 'group', 'join'] }, worth: { type: 'string', format: 'decimal', agents_may: ['show', 'add_up'] }, digits: day({ written: 'yyyymmdd' }), real: day() }
  const objects = { kept: { title: 'Kept', table: KEPT, key: ['row_no'], fields, questions: { connection: 'c', time_zone: 'UTC', rows: [{ who: 'all', all: true }] } } }
  const askable = askableOf({ objects, links: {}, numbers: {}, examples: {} } as never, ['kept'], () => true)

  describe('days in digits in documents', () => {
    let running: Awaited<ReturnType<typeof start>>
    const collection = () => running.client.db('asked').collection<Document>(KEPT)
    beforeAll(async () => {
      running = await start()
      await collection().drop().catch(() => false)
      await collection().insertMany([...DAYS.map((one, at) => ({ digits: WAYS[at % WAYS.length]!(one.replaceAll('-', '')), real: new Date(`${one}T00:00:00Z`) })), ...NONE.map((digits) => ({ digits, real: null }))].map((one, at) => ({ ...one, row_no: new Int32(at), worth: Decimal128.fromString(`${at}.25`) })))
    }, 120_000)
    afterAll(() => running?.stop())

    const ask = async (question: string): Promise<(string | null)[][]> => {
      const found = checkQuestion(question, askable, { today: TODAY, limit: 1000 })
      if (!found.ok) throw new Error(`${question}: ${found.problems[0]!.message}`)
      const table: TableDescription = { schema: 'asked', name: KEPT, kind: 'table', columns: Object.keys(fields).map((name) => ({ name, kind: 'text', type: 'string', nullable: true })), primaryKey: ['_id'], uniqueKeys: [], foreignKeys: [], rows: { count: DAYS.length, how: 'statistics' }, readable: true, indexes: [['_id']] }
      const { stages, names, read, nothing } = writePipeline(found.question, new Map(found.question.tables.map(({ as }) => [as, { alias: as, fields: askable.tables[0]!.fields, table, clocks: { from: 'UTC', to: 'UTC' }, seen: null }])), { today: TODAY, person: { id: 'p', email: 'p@example.test', name: 'P', roles: [] } as never })
      const lines = await collection().aggregate(pipelineFrom(stages), { ...AS_KEPT, collation: { locale: 'simple' }, maxTimeMS: 20_000 }).toArray()
      const none = lines.length === 0 ? nothing() : null
      return none ? [none] : lines.map((line) => { const cells = docFrom(line); return read(names.map((name) => cellOf(cells.get(name)).text)) }).filter((line) => line !== null)
    }

    test('each answer is the one of real days, and what is no day is nothing', async () => {
      for (const question of DAY_QUESTIONS) expect([question, await ask(question.replaceAll('§', 'digits'))]).toEqual([question, await ask(question.replaceAll('§', 'real'))])
      expect(await ask('select count(*) as n from kept where digits is not null')).toEqual([[String(DAYS.length)]])
    }, 60_000)
  })
}
