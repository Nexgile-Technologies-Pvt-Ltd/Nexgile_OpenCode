/** ACR-3 (#2458): one question over two sources, where one of them is the made-up Snowflake, Databricks, BigQuery or Redshift (infra/dev/fake-warehouses). */
import { openBigQueryShop, openDatabricksShop, openRedshiftShop, openSnowflakeShop, startWarehouse, type WarehouseShop } from '../../../../../../packages/agent-runtime/src/connectors/sql/__tests__/warehouses-world.ts'
import type { AnyShop } from '../../../data-connections/__tests__/systems-tests.ts'
import { acrossTests } from './systems-across.ts'

const opened = async (fake: { close(): Promise<void> }, shop: WarehouseShop) => ({ shop: { ...shop, grant: (table: string) => shop.grant(table) } as unknown as AnyShop, close: () => fake.close() })

acrossTests('snowflake', async () => { const fake = await startWarehouse.snowflake(); return opened(fake, await openSnowflakeShop(fake)) })
acrossTests('databricks', async () => { const fake = await startWarehouse.databricks(); return opened(fake, await openDatabricksShop(fake)) })
acrossTests('bigquery', async () => { const fake = await startWarehouse.bigquery(); return opened(fake, await openBigQueryShop(fake)) })
acrossTests('redshift', async () => { const fake = await startWarehouse.redshift(); return opened(fake, await openRedshiftShop(fake)) })
