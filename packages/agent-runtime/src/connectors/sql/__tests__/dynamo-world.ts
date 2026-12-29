/** The small company of `systems-world.ts` in a DynamoDB: a made-up one, or the program of AWS for a developer's machine behind its signatures and rights. */
import { randomBytes } from 'node:crypto'
import { type DynamoKey, type FakeDynamo, readsOnly } from '../../../../../../infra/dev/fake-warehouses/dynamodb.ts'
import type { JsonObject } from '../../../contracts/index.ts'
import type { Attribute, Item } from '../documents/dynamo-plan.ts'
import { createSqlConnector, type SqlConnector } from '../index.ts'
import type { SettingsOf } from '../settings.ts'

/** A value that JavaScript has no word for: `raw({ N: '120.00' })`. */
class Raw { constructor(readonly attribute: Attribute) {} }
export const raw = (attribute: Attribute): Raw => new Raw(attribute)
export const exact = (text: string): Raw => raw({ N: text })
export function attributeOf(value: unknown): Attribute {
  if (value instanceof Raw) return value.attribute
  if (value === null) return { NULL: true }
  if (Array.isArray(value)) return { L: value.map(attributeOf) }
  return typeof value === 'string' ? { S: value } : typeof value === 'number' ? { N: String(value) } : typeof value === 'boolean' ? { BOOL: value } : { M: itemOf(value as object) }
}
export const itemOf = (document: object): Item => Object.fromEntries(Object.entries(document).map(([name, value]) => [name, attributeOf(value)]))

/** `shop S, id S`: the first part of a key and the second one. For an index with several fields in a part: `[['a S', 'b S'], ['c N']]`. */
type KeyWords = string | readonly [readonly string[], readonly string[]]
export interface TableWords {
  key: KeyWords
  /** Over all partitions. `only`: the fields that it has beside the keys. Absent: every one. */
  global?: Record<string, { key: KeyWords; only?: string[] }>
  /** Within one partition of the table. */
  local?: Record<string, KeyWords>
}
function schemaOf(words: KeyWords) {
  const [first, second] = typeof words === 'string' ? words.split(', ').map((one) => [one]) as [string[], string[]?] : words
  const parts = [...first.map((one) => [one, 'HASH'] as const), ...(second ?? []).map((one) => [one, 'RANGE'] as const)].map(([one, KeyType]) => ({ name: one.slice(0, -2), type: one.slice(-1), KeyType }))
  return { KeySchema: parts.map(({ name, KeyType }) => ({ AttributeName: name, KeyType })), types: parts.map(({ name, type }) => [name, type] as const) }
}
export function tableBody(TableName: string, { key, global = {}, local = {} }: TableWords): object {
  const all = [key, ...Object.values(global).map((one) => one.key), ...Object.values(local)].flatMap((words) => schemaOf(words).types)
  return {
    TableName, KeySchema: schemaOf(key).KeySchema, BillingMode: 'PAY_PER_REQUEST',
    AttributeDefinitions: [...new Map(all)].map(([AttributeName, AttributeType]) => ({ AttributeName, AttributeType })),
    ...(Object.keys(global).length > 0 && { GlobalSecondaryIndexes: Object.entries(global).map(([IndexName, { key: words, only }]) => ({ IndexName, KeySchema: schemaOf(words).KeySchema, Projection: only === undefined ? { ProjectionType: 'ALL' } : only.length === 0 ? { ProjectionType: 'KEYS_ONLY' } : { ProjectionType: 'INCLUDE', NonKeyAttributes: only } })) }),
    ...(Object.keys(local).length > 0 && { LocalSecondaryIndexes: Object.entries(local).map(([IndexName, words]) => ({ IndexName, KeySchema: schemaOf(words).KeySchema, Projection: { ProjectionType: 'KEYS_ONLY' } })) }),
  }
}

export interface DynamoShop {
  fake: FakeDynamo
  /** The name of a table of this world: every table of a region stands beside each other. */
  t(name: string): string
  make(name: string, words: TableWords, documents: readonly object[]): Promise<void>
  put(name: string, ...documents: object[]): Promise<void>
  remove(name: string, key: object): Promise<void>
  /** Every document, as an administrator sees it. */
  all(name: string): Promise<Item[]>
  /** Somebody who may do this. */
  login(role: string, may: DynamoKey['may']): { settings: JsonObject; password: string; key: DynamoKey }
  key: DynamoKey
  secret: string
  settings: SettingsOf<'dynamodb'>
  /** The connections of the area `sales`. A test adds its own. */
  connections: Record<string, { settings: JsonObject; password: string }>
  connector: SqlConnector
  close(): Promise<void>
}

