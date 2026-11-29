/**
 * OPS-02 (#416) step 7: infra/db/bootstrap-roles.sql creates PLT-02's three
 * database roles in a new environment before the first migration.
 *
 * Always: the script holds no password, stops on the first error, grants
 * BYPASSRLS only to nexgile_migrator and nexgile_system, and never makes a
 * superuser.
 *
 * Against a real server only when NEXGILE_BOOTSTRAP_ROLES_DB_URL names the
 * superuser of a disposable PostgreSQL 16 server (the test creates and drops
 * roles there; never point it at a shared database), else skipped with a
 * printed reason: first run, second run, attributes reset, passwords kept,
 * and an admin that may not grant BYPASSRLS stopped with an error.
 */
import { afterAll, describe, expect, it } from 'bun:test'
import { spawnSync } from 'child_process'
import { readFileSync } from 'fs'
import { join, resolve } from 'path'

const ROOT = resolve(import.meta.dir, '..', '..')
const SCRIPT = join(ROOT, 'infra', 'db', 'bootstrap-roles.sql')
const text = readFileSync(SCRIPT, 'utf-8')
const sql = text.split('\n').filter(line => !line.trimStart().startsWith('--')).join('\n')

describe('infra/db/bootstrap-roles.sql (static)', () => {
  it('holds no password and sets none', () => {
    expect(sql).not.toMatch(/\bPASSWORD\b/i)
    expect(sql).not.toMatch(/\\prompt|\\set\s+\w*pass/i)
  })

  it('lets only nexgile_migrator create objects in the application database', () => {
    expect(sql).toMatch(/^GRANT USAGE, CREATE ON SCHEMA public TO nexgile_migrator;$/m)
    expect(sql).toMatch(/^REVOKE CREATE ON SCHEMA public FROM PUBLIC;$/m)
    expect(sql).not.toMatch(/CREATE ON SCHEMA public TO [^;]*nexgile_(app|system)/)
    expect(sql).toMatch(/^\s*\\set dbname nexgile$/m)
  })

  it('stops on the first error', () => {
    expect(sql).toMatch(/^\\set ON_ERROR_STOP on$/m)
  })

  it('gives BYPASSRLS to nexgile_migrator and nexgile_system only, and never makes a superuser', () => {
    const alter = (role: string) => sql.match(new RegExp(`^ALTER ROLE ${role} (.+);$`, 'm'))?.[1].split(/\s+/) ?? []
    expect(alter('nexgile_app')).toEqual(expect.arrayContaining(['LOGIN', 'NOBYPASSRLS', 'NOSUPERUSER', 'NOCREATEROLE']))
    for (const role of ['nexgile_migrator', 'nexgile_system']) {
      expect(alter(role)).toEqual(expect.arrayContaining(['LOGIN', 'BYPASSRLS', 'NOSUPERUSER', 'NOCREATEROLE']))
    }
    expect(sql).not.toMatch(/(?<!NO)SUPERUSER/)
    expect(sql).not.toMatch(/\bDROP\b/i)
    expect([...sql.matchAll(/CREATE ROLE (\w+)/g)].map(m => m[1]).sort()).toEqual(['nexgile_app', 'nexgile_migrator', 'nexgile_system'])
  })
})

const URL = process.env.NEXGILE_BOOTSTRAP_ROLES_DB_URL
const psqlFound = spawnSync('psql', ['--version'], { encoding: 'utf-8' }).status === 0
const live = Boolean(URL) && psqlFound
if (!live) {
  console.log(`[bootstrap-roles] skipping the server runs: ${!URL ? 'NEXGILE_BOOTSTRAP_ROLES_DB_URL is not set (the superuser URL of a disposable PostgreSQL 16 server)' : 'psql is not installed'}`)
}

const psql = (url: string, args: string[], input?: string) =>
  spawnSync('psql', [url, '-X', '-q', '-v', 'ON_ERROR_STOP=1', ...args], { encoding: 'utf-8', input, env: { ...process.env, PGCONNECT_TIMEOUT: '10' } })
const query = (q: string, url = URL!) => {
  const run = psql(url, ['-At', '-F', '|', '-c', q])
  if (run.status !== 0) throw new Error(run.stderr)
  return run.stdout.trim()
}
const TEST_DB = 'nexgile_bootstrap_test'
const runScript = (url = URL!, dbname: string | null = TEST_DB) =>
  psql(url, ['-At', '-F', '|', ...(dbname ? ['-v', `dbname=${dbname}`] : []), '-f', SCRIPT])
const urlFor = (role: string, db: string) => {
  const u = new globalThis.URL(URL!)
  u.username = role
  u.password = ''
  u.pathname = `/${db}`
  return u.toString()
}
const bun = (args: string[], env: Record<string, string>) =>
  spawnSync('bun', args, { cwd: ROOT, encoding: 'utf-8', env: { ...process.env, ...env } })
