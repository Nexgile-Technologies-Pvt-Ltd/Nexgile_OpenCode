/**
 * OPS-02 (#416) step 7: infra/db/bootstrap-roles.sql creates PLT-02's three (and OPS-06's dump role,
 * database roles in a new environment before the first migration.
 *
 * Always: the script holds no password, stops on the first error, gives no
 * role BYPASSRLS (D7 in ADR 0007: nexgile_migrator and nexgile_system see
 * every row through 0049_platform_roles_policy.sql instead), never makes a
 * superuser, creates citext for the migrations, and creates pgvector where the server lets it (LNG-1.1).
 *
 * Against a real server only when NEXGILE_BOOTSTRAP_ROLES_DB_URL names the
 * superuser of a disposable PostgreSQL 16 server (the test creates and drops
 * roles there; never point it at a shared database), else skipped with a
 * printed reason: first run, second run, attributes reset, passwords kept,
 * the migrations run as nexgile_migrator, and a managed service's kind of
 * admin (CREATEROLE and CREATEDB, not a superuser) runs the whole flow, after
 * which nexgile_system sees every organisation and nexgile_app only its own.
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

  it('gives no role BYPASSRLS, never makes a superuser, and stops on a role that has either', () => {
    const roles = ['nexgile_app', 'nexgile_backup', 'nexgile_migrator', 'nexgile_system']
    for (const role of roles) {
      expect(sql).toMatch(new RegExp(`^\\s*CREATE ROLE ${role} LOGIN NOBYPASSRLS;$`, 'm'))
      expect(sql).toMatch(new RegExp(`^ALTER ROLE ${role} LOGIN NOCREATEDB NOCREATEROLE;$`, 'm'))
      // Only a superuser may name these three in ALTER ROLE (PostgreSQL 16), so the script does it only as one.
      expect(sql).toMatch(new RegExp(`^\\s+ALTER ROLE ${role} NOSUPERUSER NOBYPASSRLS NOREPLICATION;$`, 'm'))
    }
    expect(sql).toMatch(/IF \(SELECT rolsuper FROM pg_roles WHERE rolname = current_user\) THEN/)
    expect(sql).toMatch(/AND \(rolbypassrls OR rolsuper OR rolreplication OR NOT rolcanlogin\);/)
    expect(sql).not.toMatch(/(?<!NO)BYPASSRLS/)
    expect(sql).not.toMatch(/(?<!NO)SUPERUSER/)
    expect(sql).not.toMatch(/(?<!NO)REPLICATION/)
    expect(sql).not.toMatch(/\bDROP\b/i)
    expect([...sql.matchAll(/CREATE ROLE (\w+)/g)].map(m => m[1]).sort()).toEqual(roles)
  })

  it("makes OPS-06's dump role read only by default, and lets it use the schema without creating in it", () => {
    expect(sql).toMatch(/^ALTER ROLE nexgile_backup SET default_transaction_read_only = on;$/m)
    expect(sql).toMatch(/^GRANT USAGE ON SCHEMA public TO nexgile_app, nexgile_system, nexgile_backup;$/m)
    expect(sql).not.toMatch(/CREATE ON SCHEMA public TO [^;]*nexgile_backup/)
  })

  it('creates citext in the application database, which the migrator may not', () => {
    expect(sql.indexOf("SELECT 'CREATE EXTENSION citext'")).toBeGreaterThan(sql.indexOf('\\connect :"dbname"'))
    expect(sql.indexOf('\\connect :"dbname"')).toBeGreaterThan(0)
  })

  it('creates pgvector there too, only 0.8 or later, and a refusal does not stop the script', () => {
    const block = /DO \$vector\$[\s\S]*?\$vector\$;/.exec(sql)?.[0] ?? ''
    expect(sql.indexOf(block)).toBeGreaterThan(sql.indexOf('\\connect :"dbname"'))
    expect(block).toContain('CREATE EXTENSION vector;')
    expect(block).toContain('>= ARRAY[0, 8]')
    expect(block).toMatch(/EXCEPTION WHEN OTHERS THEN/)
    expect(sql).toContain('AS search_by_meaning;')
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
const ROLES = "'nexgile_app', 'nexgile_migrator', 'nexgile_system', 'nexgile_backup'"
// rolname, rolsuper, rolbypassrls, rolreplication, rolcanlogin
const EXPECTED = ['nexgile_app|f|f|f|t', 'nexgile_backup|f|f|f|t', 'nexgile_migrator|f|f|f|t', 'nexgile_system|f|f|f|t'].join('\n')
/** The script's output: the roles, then what came of pgvector (LNG-1.1), which depends on the server and on who asks. */
const report = (stdout: string) => {
  const lines = stdout.trim().split('\n')
  return { roles: lines.slice(0, -1).join('\n'), meaning: lines.at(-1)! }
}
const LIMITED = 'nexgile_test_limited_admin'
const LIMITED_PASSWORD = 'test-only-not-a-secret'
const limitedUrl = (db = 'postgres') => {
  const u = new globalThis.URL(URL!)
  u.username = LIMITED
  u.password = LIMITED_PASSWORD
  u.pathname = `/${db}`
  return u.toString()
}
const dropAll = () => {
  for (const db of [TEST_DB, `${TEST_DB}_nogrant`, 'nexgile']) query(`drop database if exists "${db}" with (force)`)
  // The backup role holds grants and default privileges in the test database, which is dropped first
  query(`drop role if exists nexgile_app, nexgile_migrator, nexgile_system, nexgile_backup, ${LIMITED}`)
}

