/**
 * OPS-03 step 5: the expand-and-contract rules of `migrate verify` on sample migration files (no database).
 * The database half of verify (RLS, grants) and the no-transaction runner are tested in
 * packages/db/test/migrate.integration.ts against PostgreSQL 16.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { MigrationFileError, readMigrationFiles, sha256 } from '../migrate.ts'
import {
  checkExpandContract,
  contractReleases,
  FIRST_CHECKED_MIGRATION,
  isNoTransaction,
  noTransactionProblems,
  parseProductionReleases,
  readBaseFiles,
  splitStatements,
  tokenize,
  type ExpandContractOptions,
  type RuleFile,
} from '../migration-rules.ts'

const DEPLOYED = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678'
/** The numbers of the first and second new file (FIRST_CHECKED_MIGRATION and the one after). */
const F = String(FIRST_CHECKED_MIGRATION).padStart(4, '0')
const G = String(FIRST_CHECKED_MIGRATION + 1).padStart(4, '0')
const OTHER = 'ffffffffffffffffffffffffffffffffffffffff'

const dirs: string[] = []
function folder(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'nexgile-migrate-check-'))
  dirs.push(dir)
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text)
  return dir
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

/** A new migration file numbered from FIRST_CHECKED_MIGRATION. */
function rule(sql: string, offset = 0, name = 'change'): RuleFile {
  const id = FIRST_CHECKED_MIGRATION + offset
  return { id, file: `${String(id).padStart(4, '0')}_${name}.sql`, sql, sha256: sha256(sql) }
}

function check(sql: string | string[], options: ExpandContractOptions = {}) {
  const files = (Array.isArray(sql) ? sql : [sql]).map((s, i) => rule(s, i, `change${i}`))
  return checkExpandContract(files, options)
}

describe('tokenize and splitStatements', () => {
  test('semicolons inside strings, quoted names, dollar quotes and comments do not split', () => {
    const sql = [
      "insert into t values ('a;b', 'it''s; fine', E'back\\'slash;');",
      'create table "odd;name" (id int);',
      'create function f() returns int language plpgsql as $body$ begin perform 1; return $$x;$$; end $body$;',
      '/* block ; /* nested ; */ still comment ; */ select 1;',
      '-- line comment ; with a semicolon',
      'select $1::int;',
    ].join('\n')
    const statements = splitStatements(sql)
    expect(statements.map((s) => s.tokens[0]?.value)).toEqual(['insert', 'create', 'create', 'select', 'select'])
    expect(statements.map((s) => s.line)).toEqual([1, 2, 3, 4, 6])
    expect(statements[0]!.tokens.filter((t) => t.kind === 'string').map((t) => t.value)).toEqual(['a;b', "it's; fine", "back\\'slash;"])
    expect(statements[1]!.tokens.find((t) => t.kind === 'ident')?.value).toBe('odd;name')
  })

  test('a BEGIN ATOMIC function body stays one statement', () => {
    const sql = 'create function g() returns int language sql begin atomic select case when true then 1 end; select 2; end;\nselect 3;'
    const statements = splitStatements(sql)
    expect(statements).toHaveLength(2)
    expect(statements[1]!.text).toBe('select 3')
  })

  test('the statement text is the source without the semicolon, and unquoted words are lower-cased', () => {
    const [s] = splitStatements('  ALTER TABLE Users DROP COLUMN "Name" ;  ')
    expect(s!.text).toBe('ALTER TABLE Users DROP COLUMN "Name"')
    expect(s!.tokens.map((t) => t.value)).toEqual(['alter', 'table', 'users', 'drop', 'column', 'Name'])
  })

  test('comments are collected with their line', () => {
    expect(tokenize('select 1;\n-- contract: abc1234\n/* x */').comments).toEqual([
      { text: '-- contract: abc1234', line: 2, lineComment: true },
      { text: '/* x */', line: 3, lineComment: false },
    ])
  })
})

