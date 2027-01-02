/** ACR-3 (#2458): one question over two sources, where one of them is a real SQL Server: `bun run test:databases sqlserver`. */
import { openSqlServerShop } from '../../../../../../packages/agent-runtime/src/connectors/sql/__tests__/sqlserver-world.ts'
import { startSqlServer, type TestSqlServer } from '../../../../../../packages/agent-runtime/src/testing/sqlserver.ts'
import type { AnyShop } from '../../../data-connections/__tests__/systems-tests.ts'
import { chanceTests, type OpenShops, shopOf } from './by-chance.ts'
import { middleTests } from './middle-by-chance.ts'
import { numberTests } from './numbers-by-chance.ts'
import { acrossTests } from './systems-across.ts'

const q = (name: string) => `[${name}]`
const t = (table: string) => table.split('.').map(q).join('.')
const open = async (machine: TestSqlServer): Promise<AnyShop> => {
  const shop = await openSqlServerShop(machine)
  return { ...shop, q, t, types: { text: 'nvarchar(100)', int: 'int', amount: 'decimal(38, 2)', moment: 'datetimeoffset' } as never, makeSchema: (name: string) => shop.run(`create schema ${name}`), grant: (table: string) => shop.run(`grant select on ${t(table)} to ${shop.reader}`) } as unknown as AnyShop
}
acrossTests('sqlserver', async () => {
  const machine = await startSqlServer()
  return { shop: await open(machine), close: () => machine.stop() }
})

const two: OpenShops = async () => {
  const machine = await startSqlServer()
  return { crm: await shopOf('sqlserver', await open(machine)), support: await shopOf('sqlserver', await open(machine)), close: () => machine.stop() }
}
chanceTests('two SQL Server databases and a PostgreSQL', two, Number(process.env.TEST_CHANCE_QUESTIONS ?? 150))
chanceTests('two SQL Server databases and a PostgreSQL, for somebody who gets only some rows of each', two, Number(process.env.TEST_CHANCE_QUESTIONS ?? 80), { seesSome: true, hides: true })
chanceTests('two SQL Server databases and a PostgreSQL, with strange values', two, Number(process.env.TEST_CHANCE_QUESTIONS ?? 80), { odd: 'plain' })
chanceTests('two SQL Server databases and a PostgreSQL, with amounts of 14 digits', two, Number(process.env.TEST_CHANCE_QUESTIONS ?? 80), { odd: 'large' })
chanceTests('two SQL Server databases and a PostgreSQL, with strange days', two, Number(process.env.TEST_CHANCE_QUESTIONS ?? 80), { odd: 'days' })
chanceTests('two SQL Server databases and a PostgreSQL, with wide numbers', two, Number(process.env.TEST_CHANCE_QUESTIONS ?? 80), { odd: 'wide' })
chanceTests('two SQL Server databases and a PostgreSQL, with cents and thousands', two, Number(process.env.TEST_CHANCE_QUESTIONS ?? 80), { isKept: true })
chanceTests('two SQL Server databases and a PostgreSQL, with an exchange rate in each row', two, Number(process.env.TEST_CHANCE_QUESTIONS ?? 80), { isRated: true })
chanceTests('two SQL Server databases and a PostgreSQL, with customers whom only a match knows', two, Number(process.env.TEST_CHANCE_QUESTIONS ?? 80), { matched: 'erp' })
middleTests('two SQL Server databases and a PostgreSQL', two)
numberTests('two SQL Server databases and a PostgreSQL', two, Number(process.env.TEST_CHANCE_QUESTIONS ?? 40), { ignoresCase: true })
