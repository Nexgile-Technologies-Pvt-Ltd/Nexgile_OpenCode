/** ACR-3 (#2458): one question over two sources, where one of them is a real SQL Server: `bun run test:databases sqlserver`. */
import { openSqlServerShop } from '../../../../../../packages/agent-runtime/src/connectors/sql/__tests__/sqlserver-world.ts'
import { startSqlServer } from '../../../../../../packages/agent-runtime/src/testing/sqlserver.ts'
import { bodyOf } from '../../../data-connections/__tests__/systems-tests.ts'
import { type ChanceShop, chanceTests } from './by-chance.ts'
import { acrossTests } from './systems-across.ts'

const q = (name: string) => `[${name}]`
const t = (table: string) => table.split('.').map(q).join('.')
acrossTests('sqlserver', async () => {
  const machine = await startSqlServer()
  const shop = await openSqlServerShop(machine)
  return {
    shop: { ...shop, q, t, types: { text: 'nvarchar(100)', int: 'int', amount: 'decimal(38, 2)', moment: 'datetimeoffset' } as never, makeSchema: (name) => shop.run(`create schema ${name}`), grant: (table) => shop.run(`grant select on ${t(table)} to ${shop.reader}`) },
    close: () => machine.stop(),
  }
})

chanceTests('two SQL Server databases and a PostgreSQL', async () => {
  const machine = await startSqlServer()
  const open = async (): Promise<ChanceShop> => {
    const shop = await openSqlServerShop(machine)
    await shop.run('create schema sales')
    return { system: 'sqlserver', run: (text) => shop.run(text), body: (name) => bodyOf(shop.connections.warehouse!, name), grant: (table) => shop.run(`grant select on ${t(table)} to ${shop.reader}`), close: () => shop.close() }
  }
  return { crm: await open(), support: await open(), close: () => machine.stop() }
}, Number(process.env.TEST_CHANCE_QUESTIONS ?? 150))
