/** The small company of `systems-world.ts` in a real MongoDB, as an administrator would prepare it: each document has fields of its own. */
import { randomBytes } from 'node:crypto'
import { Decimal128, type Db, type Document } from 'mongodb'
import type { JsonObject } from '../../../contracts/index.ts'
import type { TestMongo } from '../../../testing/mongo.ts'
import { createSqlConnector, type SqlConnection, type SqlConnector } from '../index.ts'
import type { SettingsOf } from '../settings.ts'

export interface MongoShop {
  /** The database of this world alone, for somebody who may do everything. */
  db: Db
  reader: string
  secret: string
  wrongSecret: string
  settings: SettingsOf<'mongodb'>
  /** The connections of the area `sales`. A test adds its own. */
  connections: Record<string, { settings: JsonObject; password: string }>
  connector: SqlConnector
  /** Another account with these roles. */
  login(name: string, roles: Document[]): Promise<SqlConnection & { user: string }>
  /** A role with these rights, for `login`. */
  role(name: string, privileges: Document[]): Promise<Document>
  close(): Promise<void>
}

export const exact = (text: string): Decimal128 => Decimal128.fromString(text)

export async function openMongoShop(server: TestMongo): Promise<MongoShop> {
  const name = `shop_${randomBytes(4).toString('hex')}`
  const db = server.admin.db(name)
  const newSecret = () => `Pw9 ${randomBytes(9).toString('hex')}/@:%`
  await db.collection<Document>('orders').insertMany([
    { _id: 'r-1', code: 'A', buyer_mail: 'mia@acme.test', country: 'DE', amount: exact('120.00'), price: 99.5, open: true, lines: 2 },
    // the same fields in other sorts, and two that the others do not have
    { _id: 'r-2', code: 'B', buyer_mail: 'mia@acme.test', country: 'AT', amount: 80.1, price: 1, open: false, lines: exact('1'), ship_to: { city: 'Wien', geo: { lat: 48.2 } }, gift: 'yes' },
    { _id: 'r-3', code: 'C', buyer_mail: 'ben@acme.test', country: 'DE', amount: exact('5000.01'), open: true, lines: 7, ship_to: { city: 'Bonn' }, positions: [{ sku: 'P-1', count: 2 }, { sku: 'P-2' }] },
  ] as Document[])
  await db.collection<Document>('tickets').insertMany(Array.from({ length: 40 }, (_, at) => ({ _id: at + 1, owner: (at + 1) % 2 === 0 ? 'mia@acme.test' : 'ben@acme.test', title: `Ticket ${at + 1}` })) as Document[])
  await db.collection<Document>('countries').insertMany([{ _id: 'DE', name: 'Germany' }, { _id: 'AT', name: 'Austria' }] as Document[])
  await db.collection<Document>('hidden').insertOne({ _id: 1, owner: 'nobody' } as Document)
  const accounts: string[] = []
  const roles: string[] = []
  const settingsOf = (user: string) => ({ system: 'mongodb' as const, host: server.host, port: server.port, database: name, user, tls: 'off' as const })
  const login = async (own: string, given: Document[]) => {
    const [user, password] = [`${own}_${randomBytes(3).toString('hex')}`, newSecret()]
    await server.admin.db('admin').command({ createUser: user, pwd: password, roles: given })
    accounts.push(user)
    return { user, settings: settingsOf(user), password }
  }
  const { user: reader, settings, password: secret } = await login('reader', [{ role: 'read', db: name }])
  const connections: MongoShop['connections'] = { warehouse: { settings, password: secret } }
  const connector = createSqlConnector({ connectionOf: (areaId, wanted) => Promise.resolve(areaId === 'sales' ? (connections[wanted] ?? null) : null) })
  return {
    db, reader, secret, wrongSecret: newSecret(), settings, connections, connector, login,
    async role(own, privileges) {
      const role = `${own}_${randomBytes(3).toString('hex')}`
      await server.admin.db('admin').command({ createRole: role, privileges, roles: [] })
      roles.push(role)
      return { role, db: 'admin' }
    },
    async close() {
      connector.close()
      await db.dropDatabase()
      for (const user of accounts) await server.admin.db('admin').command({ dropUser: user })
      for (const role of roles) await server.admin.db('admin').command({ dropRole: role })
    },
  }
}