describe('destructive changes on existing objects fail without a contract line', () => {
  const cases: Array<[string, string, string]> = [
    ['DROP COLUMN', 'alter table users drop column display_name;', 'DROP COLUMN on users.display_name'],
    ['DROP COLUMN without the COLUMN word', 'alter table users drop display_name;', 'DROP COLUMN on users.display_name'],
    ['DROP COLUMN IF EXISTS, ONLY, IF EXISTS table', 'alter table if exists only users drop column if exists display_name cascade;', 'DROP COLUMN on users.display_name'],
    ['DROP TABLE', 'drop table if exists legacy_sessions cascade;', 'DROP TABLE on legacy_sessions'],
    ['RENAME TO', 'alter table users rename to people;', 'ALTER … RENAME on users'],
    ['RENAME COLUMN', 'alter table users rename column display_name to name;', 'ALTER … RENAME on users.display_name'],
    ['RENAME without the COLUMN word', 'alter table users rename display_name to name;', 'ALTER … RENAME on users.display_name'],
    ['RENAME CONSTRAINT', 'alter table users rename constraint users_pkey to users_pk;', 'ALTER … RENAME on users constraint users_pkey'],
    ['ALTER INDEX … RENAME', 'alter index users_primary_email_key rename to users_email_key;', 'ALTER … RENAME on index:users_primary_email_key'],
    ['ALTER TYPE … RENAME VALUE', "alter type member_role rename value 'admin' to 'manager';", 'ALTER … RENAME on type:member_role'],
    ['ALTER VIEW … RENAME', 'alter view if exists v_users rename to v_people;', 'ALTER … RENAME on view:v_users'],
    ['SET SCHEMA', 'alter table users set schema archive;', 'ALTER … SET SCHEMA on users'],
    ['ALTER COLUMN TYPE', 'alter table users alter column display_name type varchar(80);', 'ALTER COLUMN … TYPE on users.display_name'],
    ['SET DATA TYPE without the COLUMN word', 'alter table users alter display_name set data type text using display_name::text;', 'ALTER COLUMN … TYPE on users.display_name'],
    ['SET NOT NULL', 'alter table users alter column display_name set not null;', 'SET NOT NULL on users.display_name'],
    ['schema-qualified and upper case', 'ALTER TABLE public.USERS DROP COLUMN Display_Name;', 'DROP COLUMN on users.display_name'],
    ['quoted names keep their case', 'alter table "Users" drop column "Name";', 'DROP COLUMN on Users.Name'],
    ['one destructive action among safe ones', 'alter table users add column nick text, drop column display_name, alter column email set default \'\';', 'DROP COLUMN on users.display_name'],
    ['inside a DO block', 'do $$ begin if true then alter table users drop column display_name; end if; end $$;', 'DROP COLUMN on users.display_name'],
  ]
  for (const [title, sql, expected] of cases) {
    test(title, () => {
      const report = check(`-- a migration\n${sql}\n`)
      expect(report.problems).toHaveLength(1)
      expect(report.problems[0]).toContain(`${rule('', 0, 'change0').file}:2: ${expected}`)
      expect(report.problems[0]).toContain('-- contract: <git sha of the release where the code stopped using it>')
      expect(report.fileProblems).toEqual([])
    })
  }

  test('several statements give one problem each, with their lines', () => {
    const report = check('alter table a drop column x;\n\ndrop table b;\nalter table c alter column y set not null;\n')
    expect(report.problems.map((p) => p.split(' breaks')[0])).toEqual([
      `${F}_change0.sql:1: DROP COLUMN on a.x`,
      `${F}_change0.sql:3: DROP TABLE on b`,
      `${F}_change0.sql:4: SET NOT NULL on c.y`,
    ])
  })

  test('DROP TABLE of two tables names both', () => {
    expect(check('drop table a, public.b;').problems.map((p) => p.split(' breaks')[0])).toEqual([`${F}_change0.sql:1: DROP TABLE on a`, `${F}_change0.sql:1: DROP TABLE on b`])
  })
})

