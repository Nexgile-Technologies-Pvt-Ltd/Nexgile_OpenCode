/**
 * A connection that died and nobody said so: the machine of the server is gone and another took over, or a firewall forgot it. The proxy of
 * these tests lets nothing pass any more on the connections that are open, and new ones work.
 */
import { SQL } from 'bun'
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'bun:test'
import { startTcpProxy, type TcpProxy } from '@nexgile/db/src/testing.ts'
import { getConnection, openStore, putConnection, putPerson, StoreError, type AreaTx, type Store } from '../index.ts'
import { Ear } from '../ear.ts'
import { createTestStore, type TestStore } from '../testing/index.ts'

const SILENCE_MS = 600
const AT = new Date('2027-01-28T01:30:00.123Z')
let t: TestStore
let owner: SQL
let proxy: TcpProxy
let through: string
let far: Store
beforeAll(async () => {
  t = await createTestStore()
  owner = new SQL(t.ownerUrl, { max: 1 })
  await t.store.asAdministrator((tx) => putPerson(tx, { id: 'ada', issuer: 'https://id.example.com', subject: 'ada', email: null, name: 'Ada', at: AT }))
})
afterAll(async () => {
  await owner?.close()
  await t?.drop()
})
beforeEach(async () => {
  const { hostname, port } = new URL(t.ownerUrl)
  proxy = startTcpProxy({ host: hostname, port: Number(port || 5432) })
  through = Object.assign(new URL(t.ownerUrl), { hostname: '127.0.0.1', port: String(proxy.port) }).href
  far = await openStore({ url: through, objects: t.store.objects, allowOwner: true, connections: 2, silenceMs: SILENCE_MS, letGoMs: 1_500 })
})
afterEach(async () => {
  proxy.stop()
  await far.close()
})

const put = (tx: AreaTx, name: string, kind: string) => putConnection(tx, { name, kind, settings: {}, by: 'ada', at: AT })
const kindOf = async (name: string) => (await t.store.inArea('finance', (tx) => getConnection(tx, name)))?.kind ?? null
const codeOf = (work: Promise<unknown>): Promise<unknown> => work.then(() => null, (err: unknown) => (err instanceof StoreError ? err.code : err))
/** What came of `work`, and that it did not take long. */
async function soon<T>(work: Promise<T>, withinMs = SILENCE_MS + 1_000): Promise<T> {
  const began = performance.now()
  const result = await work
  expect(performance.now() - began).toBeLessThan(withinMs)
  return result
}

test('in the middle of a transaction and in the moment of its end: it fails soon, nothing of it stays, and the next one works', async () => {
  const [first, second] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  const goOn = Promise.withResolvers<void>()
  const asks = codeOf(far.inArea('finance', async (tx) => {
    await put(tx, 'asks', 'http')
    first.resolve()
    await goOn.promise
    await put(tx, 'asks', 'mcp')
  }))
  const commits = codeOf(far.inArea('finance', async (tx) => {
    await put(tx, 'commits', 'http')
    second.resolve()
    await goOn.promise
  }))
  await Promise.all([first.promise, second.promise])
  proxy.silence()
  goOn.resolve()
  expect(await soon(Promise.all([asks, commits]))).toEqual(['unreachable', 'unreachable'])
  await soon(far.inArea('finance', (tx) => put(tx, 'next', 'http')))
  expect(await Promise.all(['asks', 'commits', 'next'].map(kindOf))).toEqual([null, null, 'http'])
})

test('only the answers are lost: what was committed is there, although its caller heard of an error', async () => {
  const [ready, goOn] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  const work = codeOf(far.inArea('finance', async (tx) => {
    await put(tx, 'unheard', 'http')
    ready.resolve()
    await goOn.promise
  }))
  await ready.promise
  proxy.silence('answers')
  goOn.resolve()
  expect(await soon(work)).toBe('unreachable')
  expect(await kindOf('unheard')).toBe('http')
})

test('the row that a lost transaction holds is free after the time that the server was told, and not after hours', async () => {
  await t.store.inArea('finance', (tx) => put(tx, 'held', 'http'))
  const holds = Promise.withResolvers<void>()
  void codeOf(far.inArea('finance', async (tx) => {
    await put(tx, 'held', 'lost')
    holds.resolve()
    await Bun.sleep(60_000)
  }))
  await holds.promise
  proxy.silence()
  await soon(t.store.inArea('finance', (tx) => put(tx, 'held', 'mcp')), 4_000)
  expect(await kindOf('held')).toBe('mcp')
}, 15_000)

test('the health check says it soon, and is well again at the next question', async () => {
  await far.ping()
  proxy.silence()
  expect(await soon(codeOf(far.ping()), 4_000)).toBe('unreachable')
  await soon(far.ping())
  expect(Math.abs((await far.time()).getTime() - Date.now())).toBeLessThan(5_000)
}, 15_000)

test('it closes soon', async () => {
  await Promise.all([far.ping(), far.inArea('finance', (tx) => put(tx, 'last', 'http'))])
  proxy.silence()
  await soon(far.close(), 7_000)
}, 15_000)

test('who listens hears again when the connection comes back, and waits for no answer for long', async () => {
  const heard: Array<string | undefined> = []
  const ear = new Ear({ databaseUrl: through, name: 'agent-test-ear', channel: 'test_ear', heard: (payload) => heard.push(payload) })
  const say = async (word: string) => {
    await owner.unsafe(`notify test_ear, '${word}'`)
    await Bun.sleep(200)
  }
  await Promise.all([ear.listen(), ear.listen()])
  await say('one')
  proxy.down()
  await say('nobody is there')
  expect(await codeOf(ear.listen())).toMatchObject({ code: 'ECONNREFUSED' })
  proxy.up()
  await ear.listen()
  await ear.listen()
  await say('two')
  expect(heard).toEqual(['one', 'two'])
  proxy.silence()
  await soon(ear.close(), 1_500)
  await ear.listen()
  await say('three')
  expect(heard).toHaveLength(2)
})

test('a server that takes the connection and says nothing: to listen fails, and nothing of it stays open', async () => {
  let open = 0
  const mute = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {}, open: () => void open++, close: () => void open-- } })
  const ear = new Ear({ databaseUrl: `postgres://a:b@127.0.0.1:${mute.port}/x`, name: 'x', channel: 'test_ear', heard() {} })
  try {
    expect(await soon(codeOf(ear.listen()), 7_000)).toBeInstanceOf(Error)
    await Bun.sleep(1_200)
    expect(open).toBe(0)
  } finally {
    mute.stop(true)
    await ear.close()
  }
}, 15_000)
