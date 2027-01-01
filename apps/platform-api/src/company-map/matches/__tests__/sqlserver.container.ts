/** ONE-3 (#2443): the lists of a match in a real SQL Server: `bun run test:databases sqlserver`. */
import { openSqlServerShop } from '../../../../../../packages/agent-runtime/src/connectors/sql/__tests__/sqlserver-world.ts'
import { startSqlServer } from '../../../../../../packages/agent-runtime/src/testing/sqlserver.ts'
import { listTests } from './systems-lists.ts'

const q = (name: string) => `[${name}]`
const t = (table: string) => table.split('.').map(q).join('.')
listTests('sqlserver', { datetime: 'datetime', datetime2: 'datetime2(7)', datetimeoffset: 'datetimeoffset(7)', date: 'date' }, async () => {
  const machine = await startSqlServer()
  const shop = await openSqlServerShop(machine)
  return {
    shop: { ...shop, q, t, types: { text: 'nvarchar(100)', int: 'int', amount: 'decimal(38, 2)' } as never, makeSchema: (name) => shop.run(`create schema ${name}`), grant: (table) => shop.run(`grant select on ${t(table)} to ${shop.reader}`) },
    close: () => machine.stop(),
  }
})