export const secretOf = ({ accessKeyId, secretAccessKey, sessionToken }: DynamoKey): string => JSON.stringify({ access_key_id: accessKeyId, secret_access_key: secretAccessKey, ...(sessionToken !== undefined && { session_token: sessionToken }) })

export async function openDynamoShop(fake: FakeDynamo): Promise<DynamoShop> {
  const place = `shop-${randomBytes(4).toString('hex')}`
  const t = (name: string) => `${place}.${name}`
  const made: string[] = []
  const put: DynamoShop['put'] = async (name, ...documents) => {
    for (let from = 0; from < documents.length; from += 25) await fake.run('BatchWriteItem', { RequestItems: { [t(name)]: documents.slice(from, from + 25).map((document) => ({ PutRequest: { Item: itemOf(document) } })) } })
  }
  const make: DynamoShop['make'] = async (name, words, documents) => {
    await fake.run('CreateTable', tableBody(t(name), words))
    made.push(t(name))
    while (((await fake.run('DescribeTable', { TableName: t(name) })).Table as { TableStatus: string }).TableStatus !== 'ACTIVE') await Bun.sleep(20)
    await put(name, ...documents)
  }
  await make('orders', { key: 'shop S, id S', global: { by_buyer: { key: 'buyer_mail S, placed_at S', only: [] }, by_country: { key: 'country S, amount N' } }, local: { by_amount: 'shop S, amount N' } }, [
    { shop: 'north', id: 'r-1', code: 'A', buyer_mail: 'mia@acme.test', country: 'DE', amount: exact('120.00'), price: 99.5, open: true, lines: 2, placed_at: '2027-07-01T10:00:00Z' },
    // the same fields in other sorts, and two that the others do not have
    { shop: 'north', id: 'r-2', code: 'B', buyer_mail: 'mia@acme.test', country: 'AT', amount: 80.1, price: 1, open: false, lines: exact('1.0'), ship_to: { city: 'Wien', geo: { lat: 48.2 } }, gift: 'yes' },
    { shop: 'north', id: 'r-3', code: 'C', buyer_mail: 'ben@acme.test', country: 'DE', amount: exact('5000.01'), open: true, lines: 7, ship_to: { city: 'Bonn' }, positions: [{ sku: 'P-1', count: 2 }, { sku: 'P-2' }], placed_at: '2027-07-02T10:00:00Z' },
    { shop: 'south', id: 'r-1', code: 'D', buyer_mail: 'mia@acme.test', country: 'DE', amount: 7, open: true, lines: 1, placed_at: '2027-06-01T10:00:00Z' },
  ])
  await make('tickets', { key: 'owner S, id N' }, Array.from({ length: 40 }, (_, at) => ({ id: at + 1, owner: (at + 1) % 2 === 0 ? 'mia@acme.test' : 'ben@acme.test', title: `Ticket ${at + 1}` })))
  await make('countries', { key: 'code S' }, [{ code: 'DE', name: 'Germany' }, { code: 'AT', name: 'Austria' }])
  const key = fake.keyFor(`${place}-reads`, readsOnly(t('*')))
  const settings: SettingsOf<'dynamodb'> = { system: 'dynamodb', sign_in: 'access_key', region: fake.api.region, host: '127.0.0.1', port: fake.port, tls: 'off' }
  const connections: DynamoShop['connections'] = { warehouse: { settings, password: secretOf(key) } }
  const connector = createSqlConnector({ connectionOf: (areaId, wanted) => Promise.resolve(areaId === 'sales' ? (connections[wanted] ?? null) : null) })
  return {
    fake, t, make, put, key, secret: secretOf(key), settings, connections, connector,
    remove: async (name, document) => void (await fake.run('DeleteItem', { TableName: t(name), Key: itemOf(document) })),
    all: async (name) => ((await fake.run('Scan', { TableName: t(name) })).Items as Item[]).toSorted((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1)),
    login(role, may) {
      const own = fake.keyFor(`${place}-${role}`, may)
      return { settings, password: secretOf(own), key: own }
    },
    async close() {
      connector.close()
      for (const TableName of made) await fake.run('DeleteTable', { TableName }).catch(() => {})
    },
  }
}
