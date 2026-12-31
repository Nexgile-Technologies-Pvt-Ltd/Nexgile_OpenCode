/** The questions of `asked-world.ts`, put to a real MongoDB (KNW-6) that keeps the figures in both ways of `figure-documents.ts`. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { ColumnDescription, TableDescription } from '@nexgile/agent-ontology/from-sql'
import { writePipeline, type QuestionTable, type WrittenPipeline } from '@nexgile/agent-ontology/questions'
import { checkQuestion, rowsFor, type CheckedQuestion } from '@nexgile/agent-spec/asked'
import type { Columns } from '@nexgile/agent-spec/meanings'
import type { MongoClient } from 'mongodb'
import { AS_KEPT, docFrom } from '../../connectors/sql/documents/bson.ts'
import { pipelineFrom } from '../../connectors/sql/documents/ask.ts'
import { cellOf } from '../../connectors/sql/documents/value.ts'
import { type FigureDocuments, flatDocuments, grownDocuments } from '../../testing/figure-documents.ts'
import { FIGURES_TODAY, figureRows, type FigureTable } from '../../testing/figures.ts'
import { ASKABLE, checked, madeUp, MAP, MIA, OF_A_PERSON, QUERIES, wrongIn } from './asked-world.ts'

/** Writes the pipeline of a question to these documents, for somebody with these roles. */
export function pipelinesOf({ documents, places, indexes }: FigureDocuments): (question: CheckedQuestion, roles: string[], today?: string) => WrittenPipeline {
  const tableOf = (table: FigureTable): { fields: Columns; table: TableDescription } => {
    const { of, list, paths = {}, keys } = places[table]
    const fields = Object.fromEntries(Object.entries(MAP.objects[table]!.fields).map(([name, field]) => [name, { ...field, column: paths[name] ?? name }])) as Columns
    const columns = Object.values(fields).map((field): ColumnDescription => ({ name: field.column!, kind: 'text', type: 'string', nullable: true }))
    return {
      fields,
      table: {
        schema: 'asked', name: list ? `${of}.${list}` : of, kind: 'table', columns, primaryKey: list ? null : ['_id'], uniqueKeys: list ? [] : keys.slice(1), foreignKeys: [], rows: { count: documents[of]!.length, how: 'statistics' }, readable: true,
        indexes: [['_id'], ...(indexes[of] ?? []).map((path) => [path])], ...(list && { list: { of, path: list, keys, documents: documents[of]!.length } }),
      },
    }
  }
  return (question, roles, today = FIGURES_TODAY) =>
    writePipeline(question, new Map(question.tables.map(({ as, id }): [string, QuestionTable] => {
      const asked = ASKABLE.tables.find((one) => one.id === id)!
      return [as, { alias: as, ...tableOf(id as FigureTable), clocks: { from: 'UTC', to: asked.zone ?? 'UTC' }, seen: rowsFor(MAP.objects[id]!, roles)!.where }]
    })), { today, person: MIA })
}