describe('changes that are safe pass', () => {
  const safe: Array<[string, string]> = [
    ['a new table, its index, and changes to it in the same file', 'create table notes (id uuid primary key, body text);\ncreate index notes_body_idx on notes (body);\nalter table notes alter column body set not null;\nalter table notes rename column body to text;\nalter table notes alter column text type varchar(500);\ndrop table notes;'],
    ['a new column made not null in the same file (the pattern of 0006)', 'alter table audit_events add column chain_id uuid;\nupdate audit_events set chain_id = gen_random_uuid();\nalter table audit_events alter column chain_id set not null;'],
    ['ADD COLUMN IF NOT EXISTS, then a type change of that column', 'alter table users add column if not exists nick text;\nalter table users alter column nick type varchar(40);'],
    ['constraints, defaults and DROP NOT NULL', "alter table users add constraint users_nick_len check (length(nick) < 50), drop constraint users_old_check;\nalter table users alter column nick drop not null, alter column nick set default '';\nalter table users alter column nick drop default;"],
    ['words in strings, comments and function bodies', "comment on column users.nick is 'drop column nick; alter table users rename to x';\n-- drop table users;\n/* alter table users drop column nick; */\ncreate function cleanup() returns void language plpgsql as $$ begin drop table if exists tmp_rows; end $$;"],
    ['a new type renamed in the same file', "create type state as enum ('a');\nalter type state rename value 'a' to 'b';"],
    ['EXECUTE in a DO block is not read (dynamic SQL; reviewers check it)', "do $$ begin execute 'alter table users drop column nick'; end $$;"],
    ['DROP INDEX, DROP POLICY and DROP FUNCTION are not contract changes', 'drop index if exists users_nick_idx;\ndrop policy if exists org_isolation on notes;\ndrop function if exists cleanup();'],
  ]
  for (const [title, sql] of safe) {
    test(title, () => {
      const report = check(sql)
      expect(report.problems).toEqual([])
      expect(report.checked).toEqual([`${F}_change0.sql`])
    })
  }

  test('a table created by an earlier new file of the same change counts as new', () => {
    const report = check(['create table drafts (id uuid primary key, title text);', 'alter table drafts drop column title;\ncreate index drafts_title_idx on drafts (id);'])
    expect(report.problems).toEqual([])
    expect(report.checked).toEqual([`${F}_change0.sql`, `${G}_change1.sql`])
  })
})

describe('the -- contract: line', () => {
  const contract = (sha: string) => `-- contract: ${sha}\nalter table users drop column display_name;\n`

  test('passes when the release has a successful production deployment (a short sha matches its full sha)', () => {
    expect(check(contract(DEPLOYED), { productionReleases: [OTHER, DEPLOYED] })).toMatchObject({ problems: [], notes: [] })
    expect(check(contract(DEPLOYED.slice(0, 7)), { productionReleases: [DEPLOYED] }).problems).toEqual([])
  })

  test('fails when the release is not in production yet', () => {
    const report = check(contract(DEPLOYED.slice(0, 12)), { productionReleases: [OTHER] })
    expect(report.problems).toEqual([`${F}_change0.sql: contract release ${DEPLOYED.slice(0, 12)} has no successful production deployment (1 known); its change waits until that release is in production`])
  })

  test('fails when nothing is in production at all (an empty list is a list)', () => {
    expect(check(contract(DEPLOYED), { productionReleases: [] }).problems[0]).toContain('has no successful production deployment (0 known)')
  })

  test('without a production list it is a note, not a pass or a failure (CI always passes the list)', () => {
    const report = check(contract(DEPLOYED))
    expect(report.problems).toEqual([])
    expect(report.notes).toEqual([`${F}_change0.sql: contract release ${DEPLOYED} is not confirmed here (no --production-releases list given); CI confirms it against the production deployments`])
  })

  test('must name a git commit', () => {
    for (const bad of ['v1.2.0', 'abc12', 'ABCDEF1234', '', 'abc1234 and more']) {
      const report = check(contract(bad), { productionReleases: [DEPLOYED] })
      expect(report.problems).toEqual([`${F}_change0.sql: "-- contract: ${bad}" must name a git commit (7 to 40 lower-case hex digits)`])
    }
  })

  test('every contract line must be in production', () => {
    const sql = `-- contract: ${DEPLOYED.slice(0, 8)}\n-- contract: ${OTHER.slice(0, 8)}\ndrop table legacy;`
    expect(check(sql, { productionReleases: [DEPLOYED] }).problems).toHaveLength(1)
    expect(check(sql, { productionReleases: [DEPLOYED, OTHER] }).problems).toEqual([])
  })

  test('a contract line inside a string or a function body does not count', () => {
    const sql = "select '-- contract: a1b2c3d4';\ncreate function f() returns int language sql as $$\n-- contract: a1b2c3d4\nselect 1 $$;\nalter table users drop column display_name;"
    expect(contractReleases(sql)).toEqual([])
    expect(check(sql, { productionReleases: [DEPLOYED] }).problems[0]).toContain('DROP COLUMN on users.display_name')
  })
})

