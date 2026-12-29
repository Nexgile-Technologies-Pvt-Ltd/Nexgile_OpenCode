/** On a real MongoDB: `bun run test:databases mongodb` (DAT-3, #2005). */
import { expect, test } from 'bun:test'
import { Decimal128, startMongo } from '@nexgile/agent-runtime/testing/servers'
import { expectNothingLostOrTwice } from './killed.ts'

test('killed at any place while 50 runs read a database: nothing is lost, and nothing happens twice', async () => {
  const server = await startMongo()
  const [name, user, password] = [`orders_${crypto.randomUUID().slice(0, 8)}`, `reads_${crypto.randomUUID().slice(0, 8)}`, crypto.randomUUID()]
  const orders = server.admin.db(name).collection<{ _id: number; amount: Decimal128 }>('to_settle')
  try {
    await orders.insertMany(Array.from({ length: 50 }, (_, index) => ({ _id: index + 1, amount: Decimal128.fromString(`${index + 1}.25`) })))
    await server.admin.db('admin').command({ createUser: user, pwd: password, roles: [{ role: 'read', db: name }] })
    await expectNothingLostOrTwice({
      settings: { system: 'mongodb', host: server.host, port: server.port, database: name, user, tls: 'off' },
      password,
      query: { table: 'to_settle', columns: { amount: 'amount' }, where: [{ column: '_id', is: 'equals', value: '${input.orderNo}' }] },
      amountOf: (orderNo) => `${orderNo}.25`,
    })
    expect(await orders.countDocuments()).toBe(50)
  } finally {
    await server.admin.db(name).dropDatabase()
    await server.admin.db('admin').command({ dropUser: user })
    await server.stop()
  }
}, 480_000)
