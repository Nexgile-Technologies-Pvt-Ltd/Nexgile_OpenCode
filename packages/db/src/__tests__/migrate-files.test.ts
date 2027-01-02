import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  alteredTables,
  checkSequence,
  jsonReporter,
  MIGRATIONS_DIR,
  MigrationFileError,
  pad,
  planMigrations,
  readGlobalTables,
  readMigrationFiles,
  sha256,
  SUPERSEDED_SHA256,
  wantsJson,
  type MigrationFile,
} from '../migrate.ts'

const dirs: string[] = []
function folder(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'nexgile-migrations-'))
  dirs.push(dir)
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text)
  return dir
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

function file(id: number, name = `m${id}`, sql = `select ${id};`): MigrationFile {
  return { id, name, file: `${pad(id)}_${name}.sql`, sql, sha256: sha256(sql), noTransaction: false }
}

describe('readMigrationFiles', () => {
  test('reads files in number order with their sha256', () => {
    const dir = folder({ '0002_second.sql': 'select 2;', '0001_first.sql': 'select 1;', 'README.md': 'not a migration' })
    const files = readMigrationFiles(dir)
    expect(files.map((f) => f.file)).toEqual(['0001_first.sql', '0002_second.sql'])
    expect(files[0]).toMatchObject({ id: 1, name: 'first', sql: 'select 1;' })
    expect(files[0]!.sha256).toBe(sha256('select 1;'))
    expect(files[0]!.sha256).toMatch(/^[0-9a-f]{64}$/)
  })

  test('the real folder starts with 0001_base.sql and has no gap', () => {
    const files = readMigrationFiles(MIGRATIONS_DIR)
    expect(files[0]?.file).toBe('0001_base.sql')
    files.forEach((f, i) => expect(f.id).toBe(i + 1))
  })

  test('a missing number is refused naming the number', () => {
    const dir = folder({ '0001_a.sql': 'select 1;', '0003_c.sql': 'select 3;' })
    expect(() => readMigrationFiles(dir)).toThrow(MigrationFileError)
    expect(() => readMigrationFiles(dir)).toThrow('migration 0002 is missing (found 0003_c.sql instead)')
  })

  test('a folder that does not start at 0001 is refused', () => {
    const dir = folder({ '0002_b.sql': 'select 2;' })
    expect(() => readMigrationFiles(dir)).toThrow('migration 0001 is missing')
  })

  test('two files with one number are refused naming both', () => {
    const dir = folder({ '0001_a.sql': 'select 1;', '0001_b.sql': 'select 1;' })
    expect(() => readMigrationFiles(dir)).toThrow('two migration files have number 0001: 0001_a.sql and 0001_b.sql')
  })

  test.each([['1_short.sql'], ['0001-dash.sql'], ['0001_Upper.sql'], ['0001_.sql'], ['00001_five.sql'], ['0001_space name.sql']])('bad file name %s is refused', (name) => {
    const dir = folder({ [name]: 'select 1;' })
    expect(() => readMigrationFiles(dir)).toThrow(MigrationFileError)
    expect(() => readMigrationFiles(dir)).toThrow('NNNN_name.sql')
  })

  test('a missing folder is refused', () => {
    expect(() => readMigrationFiles(join(tmpdir(), 'nexgile-no-such-folder'))).toThrow('migrations folder not found')
  })

  test('an empty folder has no migrations', () => {
    expect(readMigrationFiles(folder({}))).toEqual([])
  })

  test('a one-byte change gives another checksum', () => {
    expect(sha256('select 1;')).not.toBe(sha256('select 1; '))
  })
})

describe('checkSequence', () => {
  test('sorts by number', () => {
    expect(checkSequence([file(2), file(1), file(3)]).map((f) => f.id)).toEqual([1, 2, 3])
  })
})

describe('alteredTables', () => {
  test('each table that a file changes, once and in the order of the file; not what stands in a comment, and not what it only refers to', () => {
    const sql = `-- alter table notes add column no int;
      create table run_releases (run_id text references runs (id));
      ALTER TABLE runs add column asked_by jsonb, add column parent_step text;
      alter table if exists only releases add column at timestamptz;
      alter  table run_releases enable row level security; alter table runs add column more text;
      create index i on cases (id);`
    expect(alteredTables(sql)).toEqual(['runs', 'releases', 'run_releases'])
    expect(alteredTables('create table a (id int)')).toEqual([])
  })
})

