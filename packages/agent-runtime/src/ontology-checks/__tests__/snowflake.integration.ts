/** Conditions and formulas over rows, whole questions and key rules, on a made-up Snowflake (infra/dev/fake-warehouses/snowflake.ts). */
import { openedOver, openSnowflakeShop, startWarehouse } from '../../connectors/sql/__tests__/warehouses-world.ts'
import { askedTests } from './asked-tests.ts'
import { keyRuleTests } from './key-rules-tests.ts'
import { keySqlTests } from './key-sql-tests.ts'
import { type MeaningsServer, meaningTests } from './meanings-tests.ts'
import { storedReaderTests } from './stored-reader-tests.ts'
import { partsTests } from './parts-tests.ts'

const place = async (): Promise<MeaningsServer> => {
  const fake = await startWarehouse.snowflake()
  const shop = await openSnowflakeShop(fake)
  await fake.run(`grant select on future tables in schema "shop" to role ${shop.reader}`)
  return { url: () => openedOver(shop.connections.warehouse!), schema: 'shop', run: (statement) => fake.run(statement), close: async () => { await shop.close(); await fake.close() } }
}
meaningTests('snowflake', place)
askedTests('snowflake', place)
keyRuleTests('snowflake', place, null)
keySqlTests('snowflake', place, 500)
storedReaderTests('snowflake', place)
partsTests('snowflake', place, 50)