describe('index builds', () => {
  test('CREATE INDEX on an existing table must be concurrent', () => {
    const report = check('create unique index if not exists users_nick_key on only users (nick);')
    expect(report.problems).toEqual([
      `${F}_change0.sql:1: CREATE INDEX on users, a table that already exists, blocks its writes for the whole build; use CREATE INDEX CONCURRENTLY in a file that starts with "-- migrate: no-transaction"`,
    ])
  })

  test('CONCURRENTLY inside a transactional file fails (PostgreSQL refuses it there)', () => {
    for (const sql of ['create index concurrently users_nick_idx on users (nick);', 'drop index concurrently users_nick_idx;', 'reindex index concurrently users_nick_idx;']) {
      expect(check(sql).problems).toEqual([`${F}_change0.sql:1: CONCURRENTLY cannot run inside a transaction; put this statement in its own file that starts with "-- migrate: no-transaction"`])
    }
  })

  test('a no-transaction file that drops each index first passes', () => {
    const sql = '-- migrate: no-transaction\n-- The nick search of WEB-xx.\ndrop index concurrently if exists users_nick_idx;\ncreate index concurrently users_nick_idx on users (nick);\nreindex index concurrently users_primary_email_key;\n'
    expect(isNoTransaction(sql)).toBe(true)
    expect(noTransactionProblems('0011_x.sql', sql)).toEqual([])
    expect(check(sql)).toMatchObject({ problems: [], fileProblems: [] })
  })

  test('the index of a table in another schema is dropped where it lies', () => {
    const create = 'create index concurrently waits_aside on engine.waits (until);'
    expect(noTransactionProblems('0011_x.sql', `-- migrate: no-transaction\ndrop index concurrently if exists engine.waits_aside;\n${create}`)).toEqual([])
    // This would look in the schema of the search path, and leave the broken index there
    expect(noTransactionProblems('0011_x.sql', `-- migrate: no-transaction\ndrop index concurrently if exists waits_aside;\n${create}`)[0]).toContain('put "drop index concurrently if exists engine.waits_aside;"')
  })

  test('a no-transaction file: index not dropped first, unnamed index, other statements, directive not first', () => {
    expect(noTransactionProblems('0011_x.sql', '-- migrate: no-transaction\ncreate index concurrently if not exists users_nick_idx on users (nick);')).toEqual([
      '0011_x.sql:2: put "drop index concurrently if exists users_nick_idx;" before this statement: a failed concurrent build leaves an invalid index, and the file runs again from the top',
    ])
    expect(noTransactionProblems('0011_x.sql', '-- migrate: no-transaction\ndrop index concurrently users_nick_idx;\ncreate index concurrently users_nick_idx on users (nick);')[0]).toContain('put "drop index concurrently if exists users_nick_idx;"')
    expect(noTransactionProblems('0011_x.sql', '-- migrate: no-transaction\ncreate index concurrently on users (nick);')).toEqual([
      '0011_x.sql:2: name the index, so the file can drop it first when it runs again',
    ])
    expect(noTransactionProblems('0011_x.sql', '-- migrate: no-transaction\nalter table users add column nick text;')).toEqual([
      '0011_x.sql:2: a no-transaction file may hold only CREATE INDEX CONCURRENTLY, DROP INDEX CONCURRENTLY and REINDEX … CONCURRENTLY (found: alter table users add column nick text)',
    ])
    expect(noTransactionProblems('0011_x.sql', '-- migrate: no-transaction\n')).toEqual(['0011_x.sql: a no-transaction file needs at least one statement'])
    expect(noTransactionProblems('0011_x.sql', 'select 1;\n-- migrate: no-transaction\n')).toEqual(['0011_x.sql:2: "-- migrate: no-transaction" must be the first line of the file'])
    expect(isNoTransaction('\n-- migrate: no-transaction\n')).toBe(false)
    expect(isNoTransaction('﻿-- migrate: no-transaction\r\nselect 1;')).toBe(true)
  })

  test('migrate up refuses a bad no-transaction file as a file error (exit 2), whatever its number', () => {
    const dir = folder({ '0001_a.sql': '-- migrate: no-transaction\nalter table users add column nick text;\n' })
    expect(() => readMigrationFiles(dir)).toThrow(MigrationFileError)
    expect(() => readMigrationFiles(dir)).toThrow('0001_a.sql:2: a no-transaction file may hold only')
    const good = folder({ '0001_a.sql': 'create table t (id int);', '0002_b.sql': '-- migrate: no-transaction\ndrop index concurrently if exists t_id_idx;\ncreate index concurrently t_id_idx on t (id);\n' })
    expect(readMigrationFiles(good).map((f) => f.noTransaction)).toEqual([false, true])
  })
})

