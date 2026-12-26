/** Which runs have events that are on no signed list, and that an event says so without writing every index of the runs anew (SHP-5, #1441). */
import { SQL } from 'bun'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { cpSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readMigrationFiles, runMigrations } from '@nexgile/db/src/migrate.ts'
import { createTestDatabase } from '@nexgile/db/src/testing.ts'
import { withCredentials } from '@nexgile/db/src/url.ts'
import * as store from '../index.ts'
import { sqlOf } from '../internal.ts'
import { addTestRelease, addTestRun, createTestStore, type TestStore } from '../testing/index.ts'

let t: TestStore
let owner: SQL
let releaseId: string
beforeAll(async () => {
  t = await createTestStore({ connections: 4 })
  owner = new SQL(t.ownerUrl, { max: 1 })
  releaseId = await addTestRelease(t.store, 'finance')
})
afterAll(async () => {
  await owner?.close()
  await t?.drop()
})

const at = new Date('2026-12-05T09:00:00Z')
const digest = (n: number): string => n.toString(16).padStart(64, '0')
const inFinance = <T>(work: (tx: store.AreaTx) => Promise<T>): Promise<T> => t.store.inArea('finance', work)
const writeEvent = (tx: store.AreaTx, runId: string, key: string) =>
  store.appendRunEvent(tx, runId, key, ({ number }) => ({ at, type: 'step.started', v: 1, actor: { kind: 'agent', id: 'reader' }, releaseDigest: 'r', details: { inline: {} }, digest: digest(number) }))
const addEvent = (runId: string, key: string) => inFinance((tx) => writeEvent(tx, runId, key))
const unlisted = async (): Promise<string[]> => (await inFinance((tx) => store.listRunRecordEnds(tx, { onlyUnlisted: true }))).map(({ runId }) => runId)

/** A signed list with these runs, up to this event of each. */
let lists = 0
const addList = (...runs: Array<[runId: string, number: number]>): Promise<boolean> =>
  inFinance((tx) =>
    store.addRecordList(tx, { number: ++lists, at, runCount: runs.length, areaEventNumber: 0, areaEventDigest: null, previousDigest: lists === 1 ? null : digest(lists - 1), digest: digest(lists), keyId: 'key', signature: new Uint8Array(1) }, runs.map(([runId, number]) => ({ runId, number, digest: digest(number) }))))

test('a run is to be listed from its first event after a list on, until a list has its last event', async () => {
  const run = await addTestRun(t.store, 'finance', { releaseId })
  expect(await unlisted()).toEqual([])
  await addEvent(run, 'one')
  expect(await unlisted()).toEqual([run])
  await addEvent(run, 'two')
  // the event came while the list was made
  await addList([run, 1])
  expect(await unlisted()).toEqual([run])
  await addList([run, 2])
  expect(await unlisted()).toEqual([])
  await addEvent(run, 'three')
  expect(await unlisted()).toEqual([run])
  await addList([run, 3])
  // an older program writes its events beside this one, and knows no column with this
  await owner`update runs set event_count = event_count + 1, event_digest = ${digest(4)} where id = ${run}`
  expect(await unlisted()).toEqual([run])
  // and nobody can say that a run is listed when it is not
  await owner`update runs set to_list = false where id = ${run}`
  expect(await unlisted()).toEqual([run])
  await addList([run, 4])
  expect(await unlisted()).toEqual([])
})

test('the events of a run leave the indexes of the runs alone', async () => {
  const run = await addTestRun(t.store, 'finance', { releaseId })
  // The connection hands in its counts with the end of the transaction. Otherwise it does so some time later, and again later when another one is at it.
  const addCounted = (key: string) => inFinance(async (tx) => { await writeEvent(tx, run, key); await sqlOf(tx)`select pg_stat_force_next_flush()` })
  await addCounted('the first one')
  const updates = async () => {
    const [row] = (await owner`select n_tup_upd::int as all, n_tup_hot_upd::int as light from pg_stat_user_tables where relname = 'runs'`) as [{ all: number; light: number }]
    return row
  }
  const before = await updates()
  for (let i = 0; i < 100; i++) await addCounted(`event ${i}`)
  const after = await updates()
  const [all, light] = [after.all - before.all, after.light - before.light]
  // one of the test before can come late
  expect(all).toBeGreaterThanOrEqual(100)
  // now and then a page is full, and the row moves to another one
  expect(all - light).toBeLessThan(10)
})

test('the runs of before the update that are on no list are found after it, with an owner of the database that is no superuser', async () => {
  const database = await createTestDatabase({ migrate: false, report: false })
  const login = `nexgile_test_owner_${database.name.slice(-12)}`
  const admin = new SQL(database.url, { max: 1 })
  const folder = mkdtempSync(join(tmpdir(), 'nexgile-agents-migrations-'))
  try {
    await admin.unsafe(`do $$ begin create role ${store.PROGRAM_ROLE} nologin; exception when duplicate_object then null; end $$`)
    await admin.unsafe(`create role ${login} login password 'owner-password' createrole; grant ${store.PROGRAM_ROLE} to ${login} with admin option`)
    await admin.unsafe(`alter database ${database.name} owner to ${login}; alter schema public owner to ${login}`)
    const url = withCredentials(database.url, { user: login, password: 'owner-password' })
    for (const { id, file } of readMigrationFiles(store.STORE_MIGRATIONS_DIR)) if (id < 61) cpSync(join(store.STORE_MIGRATIONS_DIR, file), join(folder, file))
    await runMigrations({ url, dir: folder, env: 'production', report: () => {} })
    await admin.begin(async (sql) => {
      await sql`set local session_replication_role = replica`
      await sql`insert into runs (area_id, id, case_id, release_id, package, workflow, state, started_by_kind, started_by, input, created_at, ended_at, event_count, event_digest, listed_count)
        select 'finance', 'run-' || i, 'run-' || i, 'r', 'refunds', 'refund', 'done', 'event', 't', '{}', now(), now(), 4, ${digest(4)}, case when i % 10 = 0 then 3 else 4 end from generate_series(1, 200) i`
    })
    // a program writes to one of them while the update runs
    const program = new SQL(database.url, { max: 1 })
    const [held, letGo] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
    const writes = program.begin(async (sql) => {
      await sql`select id from runs where id = 'run-10' for no key update`
      held.resolve()
      await letGo.promise
    })
    await held.promise
    const migration = store.migrateStore({ url, version: '9.0.0' })
    await Bun.sleep(300)
    letGo.resolve()
    await Promise.all([writes, migration])
    await program.close()
    const found = (await admin`select id from runs where to_list order by id`) as Array<{ id: string }>
    expect(found.map(({ id }) => id)).toEqual(Array.from({ length: 20 }, (_, i) => `run-${(i + 1) * 10}`).sort())
    expect(((await admin`select indexname as name from pg_indexes where tablename = 'runs' and indexname in ('runs_to_list_idx', 'runs_unlisted_idx')`) as Array<{ name: string }>).map(({ name }) => name)).toEqual(['runs_to_list_idx'])
  } finally {
    rmSync(folder, { recursive: true, force: true })
    await admin.unsafe(`reassign owned by ${login} to current_user; drop owned by ${login}; drop role if exists ${login}`).catch(() => {})
    await admin.close()
    await database.drop()
  }
}, 60_000)
