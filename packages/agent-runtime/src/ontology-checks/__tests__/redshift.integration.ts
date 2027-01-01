/** Conditions and formulas over rows, whole questions and key rules, on a made-up Redshift (infra/dev/fake-warehouses/redshift.ts). */
import { openedOver, openRedshiftShop, startWarehouse } from '../../connectors/sql/__tests__/warehouses-world.ts'
import { askedTests } from './asked-tests.ts'
import { keyRuleTests } from './key-rules-tests.ts'
import { keySqlTests } from './key-sql-tests.ts'
import { type MeaningsServer, meaningTests } from './meanings-tests.ts'
import { storedReaderTests } from './stored-reader-tests.ts'
import { partsTests } from './parts-tests.ts'

const place = async (): Promise<MeaningsServer> => {
  const fake = await startWarehouse.redshift()
  const shop = await openRedshiftShop(fake)
  await fake.run(`alter default privileges in schema shop grant select on tables to ${shop.reader}`)
  // without this no name keeps its capitals
  return { url: () => openedOver(shop.connections.warehouse!), schema: 'shop', run: (statement) => fake.run(`set enable_case_sensitive_identifier to true; ${statement}`), close: async () => { await shop.close(); await fake.close() } }
}
meaningTests('redshift', place)
askedTests('redshift', place)
keyRuleTests('redshift', place, null)
keySqlTests('redshift', place, 500)
storedReaderTests('redshift', place)
partsTests('redshift', place, 50)