describe('which files are checked', () => {
  test(`files numbered below ${String(FIRST_CHECKED_MIGRATION).padStart(4, '0')} were written before the rules and are skipped`, () => {
    const old: RuleFile = { id: 6, file: '0006_old.sql', sql: 'drop table users;', sha256: sha256('drop table users;') }
    expect(checkExpandContract([old])).toMatchObject({ problems: [], checked: [] })
  })

  test("the base commit's unchanged files are skipped, and what they create is not new", () => {
    const merged = rule('create table drafts (id uuid);', 0, 'drafts')
    const change = rule('alter table drafts drop column id;', 1, 'drop')
    const report = checkExpandContract([merged, change], { base: new Map([[merged.file, merged.sha256]]) })
    expect(report.checked).toEqual([change.file])
    expect(report.problems[0]).toContain(`${G}_drop.sql:1: DROP COLUMN on drafts.id`)
  })

  test('a merged file with a DROP stays accepted later (it passed when it merged)', () => {
    const merged = rule(`-- contract: ${DEPLOYED}\ndrop table legacy;`)
    expect(checkExpandContract([merged], { base: new Map([[merged.file, merged.sha256]]), productionReleases: [] })).toMatchObject({ problems: [], checked: [] })
  })

  test('a changed or deleted base file is a file problem', () => {
    const now = rule('create table a (id int, x text);', 0, 'a')
    const report = checkExpandContract([now], { base: new Map([[now.file, sha256('create table a (id int);')], ['0012_gone.sql', 'abc']]) })
    expect(report.fileProblems).toEqual([
      '0012_gone.sql is in the base commit but not here: applied migrations are never deleted or renamed',
      `${F}_a.sql differs from the base commit's copy: a merged migration never changes; add a new file instead`,
    ])
  })

  test('readBaseFiles reads names and sha256 of .sql files only, and names a missing folder', () => {
    const dir = folder({ '0001_a.sql': 'select 1;', 'GLOBAL_TABLES.md': '| `x` |' })
    expect([...readBaseFiles(dir)]).toEqual([['0001_a.sql', sha256('select 1;')]])
    expect(() => readBaseFiles(join(dir, 'nope'))).toThrow('base migrations folder not found')
  })

  test('the real migrations of this repository pass, with no file checked twice', () => {
    const files = readMigrationFiles()
    const report = checkExpandContract(files)
    expect(report).toMatchObject({ problems: [], fileProblems: [], notes: [] })
    expect(report.checked).toEqual(files.filter((f) => f.id >= FIRST_CHECKED_MIGRATION).map((f) => f.file))
  })

  test('no new migration builds an index on a table that an earlier one made while people write to it', () => {
    // All files together (the test above) take every table for a new one, so an index in the transaction of a later file passes there and is
    // refused only on the way to a release, whose database has the table already (0565, #1979). Here each file stands alone after those
    // before it. These were merged before this test was here, and staging runs them, or it has none of their tables yet. Never add a file to the list: build the
    // index in a file of its own that starts with "-- migrate: no-transaction", as 0568 does.
    const merged = [
      '0061_agent_job_checks', '0095_automation_agent_prompt', '0099_work_item_statuses', '0136_knowledge_folders', '0141_feedback_theme_fields',
      '0240_change_requests', '0301_guest_projects', '0320_knowledge_shared_sources', '0341_knowledge_threads', '0368_studio_test_runtime',
      '0395_work_item_run_stories', '0406_held_runs', '0452_skill_proposals_decided', '0494_feedback_connect',
    ].map((name) => `${name}.sql`)
    const base = new Map<string, string>()
    const refused: string[] = []
    const problems: string[] = []
    const files = readMigrationFiles()
    for (const [i, f] of files.entries()) {
      const report = checkExpandContract(files.slice(0, i + 1), { base })
      base.set(f.file, f.sha256)
      if (report.problems.length === 0) continue
      refused.push(f.file)
      if (!merged.includes(f.file)) problems.push(...report.problems)
    }
    expect(problems).toEqual([])
    expect(refused).toEqual(merged)
  })
})

