/** What a connection tells its server, so that a machine that lost its power does not keep its rows locked. */
import { SQL } from 'bun'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { createDb, type CreateDbOptions } from '../src/connect.ts'
import type { Db, Tx } from '../src/db.ts'
import { DbUnavailableError } from '../src/errors.ts'
import { tellToLetGo } from '../src/let-go.ts'
import { createTestDatabase, ORG_A, startTcpProxy, type TcpProxy, type TestDatabase } from '../src/testing.ts'

let t: TestDatabase
beforeAll(async () => {
  t = await createTestDatabase({ migrate: false, report: false })
})
afterAll(() => t?.drop())

const NAMES = ['client_connection_check_interval', 'idle_in_transaction_session_timeout', 'tcp_keepalives_count', 'tcp_keepalives_idle', 'tcp_keepalives_interval', 'tcp_user_timeout']

/** What holds on a new connection after this. In the form of `pg_settings`: a number in the unit of the setting. */
async function settingsAfter(ms?: number): Promise<string[]> {
  const one = new SQL(t.url, { max: 1 })
  try {
    await tellToLetGo(one, ms)
    const rows = (await one`select setting from pg_settings where name = any(string_to_array(${NAMES.join(',')}, ',')) order by name`) as Array<{ setting: string }>
    return rows.map((r) => r.setting)
  } finally {
    await one.close()
  }
}

test('a server that waits for ever is told to let go, and one that is stricter stays so', async () => {
  expect(await settingsAfter()).toEqual(['5000', '30000', '3', '10', '5', '20000'])
  expect(await settingsAfter(7_000)).toEqual(['5000', '7000', '3', '10', '5', '20000'])
  const owner = new SQL(t.url, { max: 1 })
  const forAll = (name: string, value: string) => owner.unsafe(`do $$ begin execute format('alter database %I set ${name} = %L', current_database(), '${value}'); end $$`)
  try {
    await forAll('idle_in_transaction_session_timeout', '5s')
    await forAll('tcp_keepalives_idle', '8')
    await forAll('tcp_user_timeout', '2min')
    expect(await settingsAfter()).toEqual(['5000', '5000', '3', '8', '5', '20000'])
  } finally {
    for (const name of NAMES) await owner.unsafe(`do $$ begin execute format('alter database %I reset ${name}', current_database()); end $$`)
    await owner.close()
  }
})

test('a program that vanished in the middle of a transaction: the server takes it back, and the row is free', async () => {
  const { hostname, port } = new URL(t.url)
  const proxy = startTcpProxy({ host: hostname, port: Number(port || 5432) })
  const vanished = new SQL(Object.assign(new URL(t.url), { hostname: '127.0.0.1', port: String(proxy.port) }).href, { max: 1 })
  const other = new SQL(t.url, { max: 1 })
  try {
    await other`create table cases (id int primary key, by text)`
    await other`insert into cases values (1, 'nobody')`
    const holds = Promise.withResolvers<void>()
    vanished
      .begin(async (sql) => {
        await tellToLetGo(sql, 1_000)
        await sql`update cases set by = 'vanished' where id = 1`
        holds.resolve()
        await Bun.sleep(60_000)
      })
      .catch(() => {})
    await holds.promise
    proxy.silence()
    const began = performance.now()
    await other`update cases set by = by || ', other' where id = 1`
    expect(performance.now() - began).toBeWithin(500, 3_000)
    expect([...((await other`select by from cases`) as Array<{ by: string }>)]).toEqual([{ by: 'nobody, other' }])
  } finally {
    proxy.stop()
    await Promise.all([vanished.close({ timeout: 0 }), other.close()])
  }
}, 15_000)

