/**
 * OPS-06 step 8: `infra/dr/tables.json` lists every table `packages/db/migrations/` leaves in the database, and nothing
 * else, so `verify-db.ts` checks every table of a restored database. No database needed.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { migrationTables, readMigrations, readTablesList, tablesListProblems } from '../tables.ts'

const scratch = mkdtempSync(join(tmpdir(), 'dr-tables-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

describe('infra/dr/tables.json', () => {
  test('lists exactly the tables the migrations make', () => {
    const tables = migrationTables(readMigrations())
    expect(tables.size).toBeGreaterThan(40)
    expect(tablesListProblems(readTablesList(), tables)).toEqual([])
  })

  test('the tables every live platform has rows in are not optional', () => {
    const list = readTablesList()
    const required = Object.entries(list).filter(([, v]) => !v.optional).map(([k]) => k).sort()
    // runner_capacity holds its one row from migration 0022 on (OPS-13): without it every start is refused
    expect(required).toEqual(['audit_chain_heads', 'audit_events', 'jobs', 'memberships', 'organizations', 'plans', 'runner_capacity', 'schema_migrations', 'signing_keys', 'user_identities', 'users'])
    // Unlogged tables are emptied by crash recovery, so a point-in-time restore never has their rows
    expect(list.rate_limit_windows).toEqual({ optional: true, counts: false })
  })

  test('only queue, cache and lock tables, whose rows come and go on their own, skip the row-count comparison', () => {
    const notCounted = Object.entries(readTablesList()).filter(([, v]) => v.counts === false).map(([k]) => k).sort()
    expect(notCounted).toEqual([
      'audit_export_locks', 'automation_case_debounce', 'automation_debounce', 'data_turns', 'email_outbox', 'email_sign_in_codes', 'gateway_connections', 'git_install_attempts', 'idempotency_keys', 'jobs',
      'knowledge_parts', 'knowledge_recording_parts', 'oauth_codes', 'oauth_device_codes', 'oauth_requests', 'program_given_files', 'rate_limit_windows', 'sign_in_attempts', 'spec_collab_tickets', 'spec_decision_undos', 'sso_saml_assertions', 'user_git_link_attempts',
    ])
    for (const [, v] of Object.entries(readTablesList())) expect(v.counts === undefined || v.counts === false).toBe(true)
  })

  test('an entry holds optional and, at most, counts', () => {
    const file = join(scratch, 'tables.json')
    writeFileSync(file, JSON.stringify({ a: { optional: true, counts: 'no' } }))
    expect(() => readTablesList(file)).toThrow('a.counts must be true or false')
    writeFileSync(file, JSON.stringify({ a: { optional: true, compare: false } }))
    expect(() => readTablesList(file)).toThrow('a has unknown keys compare')
    writeFileSync(file, JSON.stringify({ a: { optional: false, counts: false } }))
    expect(readTablesList(file)).toEqual({ a: { optional: false, counts: false } })
  })
})

describe('migrationTables', () => {
  test('create table in every spelling; comments, strings and function bodies are not statements', () => {
    const tables = migrationTables([
      `create table a (id int);
       CREATE TABLE IF NOT EXISTS "b" (id int);
       create unlogged table public.c (id int);
       create table "public"."d" (id int);
       -- create table not_a_table (x int);
       /* create table also_not (x int); */
       insert into notes values ('create table in_a_string (x int)');
       create function f() returns void as $body$ begin create table in_a_body (x int); end $body$ language plpgsql;
       create index a_idx on a (id);`,
    ])
    expect([...tables].sort()).toEqual(['a', 'b', 'c', 'd'])
  })

  test('a later migration that drops or renames a table', () => {
    const tables = migrationTables(['create table old (id int); create table kept (id int);', 'drop table if exists old;', 'alter table kept rename to renamed;'])
    expect([...tables].sort()).toEqual(['renamed'])
  })

  test('a migration that adds a table the list lacks, and a row for a table no migration makes', () => {
    const problems = tablesListProblems({ a: { optional: false }, gone: { optional: true } }, migrationTables(['create table a (id int); create table brand_new (id int);']))
    expect(problems).toEqual([
      'brand_new is created by a migration but is not in infra/dr/tables.json',
      'gone is in infra/dr/tables.json but no migration creates it (or one drops it)',
    ])
  })
})