describe('parseProductionReleases', () => {
  test('reads the object the script writes, or a plain array', () => {
    expect(parseProductionReleases(JSON.stringify({ environment: 'production', releases: [DEPLOYED] }))).toEqual([DEPLOYED])
    expect(parseProductionReleases(JSON.stringify([DEPLOYED, OTHER]))).toEqual([DEPLOYED, OTHER])
    expect(parseProductionReleases('{"releases": []}')).toEqual([])
  })

  test('anything else throws, so a broken download never reads as nothing deployed', () => {
    expect(() => parseProductionReleases('<html>')).toThrow('not JSON')
    expect(() => parseProductionReleases('{"message": "Bad credentials"}')).toThrow('no "releases" array')
    expect(() => parseProductionReleases('null')).toThrow('no "releases" array')
    expect(() => parseProductionReleases('["abc1234"]')).toThrow('not a full git sha')
    expect(() => parseProductionReleases('[42]')).toThrow('not a full git sha')
  })
})

describe('migrate.ts verify (command line, no database reachable)', () => {
  const cli = resolve(import.meta.dir, '../migrate.ts')
  async function verify(args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
    // Port 1 refuses connections at once: the rules run before verify needs the database.
    const proc = Bun.spawn([process.execPath, cli, 'verify', ...args], {
      env: { PATH: process.env.PATH ?? '', DATABASE_URL: 'postgres://nexgile:pw@127.0.0.1:1/postgres' },
      stdout: 'pipe',
      stderr: 'pipe',
    })
    const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
    return { code, stdout, stderr }
  }
  const migrations = (extra: Record<string, string>) => {
    const files: Record<string, string> = {}
    for (let id = 1; id < FIRST_CHECKED_MIGRATION; id++) files[`${String(id).padStart(4, '0')}_m${id}.sql`] = `select ${id};`
    return folder({ ...files, ...extra })
  }

  test('prints the rule problems before it needs the database, and exits 1', async () => {
    const dir = migrations({ [`${F}_drop.sql`]: 'alter table users drop column display_name;' })
    const run = await verify(['--dir', dir])
    expect(run.code).toBe(1)
    expect(run.stdout).toContain(`problem: ${F}_drop.sql:1: DROP COLUMN on users.display_name breaks the release that is still serving`)
    expect(run.stdout).toContain(`expand-and-contract rules: 1 new migration checked (${F}_drop.sql)`)
    expect(run.stdout).not.toContain(':pw@')
  })

  test('--base-dir: a changed merged file exits 2', async () => {
    const dir = migrations({ [`${F}_a.sql`]: 'create table a (id int, x text);' })
    const base = migrations({ [`${F}_a.sql`]: 'create table a (id int);' })
    const run = await verify(['--dir', dir, '--base-dir', base])
    expect(run.code).toBe(2)
    expect(run.stdout).toContain(`error: ${F}_a.sql differs from the base commit's copy`)
  })

  test('--production-releases: a missing or broken file exits 1 and says why', async () => {
    const dir = migrations({})
    const missing = await verify(['--dir', dir, '--production-releases', join(dir, 'none.json')])
    expect(missing.code).toBe(1)
    expect(missing.stderr).toContain('file not found')
    writeFileSync(join(dir, 'bad.json'), '{"message":"Bad credentials"}')
    const broken = await verify(['--dir', dir, '--production-releases', join(dir, 'bad.json')])
    expect(broken.code).toBe(1)
    expect(broken.stderr).toContain('no "releases" array')
  })
})
