import { SQL } from 'bun'
import { expect, test } from 'bun:test'
import { createTestDatabase } from '@nexgile/db/src/testing.ts'
import { expectNothingLostOrTwice } from './killed.ts'

test('killed at any place while 50 runs read a database: nothing is lost, and nothing happens twice', async () => {
  const database = await createTestDatabase({ migrate: false, report: false })
  const login = `nexgile_test_orders_${crypto.randomUUID().slice(0, 8)}`
  const owner = new SQL(database.url, { max: 1 })
  try {
    await owner.unsafe(`create table orders (order_no int primary key, amount numeric(12, 2) not null); insert into orders select n, n + 0.25 from generate_series(1, 50) n; create role ${login} login password 'made-up-password'; grant select on orders to ${login}`)
    const { hostname, port, pathname } = new URL(database.url)
    await expectNothingLostOrTwice({
      settings: { system: 'postgresql', host: hostname, port: Number(port || 5432), database: pathname.slice(1), user: login, tls: 'off' },
      password: 'made-up-password',
      query: 'select o.amount from orders o where o.order_no = :orderNo and (select count(*) from generate_series(1, 300000)) > 0',
      amountOf: (orderNo) => `${orderNo}.25`,
    })
    expect((await owner<{ rows: number }[]>`select count(*)::int as rows from orders`)[0]!.rows).toBe(50)
  } finally {
    await owner.unsafe(`drop owned by ${login}; drop role ${login}`)
    await owner.close()
    await database.drop()
  }
}, 240_000)
