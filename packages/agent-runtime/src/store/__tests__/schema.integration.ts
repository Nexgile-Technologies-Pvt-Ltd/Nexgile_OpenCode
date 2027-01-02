/** The tables themselves (RTM-1): the migration, the rights of the program's role, the conventions, and which databases it opens. */
import { SQL } from 'bun'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { migrationStatus, readMigrationFiles, runMigrations } from '@nexgile/db/src/migrate.ts'
import { checkExpandContract } from '@nexgile/db/src/migration-rules.ts'
import { createTestDatabase, serverHasVector, startTcpProxy, type TestDatabase } from '@nexgile/db/src/testing.ts'
import { withCredentials } from '@nexgile/db/src/url.ts'
import upgrades from '../../../upgrades.json'
import { FolderObjects, listAreas, migrateStore, needsOf, openStore, OWNERS_POLICIES, PROGRAM_ROLE, STORE_MIGRATIONS_DIR, StoreError, type StoreProblem } from '../index.ts'
import { addTestRelease, addTestRun, createTestStore, type TestStore } from '../testing/index.ts'

const objects = new FolderObjects(join(tmpdir(), 'nexgile-agents-unused'))
const folders: string[] = []
afterAll(() => {
  for (const folder of folders) rmSync(folder, { recursive: true, force: true })
})

async function problemOf(work: Promise<unknown>): Promise<StoreError> {
  try {
    await work
  } catch (err) {
    if (err instanceof StoreError) return err
    throw err
  }
  throw new Error('it was not refused')
}
const codeOf = async (work: Promise<unknown>): Promise<StoreProblem> => (await problemOf(work)).code

const hasVector = await serverHasVector()
/** An empty database for one test. */
async function withEmptyDatabase(work: (database: TestDatabase) => Promise<void>): Promise<void> {
  const database = await createTestDatabase({ migrate: false, report: false })
  try {
    await work(database)
  } finally {
    await database.drop()
  }
}

/** The newest migration of the oldest version from which an upgrade is tested (upgrades.json). */
const OLDEST = Math.min(...upgrades.from.map(({ migration }) => migration))

/** The migrations of the Runtime and one more. */
function newerMigrations(sql: string): string {
  const folder = mkdtempSync(join(tmpdir(), 'nexgile-agents-migrations-'))
  folders.push(folder)
  cpSync(STORE_MIGRATIONS_DIR, folder, { recursive: true })
  const next = String(readMigrationFiles(folder).length + 1).padStart(4, '0')
  writeFileSync(join(folder, `${next}_from_the_future.sql`), sql)
  return folder
}