test('a program that vanished while it stood in line for a row: it does not get the row any more', async () => {
  const { hostname, port } = new URL(t.url)
  const proxy = startTcpProxy({ host: hostname, port: Number(port || 5432) })
  const vanished = new SQL(Object.assign(new URL(t.url), { hostname: '127.0.0.1', port: String(proxy.port) }).href, { max: 1 })
  const [holder, looker] = [new SQL(t.url, { max: 1 }), new SQL(t.url, { max: 1 })]
  const inLine = async () => ((await looker`select from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`) as unknown[]).length
  try {
    await looker`create table line (id int primary key, by text)`
    await looker`insert into line values (1, 'nobody')`
    await tellToLetGo(vanished)
    await holder.begin(async (sql) => {
      await sql`update line set by = 'holder' where id = 1`
      void vanished`update line set by = 'vanished' where id = 1`.catch(() => {})
      while ((await inLine()) === 0) await Bun.sleep(20)
      proxy.down()
      const began = performance.now()
      while ((await inLine()) > 0 && performance.now() - began < 10_000) await Bun.sleep(100)
      expect(performance.now() - began).toBeLessThan(7_000)
    })
    expect([...((await looker`select by from line`) as Array<{ by: string }>)]).toEqual([{ by: 'holder' }])
  } finally {
    proxy.stop()
    await Promise.all([vanished.close({ timeout: 0 }), holder.close(), looker.close()])
  }
}, 20_000)

