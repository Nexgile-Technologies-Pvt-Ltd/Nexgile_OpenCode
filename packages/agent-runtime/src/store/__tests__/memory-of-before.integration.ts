/** What agents remembered before anybody counted its use (#2082): it is all there after the update, and its year begins on that day. */
import { SQL } from 'bun'
import { expect, test } from 'bun:test'
import { cpSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readMigrationFiles, runMigrations } from '@nexgile/db/src/migrate.ts'
import { createTestDatabase } from '@nexgile/db/src/testing.ts'
import { withCredentials } from '@nexgile/db/src/url.ts'
import * as store from '../index.ts'

test('the entries of before are counted, listed in pages without a gap, and unused since the update, with an owner of the database that is no superuser', async () => {
  const database = await createTestDatabase({ migrate: false, report: false })
  const login = `nexgile_test_owner_${database.name.slice(-12)}`
  const admin = new SQL(database.url, { max: 1 })
  const folder = mkdtempSync(join(tmpdir(), 'nexgile-agents-migrations-'))
  let opened: store.Store | undefined
  try {
    await admin.unsafe(`do $$ begin create role ${store.PROGRAM_ROLE} nologin; exception when duplicate_object then null; end $$`)
    await admin.unsafe(`create role ${login} login password 'owner-password' createrole; grant ${store.PROGRAM_ROLE} to ${login} with admin option`)
    await admin.unsafe(`alter database ${database.name} owner to ${login}; alter schema public owner to ${login}`)
    const url = withCredentials(database.url, { user: login, password: 'owner-password' })
    for (const { id, file } of readMigrationFiles(store.STORE_MIGRATIONS_DIR)) if (id < 124) cpSync(join(store.STORE_MIGRATIONS_DIR, file), join(folder, file))
    await runMigrations({ url, dir: folder, env: 'production', report: () => {} })
    // 250 entries of 50 subjects, two years old. Every tenth was put right 100 days ago, and one subject is of a try
    await admin.begin(async (sql) => {
      await sql`set local session_replication_role = replica`
      await sql`insert into areas (id, name, created_at) values ('finance', 'Finance', now())`
      await sql`insert into agent_memories (area_id, id, package, agent, field, subject, try_case, last_number) select 'finance', 'memory-' || i, 'refund', 'helper', 'customer', 'C-' || i, case when i = 50 then 'a try' else '' end, 5 from generate_series(1, 50) i`
      await sql`insert into agent_memory_entries (area_id, memory_id, number, version, text, person, reason, written_at, until) select 'finance', 'memory-' || i, n, 1, 'Entry ' || n, 'p', 'r', now() - interval '730 days', now() + interval '1 year' from generate_series(1, 50) i, generate_series(1, 5) n`
      await sql`insert into agent_memory_entries (area_id, memory_id, number, version, text, person, reason, written_at, until) select 'finance', 'memory-' || i, 1, 2, 'Put right', 'p', 'r', now() - interval '100 days', now() + interval '2 years' from generate_series(1, 50) i where i % 2 = 0`
    })
    const began = new Date()
    await store.migrateStore({ url, version: '9.0.0' })
    opened = await store.openStore({ url, objects: new store.FolderObjects(join(folder, 'objects')), allowOwner: true })
    const now = new Date()
    const inFinance = <T>(work: (tx: store.AreaTx) => Promise<T>): Promise<T> => opened!.inArea('finance', work)
    // nobody looked before: nothing is said to be unused for a year
    expect((await inFinance((tx) => store.countMemory(tx, { times: [], idleSince: new Date(began.getTime() - 86_400_000), now }))).idle).toBe(0)
    const later = new Date(now.getTime() + 1_000)
    const seen: string[] = []
    let after: { since: Date; memory: string; number: number } | null = null
    for (let pages = 0; pages < 20; pages++) {
      const rows = await inFinance((tx) => store.listIdleMemory(tx, { before: later, now, after, limit: 40 }))
      seen.push(...rows.map(({ id, number }) => `${id} ${number}`))
      const last = rows.at(-1)
      if (!last) break
      after = { since: last.idleSince, memory: last.id, number: last.number }
    }
    expect([seen.length, new Set(seen).size]).toEqual([245, 245])
    expect(seen.some((one) => one.startsWith('memory-50 '))).toBe(false)
    const [{ right, versions }] = (await admin`select count(*) filter (where version = 2 and changed_at > now() - interval '101 days')::int as right, count(*)::int as versions from agent_memory_state`) as [{ right: number; versions: number }]
    expect([right, versions]).toEqual([24, 245])
  } finally {
    await opened?.close()
    rmSync(folder, { recursive: true, force: true })
    await admin.unsafe(`reassign owned by ${login} to current_user; drop owned by ${login}; drop role if exists ${login}`).catch(() => {})
    await admin.close()
    await database.drop()
  }
}, 60_000)
