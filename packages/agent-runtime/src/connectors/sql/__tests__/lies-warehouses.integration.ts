/**
 * P3 of `docs/security/company-map.md`: a warehouse that lies. Somebody between the made-up warehouse and the connector changes one thing in one answer, and the question has an answer that is known. It is
 * the right one, or there is none. Redshift is asked as a PostgreSQL is, and its driver knows each row by itself. The same for Salesforce, SAP, ServiceNow and Dynamics: `apps/__tests__/lies.test.ts`.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createSqlConnector } from '../index.ts'
import { openBigQueryShop, openDatabricksShop, openSnowflakeShop, startWarehouse, type WarehouseShop } from './warehouses-world.ts'
import { callOf } from './world.ts'

type Row = unknown[] | { f?: Array<{ v: unknown }> }
interface Body { data?: Row[]; rows?: Row[]; result?: { data_array?: Row[]; row_count?: number }; data_array?: Row[]; row_count?: number }
/** The rows, and how the cells of one are read and written. */
const rowsOf = (body: Body): Row[] | null => { const all = body.data ?? body.rows ?? body.result?.data_array ?? body.data_array; return Array.isArray(all) && all.length > 0 ? all : null }
const cells = (row: Row): unknown[] => (Array.isArray(row) ? row : row.f!)
const put = (row: Row, at: number, value: unknown): void => { if (Array.isArray(row)) row[at] = value; else row.f![at] = { v: value } }
const get = (row: Row, at: number): unknown => (Array.isArray(row) ? row[at] : row.f![at]!.v)
const LIES: Readonly<Record<string, (rows: Row[], body: Body) => void>> = {
  'a cell is gone in one row': (rows) => { cells(rows[0]!).shift() },
  'the last cell is gone in all rows': (rows) => { for (const row of rows) cells(row).pop() },
  'a cell more in one row': (rows) => { cells(rows[0]!).push(structuredClone(cells(rows[0]!)[0])) },
  'a value is a thing': (rows) => { put(rows[0]!, 0, { value: get(rows[0]!, 0) }) },
  'a value is a list': (rows) => { put(rows[0]!, 0, [get(rows[0]!, 0)]) },
  'a number is written for people': (rows) => { put(rows[0]!, 0, '1.234,00') },
  'a row is no row': (rows) => { rows[0] = 'x' as never },
  'a row is nothing': (rows) => { rows[0] = null as never },
  'a row stands there twice': (rows) => { rows.push(structuredClone(rows[0]!)) },
  'all rows stand there twice': (rows) => { rows.push(...structuredClone(rows)) },
  'a row stands there twice, and the part says so': (rows, body) => { rows.push(structuredClone(rows[0]!)); for (const part of [body, body.result]) if (part?.row_count !== undefined) part.row_count++ },
  'a row is gone': (rows) => { rows.pop() },
  'a row is gone, and the part says so': (rows, body) => { rows.pop(); for (const part of [body, body.result]) if (part?.row_count !== undefined) part.row_count-- },
}
const BROKEN: Readonly<Record<string, (text: string) => string>> = {
  'the answer is cut off': (text) => text.slice(0, Math.floor(text.length / 2)), 'the answer is empty': () => '', 'a page for people': () => '<!doctype html><html><body>Please sign in</body></html>',
  'an empty thing': () => '{}', 'null': () => 'null', 'a list': () => '[]',
  'no word about the columns': (text) => text.replace(/"(rowType|columns|fields)":/, '"other":'),
  'one column less is said': (text) => text.replace(/"(rowType|columns|fields)":\[\{[^}]*\},/, '"$1":['),
  'fewer rows are said': (text) => text.replace(/"(numRows|total_row_count)":\d+/g, '"$1":1').replace(/"totalRows":"\d+"/, '"totalRows":"1"'),
}

