/** Conditions and formulas over rows on a made-up Databricks (infra/dev/fake-warehouses/databricks.ts). */
import { openDatabricksShop, openedOver, startWarehouse } from '../../connectors/sql/__tests__/warehouses-world.ts'
import { meaningTests } from './meanings-tests.ts'

meaningTests('databricks', async () => {
  const fake = await startWarehouse.databricks()
  const shop = await openDatabricksShop(fake)
  await fake.run(`grant select on schema \`${fake.catalog}\`.\`shop\` to \`${shop.reader}\``)
  return { url: () => openedOver(shop.connections.warehouse!), schema: 'shop', run: (statement) => fake.run(statement), close: async () => { await shop.close(); await fake.close() } }
})