describe('the migration', () => {
  test.skipIf(!hasVector)('makes the indexes over the vectors when pgvector is there, also when it came later, and once', () =>
    withEmptyDatabase(async ({ url }) => {
      const lines: string[] = []
      const migrate = async (): Promise<string[]> => {
        lines.length = 0
        await migrateStore({ url, version: '1.0.0', report: (e) => lines.push(e.msg) })
        return lines.filter((line) => line.includes('search_vectors') || line.includes('pgvector'))
      }
      expect(await migrate()).toHaveLength(1)
      const sql = new SQL(url, { max: 1 })
      await sql`create extension vector`
      // of the documents, and of what agents remember
      const near = ['search_vectors', 'agent_memory_search'].flatMap((table) => [384, 768, 1024, 1536, 3072].map((dimensions) => `${table}_near_${dimensions}`))
      expect(await migrate()).toEqual([`made ${near.join(', ')}`])
      expect(await migrate()).toEqual([])
      await sql`drop index search_vectors_near_768`
      expect(await migrate()).toEqual(['made search_vectors_near_768'])
      await sql.close()
    }))

  test('runs on an empty database, says so, and a second run changes nothing', () =>
    withEmptyDatabase(async ({ url }) => {
      const files = readMigrationFiles(STORE_MIGRATIONS_DIR).map((f) => f.file)
      const lines: string[] = []
      expect(await migrateStore({ url, version: '1.0.0', report: (e) => lines.push(e.msg) })).toEqual(files)
      const sql = new SQL(url, { max: 1 })
      const shape = async () => ({
        columns: await sql`select table_name, column_name, data_type, is_nullable, column_default from information_schema.columns where table_schema = 'public' order by 1, 2`,
        applied: await sql`select id, name, sha256, applied_at from schema_migrations order by id`,
        versions: await sql`select migration, version, at from program_versions order by migration`,
      })
      const before = await shape()
      lines.length = 0
      expect(await migrateStore({ url, version: '2.0.0', report: (e) => lines.push(e.msg) })).toEqual([])
      expect(lines).toEqual(['nothing to apply', expect.stringMatching(/^the Runtime searches by meaning without pgvector, .* \(docs\/agents\/search\.md\)$/)])
      expect(await shape()).toEqual(before)
      await sql.close()

      const status: string[] = []
      const result = await migrationStatus({ url, dir: STORE_MIGRATIONS_DIR, print: (l) => status.push(l) })
      expect(result.pending).toEqual([])
      expect(status).toEqual(files.map((f) => `applied ${f}`))
    }))

  test('two programs that start at the same moment on an empty database both open it', () =>
    withEmptyDatabase(async ({ url }) => {
      const start = async (version: string) => {
        const applied = await migrateStore({ url, version })
        const store = await openStore({ url, objects, allowOwner: true, connections: 2 })
        const areas = await store.asAdministrator((tx) => listAreas(tx))
        await store.close()
        return { applied: applied.length, areas }
      }
      const starts = await Promise.all(['1.0.0', '1.0.1', '1.0.2', '1.0.3'].map(start))
      expect(starts.map((s) => s.applied).sort()).toEqual([0, 0, 0, readMigrationFiles(STORE_MIGRATIONS_DIR).length])
      expect(starts.every((s) => s.areas.length === 0)).toBe(true)
    }))

  test('keeps the rules for additive migrations', () => {
    expect(checkExpandContract(readMigrationFiles(STORE_MIGRATIONS_DIR)).problems).toEqual([])
  })

  test('builds no index on a table of an earlier migration while everybody who writes to it waits', () => {
    // Together (the test above) every table is a new one, and such an index passes. Here each file stands alone after those before it, as in an
    // upgrade. The first four were merged before this test was here. With 500,000 files and as many memories, their indexes take less than 0.1 s and
    // about 1 s each, so they stay as they are. Never add a file: its index goes into a file of its own that begins with
    // "-- migrate: no-transaction", as in 0167.
    // 0170 was merged against this rule, and a merged file cannot change any more: the databases that have it would not open. Its table has one row for
    // each memory service that an area has ever connected, and only an administrator who changes that writes to it.
    const merged = ['0116_written_files.sql', '0124_memory_seen.sql', '0127_counted_files.sql', '0129_memory_by_meaning.sql', '0170_two_memory_services.sql']
    const files = readMigrationFiles(STORE_MIGRATIONS_DIR)
    const base = new Map<string, string>()
    const refused: string[] = []
    for (const [i, f] of files.entries()) {
      const { problems } = checkExpandContract(files.slice(0, i + 1), { base })
      base.set(f.file, f.sha256)
      if (problems.length > 0) refused.push(...(merged.includes(f.file) ? [f.file] : problems))
    }
    expect(refused).toEqual(merged)
  })

  test('leaves the program of the oldest version that is supported with tables that it can read and write', () =>
    withEmptyDatabase(async ({ url }) => {
      const files = readMigrationFiles(STORE_MIGRATIONS_DIR)
      const before = mkdtempSync(join(tmpdir(), 'nexgile-agents-migrations-'))
      folders.push(before)
      for (const { id, file } of files) if (id <= OLDEST) cpSync(join(STORE_MIGRATIONS_DIR, file), join(before, file))
      await runMigrations({ url, dir: before, env: 'production', report: () => {} })
      const sql = new SQL(url, { max: 1 })
      type Column = { place: string; type: string; needed: boolean }
      const columns = async (): Promise<Column[]> =>
        (await sql`
          select c.relname || '.' || a.attname as place, format_type(a.atttypid, a.atttypmod) as type, a.attnotnull and not a.atthasdef and a.attidentity = '' and a.attgenerated = '' as needed
          from pg_attribute a join pg_class c on c.oid = a.attrelid
          where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and a.attnum > 0 and not a.attisdropped order by 1`) as Column[]
      const old = await columns()
      expect(old.length).toBeGreaterThan(200)
      await migrateStore({ url, version: '9.0.0' })
      const now = new Map((await columns()).map((column) => [column.place, column]))
      await sql.close()
      const tables = new Set(old.map(({ place }) => place.split('.')[0]))
      const known = new Set(old.map(({ place }) => place))
      // each column is there with its type, and a row can still be written without a word about the new ones
      expect(old.filter(({ place, type, needed }) => now.get(place)?.type !== type || (now.get(place)!.needed && !needed))).toEqual([])
      expect([...now.values()].filter(({ place, needed }) => needed && !known.has(place) && tables.has(place.split('.')[0])).map(({ place }) => place)).toEqual([])
    }))

  test('names the newest migration that a program has to know, when it takes something away', () => {
    expect(needsOf('-- needs: 0031\nalter table runs drop column old;')).toBe(31)
    expect(needsOf('-- 0031_new: a table\n--needs: 31\ncreate table a (id int);')).toBe(31)
    for (const sql of ['create table a (id int);', "select '-- needs: 0031';", '-- it needs: 31']) expect(needsOf(sql)).toBe(0)
    for (const { file, id, sql } of readMigrationFiles(STORE_MIGRATIONS_DIR)) {
      expect({ file, isLater: needsOf(sql) > id }).toEqual({ file, isLater: false })
      // what the rules allow only for a later release is not for an older program
      expect({ file, saysSo: !/^--\s*contract:/im.test(sql) || needsOf(sql) > 0 }).toEqual({ file, saysSo: true })
    }
  })

  test('runs with an owner that is no superuser', () =>
    withEmptyDatabase(async ({ url, name }) => {
      const admin = new SQL(url, { max: 1 })
      const owner = `nexgile_test_owner_${name.slice(-12)}`
      const program = `nexgile_test_program_${name.slice(-12)}`
      try {
        await admin.unsafe(`create role ${owner} login password 'owner-password' createrole`)
        await admin.unsafe(`create role ${program} login password 'program-password'`)
        // as an installation where the role exists already and the owner may give it away
        await admin.unsafe(`do $$ begin create role ${PROGRAM_ROLE} nologin; exception when duplicate_object then null; end $$`)
        await admin.unsafe(`grant ${PROGRAM_ROLE} to ${owner} with admin option`)
        await admin.unsafe(`alter database ${name} owner to ${owner}`)
        await admin.unsafe(`alter schema public owner to ${owner}`)
        const ownerUrl = withCredentials(url, { user: owner, password: 'owner-password' })
        const programUrl = withCredentials(url, { user: program, password: 'program-password' })
        await migrateStore({ url: ownerUrl, version: '1.0.0' })

        // the program's login is no member of the role yet
        const refused = await problemOf(openStore({ url: programUrl, objects }))
        expect(refused.code).toBe('wrong_login')
        expect(refused.message).toContain(`grant ${PROGRAM_ROLE} to`)
        // the owner is no login for the program: it could change the record
        expect(await codeOf(openStore({ url: ownerUrl, objects }))).toBe('wrong_login')
        expect(await codeOf(openStore({ url, objects }))).toBe('wrong_login')

        // a wrong password is a problem of the login, for both of them, and is not repeated in the message
        const wrongUrl = withCredentials(url, { user: 'nobody_here', password: 'hidden-word' })
        for (const attempt of [() => openStore({ url: wrongUrl, objects }), () => migrateStore({ url: wrongUrl, version: '1.0.0' })]) {
          const problem = await problemOf(attempt())
          expect(problem.code).toBe('wrong_login')
          expect(problem.message).not.toContain('hidden-word')
        }

        // the owner gives the role to the program's login, and it is no harm to do it again
        for (let time = 1; time <= 2; time++) expect(await migrateStore({ url: ownerUrl, version: '1.0.0', programUrl })).toEqual([])
        const missing = await problemOf(migrateStore({ url: ownerUrl, version: '1.0.0', programUrl: withCredentials(url, { user: 'nobody_here', password: 'x' }) }))
        expect(missing.code).toBe('wrong_login')
        expect(missing.message).toContain('There is no login "nobody_here"')
        const store = await openStore({ url: programUrl, objects })
        expect(await store.asAdministrator((tx) => listAreas(tx))).toEqual([])
        await store.close()
      } finally {
        await admin.unsafe(`reassign owned by ${owner} to current_user`).catch(() => {})
        await admin.unsafe(`drop owned by ${owner}, ${program}`).catch(() => {})
        await admin.unsafe(`drop role if exists ${owner}, ${program}`)
        await admin.close()
      }
    }))
})

