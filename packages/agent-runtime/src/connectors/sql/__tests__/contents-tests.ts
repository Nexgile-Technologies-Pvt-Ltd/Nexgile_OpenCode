/** What a list of tables and columns holds, asked in the same words of each of the six systems that a chat can ask (WIS-4). */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { SqlConnection, TableDescription, TableName } from '@nexgile/agent-ontology/from-sql'
import type { JsonObject } from '../../../contracts/index.ts'
import { ASKED_SYSTEMS, askOver, contentsOf, type AskedSystemName, type Contents, secretOf, SessionPool, SqlSettingsSchema } from '../alone/index.ts'
import { AROUND } from './world.ts'

export interface ContentsShop {
  connect: { settings: JsonObject; password: string }
  run(text: string): Promise<unknown>
  /** A name as a statement has it: `shop.orders`. */
  t(table: string): string
  q(name: string): string
  grant(table: string): Promise<unknown>
  /** How the type of a text with 100 letters is written. */
  text: string
  /** What stands before the schema in a whole name. */
  database: string | null
  /** Whether an account that can only read is told how a view is made. */
  saysViews: boolean
  close(): Promise<void>
}

/** As the platform does it: over connections of its own, with the parts that its image has. */
export const contentsFor = (system: AskedSystemName, connect: ContentsShop['connect'], most = { mostTables: 1_000, mostColumns: 1_000 }): Promise<Contents> => withSystem(system, connect, (connection) => contentsOf(system, connection, most))

/** All that the reader of the system says about these tables. */
export const describedFor = (system: AskedSystemName, connect: ContentsShop['connect'], tables: readonly TableName[]): Promise<TableDescription[]> => withSystem(system, connect, async (connection) => (await ASKED_SYSTEMS[system].reader(connection, 'shop').describe(tables)).tables)

async function withSystem<T>(system: AskedSystemName, { settings: given, password }: ContentsShop['connect'], work: (connection: SqlConnection) => Promise<T>): Promise<T> {
  const settings = SqlSettingsSchema.parse(given)
  const one = ASKED_SYSTEMS[system]
  const pool = new SessionPool(2, (signal) => one.open(settings as never, secretOf(settings, password), signal, { ...AROUND, kept: new Map() }))
  try {
    return await work(askOver(pool, { connections: 2, timeoutMs: 15_000, waitMs: 60_000, title: one.title }))
  } finally {
    pool.close()
  }
}

export function contentsTests(system: AskedSystemName, open: () => Promise<ContentsShop>): void {
  describe(`what is in ${system}`, () => {
    let shop: ContentsShop
    beforeAll(async () => { shop = await open() }, 60_000)
    afterAll(() => shop?.close(), 60_000)
    const tableIn = ({ tables }: Contents, name: string) => tables.find((table) => table.name === name && table.schema === 'shop')

    test('each table that the account can read, with its columns in their order and their types', async () => {
      const contents = await contentsFor(system, shop.connect)
      expect(contents).toMatchObject({ isCut: false, database: shop.database, schemas: expect.arrayContaining(['shop']) as unknown as string[] })
      // one that it may not read is no part of it, and no word is said of it
      expect(tableIn(contents, 'hidden')).toBeUndefined()
      expect(tableIn(contents, 'countries')).toMatchObject({ kind: 'table', definition: null, isPartOf: [], others: [], columns: [{ name: 'code' }, { name: 'name' }] })
      const orders = tableIn(contents, 'orders')!
      expect(orders.columns.map(({ name }) => name).slice(0, 2)).toContain('order_no')
      expect(orders.columns.find(({ name }) => name === 'buyer_mail')).toMatchObject({ type: expect.stringMatching(new RegExp(shop.text)) as unknown as string, about: null, madeOf: null })
      expect(orders.columns.find(({ name }) => name === 'amount')!.type).toMatch(/^(?:big)?(?:numeric|number|decimal)\(38, ?2\)$/i)
      expect(contents.tables.map(({ schema, name }) => `${schema}.${name}`)).toEqual(contents.tables.map(({ schema, name }) => `${schema}.${name}`).toSorted())
    }, 60_000)

    test('how a view is made, when the system says it', async () => {
      const view = tableIn(await contentsFor(system, shop.connect), 'ticket_view')!
      expect(view).toMatchObject({ kind: 'view' })
      expect(view.columns.map(({ name }) => name)).toContain('owner')
      if (shop.saysViews) expect(view.definition).toMatch(/select[\s\S]+tickets/i)
      else expect(view.definition).toBeNull()
      expect(view.uses).toEqual(system === 'postgresql' ? { tables: [{ schema: 'shop', name: 'tickets' }], hasFunctions: false } : null)
    }, 60_000)

    test('no more tables and columns than somebody asked for, and it says so', async () => {
      const { tables, isCut } = await contentsFor(system, shop.connect, { mostTables: 2, mostColumns: 1 })
      expect({ isCut, tables: tables.length, columns: tables.map(({ columns, others }) => [columns.length, others.length > 0]) }).toEqual({ isCut: true, tables: 2, columns: [[1, true], [1, true]] })
    }, 60_000)

    test('a new table with odd names is there the next time', async () => {
      await shop.run(`create table ${shop.t('shop.Größe & Co')} (${shop.q('select')} int, ${shop.q('Straße')} int)`)
      await shop.grant('shop.Größe & Co')
      const table = (await contentsFor(system, shop.connect)).tables.find(({ name }) => name.toLowerCase() === 'größe & co')
      expect(table?.columns.map(({ name }) => name.toLowerCase())).toEqual(['select', 'straße'])
    }, 60_000)

    test('the keys of a table and where they lead, each in the order of its columns', async () => {
      const [parents, children, name] = [shop.t('shop.key_parents'), shop.t('shop.key_children'), shop.q]
      const end = system === 'bigquery' ? ' not enforced' : ''
      await shop.run(`create table ${parents} (${name('a')} int, ${name('b')} int not null, ${name('c')} int not null, primary key (${name('c')}, ${name('b')})${end})`)
      await shop.run(`create table ${children} (${name('pb')} int, ${name('id')} int not null, ${name('pc')} int, primary key (${name('id')})${end}, foreign key (${name('pc')}, ${name('pb')}) references ${parents} (${name('c')}, ${name('b')})${end})`)
      await shop.grant('shop.key_parents')
      await shop.grant('shop.key_children')
      const contents = await contentsFor(system, shop.connect)
      const low = (names: readonly string[]) => names.map((one) => one.toLowerCase())
      const [parent, child] = ['key_parents', 'key_children'].map((one) => contents.tables.find((table) => table.name.toLowerCase() === one)!) as [Contents['tables'][number], Contents['tables'][number]]
      expect([contents.hasKeys, low(parent.primaryKey), parent.references, low(child.primaryKey)]).toEqual([true, ['c', 'b'], [], ['id']])
      expect(child.references.map(({ columns, to, toColumns }) => [low(columns), to.schema.toLowerCase(), to.name.toLowerCase(), low(toColumns)])).toEqual([[['pc', 'pb'], 'shop', 'key_parents', ['c', 'b']]])
      // a view has none, and that is no failure
      expect(contents.tables.find((table) => table.name === 'ticket_view')).toMatchObject({ primaryKey: [], references: [] })
    }, 60_000)
  })
}
