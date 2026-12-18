/**
 * `bun run local:dev` (scripts/local-dev.ts): its arguments, what it reads and what it gives platform-api. Also what
 * the repository promises about it: the committed settings of staging's database pass their own check, and the
 * people and fixed tokens CLAUDE.md lists are the ones the code gives.
 */
import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fixedDevToken } from '../../apps/platform-api/src/modules/api-tokens/dev-token.ts'
import { readUsers } from '../../infra/dev/seed/orgs-and-members.ts'
import {
  apiWatchCommand,
  findPostgresBin,
  LOCAL_API_BUNFIG,
  LOCAL_API_ENTRY,
  LOCAL_DEV_USAGE,
  localApiEnv,
  localDatabase,
  localPeople,
  parseLocalDevArgs,
  postgresBinCandidates,
  postgresMajor,
  readMigrationStatus,
  runLocalDev,
  STAGING_POOL_MAX,
  stagingApiEnv,
  stagingCa,
  stagingSettings,
} from '../local-dev.ts'

const ROOT = resolve(import.meta.dir, '..', '..')
const paths = { repoRoot: ROOT, dataDir: join(ROOT, 'infra', '.data') }

describe('arguments', () => {
  test('a start by default; --detach and --local-db go with a start only; one command at most', () => {
    expect(parseLocalDevArgs([])).toEqual({ command: 'start', detach: false, localDb: false })
    expect(parseLocalDevArgs(['--local-db', '--detach'])).toEqual({ command: 'start', detach: true, localDb: true })
    expect(parseLocalDevArgs(['start', '--detach'])).toEqual({ command: 'start', detach: true, localDb: false })
    for (const command of ['stop', 'status', 'tokens', 'seed', 'help'] as const) expect(parseLocalDevArgs([command]).command).toBe(command)
    expect(parseLocalDevArgs(['-h']).command).toBe('help')
    expect(() => parseLocalDevArgs(['stop', '--detach'])).toThrow('--detach goes with a start')
    expect(() => parseLocalDevArgs(['seed', '--local-db'])).toThrow('--local-db goes with a start')
    expect(() => parseLocalDevArgs(['stop', 'status'])).toThrow('unknown argument "status"')
    expect(() => parseLocalDevArgs(['--reset'])).toThrow('unknown argument "--reset"')
  })

  test('a wrong argument prints the usage and exits 2; help exits 0', async () => {
    const out: string[] = []
    const err: string[] = []
    const io = { out: (l: string) => out.push(l), err: (l: string) => err.push(l) }
    expect(await runLocalDev(['--nope'], io)).toBe(2)
    expect(err.join('\n')).toContain('unknown argument "--nope"')
    expect(err.join('\n')).toContain(LOCAL_DEV_USAGE)
    expect(await runLocalDev(['help'], io)).toBe(0)
    expect(out).toEqual([LOCAL_DEV_USAGE])
  })
})

