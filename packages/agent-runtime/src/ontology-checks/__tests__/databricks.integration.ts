/** Conditions and formulas over rows, whole questions and key rules, on a made-up Databricks (infra/dev/fake-warehouses/databricks.ts). */
import { openDatabricksShop, openedOver, startWarehouse } from '../../connectors/sql/__tests__/warehouses-world.ts'
import { askedTests } from './asked-tests.ts'
import { keyRuleTests } from './key-rules-tests.ts'
import { keySqlTests } from './key-sql-tests.ts'
import { type MeaningsServer, meaningTests } from './meanings-tests.ts'
import { storedReaderTests } from './stored-reader-tests.ts'
import { partsTests } from './parts-tests.ts'

const place = async (): Promise<MeaningsServer> => {
  const fake = await startWarehouse.databricks()
  const shop = await openDatabricksShop(fake)
  await fake.run(`grant select on schema \`${fake.catalog}\`.\`shop\` to \`${shop.reader}\``)
  return { url: () => openedOver(shop.connections.warehouse!), schema: 'shop', run: (statement) => fake.run(statement), close: async () => { await shop.close(); await fake.close() } }
}
meaningTests('databricks', place)
askedTests('databricks', place)
keyRuleTests('databricks', place, null)
keySqlTests('databricks', place, 500)
storedReaderTests('databricks', place)
partsTests('databricks', place, 50)
