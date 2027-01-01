/** CMP-8 (#2440): planted changes in a real SQL Server: `bun run test:databases sqlserver`. */
import { openSqlServerShop } from '../../../../../../packages/agent-runtime/src/connectors/sql/__tests__/sqlserver-world.ts'
import { startSqlServer } from '../../../../../../packages/agent-runtime/src/testing/sqlserver.ts'
import type { AnyShop } from '../../../data-connections/__tests__/systems-tests.ts'
import { plantedShop, plantedTests } from './planted.ts'

const q = (name: string) => `[${name}]`
const t = (table: string) => table.split('.').map(q).join('.')
plantedTests('sqlserver', async () => {
  const machine = await startSqlServer()
  const shop = await openSqlServerShop(machine)
  const types = { text: 'nvarchar(100)', int: 'int', amount: 'decimal(38, 2)', day: 'date', local: 'datetime2', moment: 'datetimeoffset' }
  const grant = (table: string) => shop.run(`grant select on ${t(table)} to ${shop.reader}`)
  return { ...plantedShop({ ...shop, q, t, types, grant, makeSchema: (name: string) => shop.run(`create schema ${name}`) } as unknown as AnyShop, 'sqlserver'), close: async () => { await shop.close(); await machine.stop() } }
})