describe('--local-db: the database of this machine', () => {
  test('reads DATABASE_URL and refuses a host that is not this machine', () => {
    expect(localDatabase('postgres://nexgile:nexgile-dev@127.0.0.1:5442/nexgile')).toEqual({
      url: 'postgres://nexgile:nexgile-dev@127.0.0.1:5442/nexgile',
      adminUrl: 'postgres://nexgile:nexgile-dev@127.0.0.1:5442/postgres',
      user: 'nexgile',
      password: 'nexgile-dev',
      port: 5442,
      database: 'nexgile',
    })
    expect(localDatabase('postgres://u:p@localhost/app_1').port).toBe(5432)
    expect(() => localDatabase(undefined)).toThrow('DATABASE_URL is not set')
    expect(() => localDatabase('not a url')).toThrow('not a URL')
    expect(() => localDatabase('mysql://u:p@127.0.0.1/x')).toThrow('postgres://')
    expect(() => localDatabase('postgres://u:p@db.example.com:5432/nexgile')).toThrow('a database of this machine only')
    expect(() => localDatabase('postgres://u:p@nexgile-staging-db.fly.dev:5432/nexgile')).toThrow('a database of this machine only')
    expect(() => localDatabase('postgres://u:p@127.0.0.1:5442/Nexgile"x')).toThrow('lower-case letters')
  })

  test('finds PostgreSQL in the folders of PATH first, then the usual folders, newest version first', () => {
    const list = (dir: string) => (dir === 'C:\\Program Files\\PostgreSQL' ? ['15', '18', '16', 'pgAdmin'] : dir === '/opt/homebrew/opt' ? ['postgresql@16', 'postgresql@17', 'openssl@3'] : dir === '/usr/lib/postgresql' ? ['14', '16'] : [])
    expect(postgresBinCandidates('win32', 'C:\\bun;C:\\git', list, ';')).toEqual(['C:\\bun', 'C:\\git', 'C:\\Program Files\\PostgreSQL\\18\\bin', 'C:\\Program Files\\PostgreSQL\\16\\bin', 'C:\\Program Files\\PostgreSQL\\15\\bin'])
    expect(postgresBinCandidates('darwin', '/usr/bin', list, ':')).toEqual(['/usr/bin', '/opt/homebrew/opt/postgresql@17/bin', '/opt/homebrew/opt/postgresql@16/bin', '/Applications/Postgres.app/Contents/Versions/latest/bin'])
    expect(postgresBinCandidates('linux', '/usr/bin:/usr/bin', list, ':')).toEqual(['/usr/bin', '/usr/lib/postgresql/16/bin', '/usr/lib/postgresql/14/bin'])
    expect(postgresMajor('pg_ctl (PostgreSQL) 16.4')).toBe(16)
    expect(postgresMajor('pg_ctl (PostgreSQL) 18.3 (Debian 18.3-1)')).toBe(18)
    expect(postgresMajor('psql 16')).toBeNull()
    expect(findPostgresBin([join(ROOT, 'no-such-folder')])).toEqual({ problem: expect.stringContaining('PostgreSQL is not installed') })
  })
})

describe("staging's database", () => {
  const good = ['# a comment', 'DATABASE_URL=postgres://a:pw1@db.example.dev:5432/nexgile?sslmode=verify-full', 'DATABASE_SYSTEM_URL=postgres://b:pw2@db.example.dev:5432/nexgile?sslmode=verify-full', 'PLATFORM_MASTER_KEY=abc'].join('\n')

  test('both URLs must check the certificate and name one host; a problem names the variable and never its value', () => {
    expect(stagingSettings(good)).toEqual({
      DATABASE_URL: 'postgres://a:pw1@db.example.dev:5432/nexgile?sslmode=verify-full',
      DATABASE_SYSTEM_URL: 'postgres://b:pw2@db.example.dev:5432/nexgile?sslmode=verify-full',
      PLATFORM_MASTER_KEY: 'abc',
      host: 'db.example.dev',
    })
    const problem = (text: string): string => {
      try {
        stagingSettings(text)
      } catch (e) {
        return (e as Error).message
      }
      return ''
    }
    for (const [text, says] of [
      [good.replace('sslmode=verify-full', 'sslmode=require'), 'DATABASE_URL must carry sslmode=verify-full'],
      [good.replace('?sslmode=verify-full\nPLATFORM', '\nPLATFORM'), 'DATABASE_SYSTEM_URL must carry sslmode=verify-full'],
      [good.replace('b:pw2@db.example.dev', 'b:pw2@other.example.dev'), 'the two URLs name different hosts'],
      [good.replace('DATABASE_SYSTEM_URL=postgres', 'DATABASE_SYSTEM_URL=mysql'), 'DATABASE_SYSTEM_URL must be a postgres:// URL'],
      [good.replace('PLATFORM_MASTER_KEY=abc', ''), 'PLATFORM_MASTER_KEY is missing'],
      [good.replace('DATABASE_URL=postgres://a:pw1@db.example.dev:5432/nexgile?sslmode=verify-full', 'DATABASE_URL=pw1 pw1'), 'DATABASE_URL is not a URL'],
    ] as const) {
      expect(problem(text)).toBe(`infra/dev/staging-db.env: ${says}`)
      expect(problem(text)).not.toContain('pw1')
    }
  })

  test('the committed file passes, names the public host of the database app, and its certificate authority is in the repository', () => {
    const staging = stagingSettings(readFileSync(join(ROOT, 'infra', 'dev', 'staging-db.env'), 'utf8'))
    expect(staging.host).toBe('nexgile-staging-db.fly.dev')
    // the developers' two logins, never platform-api's own (pg_hba.conf refuses those from the public address)
    expect(new URL(staging.DATABASE_URL).username).toBe('nexgile_dev_app')
    expect(new URL(staging.DATABASE_SYSTEM_URL).username).toBe('nexgile_dev_system')
    expect(readFileSync(stagingCa(ROOT), 'utf8')).toContain('BEGIN CERTIFICATE')
    const hba = readFileSync(join(ROOT, 'infra', 'fly', 'staging', 'db', 'pg_hba.conf'), 'utf8')
    expect(hba).toMatch(/^hostssl\s+all\s+nexgile_app,nexgile_system,nexgile_migrator,nexgile_backup\s+fdaa::\/16\s+scram-sha-256$/m)
    expect(hba).toMatch(/^hostssl\s+all\s+nexgile_app,nexgile_system,nexgile_migrator,nexgile_backup\s+all\s+reject$/m)
    expect(hba).toMatch(/^hostssl\s+all\s+nexgile_dev_app,nexgile_dev_system\s+all\s+scram-sha-256$/m)
    expect(hba).not.toMatch(/^host\s/m)
  })
})

