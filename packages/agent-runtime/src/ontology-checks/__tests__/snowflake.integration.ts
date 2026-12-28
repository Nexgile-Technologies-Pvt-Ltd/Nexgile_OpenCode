/** Conditions and formulas over rows on a made-up Snowflake (infra/dev/fake-warehouses/snowflake.ts). */
import { openedOver, openSnowflakeShop, startWarehouse } from '../../connectors/sql/__tests__/warehouses-world.ts'
import { meaningTests } from './meanings-tests.ts'

meaningTests('snowflake', async () => {
  const fake = await startWarehouse.snowflake()
  const shop = await openSnowflakeShop(fake)
  await fake.run(`grant select on future tables in schema "shop" to role ${shop.reader}`)
  return { url: () => openedOver(shop.connections.warehouse!), schema: 'shop', run: (statement) => fake.run(statement), close: async () => { await shop.close(); await fake.close() } }
})