describe('which databases the program opens', () => {
  test('an empty one: it says that the migrations have to run', () =>
    withEmptyDatabase(async ({ url }) => {
      const problem = await problemOf(openStore({ url, objects, allowOwner: true }))
      expect(problem.code).toBe('older_database')
      expect(problem.message).toContain('Run the migrations')
    }))

  test('a newer one (after a step back): it works with it and says so, because a migration only adds', () =>
    withEmptyDatabase(async ({ url }) => {
      await migrateStore({ url, version: '1.4.0' })
      const own = readMigrationFiles(STORE_MIGRATIONS_DIR).length
      await migrateStore({ url, version: '1.5.0', migrationsDir: newerMigrations('create table from_the_future (id int);') })
      const heard: unknown[] = []
      const store = await openStore({ url, objects, allowOwner: true, onNewer: (newer) => heard.push(newer) })
      expect(await store.asAdministrator((tx) => listAreas(tx))).toEqual([])
      await store.close()
      expect(heard).toEqual([{ version: '1.5.0', migrations: [own + 1] }])
      // the older one is told to migrate too, as with every installation of a chart: it changes nothing
      expect(await migrateStore({ url, version: '1.4.0' })).toEqual([])
      const again = await openStore({ url, objects, allowOwner: true, migrationsDir: newerMigrations('create table from_the_future (id int);'), onNewer: () => heard.push('again') })
      await again.close()
      expect(heard).toHaveLength(1)
    }))

  test('one whose newer migration needs a newer program: it refuses and names the version it needs', () =>
    withEmptyDatabase(async ({ url }) => {
      await migrateStore({ url, version: '1.4.0' })
      const own = readMigrationFiles(STORE_MIGRATIONS_DIR).length
      await migrateStore({ url, version: '1.5.0', migrationsDir: newerMigrations(`-- needs: ${own + 1}\ncreate table from_the_future (id int);`) })
      const problem = await problemOf(openStore({ url, objects, allowOwner: true }))
      expect(problem.code).toBe('newer_database')
      expect(problem.message).toMatch(/migration \d{4}_from_the_future/)
      expect(problem.message).toContain('Start version 1.5.0 or later')
    }))

  test('one of which it is not known what its newer migration needs: it refuses', () =>
    withEmptyDatabase(async ({ url }) => {
      const migrationsDir = newerMigrations('create table from_the_future (id int);')
      await migrateStore({ url, version: '1.5.0', migrationsDir })
      const sql = new SQL(url, { max: 1 })
      await sql`delete from program_versions where migration > ${readMigrationFiles(STORE_MIGRATIONS_DIR).length}`
      // the program that ran it stopped before it could say so
      expect((await problemOf(openStore({ url, objects, allowOwner: true }))).code).toBe('newer_database')
      // the next one that migrates makes it good
      expect(await migrateStore({ url, version: '1.5.0', migrationsDir })).toEqual([])
      await (await openStore({ url, objects, allowOwner: true })).close()
      await sql.close()
    }))

  test('one that lacks a migration: it names the file', () =>
    withEmptyDatabase(async ({ url }) => {
      await migrateStore({ url, version: '1.4.0' })
      const problem = await problemOf(openStore({ url, objects, allowOwner: true, migrationsDir: newerMigrations('select 1') }))
      expect(problem.code).toBe('older_database')
      expect(problem.message).toContain('_from_the_future.sql')
    }))

  test('one that does not answer: no address and no password in the message', async () => {
    const proxy = startTcpProxy({ host: '127.0.0.1', port: 1 })
    const { port } = proxy
    proxy.stop()
    const problem = await problemOf(openStore({ url: `postgres://someone:hidden-word@127.0.0.1:${port}/nexgile_agents`, objects }))
    expect(problem.code).toBe('unreachable')
    expect(problem.message).not.toContain('hidden-word')
    expect(problem.message).not.toContain(String(port))
    const migrating = await problemOf(migrateStore({ url: `postgres://someone:hidden-word@127.0.0.1:${port}/nexgile_agents`, version: '1.0.0' }))
    expect(migrating.code).toBe('unreachable')
    expect(migrating.message).not.toContain('hidden-word')
  })
})