describe('planMigrations', () => {
  test('nothing applied: everything is pending', () => {
    const plan = planMigrations([file(1), file(2)], [])
    expect(plan.pending.map((f) => f.id)).toEqual([1, 2])
    expect(plan.changed).toEqual([])
    expect(plan.unknown).toEqual([])
  })

  test('applied files with the same checksum are not pending', () => {
    const files = [file(1), file(2)]
    const plan = planMigrations(files, [{ id: 1, name: 'm1', sha256: files[0]!.sha256 }])
    expect(plan.pending.map((f) => f.id)).toEqual([2])
    expect(plan.changed).toEqual([])
  })

  test('an applied file whose text changed is reported as changed', () => {
    const plan = planMigrations([file(1, 'm1', 'select 10;')], [{ id: 1, name: 'm1', sha256: sha256('select 1;') }])
    expect(plan.changed.map((f) => f.file)).toEqual(['0001_m1.sql'])
    expect(plan.pending).toEqual([])
  })

  test('an applied id with no file (a newer release ran it) is unknown, not an error', () => {
    const plan = planMigrations([file(1)], [
      { id: 1, name: 'm1', sha256: file(1).sha256 },
      { id: 3, name: 'm3', sha256: 'x' },
      { id: 2, name: 'm2', sha256: 'y' },
    ])
    expect(plan.unknown.map((u) => u.id)).toEqual([2, 3])
    expect(plan.pending).toEqual([])
    expect(plan.changed).toEqual([])
  })

  test('an applied earlier copy listed as superseded is not a change; any other copy still is', () => {
    const files = [file(1, 'm1', 'select 10;'), file(2, 'm2', 'select 20;')]
    const superseded = { 1: [sha256('select 1;')], 2: [sha256('select 2;')] }
    const plan = planMigrations(
      files,
      [
        { id: 1, name: 'm1', sha256: sha256('select 1;') },
        { id: 2, name: 'm2', sha256: sha256('select 2 -- edited by hand;') },
      ],
      superseded,
    )
    expect(plan.superseded.map((f) => f.file)).toEqual(['0001_m1.sql'])
    expect(plan.changed.map((f) => f.file)).toEqual(['0002_m2.sql'])
    expect(plan.pending).toEqual([])
  })

  test('the current copy of a superseded migration is neither superseded nor changed', () => {
    const files = [file(1, 'm1', 'select 10;')]
    const plan = planMigrations(files, [{ id: 1, name: 'm1', sha256: files[0]!.sha256 }], { 1: [sha256('select 1;')] })
    expect(plan.superseded).toEqual([])
    expect(plan.changed).toEqual([])
  })

  test('SUPERSEDED_SHA256 lists only earlier copies; 0145 repairs the copy of 0140 it lists, 0147 those of 0142 and 0144, 0568 those of 0511, 0539, 0543, 0544 and 0565', () => {
    const files = new Map(readMigrationFiles().map((f) => [f.id, f]))
    expect(Object.keys(SUPERSEDED_SHA256)).toEqual(['140', '142', '144', '511', '539', '543', '544', '565'])
    for (const [id, earlier] of Object.entries(SUPERSEDED_SHA256)) {
      const current = files.get(Number(id))
      expect(current).toBeDefined()
      expect(earlier).not.toContain(current!.sha256)
    }
    // The first 0140 built spec_agent_chat_messages_waiting_idx in its transaction; 0145 drops it and builds it again.
    const repair = files.get(145)!
    expect(repair.noTransaction).toBe(true)
    expect(repair.sql).toContain('drop index concurrently if exists spec_agent_chat_messages_waiting_idx')
    expect(repair.sql).toContain('create index concurrently spec_agent_chat_messages_waiting_idx')
    // The first 0142 and 0144 built these two in their transactions; 0147 drops them and builds them again (#803, #817).
    const indexes = files.get(147)!
    expect(indexes.noTransaction).toBe(true)
    for (const name of ['spec_attachments_wireframe_version', 'spec_suggestions_answers_thread']) {
      expect(indexes.sql).toContain(`drop index concurrently if exists ${name}`)
      expect(indexes.sql).toMatch(new RegExp(`create (unique )?index concurrently ${name}\\b`))
    }
    // The first copies of these five built six indexes on tables in use in their transactions; 0568 drops them and builds them again (#1979).
    const inUse = files.get(568)!
    expect(inUse.noTransaction).toBe(true)
    for (const [id, names] of Object.entries({
      511: ['connected_system_people_look_idx'],
      539: ['studio_releases_again', 'studio_releases_open'],
      543: ['studio_tries_examples'],
      544: ['studio_project_origins_given'],
      565: ['org_ai_policies_without_ai'],
    })) {
      for (const name of names) {
        expect(files.get(Number(id))!.sql).not.toMatch(new RegExp(`(create|drop) (unique )?index ${name}\\b`))
        expect(inUse.sql).toContain(`drop index concurrently if exists ${name}`)
        expect(inUse.sql).toMatch(new RegExp(`create (unique )?index concurrently ${name}\\b`))
      }
    }
  })
})

