/**
 * first-start.ts (CTL-10): the first set-up of an installation's database without psql, in platform-api's own image.
 *
 * Always: it knows every command of psql in infra/db/bootstrap-roles.sql, refuses one that it does not know, and no
 * password is in a statement, a line or an error.
 *
 * Against a real server only when NEXGILE_BOOTSTRAP_ROLES_DB_URL names the superuser of a disposable PostgreSQL 16
 * server that asks for passwords (as scripts/__tests__/bootstrap-roles.test.ts; never a shared one): the same roles,
 * rights and extensions as psql makes of the script, twice in a row, after half of it, and with a new password.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SQL } from 'bun'
import { cli, forAPerson, readAddresses, readRolesScript, ROLES_SCRIPT, scramVerifier } from '../first-start.ts'
import { withCredentials } from '../url.ts'

const script = readFileSync(ROLES_SCRIPT, 'utf8')
const folders: string[] = []
function folder(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'first-start-'))
  folders.push(dir)
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text)
  return dir
}
afterAll(() => {
  for (const dir of folders) rmSync(dir, { recursive: true, force: true })
})

describe('bootstrap-roles.sql without psql', () => {
  const steps = readRolesScript(script, 'nexgile')
  const all = [...steps.server, ...steps.database].map((step) => ('run' in step ? step.run : step.each))

  test('every line of the script is in a step, in its order, and nothing of psql is left', () => {
    const lines = (text: string) => text.split('\n').map((line) => line.trim()).filter((line) => line && !line.startsWith('--') && !line.startsWith('\\'))
    const expected = lines(script).map((line) => line.replaceAll(":'dbname'", "'nexgile'").replace(/\s*\\gexec$/, ''))
    expect(all.flatMap(lines)).toEqual(expected)
    expect(all.join('\n')).not.toContain('\\')
    expect(steps.server.filter((step) => 'each' in step)).toEqual([{ each: "SELECT format('CREATE DATABASE %I', 'nexgile')\nWHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'nexgile')" }])
    expect(steps.database[0]).toMatchObject({ each: expect.stringContaining('CREATE EXTENSION citext') })
  })

  test('a command of psql that it does not know is an error, wherever it stands', () => {
    for (const more of ['\\copy users from stdin', '\\i other.sql', '\\password nexgile_app', 'SELECT 1 \\gset']) expect(() => readRolesScript(`${script}\n${more}\n`, 'nexgile')).toThrow('does not know')
    expect(() => readRolesScript(script.replace(/^\\connect.*$/m, ''), 'nexgile')).toThrow('exactly once')
  })

  test('the name of the database is only a name', () => {
    for (const name of ["x'; drop role nexgile_app; --", 'Nexgile', '', 'a-b', '1a']) expect(() => readRolesScript(script, name)).toThrow('name of the database')
  })
})

describe('passwords', () => {
  test('what PostgreSQL keeps is worked out as RFC 5803 says', () => {
    // the example of RFC 7677: the password "pencil"
    const kept = scramVerifier('pencil', Buffer.from('W22ZaJ0SNY7soEsUEjb6gQ==', 'base64'))
    expect(kept).toBe('SCRAM-SHA-256$4096:W22ZaJ0SNY7soEsUEjb6gQ==$WG5d8oPm3OtcPnkdi4Uo7BkeZkBFzpcXkuLmtbsT4qY=:wfPLwcE6nTWhTAmQ7tl2KeoiWGPlZqQxSrmfPwDl2dU=')
  })

  test('two times the same password is kept in two ways, and a quote or a letter outside of ASCII never reaches a statement', () => {
    expect(scramVerifier('same')).not.toBe(scramVerifier('same'))
    expect(scramVerifier("it's")).not.toContain("'")
    for (const wrong of ['', 'with space', 'ümlaut', 'line\nbreak', 'x'.repeat(201)]) expect(() => scramVerifier(wrong)).toThrow('password of the database')
  })
})

describe('the addresses from files', () => {
  const at = (user: string, rest = 'db.shop.example:5432/nexgile') => `postgres://${user}:made-up-secret@${rest}?sslmode=verify-full\n`
  const good = { admin: at('nexgile_admin', 'db.shop.example:5432/postgres'), app: at('nexgile_app'), system: at('nexgile_system'), migrator: at('nexgile_migrator') }
  const ALL = ['admin', 'app', 'system', 'migrator'] as const

  test('reads them, and for the migrations alone only the one of the migrator', () => {
    expect(readAddresses(folder(good), ALL).app).toBe(good.app.trim())
    expect(Object.keys(readAddresses(folder({ migrator: good.migrator }), ['migrator']))).toEqual(['migrator'])
  })

  test('says which file is wrong and never what is in it', () => {
    const wrong: Array<[Partial<typeof good>, string]> = [
      [{ app: at('nexgile_system') }, 'must be the address of nexgile_app'],
      [{ system: 'made-up-secret' }, 'is not a postgres:// address'],
      [{ migrator: 'postgres://nexgile_migrator@db.shop.example/nexgile' }, 'is not a postgres:// address with a password'],
      [{ migrator: at('nexgile_migrator', 'db.shop.example:5432/other') }, 'more than one database'],
      [{ admin: at('nexgile_admin', 'elsewhere.example:5432/postgres') }, 'more than one database server'],
    ]
    for (const [change, says] of wrong) {
      let said = ''
      try {
        readAddresses(folder({ ...good, ...change }), ALL)
      } catch (error) {
        said = (error as Error).message
      }
      expect(said).toContain(says)
      expect(said).not.toContain('made-up-secret')
    }
    const { system: _, ...three } = good
    expect(() => readAddresses(folder(three), ALL)).toThrow(/[\\/]system is missing/)
  })

  test('a wrong word is wrong usage, and a server that does not answer ends with 1, without the password', async () => {
    const before = console.error
    const said: string[] = []
    console.error = (line: string) => void said.push(line)
    try {
      expect(await cli(['--all'])).toBe(2)
      expect(await cli(['--migrate-only', 'x'])).toBe(2)
      const away = Object.fromEntries(Object.entries(good).map(([name, url]) => [name, url.replace('db.shop.example:5432', '127.0.0.1:1').replace('?sslmode=verify-full', '')]))
      expect(await cli([], { FIRST_START_DIR: folder(away) }, () => {})).toBe(1)
    } finally {
      console.error = before
    }
    expect(said.at(-1)).toStartWith('error: ')
    expect(said.join('\n')).not.toContain('made-up-secret')
  })
})

const ADMIN = process.env.NEXGILE_BOOTSTRAP_ROLES_DB_URL
const isLive = Boolean(ADMIN) && spawnSync('psql', ['--version']).status === 0
if (!isLive) console.log('[first-start] skipping the server runs: NEXGILE_BOOTSTRAP_ROLES_DB_URL (the superuser URL of a disposable PostgreSQL 16 server) is not set, or psql is missing')

test('what somebody reads: the migrations in one line, and what went wrong as it is', () => {
  const lines: string[] = []
  const told = forAPerson((line) => void lines.push(line))
  const applied = (migration: string) => told.report({ level: 'info', event: 'migration_applied', msg: `applied ${migration} in 3 ms`, migration, duration_ms: 3 })
  applied('0001_base.sql')
  applied('0002_more.sql')
  told.report({ level: 'warn', event: 'migration_waits', msg: '0003_wide.sql begins again, because other work was in its way: lock, 1 of 5' })
  applied('0003_wide.sql')
  told.report({ level: 'error', event: 'migration_failed', msg: 'failed 0004_bad.sql: relation "x" does not exist' })
  told.end()
  expect(lines).toEqual([
    'migrations: 2 applied, the last is 0002_more.sql',
    '0003_wide.sql begins again, because other work was in its way: lock, 1 of 5',
    'migrations: 1 applied, the last is 0003_wide.sql',
    'failed 0004_bad.sql: relation "x" does not exist',
  ])
})

describe.skipIf(!isLive)('on a real server', () => {
  const ask = async (url: string, query: string) => {
    const sql = new SQL(url, { max: 1 })
    try {
      return (await sql.unsafe(query)) as Array<Record<string, unknown>>
    } finally {
      await sql.close()
    }
  }
  const own = (user: string, password: string, database: string) => withCredentials(ADMIN!, { user, password, database })
  const files = (database: string, round: string) =>
    folder({ admin: ADMIN!, app: own('nexgile_app', `app-${round}`, database), system: own('nexgile_system', `system-${round}`, database), migrator: own('nexgile_migrator', `migrator-${round}`, database) })
  const drop = async () => {
    for (const name of ['first_start_ours', 'first_start_psql']) await ask(ADMIN!, `drop database if exists ${name} with (force)`)
  }
  afterAll(drop)
  /** What the script leaves: the roles, who may do what in the schema, the extensions. */
  const left = async (database: string) => {
    const there = withCredentials(ADMIN!, { database })
    return {
      roles: await ask(there, "select rolname, rolsuper, rolbypassrls, rolreplication, rolcanlogin, rolinherit, rolcreatedb, rolcreaterole from pg_roles where rolname like 'nexgile\\_%' order by 1"),
      schema: await ask(there, "select nspacl::text as rights from pg_namespace where nspname = 'public'"),
      extensions: await ask(there, 'select extname, extversion from pg_extension order by 1'),
    }
  }

  test('makes what psql makes of the script, signs everybody in, migrates, and does it again with a new password', async () => {
    await drop()
    const lines: string[] = []
    const say = (line: string) => void lines.push(line)
    // half of it was done before: the roles are there, the database is not
    expect(await cli([], { FIRST_START_DIR: files('first_start_ours', 'one') }, say)).toBe(0)
    const psql = spawnSync('psql', [ADMIN!, '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-v', 'dbname=first_start_psql', '-f', ROLES_SCRIPT], { encoding: 'utf8' })
    expect(psql.status).toBe(0)
    expect(await left('first_start_ours')).toEqual(await left('first_start_psql'))

    const [{ count }] = (await ask(own('nexgile_system', 'system-one', 'first_start_ours'), 'select count(*)::int as count from schema_migrations')) as [{ count: number }]
    expect(count).toBeGreaterThan(700)
    // hundreds of migrations are one line for whoever waits for them
    expect(lines.filter((line) => line.startsWith('migrations: '))).toEqual([expect.stringMatching(new RegExp(`^migrations: ${count} applied, the last is \\d{4}_\\w+\\.sql$`))])
    expect(lines.length).toBeLessThan(10)

    // the same again changes nothing; another password takes the place of the first
    lines.length = 0
    expect(await cli([], { FIRST_START_DIR: files('first_start_ours', 'two') }, say)).toBe(0)
    expect(lines).toContain('migrations: nothing to apply')
    expect(lines.join('\n')).not.toMatch(/(app|system|migrator)-(one|two)/)
    await ask(own('nexgile_app', 'app-two', 'first_start_ours'), 'select 1')
    await expect(ask(own('nexgile_app', 'app-one', 'first_start_ours'), 'select 1')).rejects.toThrow()

    // a new version: the migrations alone, with one address
    const { FIRST_START_DIR } = { FIRST_START_DIR: folder({ migrator: own('nexgile_migrator', 'migrator-two', 'first_start_ours') }) }
    expect(await cli(['--migrate-only'], { FIRST_START_DIR }, say)).toBe(0)
  }, 120_000)
})
