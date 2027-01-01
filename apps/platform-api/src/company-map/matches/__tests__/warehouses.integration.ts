/** ONE-3 (#2443): the lists of a match in the made-up Snowflake, Databricks, BigQuery and Redshift (infra/dev/fake-warehouses). */
import { openBigQueryShop, openDatabricksShop, openRedshiftShop, openSnowflakeShop, startWarehouse, type WarehouseShop } from '../../../../../../packages/agent-runtime/src/connectors/sql/__tests__/warehouses-world.ts'
import type { AnyShop } from '../../../data-connections/__tests__/systems-tests.ts'
import { listTests } from './systems-lists.ts'

const opened = async (fake: { close(): Promise<void> }, shop: WarehouseShop) => ({ shop: { ...shop, grant: (table: string) => shop.grant(table) } as unknown as AnyShop, close: () => fake.close() })

listTests('snowflake', { timestamp_ntz: 'timestamp_ntz', timestamp_tz: 'timestamp_tz', date: 'date' }, async () => { const fake = await startWarehouse.snowflake(); return opened(fake, await openSnowflakeShop(fake)) })
listTests('databricks', { timestamp: 'timestamp', date: 'date' }, async () => { const fake = await startWarehouse.databricks(); return opened(fake, await openDatabricksShop(fake)) })
listTests('bigquery', { timestamp: 'timestamp', datetime: 'datetime', date: 'date' }, async () => { const fake = await startWarehouse.bigquery(); return opened(fake, await openBigQueryShop(fake)) })
listTests('redshift', { timestamp: 'timestamp', timestamptz: 'timestamptz', date: 'date' }, async () => { const fake = await startWarehouse.redshift(); return opened(fake, await openRedshiftShop(fake)) })
