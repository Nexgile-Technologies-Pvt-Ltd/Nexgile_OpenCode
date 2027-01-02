/**
 * A question that a model asks (DAT-5) about documents (KNW-6), through the connector as the gateway asks it. That each query gives the right lines is held against
 * more of them in `ontology-checks/__tests__/asked-documents.ts`. Here it is about what the connection adds: names, indexes, limits, rights and what the record says.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { CheckedQuestion } from '@nexgile/agent-spec/asked'
import { rowsFor } from '@nexgile/agent-spec/asked'
import { Decimal128, type Document, Double, Long } from 'mongodb'
import type { JsonObject, ToolOutcome } from '../../../contracts/index.ts'
import { askableFor, askedOperation, type Asks } from '../../../gateway/asked.ts'
import { answerOf, type AnswerTable } from '../../../own-tables/answer.ts'
import { flatDocuments, flatValue, grownDocuments, grownValues } from '../../../testing/figure-documents.ts'
import { FIGURE_TABLES, FIGURES_TODAY, figureMap, type FigureRow, figureRows, type FigureTable, type FigureValue } from '../../../testing/figures.ts'
import type { TestMongo } from '../../../testing/mongo.ts'
import type { AskedOperation } from '../operation.ts'
import { acrossByChance, type ChanceSource, inShop, numbersByChance } from './across-by-chance.ts'
import { acrossReadTests, grown, OF_ORDERS, type OrdersWorld } from './across-read-tests.ts'
import { openPostgresAsked } from './asked-read-tests.ts'
import { type MongoShop, openMongoShop } from './mongo-world.ts'
import { reachTestsOn } from './reach-tests.ts'
import { callOf, rows as rowsOf } from './world.ts'

export const MIA = { id: 'u-7', email: 'Mia@Acme.test' }
const QUERIES = [
  'select turnover', "select date_trunc('month', order_day) as month, turnover from order where region = 'DACH' and during('this year', 'last year') group by 1 order by 1", 'select region, orders_on_time, average_order from order group by region order by 2',
  "select c.segment, count(*), sum(net_amount) from order o join customer c on o.customer = c.customer_no where c.name <> 'O''Neill Pumps' group by c.segment order by 3 desc", 'select order_no, order_day, net_amount, state, shipped_day from order order by net_amount desc limit 40',
  "select o.region, sum(l.pieces) as pieces from order_line l join order o on l.order_no = o.order_no join customer c on o.customer = c.customer_no where c.name <> '$name' group by 1 order by 2 desc limit 3",
  "select name, city, since, blocked from customer where blocked and name like '%o%'", "select reason, count(*) from complaint where opened >= '2026-01-01' group by reason order by 2 desc, 1", "select sum(net_amount) from order where order_no = 'nothing'",
  "select name from customer where city = 'Zürich' or city = '{\"$gt\": \"\"}'",
]

export function askedDocumentsTests(server: () => TestMongo, orders = 300): void {
  const rows = figureRows(orders)
  const map = figureMap()

  reachTestsOn('mongodb', { placeOf: (table) => `reach_${table}`, nameOf: (column) => (column === 'id' ? '_id' : column) }, async () => {
    const shop = await openMongoShop(server())
    return { connector: shop.connector, connections: shop.connections, close: () => shop.close(), fill: async (table, all) => {
      const collection = shop.db.collection<Document>(`reach_${table}`)
      await collection.drop().catch(() => false)
      await collection.insertMany(all.map(({ id, ...row }) => ({ _id: id, ...row }) as unknown as Document))
      await collection.createIndex({ made_at: 1 })
    } }
  })

  for (const [shape, keep] of [['a collection for each table', flatDocuments], ['lines inside of their order, and several sorts of values in one field', grownDocuments]] as const) {
    describe(`a question that a model asks MongoDB: ${shape}`, () => {
      const { documents, places, indexes } = keep(rows)
      const objects = Object.fromEntries(FIGURE_TABLES.map((table) => {
        const { of, list, paths = {} } = places[table]
        const fields = Object.fromEntries(Object.entries(map.objects[table]!.fields).map(([name, field]) => [name, { ...field, column: paths[name] ?? name }]))
        return [table, { ...map.objects[table]!, table: list ? `${of}.${list}` : of, fields }]
      })) as typeof map.objects
      const asks: Asks = { map: { objects, links: map.links, numbers: map.numbers, examples: map.examples }, ids: [...FIGURE_TABLES], limit: 1000, given: null, others: {}, entries: [] }
      let shop: MongoShop
      beforeAll(async () => {
        shop = await openMongoShop(server())
        for (const [name, all] of Object.entries(documents)) {
          await shop.db.collection(name).drop().catch(() => false)
          await shop.db.collection<Document>(name).insertMany(all)
          for (const path of indexes[name] ?? []) await shop.db.collection(name).createIndex({ [path]: 1 }, { unique: name === 'orders' && path === 'no' })
        }
        // what one of them knows about the tables, the other one does not know
        shop.connections.fresh = { settings: { ...shop.settings, most_rows: 900 }, password: shop.secret }
      }, 60_000)
      afterAll(() => shop?.close(), 30_000)

      const operationOf = (query: string, roles = ['finance-lead']): AskedOperation => {
        const made = askedOperation(asks, askableFor(asks, new Set(), roles, '2027-06-01'), { true: query, shown: query }, { ...MIA, roles }, () => FIGURES_TODAY)
        if (!made.ok) throw new Error(made.message)
        return made.operation
      }
      const ask = (operation: AskedOperation, connection = 'warehouse'): Promise<ToolOutcome> => shop.connector.read({ ...callOf(operation as unknown as JsonObject, { query: 'not looked at here' }, { outputSchema: null }), connection })
      const done = async (operation: AskedOperation, connection?: string): Promise<Extract<ToolOutcome, { kind: 'done' }>> => {
        const outcome = await ask(operation, connection)
        if (outcome.kind !== 'done') throw new Error(`${outcome.kind} ${outcome.code}: ${outcome.message}`)
        return outcome
      }
      const linesOf = ({ output }: Extract<ToolOutcome, { kind: 'done' }>) => (output as { rows: Array<Array<string | null>> }).rows
      const byHand = (question: CheckedQuestion, roles = ['finance-lead']) =>
        answerOf(question, (id): AnswerTable => ({ fields: map.objects[id]!.fields, rows: rows[id as FigureTable], zone: map.objects[id]!.questions!.time_zone ?? 'UTC', seen: rowsFor(map.objects[id]!, roles)!.where }), { today: FIGURES_TODAY, person: MIA })
      const sorted = (lines: unknown[]) => lines.map((line) => JSON.stringify(line)).sort()

      test('has the lines that somebody counts by hand, and says what was asked, in which steps and how many documents were looked at', async () => {
        for (const query of QUERIES) {
          const operation = operationOf(query)
          const outcome = await done(operation)
          expect([query, sorted(linesOf(outcome))]).toEqual([query, sorted(byHand(operation.asks).slice(0, operation.asks.limit))])
          const { asked, used } = outcome
          expect(asked).toMatchObject({ system: 'mongodb', mostBytes: 500_000_000, brief: expect.stringMatching(/^\$|^$/), way: expect.any(Array) })
          for (const text of ['DACH', 'Neill', 'nothing', 'Zürich', '$name', '$gt']) if (query.includes(text)) expect([asked!.sql, asked!.brief, JSON.stringify(asked!.way)].join()).not.toContain(text)
          expect(used).toMatchObject({ documents: expect.any(Number), statedBytes: expect.any(Number), readBytes: null, ms: expect.any(Number) })
        }
      }, 60_000)

      test('gives the rows of the roles, also behind a link and in a sum', async () => {
        for (const roles of [['sales-de'], ['sales-person'], ['sales-at', 'sales-person']]) {
          for (const query of ['select region, count(*), sum(net_amount) from order group by region', 'select c.name, turnover from order o join customer c on o.customer = c.customer_no group by c.name']) {
            const operation = operationOf(query, roles)
            expect([roles, sorted(linesOf(await done(operation)))]).toEqual([roles, sorted(byHand(operation.asks, roles))])
          }
        }
      }, 60_000)

      test('a number with more digits than MongoDB keeps is not given, and one that fits has all of them', async () => {
        const { of, list } = places['order-line']
        const linesWith = (no: string, all: Array<[amount: string, pieces: string]>): Document[] => {
          const values = all.map(([amount, pieces]) => (no.endsWith('floating') ? [new Double(Number(amount)), new Double(Number(pieces))] as const : [Decimal128.fromString(amount), Long.fromString(pieces)] as const))
          return list ? [{ _id: no as never, no, lines: values.map(([amount, count], at) => ({ at, item: { no: 'P' }, amount, count })) }] : values.map(([amount, pieces], at) => ({ order_no: no, line_no: at, product: 'P', line_amount: amount, pieces }))
        }
        const [large, many] = ['1234567890123456789.01', '9007199254740993']
        const all = { floating: [['0.01', '3'], ['12345678901.25', '1000000']], fits: [[large, '1234567'], [`-${large}`, '1234567'], ['0.01', '1'], ['9999999999999999.99', '-1']], long: [[large, many]], lost: [[large, many], ['0.01', '1'], [`-${large}`, many]] } satisfies Record<string, Array<[string, string]>>
        try {
          await shop.db.collection<Document>(of).insertMany(Object.entries(all).flatMap(([no, lines]) => linesWith(`wide-${no}`, lines)))
          const of_ = (no: string, what: string) => ask(operationOf(`select ${what} from order_line where order_no = 'wide-${no}'`))
          expect(linesOf(await of_('fits', 'sum(line_amount * pieces), sum(line_amount), max(pieces)') as never)).toEqual([['-9999999999999999.98', '10000000000000000', '1234567']])
          // MongoDB makes 15 digits of each of these, so the 34 of their sum are zeros at the end
          expect(linesOf(await of_('floating', 'sum(line_amount * pieces)') as never)).toEqual([['12345678901250000.03']])
          // without the cent in the last one everybody would believe the 0
          for (const [no, what] of [['long', 'sum(line_amount * pieces)'], ['long', 'max(line_amount * pieces)'], ['long', 'line_amount * pieces as n'], ['lost', 'sum(line_amount * pieces)']] as const) {
            expect([no, what, await of_(no, what)]).toMatchObject([no, what, { kind: 'refused', code: 'bad_query', message: expect.stringContaining('more digits than the 34 that MongoDB keeps') }])
          }
          expect(linesOf(await of_('lost', 'sum(line_amount), sum(pieces)') as never)).toEqual([['0.01', '18014398509481987']])
        } finally {
          await shop.db.collection(of).deleteMany({ $or: [{ no: /^wide-/ }, { order_no: /^wide-/ }] })
        }
      })

      test('the connection can allow fewer lines, and then there are more', async () => {
        shop.connections.few = { settings: { ...shop.settings, most_rows: 5 }, password: shop.secret }
        const outcome = await done(operationOf('select order_no from order order by order_no'), 'few')
        expect([linesOf(outcome).length, outcome.more]).toEqual([5, true])
      })

      test('a collection that has changed since is looked at again, and one that is not as the map says is not asked', async () => {
        const query = 'select count(*) from product'
        const { of } = places.product
        const [[before]] = linesOf(await done(operationOf(query))) as [[string]]
        await shop.db.collection(of).rename('asked_elsewhere')
        const gone = await ask(operationOf(query))
        expect(gone).toMatchObject({ kind: 'refused', code: 'map_outdated' })
        expect((gone as { message: string }).message).not.toContain('asked_elsewhere')
        await shop.db.collection('asked_elsewhere').rename(of)
        expect(linesOf(await done(operationOf(query)))).toEqual([[before!]])
      })

      test('a fixed read takes whole documents and no list inside of them, and says what does', async () => {
        const list = Object.values(places).find((place) => 'list' in place)
        if (!list) return
        const outcome = await shop.connector.read(callOf({ table: `${list.of}.${list.list}`, columns: { id: '_id' }, order: [{ column: '_id', direction: 'up' }], limit: 5 }, {}, { outputSchema: rowsOf({ id: { type: 'string' } }) }))
        expect(outcome).toMatchObject({ kind: 'refused', code: 'no_table', message: expect.stringContaining(`"${list.of}.${list.list}" is a list inside of documents. A read takes whole documents`) })
      })

      test('a field that none of the documents has counts as empty, and the answer says so; one that the question does not name is not told', async () => {
        const { of } = places.customer
        await shop.db.collection(of).updateMany({}, { $rename: { segment: 'segment_before', since: 'since_before' } })
        const outcome = await done(operationOf('select segment, count(*) from customer group by segment'), 'fresh')
        expect(linesOf(outcome)).toEqual([[null, String(rows.customer.length)]])
        expect(outcome.notes).toContain('No document of "customer" that was looked at has "segment". Either few have it, or it has another name by now.')
        expect((await done(operationOf('select count(*) from customer'), 'fresh')).notes.join()).not.toContain('looked at')
        await shop.db.collection(of).updateMany({}, { $rename: { segment_before: 'segment', since_before: 'since' } })
      })
    })
  }
  for (const [shape, keep] of [['MongoDB', flatDocuments], ['a MongoDB with the lines inside of their order', grownDocuments]] as const) {
    acrossReadTests(shape, async (own): Promise<OrdersWorld> => {
      const { documents, places, indexes } = keep(own)
      const shop = await openMongoShop(server())
      for (const name of new Set(OF_ORDERS.map((table) => places[table].of))) {
        await shop.db.collection(name).drop().catch(() => false)
        await shop.db.collection<Document>(name).insertMany(documents[name]!)
        for (const path of indexes[name] ?? []) await shop.db.collection(name).createIndex({ [path]: 1 })
      }
      const objects = Object.fromEntries(OF_ORDERS.map((table) => {
        const { of, list, paths = {} } = places[table]
        const fields = Object.fromEntries(Object.entries(map.objects[table]!.fields).map(([name, field]) => [name, { ...field, column: paths[name] ?? name }]))
        return [table, { ...map.objects[table]!, table: list ? `${of}.${list}` : of, fields }]
      })) as unknown as OrdersWorld['objects']
      const grow = async (): Promise<unknown> => { const more = keep({ ...own, product: grown(own.product) }); return shop.db.collection<Document>(places.product.of).insertMany(more.documents[places.product.of]!) }
      return { connector: shop.connector, objects, grow, close: () => shop.close() }
    })
  }
  const collections = async (valueOf: typeof flatValue): Promise<ChanceSource> => {
    const shop = await openMongoShop(server())
    return {
      connector: shop.connector, close: () => shop.close(),
      // a text without a letter is nothing in a document
      held: (value) => (value?.trim() === '' ? null : value),
      async make(id, fields, all) {
        const types = fields as unknown as Record<string, { type: string; format?: string }>
        // a time of `bench` is one of UTC and does not say so
        const valueIn = (name: string, of: FigureValue): unknown => valueOf(types[name]!, of !== null && types[name]!.format === 'date-time' ? `${String(of).replace(' ', 'T')}Z` : of)
        const documentOf = (row: FigureRow): Document => Object.fromEntries(Object.entries(row).map(([name, of]) => [name, valueIn(name, of)]).filter(([, of]) => of !== undefined))
        if (all.length > 0) await shop.db.collection<Document>(`chance_${id}`).insertMany(all.map(documentOf))
        else await shop.db.createCollection(`chance_${id}`)
        return { table: `chance_${id}`, fields }
      },
    }
  }
  const beside = async () => { const [crm, erp, support] = await Promise.all([collections(flatValue), openPostgresAsked(), collections(grownValues())]); return { crm, erp: inShop(erp), support } }
  acrossByChance('a MongoDB, one with several sorts of values in a field, and a PostgreSQL', beside)
  acrossByChance('two MongoDB and a PostgreSQL, with customers who have an old and a new number', beside, { kind: 'moved' })
  acrossByChance('two MongoDB and a PostgreSQL with a few rows', beside, { isSmall: true })
  acrossByChance('two MongoDB and a PostgreSQL, with strange values', beside, { odd: 'all' })
  acrossByChance('two MongoDB and a PostgreSQL, with amounts of 14 digits', beside, { odd: 'large' })
  acrossByChance('two MongoDB and a PostgreSQL, with strange days', beside, { odd: 'days' })
  acrossByChance('two MongoDB and a PostgreSQL, with wide numbers', beside, { odd: 'wide' })
  acrossByChance('two MongoDB and a PostgreSQL, with cents and thousands', beside, { isKept: true })
  acrossByChance('two MongoDB and a PostgreSQL, with an exchange rate in each row', beside, { isRated: true })
  acrossByChance('two MongoDB and a PostgreSQL, with customers whom only a match knows', beside, { matched: 'erp' })
  numbersByChance('two MongoDB and a PostgreSQL', beside)
  numbersByChance('two MongoDB and a PostgreSQL, with cents and thousands', beside, { isKept: true })
}
