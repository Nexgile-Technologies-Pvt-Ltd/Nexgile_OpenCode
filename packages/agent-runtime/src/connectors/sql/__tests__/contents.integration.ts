/** `contents.ts` on a real PostgreSQL and on the made-up warehouses (infra/dev/fake-warehouses). SQL Server has its turn in `sqlserver.container.ts`. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { contentsFor, contentsTests, type ContentsShop } from './contents-tests.ts'
import { openBigQueryShop, openDatabricksShop, openRedshiftShop, openSnowflakeShop, startWarehouse, type WarehouseShop } from './warehouses-world.ts'
import { openShop, SECRET, type Shop } from './world.ts'

const warehouse = async (fake: { close(): Promise<void> }, shop: WarehouseShop, text: string, database: string | null, saysViews = true): Promise<ContentsShop> => {
  const { settings, password } = shop.connections.warehouse!
  return { connect: { settings, password }, run: (statement) => shop.run(statement), t: shop.t, q: shop.q, grant: (table) => shop.grant(table), text, database, saysViews, async close() { await shop.close(); await fake.close() } }
}
const q = (name: string) => `"${name}"`
const ofPostgres = (shop: Shop): ContentsShop => ({ connect: { settings: shop.settings, password: SECRET }, run: (statement) => shop.admin.query(statement), t: (table) => table.split('.').map(q).join('.'), q, grant: (table) => shop.admin.query(`grant select on ${table.split('.').map(q).join('.')} to ${shop.reader}`), text: '^text$', database: null, saysViews: true, close: () => shop.close() })

contentsTests('postgresql', async () => ofPostgres(await openShop()))
contentsTests('snowflake', async () => { const fake = await startWarehouse.snowflake(); return warehouse(fake, await openSnowflakeShop(fake), '^VARCHAR\\(100\\)$', 'WORLD') })
contentsTests('databricks', async () => { const fake = await startWarehouse.databricks(); return warehouse(fake, await openDatabricksShop(fake), '^varchar\\(100\\)$', 'world', false) })
contentsTests('bigquery', async () => { const fake = await startWarehouse.bigquery(); return warehouse(fake, await openBigQueryShop(fake), '^STRING\\(100\\)$', 'acme-world') })
contentsTests('redshift', async () => { const fake = await startWarehouse.redshift(); return warehouse(fake, await openRedshiftShop(fake), '^character varying\\(100\\)$', null) })

describe('what only PostgreSQL has', () => {
  let shop: Shop
  beforeAll(async () => { shop = await openShop() }, 60_000)
  afterAll(() => shop?.close())
  const read = async (name: string) => (await contentsFor('postgresql', { settings: shop.settings, password: SECRET })).tables.find((table) => table.name === name)

  test('a column that the account may not read is not named, and it is said which one that is', async () => {
    const orders = (await read('orders'))!
    expect(orders.others).toEqual(['salary'])
    expect(orders.columns.map(({ name }) => name)).not.toContain('salary')
  })

  test('a column that is made of others, a table that is a part of another one, and what stands behind a view of a view', async () => {
    await shop.admin.query(`
      create table shop.people (id int, mail text, mail_part text generated always as (split_part(mail, '@', 1)) stored);
      comment on table shop.people is 'Everybody who ever wrote'; comment on column shop.people.mail is 'Their address';
      create table shop.people_of_2025 () inherits (shop.people); create table shop.people_of_may () inherits (shop.people_of_2025);
      create function shop.first_mail() returns text language sql as 'select min(mail) from shop.people';
      create view shop.with_function as select shop.first_mail() as first;
      create view shop.under as select id, mail as contact from shop.people; create view shop.over as select contact as x from shop.under;
      grant select on shop.people, shop.people_of_2025, shop.people_of_may, shop.with_function, shop.under, shop.over to ${shop.reader}`)
    expect(await read('people')).toMatchObject({ about: 'Everybody who ever wrote', columns: [{ name: 'id', madeOf: null }, { name: 'mail', about: 'Their address' }, { name: 'mail_part', madeOf: expect.stringContaining('split_part(mail') as unknown as string }], isPartOf: [] })
    expect((await read('people_of_may'))!.isPartOf).toEqual([{ schema: 'shop', name: 'people_of_2025' }])
    expect((await read('over'))!.uses).toEqual({ tables: [{ schema: 'shop', name: 'under' }], hasFunctions: false })
    expect((await read('with_function'))!.uses).toEqual({ tables: [], hasFunctions: true })
  })

  test('a type that the company made is what it holds, and its name stands beside it', async () => {
    const many = Array.from({ length: 60 }, (_, n) => `Zustand ${n}`)
    await shop.admin.query(`
      create type shop.state as enum ('new', 'it''s paid', 'a (b), c'); create type shop.long as enum (${many.map((one) => `'${one}'`).join(', ')});
      create domain shop.euros as numeric(12, 2); create domain shop.price as shop.euros check (value > 0); create domain shop.step as shop.state;
      create table shop.made (state shop.state, step shop.step, states shop.state[], long shop.long, price shop.price, plain numeric(12, 2), area box);
      grant select on shop.made to ${shop.reader}`)
    const WORDS = `enum('new', 'it''s paid', 'a (b), c')`
    const types = Object.fromEntries((await read('made'))!.columns.map(({ name, type, named }) => [name, [type, named]]))
    expect(types).toEqual({
      state: [WORDS, 'shop.state'], step: [WORDS, 'shop.step'], states: [`${WORDS}[]`, 'shop.state[]'], long: [expect.stringMatching(/^enum\('Zustand 0', .*'Zustand \d+', …\)$/), 'shop.long'],
      price: ['numeric(12,2)', 'shop.price'], plain: ['numeric(12,2)', undefined], area: ['box', undefined],
    })
    expect(types.long![0]!.length).toBeLessThanOrEqual(280)
  })

  test('two thousand tables are asked for in a few questions', async () => {
    await shop.admin.query(`create schema many; grant usage on schema many to ${shop.reader}; do $$ begin for n in 1..2000 loop execute format('create table many.t%s (id int, mail text)', n); end loop; end $$; grant select on all tables in schema many to ${shop.reader}`)
    const began = performance.now()
    const { tables } = await contentsFor('postgresql', { settings: shop.settings, password: SECRET }, { mostTables: 20_000, mostColumns: 1_000 })
    expect(tables.filter(({ schema, columns }) => schema === 'many' && columns.length === 2)).toHaveLength(2_000)
    expect(performance.now() - began).toBeLessThan(10_000)
  }, 60_000)
})
