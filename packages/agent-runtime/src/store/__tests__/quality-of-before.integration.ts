/** What judges have said before each kind of work had numbers of its own (EVA-3, #2188): after the update all of it is there, under the kind that it was, and a program of before goes on beside a new one. */
import { SQL } from 'bun'
import { expect, test } from 'bun:test'
import { cpSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readMigrationFiles, runMigrations } from '@nexgile/db/src/migrate.ts'
import { createTestDatabase } from '@nexgile/db/src/testing.ts'
import { withCredentials } from '@nexgile/db/src/url.ts'
import * as store from '../index.ts'

const DAYS = 60
const DAY = '2026-12-10'

test('the scores of before stand under runs, those of an agent that talks under answers, with an owner of the database that is no superuser', async () => {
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
    const files = readMigrationFiles(store.STORE_MIGRATIONS_DIR)
    const kinds = files.find(({ file }) => file.endsWith('_quality_kinds.sql'))!
    for (const { id, file } of files) if (id < kinds.id) cpSync(join(store.STORE_MIGRATIONS_DIR, file), join(folder, file))
    await runMigrations({ url, dir: folder, env: 'production', report: () => {} })
    // three agents in two areas: one runs, one talks, and of one the runs are gone long since, but it is known that it talks
    await admin.begin(async (sql) => {
      await sql`set local session_replication_role = replica`
      await sql`insert into areas (id, name, created_at) values ('finance', 'Finance', now()), ('support', 'Support', now())`
      for (const [area, agent, workflow] of [['finance', 'desk', 'refund'], ['support', 'talker', 'chat:talker']]) {
        await sql`insert into runs (area_id, id, case_id, release_id, package, workflow, state, started_by_kind, started_by, input, created_at, ended_at) select ${area}, ${area} || '-' || i, ${area} || '-' || i, 'r', 'shop', ${workflow}, 'done', 'event', 'x', '{}', now(), now() from generate_series(1, 40) i`
        await sql`insert into quality_runs (area_id, run_id, agent, package, day, version, why, place, state, score, chosen_at, ended_at) select ${area}, ${area} || '-' || i, ${agent}, 'shop', ${DAY}::text::date - i, '1.0.0', 'sample', i::text, 'judged', 4, now(), now() from generate_series(1, 40) i`
      }
      await sql`insert into chat_agents (area_id, package, agent, title, open_to) values ('support', 'shop', 'quiet', 'Quiet', '{employee}')`
      for (const [area, agent] of [['finance', 'desk'], ['support', 'talker'], ['support', 'quiet']]) {
        await sql`insert into quality_agents (area_id, package, agent, chosen_until) values (${area}, 'shop', ${agent}, ${DAY}::text::date)`
        await sql`insert into quality_days (area_id, day, package, agent, version, runs, chosen, judged, low, critical, score_sum, score_squares, no_result, left_out, problem, marks_good, marks_bad, warned)
          select ${area}, ${DAY}::text::date - i, 'shop', ${agent}, '1.0.0', 100, 10, 7, 2, 1, 28, 115, 1, 2, 'no_money', 3, 4, case when i = 3 then 'under' end from generate_series(0, ${DAYS - 1}::int) i`
        await sql`insert into quality_day_scores (area_id, day, package, agent, version, judge, title, judged, low, critical, score_sum) select ${area}, ${DAY}::text::date - i, 'shop', ${agent}, '1.0.0', 'ready:tone@1', 'Tone', 7, 2, 1, 28 from generate_series(0, ${DAYS - 1}::int) i`
        await sql`insert into quality_costs (area_id, day, package, agent, usd) select ${area}, ${DAY}::text::date - i, 'shop', ${agent}, 0.25 from generate_series(0, ${DAYS - 1}::int) i`
      }
    })
    const before = await admin`select * from quality_days order by area_id, day, agent`

    await store.migrateStore({ url, version: '9.0.0' })
    opened = await store.openStore({ url, objects: new store.FolderObjects(join(folder, 'objects')), allowOwner: true })
    expect(await admin`select * from quality_days order by area_id, day, agent`).toEqual(before)
    const span = { from: '2026-01-01', to: DAY }
    for (const [area, agent, kind, other] of [['finance', 'desk', 'run', 'answer'], ['support', 'talker', 'answer', 'run'], ['support', 'quiet', 'answer', 'run']] as const) {
      const of = { package: 'shop', agent }
      const inArea = <T>(work: (tx: store.AreaTx) => Promise<T>): Promise<T> => opened!.inArea(area, work)
      const together = await inArea((tx) => store.listQualityDays(tx, { ...span, of }))
      const its = await inArea((tx) => store.listKindDays(tx, { ...span, of, kind }))
      expect([its.length, together.length]).toEqual([DAYS, DAYS])
      // the same numbers, day by day, and the day of the warning too
      for (const [index, row] of its.entries()) expect(row).toMatchObject(Object.fromEntries(Object.entries(together[index]!).filter(([name]) => name in row)))
      expect(its.filter(({ warned }) => warned === 'under')).toHaveLength(1)
      expect(await inArea((tx) => store.listKindDays(tx, { ...span, of, kind: other }))).toEqual([])
      expect((await inArea((tx) => store.listJudgingCostsOfKinds(tx, span))).filter((one) => one.agent === agent).map(({ kind: its }) => its)).toEqual(Array.from({ length: DAYS }, () => kind))
      expect((await inArea((tx) => store.listJudgesOfDays(tx, of, { ...span, kind }))).map(({ judge }) => judge)).toContain('ready:tone@1')
      expect((await admin`select distinct kind from quality_runs where area_id = ${area}`) as object[]).toEqual([{ kind }])
    }
  } finally {
    await opened?.close()
    rmSync(folder, { recursive: true, force: true })
    await admin.unsafe(`reassign owned by ${login} to current_user; drop owned by ${login}; drop role if exists ${login}`).catch(() => {})
    await admin.close()
    await database.drop()
  }
}, 60_000)
