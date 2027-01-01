/** Conditions and formulas over rows, whole questions and key rules, on a made-up BigQuery (infra/dev/fake-warehouses/bigquery.ts). */
import { openBigQueryShop, openedOver, startWarehouse } from '../../connectors/sql/__tests__/warehouses-world.ts'
import { askedTests } from './asked-tests.ts'
import { keyRuleTests } from './key-rules-tests.ts'
import { keySqlTests } from './key-sql-tests.ts'
import { type MeaningsServer, meaningTests } from './meanings-tests.ts'
import { storedReaderTests } from './stored-reader-tests.ts'
import { partsTests } from './parts-tests.ts'

const place = async (): Promise<MeaningsServer> => {
  const fake = await startWarehouse.bigquery()
  const shop = await openBigQueryShop(fake)
  return { url: () => openedOver(shop.connections.warehouse!), schema: 'shop', run: async (statement) => {
    const made = await fake.run(statement)
    // a right on a data set holds for each table of it, also one that comes later
    if (/^create table/i.test(statement)) await fake.run(`grant \`roles/bigquery.dataViewer\` on schema shop to "serviceAccount:${shop.reader}"`)
    return made
  }, close: async () => { await shop.close(); await fake.close() } }
}
meaningTests('bigquery', place)
askedTests('bigquery', place)
keyRuleTests('bigquery', place, null)
keySqlTests('bigquery', place, 500)
storedReaderTests('bigquery', place)
partsTests('bigquery', place, 50)