describe('readGlobalTables', () => {
  test('reads the backticked names of the table', () => {
    const names = readGlobalTables(MIGRATIONS_DIR)
    expect([...names].sort()).toEqual([
      'advisories',
      'advisory_ranges',
      'advisory_reads',
      'audit_anchors',
      'audit_chain_heads',
      'beta_allowlist',
      'billing_webhook_events',
      'code_index_copies',
      'connection_proofs',
      'deletion_requests',
      'email_sign_in_codes',
      'email_suppressions',
      'feature_flag_changes',
      'feature_flags',
      'first_owner_links',
      'idempotency_keys',
      'identity_keys',
      'legal_acceptances',
      'oauth_clients',
      'oauth_codes',
      'oauth_device_codes',
      'oauth_grants',
      'oauth_requests',
      'oauth_tokens',
      'organizations',
      'plans',
      'platform_settings',
      'push_devices',
      'push_keys',
      'push_settings',
      'rate_limit_windows',
      'runner_capacity',
      'schema_migrations',
      'sign_in_attempts',
      'signing_keys',
      'sso_saml_assertions',
      'subprocessor_notices',
      'subprocessor_subscribers',
      'user_git_identities',
      'user_git_link_attempts',
      'user_identities',
      'user_sessions',
      'user_tours',
      'users',
      'waitlist',
      'webhook_deliveries',
    ])
  })

  test('a folder without the file lists nothing', () => {
    expect(readGlobalTables(folder({})).size).toBe(0)
  })

  test('only first-column names in backticks count', () => {
    const dir = folder({ 'GLOBAL_TABLES.md': '| Table | Why |\n|---|---|\n| `users` | people |\n| plain | no backticks |\nText `ignored` here\n' })
    expect([...readGlobalTables(dir)]).toEqual(['users'])
  })
})

describe('the output of up', () => {
  test('JSON with --json and by default in staging and production; --text wins', () => {
    expect(wantsJson([], undefined)).toBe(false)
    expect(wantsJson([], 'development')).toBe(false)
    expect(wantsJson([], 'test')).toBe(false)
    expect(wantsJson(['--json'], 'development')).toBe(true)
    expect(wantsJson([], 'staging')).toBe(true)
    expect(wantsJson([], 'production')).toBe(true)
    expect(wantsJson(['--text'], 'production')).toBe(false)
  })

  test('a JSON line has time, level, service, env, msg, event and the fields', () => {
    const lines: string[] = []
    jsonReporter('production', (l) => lines.push(l))({ level: 'info', event: 'migration_applied', msg: 'applied 0001_base.sql in 12 ms', migration: '0001_base.sql', duration_ms: 12 })
    jsonReporter(undefined, (l) => lines.push(l))({ level: 'info', event: 'migrations_up_to_date', msg: 'nothing to apply' })
    const [applied, upToDate] = lines.map((l) => JSON.parse(l) as Record<string, unknown>)
    expect(Object.keys(applied!)).toEqual(['time', 'level', 'service', 'env', 'msg', 'event', 'migration', 'duration_ms'])
    expect(applied).toMatchObject({ level: 'info', service: 'nexgile-migrate', env: 'production', event: 'migration_applied', migration: '0001_base.sql', duration_ms: 12 })
    expect(upToDate).toMatchObject({ env: 'development', event: 'migrations_up_to_date' })
  })
})
