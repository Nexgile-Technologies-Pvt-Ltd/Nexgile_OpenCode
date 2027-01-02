/** Questions by chance over the made-up Snowflake, Databricks, BigQuery and Redshift (infra/dev/fake-warehouses) beside a PostgreSQL, on the whole way of Cowork (by-chance.ts). */
import { openBigQueryShop, openDatabricksShop, openRedshiftShop, openSnowflakeShop, startWarehouse, type WarehouseShop } from '../../../../../../packages/agent-runtime/src/connectors/sql/__tests__/warehouses-world.ts'
import type { AnyShop } from '../../../data-connections/__tests__/systems-tests.ts'
import { type ChanceShop, chanceTests, shopOf } from './by-chance.ts'

const QUESTIONS = Number(process.env.TEST_CHANCE_QUESTIONS ?? 100)
const opened = async (system: Parameters<typeof shopOf>[0], shop: WarehouseShop, end: () => Promise<unknown>): Promise<ChanceShop> => {
  const own = await shopOf(system, { ...shop, grant: (table: string) => shop.grant(table) } as unknown as AnyShop)
  return { ...own, close: async () => { await own.close(); await end() } }
}
const nothing = async (): Promise<undefined> => undefined

chanceTests('a Snowflake, a Databricks and a PostgreSQL', async () => {
  const [one, other] = await Promise.all([startWarehouse.snowflake(), startWarehouse.databricks()])
  return { crm: await opened('snowflake', await openSnowflakeShop(one), () => one.close()), support: await opened('databricks', await openDatabricksShop(other), () => other.close()), close: nothing }
}, QUESTIONS)
chanceTests('a BigQuery, a Redshift and a PostgreSQL', async () => {
  const [one, other] = await Promise.all([startWarehouse.bigquery(), startWarehouse.redshift()])
  return { crm: await opened('bigquery', await openBigQueryShop(one), () => one.close()), support: await opened('redshift', await openRedshiftShop(other), () => other.close()), close: nothing }
}, QUESTIONS)