describe.skipIf(!live)('infra/db/bootstrap-roles.sql against PostgreSQL', () => {
  afterAll(() => {
    if (live) dropAll()
  })

  it('runs on PostgreSQL 16', () => {
    expect(query('show server_version_num').slice(0, 2)).toBe('16')
  })

  it("creates the three roles with the attributes of PLT-02 step 4, and OPS-06's dump role, on a new server", () => {
    dropAll()
    const run = runScript()
    expect({ status: run.status, stderr: run.stderr }).toEqual({ status: 0, stderr: '' })
    expect(report(run.stdout).roles).toBe(EXPECTED)
  })

  it('creates pgvector when the server has 0.8 or later, and says what is missing when it does not', () => {
    const offered = query(`select default_version from pg_available_extensions where name = 'vector'`)
    const created = query(`select extversion from pg_extension where extname = 'vector'`, urlFor('postgres', TEST_DB))
    const { meaning } = report(runScript().stdout)
    if (offered && !/^0\.[0-7]\./.test(offered)) {
      expect(created).toBe(offered)
      expect(meaning).toBe(`pgvector ${offered}`)
    } else {
      expect(created).toBe('')
      expect(meaning).toBe(`off, no pgvector 0.8.0 or later: ${offered ? `the server offers only ${offered}` : 'the server does not have it'} (docs/cloud/database.md, "Search by meaning")`)
    }
  })

  it('runs again without changes and without errors', () => {
    const run = runScript()
    expect({ status: run.status, stderr: run.stderr }).toEqual({ status: 0, stderr: '' })
    expect(report(run.stdout).roles).toBe(EXPECTED)
  })

  it('resets attributes someone changed by hand, when run as a superuser', () => {
    query('alter role nexgile_app bypassrls createdb')
    query('alter role nexgile_system bypassrls replication createrole')
    query('alter role nexgile_migrator superuser')
    expect(runScript().status).toBe(0)
    expect(query(`select rolname, rolsuper, rolbypassrls, rolreplication, rolcreatedb, rolcreaterole from pg_roles where rolname in (${ROLES}) order by 1`)).toBe(
      ['nexgile_app|f|f|f|f|f', 'nexgile_backup|f|f|f|f|f', 'nexgile_migrator|f|f|f|f|f', 'nexgile_system|f|f|f|f|f'].join('\n'),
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

  it('runs as an admin that is not a superuser (CREATEROLE and CREATEDB, as on RDS, Cloud SQL, Azure and OCI)', () => {
    dropAll()
    query(`create role ${LIMITED} login createrole createdb password '${LIMITED_PASSWORD}'`)
    const run = runScript(limitedUrl())
    expect({ status: run.status, stderr: run.stderr }).toEqual({ status: 0, stderr: '' })
    expect(report(run.stdout).roles).toBe(EXPECTED)
    expect(query(`select count(*) from pg_extension where extname = 'citext'`, urlFor('postgres', TEST_DB))).toBe('1')
    // pgvector is not a trusted extension: this admin may not create it, and the script goes on and says so
    if (query(`select 1 from pg_available_extensions where name = 'vector'`)) expect(report(run.stdout).meaning).toMatch(/^off, no pgvector 0\.8\.0 or later: (permission denied to create extension "vector"|the server offers only )/)
    const again = runScript(limitedUrl())
    expect({ status: again.status, stderr: again.stderr }).toEqual({ status: 0, stderr: '' })
  })

  it('such an admin stops loudly on a role that has BYPASSRLS, which it may not remove', () => {
    query('alter role nexgile_system bypassrls')
    const run = runScript(limitedUrl())
    expect(run.status).not.toBe(0)
    expect(run.stderr).toContain('bootstrap-roles: wrong attributes on nexgile_system')
    query('alter role nexgile_system nobypassrls')
  })

  it("then the migrations run as nexgile_migrator, nexgile_system sees every organisation through the platform_roles policy, and nexgile_app only its own", () => {
    const migrate = bun(['packages/db/src/migrate.ts', 'up'], { DATABASE_URL: urlFor('nexgile_migrator', TEST_DB), NEXGILE_ENV: 'staging' })
    expect({ status: migrate.status, stderr: migrate.stderr.slice(-400) }).toMatchObject({ status: 0 })
    const verify = query(
      `select count(*) filter (where c.relrowsecurity), count(*) filter (where c.relrowsecurity and exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname and p.policyname = 'platform_roles')) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r', 'p')`,
      urlFor('postgres', TEST_DB),
    )
    const [withRls, withPolicy] = verify.split('|')
    expect(Number(withRls)).toBeGreaterThan(50)
    expect(withPolicy).toBe(withRls)
    const a = '00000000-0000-7000-8000-0000000b0a0a'
    const b = '00000000-0000-7000-8000-0000000b0b0b'
    // Written by nexgile_system, which has no BYPASSRLS: the policy lets it write rows of any organisation.
    query(`insert into organizations (id, slug, name) values ('${a}', 'boot-a', 'A'), ('${b}', 'boot-b', 'B')`, urlFor('nexgile_system', TEST_DB))
    expect(query(`select rolbypassrls from pg_roles where rolname = current_user`, urlFor('nexgile_system', TEST_DB))).toBe('f')
    expect(query(`select count(*) from organizations where id in ('${a}', '${b}')`, urlFor('nexgile_system', TEST_DB))).toBe('2')
    expect(query(`select count(*) from organizations where id in ('${a}', '${b}')`, urlFor('nexgile_migrator', TEST_DB))).toBe('2')
    const app = (q: string) => query(`begin; select set_config('app.org_id', '${a}', true); ${q}; commit;`, urlFor('nexgile_app', TEST_DB)).split('\n').at(-1)
    expect(app(`select count(*) from organizations where id in ('${a}', '${b}')`)).toBe('1')
    // OPS-06's dump role sees every organisation through backup_read and may change none (0081_backup_role.sql)
    expect(query(`select count(*) from organizations where id in ('${a}', '${b}')`, urlFor('nexgile_backup', TEST_DB))).toBe('2')
    expect(query('show default_transaction_read_only', urlFor('nexgile_backup', TEST_DB))).toBe('on')
    const write = psql(urlFor('nexgile_backup', TEST_DB), ['-c', `begin read write; update organizations set name = 'X' where id = '${a}'; commit;`])
    expect(write.status).not.toBe(0)
    expect(write.stderr).toContain('permission denied for table organizations')
    const dump = spawnSync('pg_dump', ['--format=custom', '--enable-row-security', '--no-sync', '-f', '/dev/null', urlFor('nexgile_backup', TEST_DB)], { encoding: 'utf-8' })
    expect({ status: dump.status, stderr: dump.stderr }).toEqual({ status: 0, stderr: '' })
    // Without the policy, nexgile_system sees nothing: no attribute is doing the work. The policy for guests on this table
    // then asks a function that only nexgile_app may run, so the read is refused.
    query(`drop policy platform_roles on organizations`, urlFor('postgres', TEST_DB))
    const without = psql(urlFor('nexgile_system', TEST_DB), ['-At', '-c', 'select count(*) from organizations'])
    expect(without.status === 0 ? without.stdout.trim() : without.stderr).toMatch(/^0$|permission denied for function guest_/)
  }, 180_000)
})