describe.each([
  ['Snowflake', async () => { const fake = await startWarehouse.snowflake(); return [await openSnowflakeShop(fake), () => fake.close()] as const }],
  ['Databricks', async () => { const fake = await startWarehouse.databricks(); return [await openDatabricksShop(fake), () => fake.close()] as const }],
  ['BigQuery', async () => { const fake = await startWarehouse.bigquery(); return [await openBigQueryShop(fake), () => fake.close()] as const }],
] as ReadonlyArray<readonly [string, () => Promise<readonly [WarehouseShop, () => Promise<unknown>]>]>)('a %s that lies gives the right answer, or none', (_, open) => {
  let [shop, stop] = [null as unknown as WarehouseShop, async (): Promise<unknown> => undefined]
  beforeAll(async () => { [shop, stop] = await open() }, 60_000)
  afterAll(async () => { await shop?.close(); await stop() }, 60_000)

  const questions = (): string[] => {
    const { q, t } = shop
    return [
      `select ${q('id')}, ${q('owner')}, ${q('title')} from ${t('shop.tickets')} order by ${q('id')}`,
      `select count(*) as ${q('n')}, ${q('owner')} from ${t('shop.tickets')} group by ${q('owner')} order by ${q('owner')}`,
      `select count(*) as ${q('n')} from ${t('shop.tickets')}`,
    ]
  }
  /** `lie`: told once, in the first answer that has rows. */
  const ask = async (query: string, lie: string | null) => {
    let isTold = false
    const connector = createSqlConnector({
      connectionOf: () => Promise.resolve(shop.connections.warehouse!),
      fetch: async (input, init) => {
        const answer = await fetch(input, init)
        const text = await answer.text()
        const body = ((): Body | null => { try { return JSON.parse(text) as Body } catch { return null } })()
        const rows = body && rowsOf(body)
        // the account is looked at before, in the same way
        const isAsked = rows !== null && rows !== undefined && /mia@acme\.test|"(?:40)"/.test(text)
        let said = text
        if (lie !== null && !isTold && isAsked) {
          isTold = true
          if (BROKEN[lie]) said = BROKEN[lie](text)
          else { LIES[lie]!(rows, body!); said = JSON.stringify(body) }
        }
        return new Response([204, 304].includes(answer.status) ? null : said, { status: answer.status, headers: [...answer.headers].filter(([name]) => !['content-length', 'content-encoding', 'transfer-encoding'].includes(name)) })
      },
    })
    try {
      return { outcome: await connector.read(callOf({ query, limit: 100 }, {}, { outputSchema: null, timeoutMs: 20_000 })), isTold }
    } finally { connector.close() }
  }

  test('in every question', async () => {
    const wrong: unknown[] = []
    const counts = new Map<string, number>()
    await Promise.all(questions().map(async (query) => {
      const { outcome: right } = await ask(query, null)
      if (right.kind !== 'done') throw new Error(JSON.stringify(right))
      for (const lie of [...Object.keys(LIES), ...Object.keys(BROKEN)]) {
        const { outcome, isTold } = await ask(query, lie)
        if (!isTold) { wrong.push({ lie, query, why: 'it was not told' }); continue }
        const is = outcome.kind === 'done' ? (JSON.stringify(outcome.output) === JSON.stringify(right.output) ? 'right' : 'wrong') : outcome.code
        counts.set(is, (counts.get(is) ?? 0) + 1)
        if (is === 'wrong' || (outcome.kind !== 'done' && /undefined|null is not|TypeError|is not a function/.test(outcome.message))) wrong.push({ lie, query, outcome: JSON.stringify(outcome).slice(0, 400) })
        if (process.env.TEST_LIES_SHOW) console.log(`[lie] ${_}: ${lie}: ${outcome.kind === 'done' ? is : `${outcome.code}: ${outcome.message}`}`)
      }
    }))
    console.log(`[lies] ${_}`, JSON.stringify([...counts]))
    expect(wrong).toEqual([])
  }, 120_000)
})
