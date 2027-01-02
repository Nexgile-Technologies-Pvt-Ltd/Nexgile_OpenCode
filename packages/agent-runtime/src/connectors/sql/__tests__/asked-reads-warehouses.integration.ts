/** Questions that a model asks, on the made-up warehouses (infra/dev/fake-warehouses). */
import { type AskedShop, askedReadTests, askedShopOf } from './asked-read-tests.ts'
import { reachTests } from './reach-tests.ts'
import { openBigQueryShop, openDatabricksShop, openRedshiftShop, openSnowflakeShop, startWarehouse } from './warehouses-world.ts'

const SHOPS = {
  snowflake: async () => { const fake = await startWarehouse.snowflake(); return askedShopOf(await openSnowflakeShop(fake), () => fake.close()) },
  databricks: async () => { const fake = await startWarehouse.databricks(); return askedShopOf(await openDatabricksShop(fake), () => fake.close()) },
  bigquery: async () => { const fake = await startWarehouse.bigquery(); return askedShopOf(await openBigQueryShop(fake), () => fake.close()) },
  redshift: async () => { const fake = await startWarehouse.redshift(); return askedShopOf(await openRedshiftShop(fake), () => fake.close()) },
} satisfies Record<string, () => Promise<AskedShop>>
for (const [system, open] of Object.entries(SHOPS) as Array<[keyof typeof SHOPS, () => Promise<AskedShop>]>) {
  askedReadTests(system, open)
  reachTests(system, open)
}
