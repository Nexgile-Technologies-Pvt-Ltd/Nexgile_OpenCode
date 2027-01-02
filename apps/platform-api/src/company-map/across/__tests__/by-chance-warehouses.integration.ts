/** Questions and numbers by chance over the made-up Snowflake, Databricks, BigQuery and Redshift (infra/dev/fake-warehouses) beside a PostgreSQL, on the whole way of Cowork (by-chance.ts, numbers-by-chance.ts). */
import { openBigQueryShop, openDatabricksShop, openRedshiftShop, openSnowflakeShop, startWarehouse, type WarehouseShop } from '../../../../../../packages/agent-runtime/src/connectors/sql/__tests__/warehouses-world.ts'
import type { AnyShop } from '../../../data-connections/__tests__/systems-tests.ts'
import { type ChanceShop, chanceTests, type OpenShops, shopOf } from './by-chance.ts'
import { numberTests } from './numbers-by-chance.ts'

const QUESTIONS = Number(process.env.TEST_CHANCE_QUESTIONS ?? 100)
const NUMBERS = Number(process.env.TEST_CHANCE_QUESTIONS ?? 30)
const opened = async (system: Parameters<typeof shopOf>[0], shop: WarehouseShop, end: () => Promise<unknown>): Promise<ChanceShop> => {
  const own = await shopOf(system, { ...shop, grant: (table: string) => shop.grant(table) } as unknown as AnyShop)
  return { ...own, close: async () => { await own.close(); await end() } }
}
const nothing = async (): Promise<undefined> => undefined

const pairs: ReadonlyArray<readonly [title: string, open: OpenShops]> = [
  ['a Snowflake, a Databricks and a PostgreSQL', async () => {
    const [one, other] = await Promise.all([startWarehouse.snowflake(), startWarehouse.databricks()])
    return { crm: await opened('snowflake', await openSnowflakeShop(one), () => one.close()), support: await opened('databricks', await openDatabricksShop(other), () => other.close()), close: nothing }
  }],
  ['a BigQuery, a Redshift and a PostgreSQL', async () => {
    const [one, other] = await Promise.all([startWarehouse.bigquery(), startWarehouse.redshift()])
    return { crm: await opened('bigquery', await openBigQueryShop(one), () => one.close()), support: await opened('redshift', await openRedshiftShop(other), () => other.close()), close: nothing }
  }],
]
for (const [title, open] of pairs) {
  chanceTests(title, open, QUESTIONS)
  chanceTests(`${title}, for somebody who gets only some rows of each`, open, Math.ceil(QUESTIONS / 2), { seesSome: true, hides: true })
  chanceTests(`${title}, with strange values`, open, Math.ceil(QUESTIONS / 2), { odd: 'all' })
  chanceTests(`${title}, with amounts of 14 digits`, open, Math.ceil(QUESTIONS / 2), { odd: 'large' })
  chanceTests(`${title}, with strange days`, open, Math.ceil(QUESTIONS / 2), { odd: 'days' })
  chanceTests(`${title}, with wide numbers`, open, Math.ceil(QUESTIONS / 2), { odd: 'wide' })
  chanceTests(`${title}, with cents and thousands`, open, Math.ceil(QUESTIONS / 2), { isKept: true })
  chanceTests(`${title}, with an exchange rate in each row`, open, Math.ceil(QUESTIONS / 2), { isRated: true })
  chanceTests(`${title}, with customers whom only a match knows`, open, Math.ceil(QUESTIONS / 2), { matched: 'crm' })
  numberTests(title, open, NUMBERS)
}
