/** Which connector belongs to a connection of an area, with the Runtime's own tables and a real database of a company. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { ToolCall, ToolConnector } from '../../contracts/index.ts'
import { deleteConnection, putConnection, putSecret, type AreaTx } from '../../store/index.ts'
import { createTestStore, type TestStore } from '../../store/testing/index.ts'
import { MemoryConnector } from '../../testing/index.ts'
import { connectorsOf, type Connectors } from '../index.ts'
import { BY_ID, SECRET, callOf, openShop, type Shop } from '../sql/__tests__/world.ts'

const at = new Date('2026-12-04T10:00:00Z')
const env: Record<string, string> = { WAREHOUSE: SECRET }
let runtime: TestStore
let shop: Shop
let connectors: Connectors
let crm: ToolConnector

const inSales = <T>(work: (tx: AreaTx) => Promise<T>) => runtime.store.inArea('sales', work)
const read = async (connection: string, more: Partial<ToolCall> = {}) => {
  const call = callOf(BY_ID, { id: 'r-1' }, { connection, ...more })
  const connector = await connectors.of(call.areaId, connection)
  if (!connector) return 'nobody'
  const outcome = await connector.read(call)
  return outcome.kind === 'done' ? outcome.output : outcome.code
}

beforeAll(async () => {
  ;[runtime, shop] = await Promise.all([createTestStore(), openShop()])
  crm = new MemoryConnector()
  connectors = connectorsOf({
    store: runtime.store,
    // GTW-7 brings the real sources; here a secret of the kind "environment"
    secretOf: (areaId, name) => (areaId === 'sales' && env[name.toUpperCase()] !== undefined ? Promise.resolve(env[name.toUpperCase()]!) : Promise.reject(new Error('no such secret'))),
    others: { openapi: crm },
  })
  await inSales(async (tx) => {
    await putSecret(tx, { name: 'warehouse', source: 'environment', reference: 'WAREHOUSE', by: 'olivia', at })
    await putConnection(tx, { name: 'warehouse', kind: 'sql', settings: { ...shop.settings }, secret: 'warehouse', by: 'olivia', at })
    await putConnection(tx, { name: 'crm', kind: 'openapi', settings: {}, by: 'olivia', at })
    await putConnection(tx, { name: 'files', kind: 'sharepoint', settings: {}, by: 'olivia', at })
    await putConnection(tx, { name: 'no-secret', kind: 'sql', settings: { ...shop.settings }, by: 'olivia', at })
  })
}, 60_000)
afterAll(async () => {
  connectors?.close()
  await shop?.close()
  await runtime?.drop()
})

test('a connection of the kind sql reads its database', async () => {
  expect(await read('warehouse')).toEqual([{ id: 'r-1' }])
  expect(await connectors.inspectDatabase('sales', 'warehouse')).toMatchObject({ ok: true, report: { refusal: null } })
})

test('each kind has its connector, and a kind that nobody speaks has none', async () => {
  expect(await connectors.of('sales', 'crm')).toBe(crm)
  expect(await connectors.of('sales', 'files')).toBeNull()
  expect(await connectors.of('sales', 'nothing')).toBeNull()
  expect(await read('no-secret')).toBe('no_connection')
})

test('another area does not reach the connection', async () => {
  expect(await connectors.of('finance', 'warehouse')).toBeNull()
  // also when somebody asks the connector itself
  const sql = (await connectors.of('sales', 'warehouse'))!
  expect(await sql.read(callOf(BY_ID, { id: 'r-1' }, { areaId: 'finance' }))).toMatchObject({ kind: 'not_sent', code: 'no_connection' })
})

test('a secret that cannot be read, changed settings and a deleted connection hold for the next read, without a restart', async () => {
  delete env.WAREHOUSE
  expect(await read('warehouse')).toBe('no_settings')
  env.WAREHOUSE = SECRET
  expect(await read('warehouse')).toEqual([{ id: 'r-1' }])
  await inSales((tx) => putConnection(tx, { name: 'warehouse', kind: 'sql', settings: { ...shop.settings, database: 'nothing_here' }, secret: 'warehouse', by: 'olivia', at }))
  expect(await read('warehouse')).toBe('no_login')
  await inSales((tx) => putConnection(tx, { name: 'warehouse', kind: 'sql', settings: { ...shop.settings }, secret: 'warehouse', by: 'olivia', at }))
  expect(await read('warehouse')).toEqual([{ id: 'r-1' }])
  await inSales((tx) => deleteConnection(tx, 'warehouse'))
  expect(await read('warehouse')).toBe('nobody')
})
