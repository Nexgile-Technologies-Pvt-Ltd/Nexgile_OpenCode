/** Questions that a model asks, on a real PostgreSQL. */
import { type AskedShop, askedReadTests } from './asked-read-tests.ts'
import { reachTests } from './reach-tests.ts'
import { openShop } from './world.ts'

const open = async (): Promise<AskedShop> => {
  const shop = await openShop()
  const q = (name: string) => `"${name}"`
  const t = (table: string) => table.split('.').map(q).join('.')
  return {
    system: 'postgresql', connector: shop.connector, connections: shop.connections, q, t, run: (statement) => shop.admin.query(statement), grant: (table) => shop.admin.query(`grant select on ${t(table)} to ${shop.reader}`),
    rename: (table, name) => `alter table ${t(table)} rename to ${q(name)}`, close: () => shop.close(),
  }
}
askedReadTests('postgresql', open, 1_200)
reachTests('postgresql', open)
