/** Questions that a model asks, on the made-up warehouses (infra/dev/fake-warehouses). */
import { askedReadTests, askedShopOf } from './asked-read-tests.ts'
import { openBigQueryShop, openDatabricksShop, openRedshiftShop, openSnowflakeShop, startWarehouse } from './warehouses-world.ts'

askedReadTests('snowflake', async () => { const fake = await startWarehouse.snowflake(); return askedShopOf(await openSnowflakeShop(fake), () => fake.close()) })
askedReadTests('databricks', async () => { const fake = await startWarehouse.databricks(); return askedShopOf(await openDatabricksShop(fake), () => fake.close()) })
askedReadTests('bigquery', async () => { const fake = await startWarehouse.bigquery(); return askedShopOf(await openBigQueryShop(fake), () => fake.close()) })
askedReadTests('redshift', async () => { const fake = await startWarehouse.redshift(); return askedShopOf(await openRedshiftShop(fake), () => fake.close()) })
