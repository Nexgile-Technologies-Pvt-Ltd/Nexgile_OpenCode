/** On a real MySQL, MariaDB or Oracle: `bun run test:databases`. */
import { expect, test } from 'bun:test'
import { makeOddCompany, startDatabase, type TestSystem } from '@nexgile/agent-runtime/testing'
import { expectNothingLostOrTwice } from './killed.ts'

export function killedReadsTest(system: TestSystem): void {
  test('killed at any place while 50 runs read a database: nothing is lost, and nothing happens twice', async () => {
    const server = await startDatabase(system)
    const company = await makeOddCompany(system, server)
    try {
      const { t, types, admin } = company
      const orders = t('sales', 'to_settle')
      await admin.run(`create table ${orders} (order_no ${types.int} primary key, amount ${types.amount} not null)`)
      await company.insert('sales', 'to_settle', Array.from({ length: 50 }, (_, index) => [index + 1, index + 1.25]))
      await company.grantRead('sales', 'to_settle')
      const { hostname, port, pathname } = new URL(company.urlOf('reads'))
      await expectNothingLostOrTwice({
        settings: { system, host: hostname, port: Number(port), database: decodeURIComponent(pathname.slice(1)), user: company.user('reads'), tls: 'off' },
        password: company.password,
        // it goes through 256,000 rows for the second part
        query: `select o.amount as ${system === 'oracle' ? '"amount"' : 'amount'} from ${orders} o where o.order_no = :orderNo and (select count(*) from ${t('sales', 'big')} where mostly like '%x%') = 0`,
        amountOf: (orderNo) => `${orderNo}.25`,
      })
      expect(await company.count('sales', 'to_settle')).toBeDefined()
    } finally {
      await company.close()
      await server.stop()
    }
  }, 480_000)
}
