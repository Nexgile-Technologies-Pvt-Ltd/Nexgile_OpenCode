/**
 * The database goes away while the engine opens or closes. The library asks again without a limit, and nobody hears why: a program would neither start
 * nor end, and with it everything that waits for it, such as the tests of a package (#1764).
 */
import { afterAll, afterEach, beforeAll, beforeEach, expect, spyOn, test } from 'bun:test'
import { DBOS } from '@dbos-inc/dbos-sdk'
import { startTcpProxy, type TcpProxy } from '@nexgile/db/src/testing.ts'
import { storeError } from '../../store/index.ts'
import type { EngineSettings, PostgresEngine } from '../index.ts'
import { trialProgram } from './trial.ts'
import { createWorld, type World } from './world.ts'

let world: World
let proxy: TcpProxy
const engines: PostgresEngine[] = []
beforeAll(async () => {
  world = await createWorld()
})
afterAll(() => world?.drop())

const listen = (port?: number): TcpProxy => {
  const { hostname, port: real } = new URL(world.url)
  return startTcpProxy({ host: hostname, port: Number(real || 5432) }, port)
}
const away = (): void => proxy.stop()
const back = (): void => { proxy = listen(proxy.port) }
beforeEach(() => {
  proxy = listen()
})
afterEach(async () => {
  for (const engine of engines.splice(0)) await engine.close({ graceMs: 1_000 })
  proxy.stop()
})

const engineWith = (settings: Partial<EngineSettings>): PostgresEngine => {
  const engine = world.engine({ databaseUrl: Object.assign(new URL(world.url), { hostname: '127.0.0.1', port: String(proxy.port) }).href, ...settings })
  engine.register('trial@1', trialProgram(async () => {}))
  engines.push(engine)
  return engine
}
/** Opens an engine whose database goes away in the middle of it, where the library is at work. */
async function openWhileAway(engine: PostgresEngine, then: () => void = () => {}): Promise<void> {
  const register = DBOS.registerQueue
  const spy = spyOn(DBOS, 'registerQueue').mockImplementation((...given) => {
    away()
    then()
    return register.apply(DBOS, given)
  })
  try {
    await engine.open()
    expect(spy).toHaveBeenCalled()
  } finally {
    spy.mockRestore()
  }
}

test('a start gives up when the database has been away for too long, and says so. The next one begins', async () => {
  const began = performance.now()
  await expect(openWhileAway(engineWith({ awayWhileOpeningMs: 1_000 }))).rejects.toMatchObject({ name: 'StoreError', code: 'unreachable' })
  expect(performance.now() - began).toBeLessThan(15_000)
  back()
  // the library allows one engine in a process, so the first one is closed for good
  const next = engineWith({})
  await next.open()
  await next.check()
}, 40_000)

test('a start for which the server has no free connection says so, and not in the words that the library has around it', async () => {
  // a login of its own: the limit does not hold for a superuser
  const login = `nexgile_test_few_${process.pid}`
  await world.sql.unsafe(`create role "${login}" login password 'few' connection limit 50 in role pg_read_all_data, pg_write_all_data`)
  const databaseUrl = Object.assign(new URL(world.url), { username: login, password: 'few' }).href
  const launch = DBOS.launch
  const spy = spyOn(DBOS, 'launch').mockImplementation(async (...given) => {
    await world.sql.unsafe(`alter role "${login}" connection limit 0`)
    await world.sql`select pg_terminate_backend(pid) from pg_stat_activity where usename = ${login}`
    // the pool needs a moment to hear that its connections are gone
    await Bun.sleep(300)
    return launch.apply(DBOS, given)
  })
  try {
    const why: unknown = await engineWith({ databaseUrl }).open().catch((err: unknown) => storeError(err, 'a start'))
    expect(why).toMatchObject({ name: 'StoreError', code: 'busy', message: 'The database server takes no more connections (a start).' })
    spy.mockRestore()
    await world.sql.unsafe(`alter role "${login}" connection limit 50`)
    const next = engineWith({ databaseUrl })
    await next.open()
    await next.close()
  } finally {
    spy.mockRestore()
    await world.sql.unsafe(`drop role "${login}"`)
  }
}, 40_000)

test('a start goes on when the database is back in time', async () => {
  const engine = engineWith({ awayWhileOpeningMs: 25_000 })
  await openWhileAway(engine, () => void setTimeout(back, 1_500))
  expect(await engine.start({ runId: 'after-it', program: 'trial@1', input: { rounds: 0, stepMs: 0 } })).toBe('started')
}, 40_000)

test('a start that takes long is not given up while the database is there', async () => {
  const register = DBOS.registerQueue
  const slow = spyOn(DBOS, 'registerQueue').mockImplementation(async (...given) => {
    await Bun.sleep(1_500)
    return register.apply(DBOS, given)
  })
  try {
    await engineWith({ awayWhileOpeningMs: 200 }).open()
    expect(slow).toHaveBeenCalled()
  } finally {
    slow.mockRestore()
  }
}, 20_000)

test('a stop ends while the database is away, and the next engine opens', async () => {
  const engine = engineWith({})
  await engine.open()
  away()
  const began = performance.now()
  await engine.close()
  expect(performance.now() - began).toBeLessThan(15_000)
  back()
  await engineWith({}).open()
}, 40_000)