describe('the rights of the program', () => {
  let t: TestStore
  let owner: SQL
  beforeAll(async () => {
    t = await createTestStore()
    owner = new SQL(t.ownerUrl, { max: 2 })
    const releaseId = await addTestRelease(t.store, 'finance')
    const runId = await addTestRun(t.store, 'finance', { releaseId })
    await owner`insert into run_events (area_id, run_id, number, key, at, type, v, actor_kind, release_digest, details, digest) values ('finance', ${runId}, 1, 'start', now(), 'run.started', 1, 'system', 'x', '{}', ${'0'.repeat(64)})`
    await owner`insert into area_events (area_id, number, at, type, v, actor_kind, digest) values ('finance', 1, now(), 'release.activated', 1, 'system', ${'0'.repeat(64)})`
  })
  afterAll(async () => {
    await owner?.close()
    await t?.drop()
  })

  /** Runs one statement as the program does, over all areas. The SQLSTATE when PostgreSQL refuses it. */
  const asProgram = async (statement: string): Promise<string> => {
    try {
      await owner.begin(async (tx) => {
        await tx`select set_config('role', ${PROGRAM_ROLE}, true), set_config('agent_runtime.area_id', '*', true)`
        await tx.unsafe(statement)
      })
      return 'done'
    } catch (err) {
      return String((err as { errno?: unknown }).errno)
    }
  }

  test('the record takes new rows, and PostgreSQL refuses to change or delete one', async () => {
    for (const table of ['run_events', 'area_events', 'decisions']) {
      expect([table, await asProgram(`update ${table} set at = now()`)]).toEqual([table, '42501'])
      expect([table, await asProgram(`delete from ${table}`)]).toEqual([table, '42501'])
      expect([table, await asProgram(`truncate ${table}`)]).toEqual([table, '42501'])
      expect([table, await asProgram(`select * from ${table}`)]).toEqual([table, 'done'])
    }
    expect((await owner`select count(*)::int as n from run_events`)[0].n).toBe(1)
    // nor by the run that the events hang on, nor by making room for another first event
    expect(await asProgram('delete from runs')).toBe('42501')
    expect(await asProgram(`insert into run_events select area_id, run_id, number, 'another', at, 'run.changed', v, actor_kind, actor_id, release_digest, details, details_digest, details_size, private, previous_digest, digest from run_events`)).toBe('23505')
  })

  test('the schema: no table is made, changed or dropped', async () => {
    for (const statement of [
      'create table mine (id int)',
      'alter table runs add column mine int',
      'drop table run_events',
      'alter table run_events disable row level security',
      'drop policy one_area on runs',
      'grant update on run_events to nexgile_agents',
      'create index mine on runs (id)',
      'create schema mine',
      'insert into schema_migrations (id, name, sha256, duration_ms) values (999, \'x\', \'x\', 1)',
      "insert into program_versions (migration, version) values (999, 'x')",
    ]) {
      const outcome = await asProgram(statement)
      // a grant without the right to give it is only a warning in PostgreSQL
      if (statement.startsWith('grant')) expect((await owner`select has_table_privilege(${PROGRAM_ROLE}, 'run_events', 'update') as yes`)[0].yes).toBe(false)
      else expect([statement, outcome]).toEqual([statement, '42501'])
    }
  })

  test('each table of an area holds the area in its keys, is held to one area, and gives no right that is not meant', async () => {
    const tables = (await owner`
      select c.relname as name, c.relrowsecurity and c.relforcerowsecurity as guarded,
        exists (select 1 from pg_policies p where p.tablename = c.relname and p.policyname = 'one_area' and p.qual like '%agent_runtime.area_id%' and p.with_check like '%agent_runtime.area_id%') as has_policy,
        (select a.attname from pg_index i join pg_attribute a on a.attrelid = c.oid and a.attnum = i.indkey[0] where i.indrelid = c.oid and i.indisprimary) as first_key,
        exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'area_id' and not a.attisdropped) as has_area,
        has_table_privilege(${PROGRAM_ROLE}, c.oid, 'update') as can_update, has_table_privilege(${PROGRAM_ROLE}, c.oid, 'delete') as can_delete, has_table_privilege(${PROGRAM_ROLE}, c.oid, 'truncate') as can_truncate
      from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' order by 1`) as Array<{ name: string; guarded: boolean; has_policy: boolean; first_key: string; has_area: boolean; can_update: boolean; can_delete: boolean; can_truncate: boolean }>
    const ofTheRuntime = ['encryption_keys', 'installation', 'mail_designs', 'organization_rules', 'people', 'person_tours', 'program_versions', 'receivers', 'schema_migrations', 'shared_paces', 'sign_ins', 'studio_link', 'studio_trust']
    expect(tables.filter((x) => !x.has_area && x.name !== 'areas').map((x) => x.name)).toEqual(ofTheRuntime)
    for (const table of tables.filter((x) => !ofTheRuntime.includes(x.name))) {
      expect([table.name, table.guarded, table.has_policy]).toEqual([table.name, true, true])
      // `areas` is the area; a stop may be of the whole Runtime
      expect([table.name, table.first_key]).toEqual([table.name, table.name === 'areas' || table.name === 'stops' ? 'id' : 'area_id'])
    }
    // of a summary only what is too old goes out; of a change of a setting only its seal, and of a proposal only what became of it: `no row is changed` in area-settings.integration.ts
    expect(tables.filter((x) => !x.can_update).map((x) => x.name)).toEqual(['access_questions', 'action_numbers', 'agent_memory_entries', 'amounts_in_parts', 'area_events', 'area_setting_proposals', 'area_settings', 'budget_calls', 'budget_extras', 'budget_marks', 'conversation_events', 'conversation_sheets', 'conversation_summaries', 'decisions', 'documents_read', 'guard_calls', 'heard_events', 'hidden_values', 'kept_changes', 'kept_otherwise', 'known_places', 'left_there', 'letters_in', 'letters_waiting', 'linked_files', 'mail_fronts', 'messages_to_one', 'organization_rules', 'package_uses', 'program_versions', 'question_files', 'record_list_runs', 'record_lists', 'recovery_questions', 'rule_measures', 'run_events', 'run_news', 'run_news_unnumbered', 'run_releases', 'said_no_prints', 'schema_migrations', 'search_parts', 'search_vectors', 'start_rounds', 'studio_trust', 'taken_hours', 'unsent_events', 'worker_offers'])
    expect(tables.filter((x) => x.can_delete).map((x) => x.name)).toEqual(['a2a_call_backs', 'a2a_contexts', 'a2a_offer_callers', 'a2a_offers', 'a2a_refusals', 'a2a_served', 'a2a_talks', 'a2a_tasks', 'a2a_texts', 'a2a_waits', 'absences', 'action_numbers', 'active_releases', 'agent_memories', 'agent_memory_calls', 'agent_memory_deletions', 'agent_memory_entries', 'agent_memory_findings', 'agent_memory_proposals', 'agent_memory_search', 'agent_memory_sent', 'agent_memory_state', 'alert_secrets', 'alert_times', 'amounts_in_parts', 'answers_not_right', 'answers_seen', 'app_starts', 'approved_pages', 'area_access', 'area_roles', 'asked_back', 'asked_tests', 'budget_calls', 'budget_days', 'budget_extras', 'budget_marks', 'budget_rests', 'budget_times', 'budget_turns', 'budgets', 'calls_at_work', 'case_classes', 'case_set_looks', 'case_set_runs', 'case_sets', 'case_tests', 'change_notes', 'changes_since', 'changes_to_read', 'channel_cards', 'channel_events', 'channel_messages', 'channel_offers', 'channel_people', 'channel_secrets', 'channel_talks', 'chat_agents', 'class_changes', 'class_marks', 'class_prints', 'computers', 'connection_checks', 'connection_day_uses', 'connection_days', 'connection_looks', 'connection_proofs', 'connection_tests', 'connection_uses', 'connection_waits', 'connections', 'conversation_events', 'conversation_heard', 'conversation_sheets', 'conversation_summaries', 'conversation_turns', 'conversations', 'costs_beside_runs', 'costs_by_account', 'danger_not_read', 'danger_places', 'danger_reports', 'documents_read', 'encryption_keys', 'entry_facts', 'entry_findings', 'entry_states', 'event_arrivals', 'event_messages', 'event_secrets', 'event_waits', 'fact_graph_changes', 'fact_graph_differences', 'fact_graph_items', 'fact_graphs', 'file_links', 'files', 'files_met', 'guard_calls', 'guard_day_finds', 'guard_days', 'guard_maps', 'heard_events', 'held_runs', 'hidden_values', 'identities', 'identity_connections', 'kept_changes', 'kept_entries', 'kept_values', 'knowledge_bases', 'knowledge_changes', 'knowledge_choosing', 'knowledge_choosing_costs', 'knowledge_document_records', 'knowledge_drafting', 'knowledge_fact_compared', 'knowledge_fact_documents', 'knowledge_fact_maps', 'knowledge_fact_readings', 'knowledge_facts', 'knowledge_from_runs', 'knowledge_group_measured', 'knowledge_group_measurements', 'knowledge_items', 'knowledge_marks', 'knowledge_measured', 'knowledge_measurements', 'knowledge_questions', 'knowledge_reader_members', 'knowledge_reader_sets', 'knowledge_readers', 'knowledge_readings', 'knowledge_rebuilds', 'knowledge_record_kinds', 'knowledge_rereads', 'knowledge_source_channels', 'knowledge_source_news', 'knowledge_source_nodes', 'knowledge_source_pages', 'knowledge_source_watches', 'knowledge_sources', 'knowledge_thing_pairs', 'knowledge_things', 'knowledge_versions', 'known_places', 'leaving_results', 'left_there', 'letters_in', 'letters_out', 'letters_waiting', 'linked_files', 'mail_designs', 'mail_fronts', 'memory_objections', 'memory_outside', 'messages_to_one', 'model_calls', 'model_levels', 'model_states', 'model_tests', 'model_versions', 'named_secrets', 'notices', 'observations', 'outside_computer_acts', 'outside_computers', 'outside_documents', 'outside_domains', 'outside_indexes', 'outside_sessions', 'package_uses', 'page_pieces', 'page_reading_tests', 'page_waits', 'person_access', 'person_asks', 'person_request_finds', 'person_requests', 'planned_pauses', 'promises', 'proof_days', 'public_agents', 'public_counts', 'public_proofs', 'public_questions', 'public_talks', 'public_visitors', 'quality_agents', 'quality_costs', 'quality_day_scores', 'quality_days', 'quality_kind_costs', 'quality_kind_day_scores', 'quality_kind_days', 'quality_lots', 'quality_piece_scores', 'quality_pieces', 'quality_round_costs', 'quality_round_judges', 'quality_round_scores', 'quality_round_works', 'quality_rounds', 'quality_runs', 'quality_scores', 'question_files', 'read_pages', 'receivers', 'refused_requests', 'releases', 'rule_finds', 'rule_measures', 'run_facts_left', 'run_file_parts', 'run_files', 'run_marks', 'run_news', 'run_news_areas', 'run_news_unnumbered', 'run_payers_left', 'run_question_costs', 'run_questions', 'run_series', 'run_sums_left', 'run_tags', 'run_tries', 'run_views', 'run_webhooks', 'said_no', 'said_no_marks', 'said_no_prints', 'schedule_calls', 'schedule_starts', 'search_documents', 'search_models', 'search_parts', 'search_shelves', 'search_vectors', 'search_work', 'secrets', 'sign_ins', 'source_answers', 'source_looks', 'start_lists', 'start_rounds', 'stopped_runs', 'studio_agent_days', 'studio_days', 'studio_link', 'studio_use_areas', 'studio_use_days', 'taken_hours', 'talks_outside', 'things_done', 'tool_changes', 'tool_changes_of_choices', 'translation_costs', 'trigger_events', 'troubles', 'turns', 'unsent_events', 'usage_days', 'usage_gone', 'usage_lines', 'usage_runs', 'use_report_sends', 'use_report_times', 'webhook_calls', 'webhook_secrets', 'webhooks', 'workbench_changes', 'workbench_parts', 'workbench_repositories', 'workbenches', 'worker_calls', 'worker_offers', 'workers', 'write_rights', 'wrong_cases', 'wrong_group_joins', 'wrong_groups'])
    expect(tables.filter((x) => x.can_truncate)).toEqual([])
    // a foreign key to a row of an area holds the area, so that it cannot point into another one
    const keys = (await owner`
      select con.conrelid::regclass::text as "from", con.confrelid::regclass::text as "to", pg_get_constraintdef(con.oid) as def
      from pg_constraint con where con.contype = 'f' and con.connamespace = 'public'::regnamespace`) as Array<{ from: string; to: string; def: string }>
    expect(keys.filter((k) => !['areas', 'people', 'studio_trust'].includes(k.to) && !k.def.startsWith('FOREIGN KEY (area_id,'))).toEqual([])
    expect(keys.length).toBeGreaterThan(20)
  })

  test('what belongs to a run, a case or a conversation has an index for it, so that years of an area are not read to find it', async () => {
    // The program never asks for these rows by this column. To ask by it, add the index and take the line away: without it, every row of the area is read.
    const notAskedBy = [
      // found by its run, or by its place in the order of the area
      'action_attempts.case_id', 'agent_memory_proposals.case_id', 'computers.case_id', 'workbenches.case_id', 'run_news.run_id', 'run_news_unnumbered.run_id', 'unsent_events.run_id', 'letters_out.case_id',
      // found by the number, and by its action
      'action_numbers.run_id',
      // only says where something comes from
      'cases.run_id', 'class_marks.run_id', 'held_runs.as_run_id', 'conversations.first_run_id', 'kept_entries.run_id', 'public_proofs.conversation_id', 'quality_round_scores.run_id', 'run_series.run_id', 'runs.origin_run_id', 'source_answers.run_id',
      'channel_events.conversation', 'channel_talks.conversation',
      // a person asks for each of them by hand, so they stay few
      'class_changes.run_id',
    ]
    const without = (await owner`
      select c.relname || '.' || a.attname as place from pg_attribute a join pg_class c on c.oid = a.attrelid
      where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped and a.attname ~ '(^|_)(run_id|case_id|conversation_id|conversation)$'
        and not exists (select 1 from pg_index i where i.indrelid = c.oid and i.indisvalid and a.attnum = any((string_to_array(i.indkey::text, ' ')::int2[])[1:2])
          and (i.indpred is null or pg_get_expr(i.indpred, i.indrelid) = '(' || a.attname || ' IS NOT NULL)'))`) as Array<{ place: string }>
    expect(without.map(({ place }) => place).sort()).toEqual(notAskedBy.sort())
  })
})