export function askedDocumentsTests(server: string, start: () => Promise<{ client: MongoClient; stop: () => Promise<void> }>, size: { orders: number; madeUp: number } = { orders: 300, madeUp: 150 }): void {
  const rows = figureRows(size.orders)
  for (const [shape, keep] of [['a collection for each table', flatDocuments], ['lines inside of their order, and several sorts of values in one field', grownDocuments]] as const) {
    describe(`questions to documents of ${server}: ${shape}`, () => {
      const { documents, indexes } = keep(rows)
      let running: Awaited<ReturnType<typeof start>>
      const database = () => running.client.db('asked')

      beforeAll(async () => {
        running = await start()
        for (const [name, all] of Object.entries(documents)) {
          await database().collection(name).drop().catch(() => false)
          await database().collection(name).insertMany(all)
          for (const path of indexes[name] ?? []) await database().collection(name).createIndex({ [path]: 1 }, { unique: name === 'orders' && path === 'no' })
        }
      }, 120_000)
      afterAll(() => running?.stop())

      const write = pipelinesOf(keep(rows))
      const there = async ({ collection, stages, names, read, nothing }: WrittenPipeline): Promise<Array<Array<string | null>>> => {
        const found = await database().collection(collection).aggregate(pipelineFrom(stages), { ...AS_KEPT, collation: { locale: 'simple' }, allowDiskUse: false, maxTimeMS: 20_000 }).toArray()
        const all = found.map((line) => { const cells = docFrom(line); return read(names.map((name) => cellOf(cells.get(name)).text)) }).filter((line) => line !== null)
        const none = found.length === 0 ? nothing() : null
        return none ? [none] : all
      }
      const wrong = wrongIn(rows, async (question, roles, today) => there(write(question, roles, today)))

      test('each one gives the lines that somebody counts by hand', async () => {
        const mistakes = []
        for (const query of QUERIES) mistakes.push(await wrong(query, ['finance-lead']))
        expect(mistakes.filter(Boolean)).toEqual([])
      }, 100_000)

      test('and so do those that are put together by chance', async () => {
        const mistakes: unknown[] = []
        let asked = 0
        for (const query of madeUp(size.madeUp)) {
          if (!checkQuestion(query, ASKABLE, { today: FIGURES_TODAY, limit: 1000 }).ok) continue
          asked++
          const mistake = await wrong(query, ['finance-lead'])
          if (mistake) mistakes.push(mistake)
        }
        expect(mistakes.slice(0, 5)).toEqual([])
        expect(asked).toBeGreaterThan(size.madeUp * 0.6)
      }, 100_000)

      test('a person sees the rows of their roles and no other one, also behind a link and in a sum', async () => {
        const mistakes = []
        for (const roles of [['sales-de'], ['sales-at'], ['sales-person'], ['sales-at', 'sales-person'], ['finance-lead', 'sales-de']]) for (const query of OF_A_PERSON) mistakes.push(await wrong(query, roles))
        expect(mistakes.filter(Boolean)).toEqual([])
        const regions = async (roles: string[]) => (await there(write(checked('select distinct region from order'), roles))).flat()
        expect(await regions(['sales-de'])).toEqual(['DE'])
        expect(await regions(['sales-at'])).toEqual(['AT'])
      }, 60_000)

      test('the lines come in the order that was asked for, those with nothing at the end, and one more than the limit says that there are others', async () => {
        const lines = async (query: string) => there(write(checked(query), ['finance-lead']))
        const amounts = (await lines('select net_amount from order order by net_amount desc limit 20')).flat().map(Number)
        expect(amounts).toEqual([...amounts].sort((a, b) => b - a))
        expect(amounts.length).toBe(21)
        const days = (await lines("select shipped_day from order where order_day >= '2027-05-01' order by shipped_day")).flat()
        const known = days.filter((day) => day !== null)
        expect(known.length).toBeGreaterThan(0)
        expect(days).toEqual([...[...known].sort(), ...days.slice(known.length).map(() => null)])
        expect(days.length).toBeGreaterThan(known.length)
        expect((await lines('select count(*) from order')).length).toBe(1)
      }, 60_000)

      test('no text of the question is anything but a value, whatever is in it', async () => {
        for (const word of ["Robert'); DROP TABLE orders; --", '$region', '$$ROOT', '{"$ne": null}', '$where', "' or '1'='1", '%', '_', '\\', '"', '${person.id}', 'x'.repeat(200), '北京', '.*', '^', '4711', 'true', '2027-01-01T00:00:00.000Z', 'Infinity']) {
          const own = word.replaceAll("'", "''")
          for (const query of [`select count(*) from customer where name = '${own}'`, `select count(*) from customer where name <> '${own}'`, `select name from customer where lower(name) = '${own}' or city = '${own}'`, `select count(*) from customer where name like '%${own.replaceAll('%', '').replaceAll('_', '')}%'`]) {
            const question = checkQuestion(query, ASKABLE, { today: FIGURES_TODAY, limit: 10 })
            if (!question.ok) { expect(['unexpected', 'wrong_type', 'wrong_arguments', 'not_allowed']).toContain(question.problems[0]!.code); continue }
            expect([query, await wrong(query, ['finance-lead'])]).toEqual([query, null])
          }
        }
      }, 60_000)

      test('a month begins at midnight of the company, on the first of January and in a leap year too', async () => {
        for (const today of ['2026-01-01', '2028-02-29', '2027-03-31', '2025-01-01']) {
          for (const period of ['last month', 'this month', 'last year', 'yesterday', 'last week', 'last 7 days', 'last month, a year before']) expect([today, period, await wrong(`select count(*), sum(net_amount) from order where during(order_day, '${period}')`, ['finance-lead'], today)]).toEqual([today, period, null])
        }
      }, 60_000)
    })
  }
}
