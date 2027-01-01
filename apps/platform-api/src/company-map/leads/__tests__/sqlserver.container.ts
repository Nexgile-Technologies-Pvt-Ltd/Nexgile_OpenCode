/** ONE-5 (#2445): what two systems say, where one of them is a real SQL Server: `bun run test:databases sqlserver`. */
import { openSqlServerShop } from '../../../../../../packages/agent-runtime/src/connectors/sql/__tests__/sqlserver-world.ts'
import { startSqlServer } from '../../../../../../packages/agent-runtime/src/testing/sqlserver.ts'
import { differTests } from './systems-differ.ts'

const q = (name: string) => `[${name}]`
const t = (table: string) => table.split('.').map(q).join('.')
differTests('sqlserver', async () => {
  const machine = await startSqlServer()
  const shop = await openSqlServerShop(machine)
  return {
    shop: { ...shop, q, t, types: { text: 'nvarchar(100)', int: 'int', amount: 'decimal(38, 2)', moment: 'datetimeoffset' } as never, makeSchema: (name) => shop.run(`create schema ${name}`), grant: (table) => shop.run(`grant select on ${t(table)} to ${shop.reader}`) },
    close: () => machine.stop(),
  }
})
