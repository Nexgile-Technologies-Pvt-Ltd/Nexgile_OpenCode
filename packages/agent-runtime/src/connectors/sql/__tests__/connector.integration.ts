/** The tests of every connector, against a real PostgreSQL with a proxy before it. */
import { describe } from 'bun:test'
import type { JsonObject } from '../../../contracts/index.ts'
import { connectorTests } from '../../../testing/index.ts'
import { startProxy } from '../../../testing/proxy.ts'
import { SECRET, callOf, openShop } from './world.ts'

const RECORD: JsonObject = { type: 'object', properties: { id: { type: 'string' }, name: { type: 'string' } }, required: ['id', 'name'] }

describe('the connector for databases on PostgreSQL', () => {
  connectorTests(async () => {
    const shop = await openShop()
    await shop.admin.query(`create table shop.people (id text primary key, name text, internal text); insert into shop.people values ('r-1', 'Ada ✓ 你好', 'secret'); grant select on shop.people to ${shop.reader}`)
    const proxy = await startProxy({ host: shop.settings.host, port: shop.settings.port! }, Buffer.from('declare nexgile_read'))
    shop.connections.people = { settings: { ...shop.settings, host: '127.0.0.1', port: proxy.port }, password: SECRET }
    return {
      connector: shop.connector,
      read: (id) => callOf({ table: 'shop.people', columns: { id: 'id', name: 'name', internal: 'internal' }, where: [{ column: 'id', is: 'equals', value: '${input.id}' }], limit: 5 }, { id }, { connection: 'people', outputSchema: RECORD }),
      write: null,
      knowsKeys: false,
      foreignOperation: { method: 'GET', path: '/people' },
      records: async () => (await shop.admin.query<{ id: string }>('select id from shop.people order by id')).rows.map(({ id }) => id),
      calls: () => Promise.resolve(proxy.reads()),
      fault: (kind) => proxy.fault(kind),
      secret: SECRET,
      async close() {
        await proxy.close()
        await shop.close()
      },
    }
  })
})