describe('createDb', () => {
  let db: Db
  let proxy: TcpProxy
  const replaced: string[] = []
  const open = async (options: Partial<CreateDbOptions> = {}): Promise<Db> => createDb({ url: Object.assign(new URL(t.url), { hostname: '127.0.0.1', port: String(proxy.port) }).href, env: 'test', poolMax: 2, observer: { onPoolReplaced: (pool) => replaced.push(pool) }, ...options })
  beforeEach(async () => {
    const { hostname, port } = new URL(t.url)
    proxy = startTcpProxy({ host: hostname, port: Number(port || 5432) })
    replaced.length = 0
  })
  afterEach(async () => {
    await db.close()
    proxy.stop()
  })
  const settingsOf = async (tx: { sql: Tx['sql'] }) => ((await tx.sql`select setting from pg_settings where name = any(string_to_array(${NAMES.join(',')}, ',')) order by name`) as Array<{ setting: string }>).map((r) => r.setting)
  const TOLD = ['5000', '60000', '3', '10', '5', '20000']

  test('each connection tells the server to let go: of both roles, also after one that failed first, and in a new pool', async () => {
    db = await open({ silenceMs: 500 })
    // the first transaction of the connection is taken back, and the settings with it
    await db.withOrg(ORG_A.id, (tx) => tx.sql`select 1 / 0`).catch(() => {})
    const all = async () => {
      expect(await db.withOrg(ORG_A.id, settingsOf)).toEqual(TOLD)
      expect(await db.system('jobs.claim', settingsOf)).toEqual(TOLD)
      expect(await Promise.all([1, 2].map(() => db.withUser(ORG_A.id, settingsOf)))).toEqual([TOLD, TOLD])
    }
    await all()
    proxy.silence()
    await Promise.all([db.withOrg(ORG_A.id, settingsOf).catch(() => {}), db.system('jobs.claim', settingsOf).catch(() => {})])
    expect(replaced.sort()).toEqual(['app', 'system'])
    await all()
  }, 15_000)

  test('it costs no question of its own', async () => {
    db = await open({ poolMax: 1 })
    const one = () => db.withOrg(ORG_A.id, (tx) => tx.sql`select 1`)
    for (let i = 0; i < 3; i++) await one()
    const before = proxy.trips
    await one()
    // begin, the settings and the statement together, commit
    expect(proxy.trips - before).toBe(3)
  })

  test('a transaction that waits for another system may be silent for as long as it says, and the next one not', async () => {
    db = await open({ letGoMs: 300, poolMax: 1 })
    const silent = (ms: number) => async (tx: { sql: Tx['sql'] }) => {
      await tx.sql`select 1`
      await Bun.sleep(ms)
      return ((await tx.sql`select current_setting('idle_in_transaction_session_timeout') as it`) as Array<{ it: string }>)[0]!.it
    }
    expect(await db.withOrg(ORG_A.id, silent(700), { silentMs: 2_000 })).toBe('2s')
    expect(await db.withUser(ORG_A.id, silent(700), { silentMs: 2_000 })).toBe('2s')
    expect(await db.withGuest(ORG_A.id, ORG_A.id, silent(700), { silentMs: 2_000 })).toBe('2s')
    expect(await db.system('jobs.claim', silent(700), { silentMs: 2_000 })).toBe('2s')
    expect(await db.withOrg(ORG_A.id, silent(700), { silentMs: 400 }).catch((err: unknown) => err)).toBeInstanceOf(DbUnavailableError)
    expect(await db.withOrg(ORG_A.id, silent(0))).toBe('300ms')
  }, 15_000)

  test('what the server has as its own stays where it is stricter, for a transaction that waits for another system too', async () => {
    const owner = new SQL(t.url, { max: 1 })
    try {
      await owner.unsafe(`alter role nexgile_app in database "${new URL(t.url).pathname.slice(1)}" set idle_in_transaction_session_timeout = '7s'`)
      db = await open({ poolMax: 1 })
      const own = (tx: { sql: Tx['sql'] }) => tx.sql`select current_setting('idle_in_transaction_session_timeout') as it`
      expect([...(await db.withOrg(ORG_A.id, own)), ...(await db.withOrg(ORG_A.id, own, { silentMs: 60_000 }))]).toEqual([{ it: '7s' }, { it: '7s' }])
    } finally {
      await owner.unsafe(`alter role nexgile_app in database "${new URL(t.url).pathname.slice(1)}" reset idle_in_transaction_session_timeout`)
      await owner.close()
    }
  })

  test('an instance without power: the next one gets the lock that it held', async () => {
    db = await open({ letGoMs: 1_000 })
    const other = await createDb({ url: t.url, env: 'test', poolMax: 1 })
    const lock = (tx: { sql: Tx['sql'] }) => tx.sql`select pg_advisory_xact_lock(4711)`
    try {
      const holds = Promise.withResolvers<void>()
      void db.system('jobs.claim', async (tx) => {
        await lock(tx)
        holds.resolve()
        await Bun.sleep(5_000)
      }).catch(() => {})
      await holds.promise
      proxy.silence()
      const began = performance.now()
      await other.withOrg(ORG_A.id, lock)
      expect(performance.now() - began).toBeWithin(500, 3_000)
    } finally {
      await other.close()
    }
  }, 15_000)

  test('an instance that stood still in a transaction hears that it was ended, can try again, and nothing of it stays', async () => {
    db = await open({ letGoMs: 300, poolMax: 1 })
    const owner = new SQL(t.url, { max: 1 })
    try {
      await owner`create table stood_still (by text)`
      await owner`grant all on stood_still to public`
      const slow = await db.withOrg(ORG_A.id, async (tx) => {
        await tx.sql`insert into stood_still values ('slow')`
        await Bun.sleep(900)
        return tx.sql`select 1`
      }).catch((err: unknown) => err)
      expect(slow).toBeInstanceOf(DbUnavailableError)
      expect((slow as DbUnavailableError).reason).toBe('connection')
      // it stands still just before its end
      const late = await db.withOrg(ORG_A.id, async (tx) => {
        await tx.sql`insert into stood_still values ('late')`
        await Bun.sleep(900)
      }).catch((err: unknown) => err)
      expect(late).toBeInstanceOf(DbUnavailableError)
      await db.withOrg(ORG_A.id, (tx) => tx.sql`insert into stood_still values ('next')`)
      expect([...((await owner`select by from stood_still`) as Array<{ by: string }>)]).toEqual([{ by: 'next' }])
    } finally {
      await owner.close()
    }
  }, 15_000)
})
