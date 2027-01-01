/** CMP-8 (#2440): planted changes in a real PostgreSQL, and in the made-up Snowflake, Databricks, BigQuery and Redshift (infra/dev/fake-warehouses). */
import { openBigQueryShop, openDatabricksShop, openRedshiftShop, openSnowflakeShop, startWarehouse, type WarehouseShop } from '../../../../../../packages/agent-runtime/src/connectors/sql/__tests__/warehouses-world.ts'
import { openShop } from '../../../data-connections/__tests__/data-world.ts'
import type { AnyShop } from '../../../data-connections/__tests__/systems-tests.ts'
import { plantedShop, plantedTests } from './planted.ts'

plantedTests('postgresql', async () => {
  const shop = await openShop()
  const q = (name: string) => `"${name}"`
  const t = (table: string) => table.split('.').map(q).join('.')
  return {
    run: async (sql) => (await shop.admin.query(sql)).rows as Array<Record<string, unknown>>, q, t, grant: (table) => shop.admin.query(`grant select on ${t(table)} to ${shop.reader}`), makeSchema: async () => undefined, close: shop.close, body: (name) => shop.body({ name: `postgresql ${name}` }),
    types: { text: 'varchar(100)', amount: 'numeric(38, 2)', int: 'int', day: 'date', local: 'timestamp', moment: 'timestamptz' },
  }
})
const made = (fake: { close(): Promise<void> }, shop: WarehouseShop, title: string) => ({ ...plantedShop({ ...shop, grant: (table: string) => shop.grant(table) } as unknown as AnyShop, title), close: async () => { await shop.close(); await fake.close() } })
plantedTests('snowflake', async () => { const fake = await startWarehouse.snowflake(); return made(fake, await openSnowflakeShop(fake), 'snowflake') })
plantedTests('databricks', async () => { const fake = await startWarehouse.databricks(); return made(fake, await openDatabricksShop(fake), 'databricks') })
plantedTests('bigquery', async () => { const fake = await startWarehouse.bigquery(); return made(fake, await openBigQueryShop(fake), 'bigquery') })
plantedTests('redshift', async () => { const fake = await startWarehouse.redshift(); return made(fake, await openRedshiftShop(fake), 'redshift') })