describe('what platform-api gets', () => {
  const stack = {
    NEXGILE_ENV: 'development',
    DATABASE_URL: 'postgres://nexgile:nexgile-dev@127.0.0.1:5442/nexgile',
    PLATFORM_PUBLIC_URL: 'http://localhost:5180',
    PLATFORM_OIDC_ISSUER: 'http://127.0.0.1:9400',
    PLATFORM_SMTP_URL: 'smtp://127.0.0.1:1025',
    PLATFORM_EMAIL_PROVIDER: 'smtp',
    PLATFORM_MASTER_KEY: 'local-key',
    PLATFORM_NOT_A_SETTING: 'x',
    OBJECT_STORAGE_DRIVER: 's3',
    OBJECT_STORAGE_ENDPOINT: 'http://127.0.0.1:8333',
    GITHUB_APP_ID: '1',
    GITLAB_BASE_URL: 'http://127.0.0.1:4111',
    RUNNER_PROVIDER: 'docker',
    RUNNER_IMAGE: 'nexgile/cloud-runner:dev',
    OTEL_EXPORTER_OTLP_ENDPOINT: 'http://127.0.0.1:4318',
  }

  test('nothing that only a container serves: mail to files, objects to a folder, no GitHub, no runner provider, no collector', () => {
    const env = localApiEnv(stack, paths)
    expect(env).toEqual({
      NEXGILE_ENV: 'development',
      DATABASE_URL: stack.DATABASE_URL,
      PLATFORM_PUBLIC_URL: stack.PLATFORM_PUBLIC_URL,
      PLATFORM_OIDC_ISSUER: stack.PLATFORM_OIDC_ISSUER,
      PLATFORM_EMAIL_PROVIDER: 'log',
      PLATFORM_EMAIL_DIR: join(paths.dataDir, 'local-mail'),
      PLATFORM_MASTER_KEY: 'local-key',
      OBJECT_STORAGE_DRIVER: 'fs',
      OBJECT_STORAGE_FS_DIR: join(paths.dataDir, 'local-objects'),
      RUNNER_PROVIDER: 'none',
    })
  })

  test("with staging's database: its two logins and key, the certificate checked, few connections, and the api role only", () => {
    const staging = { DATABASE_URL: 'postgres://a:x@h:5432/nexgile?sslmode=verify-full', DATABASE_SYSTEM_URL: 'postgres://b:y@h:5432/nexgile?sslmode=verify-full', PLATFORM_MASTER_KEY: 'staging-key', host: 'h' }
    const env = stagingApiEnv(stack, staging, paths)
    expect(env).toEqual({
      ...localApiEnv(stack, paths),
      DATABASE_URL: staging.DATABASE_URL,
      DATABASE_SYSTEM_URL: staging.DATABASE_SYSTEM_URL,
      DATABASE_POOL_MAX: String(STAGING_POOL_MAX),
      PLATFORM_MASTER_KEY: 'staging-key',
      PLATFORM_ROLE: 'api',
      NODE_EXTRA_CA_CERTS: join(ROOT, 'infra', 'fly', 'staging', 'db', 'ca.crt'),
    })
    // 2 pools and 2 single connections for each local API; 8 machines stay under each login's limit of 40
    expect(STAGING_POOL_MAX).toBeLessThanOrEqual(5)
  })

  test('reads what `migrate.ts status` says of this checkout against the database', () => {
    const out = ['applied 0083_personal_spaces.sql', 'applied 0084_personal_space_names.sql (file changed since)', 'pending 0085_new_table.sql', 'pending 0086_more.sql'].join('\r\n')
    expect(readMigrationStatus(out)).toEqual({ pending: ['0085_new_table.sql', '0086_more.sql'], changed: ['0084_personal_space_names.sql'] })
    expect(readMigrationStatus('applied 0001_init.sql\n')).toEqual({ pending: [], changed: [] })
    expect(readMigrationStatus('error: connection refused')).toEqual({ pending: [], changed: [] })
  })
})

