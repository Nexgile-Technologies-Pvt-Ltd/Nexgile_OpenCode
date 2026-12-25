/** A company has a pooler in front of its database: one that gives each transaction another connection is refused, and one that does not is as good as none. */
import { SQL } from 'bun'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { createTestDatabase, startTcpProxy } from '@nexgile/db/src/testing.ts'
import { startTransactionPooler } from '../../testing/transaction-pooler.ts'
import { migrateStore, openStore, StoreError, usedBy } from '../index.ts'
import { assertOwnConnections } from '../own-connections.ts'
import { createTestStore, type TestStore } from '../testing/index.ts'

let t: TestStore
beforeAll(async () => {
  t = await createTestStore()
})
afterAll(() => t?.drop())

const codeOf = (work: Promise<unknown>): Promise<unknown> => work.then(() => null, (err: unknown) => (err instanceof StoreError ? err.code : err))

test('nothing is changed, no lock stays behind, and the message says what to do and holds no address', async () => {
  const database = await createTestDatabase({ migrate: false, report: false })
  const pooler = await startTransactionPooler(database.url)
  const direct = new SQL(database.url, { max: 1 })
  try {
    const error = (await migrateStore({ url: pooler.url, version: '0.0.0-test' }).catch((err: unknown) => err)) as StoreError
    expect(error.code).toBe('shared_connections')
    expect(error.message).toContain('on Azure port 5432, not 6432')
    expect(error.message).not.toContain(new URL(pooler.url).port)
    expect(await usedBy(database.url)).toEqual({ others: false, areas: [] })
    expect(await direct`select 1 from pg_locks where locktype = 'advisory' and database = (select oid from pg_database where datname = current_database())`).toHaveLength(0)
  } finally {
    pooler.close()
    await direct.close()
    await database.drop()
  }
})

for (const gives of ['last', 'first'] as const) {
  test(`however many ask at the same moment and however many connections are free, when the pooler gives the one that became free ${gives}`, async () => {
    const pooler = await startTransactionPooler(t.ownerUrl, gives)
    try {
      // each brings two more connections to the pooler
      for (let n = 0; n < 10; n++) expect(await codeOf(assertOwnConnections(pooler.url))).toBe('shared_connections')
      const { objects } = t.store
      expect(await Promise.all(Array.from({ length: 10 }, () => codeOf(openStore({ url: pooler.url, objects, allowOwner: true }))))).toEqual(Array(10).fill('shared_connections'))
    } finally {
      pooler.close()
    }
  })
}

test('a pooler that keeps a connection for each client, and none at all', async () => {
  const { hostname, port } = new URL(t.ownerUrl)
  const proxy = startTcpProxy({ host: hostname, port: Number(port || 5432) })
  try {
    const through = Object.assign(new URL(t.ownerUrl), { hostname: '127.0.0.1', port: String(proxy.port) }).href
    expect(await Promise.all([t.ownerUrl, through].flatMap((url) => Array.from({ length: 5 }, () => codeOf(assertOwnConnections(url)))))).toEqual(Array(10).fill(null))
  } finally {
    proxy.stop()
  }
})

test('a server that does not answer, and a login that it does not know, are called what they are', async () => {
  expect(await codeOf(assertOwnConnections('postgres://a:b@127.0.0.1:1/agents'))).toBe('unreachable')
  expect(await codeOf(assertOwnConnections(Object.assign(new URL(t.ownerUrl), { username: 'nobody_here' }).href))).toBe('wrong_login')
})
