/** What the company map notices in a real PostgreSQL and in the made-up warehouses. SQL Server, MySQL, MariaDB and Oracle have their turn in `*.container.ts`. */
import { contentsFor, describedFor } from './contents-tests.ts'
import { sourceChangesTests, type ChangesGround } from './source-changes-tests.ts'
import { openBigQueryShop, openDatabricksShop, openRedshiftShop, openSnowflakeShop, redshiftManner, startWarehouse, type WarehouseShop } from './warehouses-world.ts'
import { openShop, SECRET } from './world.ts'

const warehouse = async (engine: 'snowflake' | 'bigquery' | 'databricks' | 'redshift', fake: { close(): Promise<void> }, shop: WarehouseShop): Promise<ChangesGround> => {
  const { settings, password } = shop.connections.warehouse!
  return {
    ...shop, engine, run: (text) => shop.run(text), grant: (table) => shop.grant(table), makeSchema: (name) => shop.makeSchema(name),
    renameColumn: (table, from, to) => `alter table ${shop.t(table)} rename column ${shop.q(from)} to ${shop.q(to)}`,
    addColumn: (table, column, type) => `alter table ${shop.t(table)} add column ${shop.q(column)} ${type}`,
    look: async () => ({ engine, tables: (await contentsFor(engine, { settings, password })).tables }),
    describe: (tables) => describedFor(engine, { settings, password }, tables), hasSmallLetters: engine === 'databricks' || engine === 'redshift',
    close: async () => { await shop.close(); await fake.close() },
  }
}

sourceChangesTests('PostgreSQL', async () => {
  const shop = await openShop()
  const { q, t, rename, is: _, ...manner } = redshiftManner
  return {
    ...manner, q, t, rename, types: { ...manner.types, amount: 'numeric(38, 2)', net: 'numeric(10, 2)', long: 'text', photo: 'bytea' }, engine: 'postgresql',
    retype: (table, column, type) => `alter table ${t(table)} alter column ${q(column)} type ${type} using ${q(column)}::text::${type}`,
    renameColumn: (table, from, to) => `alter table ${t(table)} rename column ${q(from)} to ${q(to)}`,
    addColumn: (table, column, type) => `alter table ${t(table)} add column ${q(column)} ${type}`,
    run: (text) => shop.admin.query(text), grant: (table) => shop.admin.query(`grant select on ${t(table)} to ${shop.reader}`),
    makeSchema: (name) => shop.admin.query(`create schema ${q(name)}; grant usage on schema ${q(name)} to ${shop.reader}`),
    look: async () => ({ engine: 'postgresql', tables: (await contentsFor('postgresql', { settings: shop.settings, password: SECRET })).tables }),
    describe: (tables) => describedFor('postgresql', { settings: shop.settings, password: SECRET }, tables),
    close: () => shop.close(),
  }
})
sourceChangesTests('Snowflake', async () => { const fake = await startWarehouse.snowflake(); return warehouse('snowflake', fake, await openSnowflakeShop(fake)) })
sourceChangesTests('Databricks', async () => { const fake = await startWarehouse.databricks(); return warehouse('databricks', fake, await openDatabricksShop(fake)) })
sourceChangesTests('BigQuery', async () => { const fake = await startWarehouse.bigquery(); return warehouse('bigquery', fake, await openBigQueryShop(fake)) })
sourceChangesTests('Amazon Redshift', async () => { const fake = await startWarehouse.redshift(); return warehouse('redshift', fake, await openRedshiftShop(fake)) })