describe('platform-api in watch mode', () => {
  test('starts in the root so that packages/* are watched, with settings of its own and the .env files of its folder', () => {
    // Flags first, then the entry: what follows the entry would go to the service, not to Bun. --no-env-file,
    // because in the root Bun would load the root's .env files, which are the desktop app's.
    // apps/platform-api/test/interceptor-guard.test.ts starts the service with these arguments, without --watch.
    expect(apiWatchCommand('bun')).toEqual([
      'bun',
      '--config=infra/dev/local-api.bunfig.toml',
      '--no-env-file',
      '--env-file=apps/platform-api/.env',
      '--env-file=apps/platform-api/.env.local',
      '--watch',
      'apps/platform-api/scripts/local-watch.ts',
    ])
    expect(LOCAL_API_BUNFIG).toBe('infra/dev/local-api.bunfig.toml')
    expect(LOCAL_API_ENTRY).toBe('apps/platform-api/scripts/local-watch.ts')
  })

  test("its settings file is empty, because the root's bunfig.toml preloads what the service refuses to start with", () => {
    expect(readFileSync(join(ROOT, 'bunfig.toml'), 'utf8')).toMatch(/^preload\s*=.*unified-network-interceptor/m)
    const own = readFileSync(join(ROOT, LOCAL_API_BUNFIG), 'utf8')
    expect(own.split(/\r?\n/).filter(line => line.trim() !== '' && !line.trim().startsWith('#'))).toEqual([])
  })

  test("its entry moves into apps/platform-api first, then loads the service's own entry", () => {
    const entry = readFileSync(join(ROOT, LOCAL_API_ENTRY), 'utf8')
    const moves = entry.indexOf("process.chdir(resolve(import.meta.dir, '..'))")
    const loads = entry.indexOf("await import('../src/index.ts')")
    expect(moves).toBeGreaterThan(-1)
    expect(loads).toBeGreaterThan(moves)
    expect(existsSync(join(ROOT, 'apps', 'platform-api', 'src', 'index.ts'))).toBe(true)
  })
})

describe('the seeded people and CLAUDE.md', () => {
  const people = localPeople(readUsers(ROOT))

  test('eight people: five of Acme Dev and three of Globex Dev, with the roles the seeds give', () => {
    expect(people.map(p => `${p.email} ${p.role} ${p.org}`)).toEqual([
      'owner@acme.test owner acme-dev',
      'admin@acme.test admin acme-dev',
      'editor@acme.test editor acme-dev',
      'member@acme.test editor acme-dev',
      'viewer@acme.test viewer acme-dev',
      'owner@globex.test owner globex-dev',
      'member@globex.test editor globex-dev',
      'viewer@globex.test viewer globex-dev',
    ])
  })

  test('CLAUDE.md lists each person with the fixed token the code gives, and says how the two run without Docker', () => {
    const file = join(ROOT, 'CLAUDE.md')
    expect(existsSync(file)).toBe(true)
    const text = readFileSync(file, 'utf8')
    for (const p of people) {
      const row = text.split('\n').find(line => line.startsWith(`| ${p.name} | \`${p.email}\` |`))
      expect(row ?? `no row for ${p.email}`).toContain(`\`${fixedDevToken(p.email).token}\``)
      expect(row).toContain(p.role)
      expect(row).toContain(p.org)
    }
    expect(text.match(/ngp_[A-Za-z0-9_-]{49}/g)?.length).toBe(people.length)
    for (const needs of ['bun run local:dev', 'without Docker', 'infra/dev/staging-db.env', '--local-db', 'http://localhost:5180']) expect(text).toContain(needs)
  })
})
