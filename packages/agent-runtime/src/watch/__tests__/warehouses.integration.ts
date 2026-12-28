/** Rounds of the watch over a business map that rests on a warehouse. */
import { describe } from 'bun:test'
import { openBigQueryShop, openDatabricksShop, openRedshiftShop, openSnowflakeShop, startWarehouse, type WarehouseShop } from '../../connectors/sql/__tests__/warehouses-world.ts'
import { watchTests, type Ground } from './system-tests.ts'

const over = <Fake extends { close(): Promise<unknown> }>(start: () => Promise<Fake>, open: (fake: Fake) => Promise<WarehouseShop>, more: (shop: WarehouseShop) => Partial<Ground> = () => ({})) => async (): Promise<Ground> => {
  const fake = await start()
  const shop = await open(fake)
  return { shop, stop: () => fake.close(), ...more(shop) }
}

describe('snowflake', () => watchTests(over(startWarehouse.snowflake, openSnowflakeShop)))
describe('databricks', () => watchTests(over(startWarehouse.databricks, openDatabricksShop)))
// one role shows what there is, and another one the rows
describe('bigquery', () => watchTests(over(startWarehouse.bigquery, openBigQueryShop, ({ reader }) => ({
  revoke: (table) => `revoke \`roles/bigquery.metadataViewer\` on schema finance from "serviceAccount:${reader}"; revoke \`roles/bigquery.dataViewer\` on table ${table} from "serviceAccount:${reader}"`,
  giveAgain: `grant \`roles/bigquery.metadataViewer\` on schema finance to "serviceAccount:${reader}"`,
}))))
describe('redshift', () => watchTests(over(startWarehouse.redshift, openRedshiftShop, () => ({ showsAll: true }))))
