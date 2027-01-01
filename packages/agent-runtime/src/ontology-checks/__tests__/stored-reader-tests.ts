/**
 * DRF-1 (#2446): a reader that knows the tables already and asks one statement at a time answers on real servers what the reader of this system answers, which has all of its means.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { type AppEngine, storedReader, type DatabaseReader, type StoredEngine } from '@nexgile/agent-ontology/from-sql'
import { QUESTION_SQL } from '@nexgile/agent-ontology/questions'
import { openDatabase } from '../../connectors/sql/index.ts'
import type { OpenedDatabase } from '../../sql-reader/index.ts'
import type { MeaningsServer } from './meanings-tests.ts'

/** The systems that are no database are in stored-reader-apps.test.ts. */
type Engine = Exclude<StoredEngine, AppEngine>
const TYPES: Record<Engine, { text: string; long: string; whole: string }> = {
  postgresql: { text: 'varchar(40)', long: 'text', whole: 'bigint' }, sqlserver: { text: 'nvarchar(40)', long: 'nvarchar(max)', whole: 'bigint' }, snowflake: { text: 'varchar(40)', long: 'varchar', whole: 'number(18, 0)' },
  databricks: { text: 'varchar(40)', long: 'string', whole: 'bigint' }, bigquery: { text: 'string(40)', long: 'string', whole: 'int64' }, redshift: { text: 'varchar(160)', long: 'varchar(65535)', whole: 'bigint' },
}
const CUSTOMERS = 300

export function storedReaderTests(engine: Engine, start: () => Promise<MeaningsServer>): void {
  const q = QUESTION_SQL[engine].quoted
  const types = TYPES[engine]
  describe(`a reader that knows the tables of ${engine} already`, () => {
    const mark = randomBytes(3).toString('hex')
    const [customers, orders] = [`customers_${mark}`, `orders_${mark}`]
    let [server, opened, own, stored]: [MeaningsServer, OpenedDatabase, DatabaseReader, DatabaseReader] = [undefined!, undefined!, undefined!, undefined!]
    const at = (name: string) => ({ schema: server.schema, name })

    beforeAll(async () => {
      server = await start()
      const fill = async (name: string, columns: [string, string][], rows: string[][]) => {
        const place = `${q(server.schema)}.${q(name)}`
        await server.run(`create table ${place} (${columns.map(([column, type]) => `${q(column)} ${type}`).join(', ')})`)
        for (let from = 0; from < rows.length; from += 200) await server.run(`insert into ${place} (${columns.map(([column]) => q(column)).join(', ')}) values ${rows.slice(from, from + 200).map((row) => `(${row.join(', ')})`).join(', ')}`)
      }
      const code = (n: number) => `'C-${String(n).padStart(6, '0')}'`
      await fill(customers, [['code', types.text], ['no', types.whole], ['about', types.long], ['kind', types.text]], Array.from({ length: CUSTOMERS }, (_, n) => [code(n), String(n), `'Customer ${n}'`, n % 7 === 0 ? `''` : `'${['A', 'B', 'C'][n % 3]}'`]))
      // one in ten names a customer who is not there, and some name none
      await fill(orders, [['id', types.whole], ['customer', types.text], ['customer_no', types.long], ['kind', types.text]], Array.from({ length: 900 }, (_, n) => [String(n), n % 50 === 0 ? `''` : code(n % 330), n % 50 === 1 ? 'null' : `'${n % 330}'`, `'${n % 2 === 0 ? 'web' : 'shop'}'`]))
      opened = typeof server.url === 'string' ? openDatabase({ url: server.url, name: 'shop', timeoutMs: 30_000 })! : server.url()
      own = opened.reader
      const described = await own.describe([at(customers), at(orders)])
      expect(described.notRead).toEqual([])
      stored = storedReader(opened.connection, { name: 'shop', engine, tables: described.tables })
    }, 300_000)
    afterAll(async () => { await opened?.close(); await server?.close() }, 60_000)

    test('it lists and describes what it was given, and asks nothing for that', async () => {
      expect((await stored.list()).map(({ name }) => name)).toEqual([customers, orders])
      const { tables, notRead } = await stored.describe([at(orders), at('nothing')])
      expect(tables.map(({ name }) => name)).toEqual([orders])
      expect(notRead).toMatchObject([{ table: { name: 'nothing' }, why: 'gone' }])
    })

    test('keys, links, values that are looked for and examples are the same as with all means of the system', async () => {
      const same = async (ask: (reader: DatabaseReader) => Promise<unknown>) => { const [mine, theirs] = [await ask(stored), await ask(own)]; expect(mine).toEqual(theirs); return mine }
      expect(await same((reader) => reader.isKey({ ...at(customers), columns: ['code'] }))).toEqual({ rows: CUSTOMERS, different: CUSTOMERS, empty: 0, all: true })
      expect(await same((reader) => reader.isKey({ ...at(orders), columns: ['customer'] }))).toMatchObject({ rows: 900, empty: 18 })
      expect(await same((reader) => reader.isKey({ ...at(orders), columns: ['customer', 'kind'] }))).toMatchObject({ rows: 900 })
      expect(await same((reader) => reader.matches({ from: { ...at(orders), columns: ['customer'] }, to: { ...at(customers), columns: ['code'] } }))).toMatchObject({ values: 330, found: 300, all: true, telling: 330 })
      expect(await same((reader) => reader.matches({ from: { ...at(orders), columns: ['customer'] }, to: { ...at(customers), columns: ['code'] }, when: { column: 'kind', equals: 'web' } }))).toMatchObject({ values: 165 })
      // a number in a column for texts
      expect(await same((reader) => reader.matches({ from: { ...at(orders), columns: ['customer_no'] }, to: { ...at(customers), columns: ['no'] } }))).toMatchObject({ values: 330, found: 300 })
      await same((reader) => reader.matches({ from: { ...at(orders), columns: ['customer', 'kind'] }, to: { ...at(customers), columns: ['code', 'kind'] } }))
      const asked = await stored.search({ from: { ...at(orders), column: 'customer' }, to: [{ ...at(customers), column: 'code' }, { ...at(customers), column: 'kind' }] })
      expect(asked).toMatchObject({ values: 20, telling: 20 })
      expect(asked!.found[1]).toBe(0)
      expect(asked!.found[0]).toBeGreaterThan(0)
      expect(await same((reader) => reader.examples(at(customers), 'kind', 10))).toEqual(['A', 'B', 'C'])
      expect(await same((reader) => reader.examples(at(customers), 'code', 10))).toBeNull()
    }, 120_000)
  })
}
