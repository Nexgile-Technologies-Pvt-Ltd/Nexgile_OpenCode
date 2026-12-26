/** What a connection tells its server, so that a machine that lost its power does not keep its rows locked. */
import { SQL } from 'bun'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { tellToLetGo } from '../src/let-go.ts'
import { createTestDatabase, startTcpProxy, type TestDatabase } from '../src/testing.ts'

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
