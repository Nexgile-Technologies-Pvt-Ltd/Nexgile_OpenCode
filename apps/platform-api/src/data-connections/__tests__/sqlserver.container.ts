/** WIS-4 (#2366): a real SQL Server in a container, asked over the platform: `bun run test:databases sqlserver`. */
import { openSqlServerShop } from '../../../../../packages/agent-runtime/src/connectors/sql/__tests__/sqlserver-world.ts'
import { startSqlServer } from '../../../../../packages/agent-runtime/src/testing/sqlserver.ts'
import { systemTests } from './systems-tests.ts'

systemTests('sqlserver', async () => {
  const machine = await startSqlServer()
  const shop = await openSqlServerShop(machine)
  const q = (name: string) => `[${name}]`
  const t = (table: string) => table.split('.').map(q).join('.')
  return {
    shop: {
      ...shop, q, t, types: { text: 'nvarchar(100)', int: 'int', amount: 'decimal(38, 2)' } as never,
      makeSchema: (name) => shop.run(`create schema ${name}`), grant: (table) => shop.run(`grant select on ${t(table)} to ${shop.reader}`),
    },
    close: () => machine.stop(),
  }
})