const ROLES = "'nexgile_app', 'nexgile_migrator', 'nexgile_system'"
const EXPECTED = ['nexgile_app|f|f|t', 'nexgile_migrator|f|t|t', 'nexgile_system|f|t|t'].join('\n')
const dropAll = () => {
  for (const db of [TEST_DB, `${TEST_DB}_nogrant`, 'nexgile']) query(`drop database if exists "${db}" with (force)`)
  query(`drop role if exists nexgile_app, nexgile_migrator, nexgile_system, nexgile_test_limited_admin`)
}

describe.skipIf(!live)('infra/db/bootstrap-roles.sql against PostgreSQL', () => {
  afterAll(() => {
    if (live) dropAll()
  })

  it('runs on PostgreSQL 16', () => {
    expect(query('show server_version_num').slice(0, 2)).toBe('16')
  })

  it('creates the three roles with the attributes of PLT-02 step 4 on a new server', () => {
    dropAll()
    const run = runScript()
    expect({ status: run.status, stderr: run.stderr }).toEqual({ status: 0, stderr: '' })
    expect(run.stdout.trim()).toBe(EXPECTED)
  })

  it('runs again without changes and without errors', () => {
    const run = runScript()
    expect({ status: run.status, stderr: run.stderr }).toEqual({ status: 0, stderr: '' })
    expect(run.stdout.trim()).toBe(EXPECTED)
  })

  it('resets attributes someone changed by hand', () => {
    query('alter role nexgile_app bypassrls createdb')
    query('alter role nexgile_system nobypassrls')
    expect(runScript().status).toBe(0)
    expect(query(`select rolname, rolbypassrls, rolcreatedb from pg_roles where rolname in (${ROLES}) order by 1`)).toBe(
      ['nexgile_app|f|f', 'nexgile_migrator|t|f', 'nexgile_system|t|f'].join('\n'),
    )
  })

  it('never changes a password set with \\password', () => {
    query(`alter role nexgile_app password 'test-only-not-a-secret'`)
    const before = query(`select rolpassword from pg_authid where rolname = 'nexgile_app'`)
    expect(before).toStartWith('SCRAM-SHA-256$')
    expect(runScript().status).toBe(0)
    expect(query(`select rolpassword from pg_authid where rolname = 'nexgile_app'`)).toBe(before)
  })

  it('creates the application database where only nexgile_migrator may create objects', () => {
    expect(query(`select count(*) from pg_database where datname = '${TEST_DB}'`)).toBe('1')
    const privileges = query(
      `select has_schema_privilege('nexgile_migrator', 'public', 'CREATE'), has_schema_privilege('nexgile_app', 'public', 'CREATE'), has_schema_privilege('nexgile_app', 'public', 'USAGE')`,
      urlFor('postgres', TEST_DB),
    )
    expect(privileges).toBe('t|f|t')
  })

  it("lets nexgile_migrator run PLT-02's migrations, and the app role passes platform-api's role check", () => {
    const migrate = bun(['packages/db/src/migrate.ts', 'up'], { DATABASE_URL: urlFor('nexgile_migrator', TEST_DB) })
    expect({ status: migrate.status, stderr: migrate.stderr.slice(-400) }).toMatchObject({ status: 0 })
    expect(query(`select tableowner from pg_tables where tablename = 'organizations'`, urlFor('postgres', TEST_DB))).toBe('nexgile_migrator')
    const check = bun(['-e', `import { assertAppRole } from './packages/db/src/roles.ts'; await assertAppRole(${JSON.stringify(urlFor('nexgile_app', TEST_DB))}); console.log('app role ok')`], {})
    expect({ status: check.status, out: check.stdout.trim() }).toEqual({ status: 0, out: 'app role ok' })
  }, 120_000)

  it('without the schema grant the first migration fails, which is why the script gives it', () => {
    query(`create database "${TEST_DB}_nogrant"`)
    query(`revoke create on schema public from public`, urlFor('postgres', `${TEST_DB}_nogrant`))
    const migrate = bun(['packages/db/src/migrate.ts', 'up'], { DATABASE_URL: urlFor('nexgile_migrator', `${TEST_DB}_nogrant`) })
    expect(migrate.status).not.toBe(0)
    expect(`${migrate.stdout}${migrate.stderr}`).toContain('permission denied for schema public')
  }, 120_000)

  it('creates the database named nexgile when no dbname is given, and runs again on an existing one', () => {
    expect(runScript(URL!, null).status).toBe(0)
    expect(query(`select count(*) from pg_database where datname = 'nexgile'`)).toBe('1')
    expect(runScript(URL!, null).status).toBe(0)
  })

  it('stops with an error when the admin user may not grant BYPASSRLS, as on some managed services', () => {
    dropAll()
    query(`create role nexgile_test_limited_admin login createrole password 'test-only-not-a-secret'`)
    const limited = new globalThis.URL(URL!)
    limited.username = 'nexgile_test_limited_admin'
    limited.password = 'test-only-not-a-secret'
    const run = runScript(limited.toString())
    expect(run.status).not.toBe(0)
    expect(run.stderr).toContain('BYPASSRLS')
    // The creating block is one transaction: the refusal leaves no role behind.
    expect(query(`select count(*) from pg_roles where rolname in (${ROLES})`)).toBe('0')
  })
})