test('the rules for the owner alone, which a restore into the database of another login leaves out, are made again', async () => {
  await withEmptyDatabase(async ({ url }) => {
    const migrate = () => migrateStore({ url, version: '1.0.0' })
    await migrate()
    const sql = new SQL(url, { max: 1 })
    try {
      const named = async () => (await sql`
        select c.relname as table, p.polname as policy, p.polroles = array[c.relowner] as "isOwners" from pg_policy p join pg_class c on c.oid = p.polrelid
        where p.polroles <> array[0::oid] and c.relnamespace = 'public'::regnamespace order by 1`) as Array<{ table: string; policy: string; isOwners: boolean }>
      const all = OWNERS_POLICIES.map(([table, policy]) => ({ table, policy, isOwners: true })).sort((a, b) => (a.table < b.table ? -1 : 1))
      // a new one has to be written down there
      expect(await named()).toEqual(all)
      const [first, second] = OWNERS_POLICIES
      await sql.unsafe(`drop policy ${first![1]} on ${first![0]}; alter policy ${second![1]} on ${second![0]} to ${PROGRAM_ROLE}`)
      expect(await named()).toEqual(all.filter(({ table }) => table !== first![0]).map((one) => ({ ...one, isOwners: one.table !== second![0] })))
      await migrate()
      expect(await named()).toEqual(all)
    } finally {
      await sql.close()
    }
  })
})
