/** Conditions and formulas over the documents of a real MongoDB (KNW-6): the same rows as in `meanings-tests.ts`, once as a program should keep them and once with texts for numbers and times. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { checkMap, type DatabaseToCheck } from '@nexgile/agent-ontology/checks'
import type { EntryContent, MapEntry } from '@nexgile/agent-ontology/entry'
import type { TableDescription } from '@nexgile/agent-ontology/from-sql'
import { writeNumberPipeline, written, type AskedRows, type NumberRows } from '@nexgile/agent-ontology/questions'
import { checkNumber } from '@nexgile/agent-spec/meanings'
import { Decimal128, Double, Int32, type Document } from 'mongodb'
import { openMongoShop, type MongoShop } from '../../connectors/sql/__tests__/mongo-world.ts'
import { openDatabase } from '../../connectors/sql/index.ts'
import type { OpenedDatabase } from '../../sql-reader/index.ts'
import { startMongo, type TestMongo } from '../../testing/mongo.ts'
import { ASKING, CLOCKS, columnOf, CONDITIONS, FIELDS, FORMULAS, holds, madeUp, objectOf, parsed, ROWS, worksOut, type Row, type Value, type World } from './meanings-world.ts'

type Field = keyof typeof FIELDS
const OBJECT = objectOf('mongodb')
const typeOf = (name: string) => FIELDS[name as Field] as { type: string; format?: string }

function native(name: string, value: Value): unknown {
  const { type, format } = typeOf(name)
  if (value === null) return null
  if (type === 'integer') return new Int32(Number(value))
  if (format === 'decimal') return name === 'weight' ? new Double(Number(value)) : Decimal128.fromString(String(value))
  return format ? new Date(String(value)) : value
}
/** What programs write that know no types: texts, and nothing at all where nothing is. */
const asTexts = (_name: string, value: Value): unknown => (value === null ? undefined : typeof value === 'boolean' ? value : String(value))

export function meaningsOfDocuments(): void {
  for (const [shape, valueOf] of [['every value as its sort', native], ['numbers, days and times as texts', asTexts]] as const) {
    describe(`meanings over documents: ${shape}`, () => {
      const world: World = { ignoresCapitals: false, clocks: { from: 'UTC', to: CLOCKS.to } }
      let server: TestMongo
      let shop: MongoShop
      let opened: OpenedDatabase
      let table: TableDescription
      let asked: AskedRows

      beforeAll(async () => {
        server = await startMongo()
        shop = await openMongoShop(server)
        const documentOf = (row: Row): Document => Object.fromEntries(Object.entries(row).map(([name, value]) => [columnOf('mongodb', name), valueOf(name, value)]).filter(([, value]) => value !== undefined))
        await shop.db.collection('sales').insertMany(ROWS.map(documentOf))
        opened = openDatabase({ url: `mongodb://${shop.reader}:${encodeURIComponent(shop.secret)}@${server.host}:${server.port}/${shop.db.databaseName}?encrypt=false`, name: 'made-up' })!
        const { tables, notRead } = await opened.reader.describe([{ schema: shop.db.databaseName, name: 'sales' }])
        expect(notRead).toEqual([])
        table = tables[0]!
        asked = { alias: 'f', fields: OBJECT.fields, table, clocks: world.clocks }
      }, 200_000)
      afterAll(async () => { await opened?.close(); await shop?.close(); await server?.stop() }, 60_000)

      /** `where` with a person in it is for rights, which no number has, so it is put in here without the check of a number. */
      const comesTo = async (formula: string, where: string | undefined, more: NumberRows = {}): Promise<number | null> => {
        const checked = checkNumber({ formula }, OBJECT)
        expect([formula, checked.problems.filter(({ severity }) => severity === 'error')]).toEqual([formula, []])
        const number = { formula: checked.formula, where: where === undefined ? null : parsed(where), knownWhere: null }
        const answer = await opened.rows.number({ write: () => { throw new Error('This is no database for SQL.') }, pipeline: () => writeNumberPipeline(asked, number, ASKING, more) })
        if (!answer.ok) throw new Error(answer.why)
        return answer.value && Number(written(answer.value, 15))
      }
      const wrong = async (formula: string, where?: string) => {
        const here = worksOut(checkNumber({ formula }, OBJECT).formula!, where === undefined ? ROWS : ROWS.filter((row) => holds(parsed(where), row, world)), world)
        const there = await comesTo(formula, where).catch((error: Error) => error.message)
        const isSame = typeof there !== 'number' || here === null ? there === here : Math.abs(there - here) <= 1e-9 * Math.max(1, Math.abs(here))
        return isSame ? null : { formula, where, there, here }
      }

      test('each condition takes the rows that it says', async () => {
        // two sets of rows can hardly have the same sum of these
        const mistakes = await Promise.all([...CONDITIONS, ...madeUp(400)].map((where) => wrong('sum(id * id * id) + count()', where)))
        expect(mistakes.filter(Boolean).slice(0, 5)).toEqual([])
      }, 100_000)

      test('each formula comes to the same number', async () => {
        const mistakes = await Promise.all(FORMULAS.map(([formula, where]) => wrong(formula, where)))
        expect(mistakes.filter(Boolean)).toEqual([])
      }, 60_000)

      test('the days of an answer begin at midnight of the company', async () => {
        const ofDay = (day: string) => comesTo('count()', undefined, { days: { of: 'placed', from: day, to: day } })
        expect([await ofDay('2027-01-01'), await ofDay('2027-01-02'), await ofDay('2027-03-31')]).toEqual([7, 7, 7])
      })

      test('the known answer of a number: right and wrong', async () => {
        const entry = (kind: 'object' | 'number', content: object): MapEntry => ({ kind, content: { source: { kind: 'database', ref: 'made-up' }, ...content } as EntryContent, state: 'draft', writtenBy: { kind: 'program', name: 'test' }, writtenAt: '2026-12-25T00:00:00Z' })
        const { approved: _approved, ...content } = OBJECT as typeof OBJECT & { approved?: unknown }
        const order = entry('object', { ...content, table: 'sales', questions: { connection: 'made-up', rows: [], time_zone: CLOCKS.to } })
        const number = (id: string, is: string) => entry('number', { id, title: id, object: 'order', formula: 'sum(net)', where: 'state != "cancelled"', unit: 'EUR', day: 'placed', known: { from: '2027-01-01', to: '2027-12-31', is } })
        const here = worksOut(parsed('sum(net)'), ROWS.filter((row) => holds(parsed('state != "cancelled" and placed >= 2027-01-01 and placed <= 2027-12-31'), row, world)), world)!.toFixed(2)
        const look = async (rows: OpenedDatabase['rows']) => {
          const databases = new Map<string, DatabaseToCheck>([['made-up', { reader: opened.reader, rows, zone: 'UTC' }]])
          const seen = await checkMap({ map: { entries: [order, number('right', here), number('wrong', '4812330.10')], removed: [] }, databases, today: ASKING.today, examples: true, only: ({ kind }) => kind === 'number' })
          return Object.fromEntries([...seen].map(([key, { results }]) => [key, results.map(({ name, outcome, note }) => `${name}: ${outcome}${note === undefined ? '' : `. ${note}`}`)]))
        }
        const said = await look(opened.rows)
        expect(said['number/right']).toEqual(['formula: passed', 'known answer: passed'])
        expect(said['number/wrong']![1]).toMatch(/^known answer: failed\. The known answer is 4,812,330\.10 EUR, and it comes out at [\d,.]+ EUR\./)
      }, 60_000)
    })
  }
}
