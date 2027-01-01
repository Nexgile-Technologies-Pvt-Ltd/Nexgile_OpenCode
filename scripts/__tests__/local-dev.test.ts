/**
 * `bun run local:dev` (scripts/local-dev.ts): its arguments, what it reads and what it gives platform-api. Also what
 * the repository promises about it: the committed settings of staging's database pass their own check, and the
 * people and fixed tokens CLAUDE.md lists are the ones the code gives.
 */
import { describe, expect, test } from 'bun:test'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { fixedDevToken } from '../../apps/platform-api/src/modules/api-tokens/dev-token.ts'
import { readUsers } from '../../infra/dev/seed/orgs-and-members.ts'
import {
  apiWatchCommand,
  DB_TUNNEL_PORT,
  findPostgresBin,
  forcedRoute,
  LOCAL_API_BUNFIG,
  LOCAL_API_ENTRY,
  LOCAL_DEV_USAGE,
  localApiEnv,
  localDatabase,
  localPeople,
  loopbackNoProxy,
  noRouteAdvice,
  parseLocalDevArgs,
  postgresBinCandidates,
  postgresMajor,
  readMigrationStatus,
  readTunnelLog,
  runLocalDev,
  STAGING_POOL_MAX,
  stagingApiEnv,
  stagingCa,
  stagingSettings,
  stopRunning,
  throughTunnel,
  tunnelCommand,
  vectorNote,
} from '../local-dev.ts'

const ROOT = resolve(import.meta.dir, '..', '..')
const paths = { repoRoot: ROOT, dataDir: join(ROOT, 'infra', '.data') }

describe('stop', () => {
  // the first stop after a restart of the computer: the numbers that the last start wrote down belong to other programs
  test('a program that only got the number of one that is gone goes on', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'local-dev-stop-'))
    const file = join(dir, 'local-dev.json')
    const program = () => spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', detached: true })
    const [api, other] = [program(), program()]
    const ended = (one: ReturnType<typeof program>) => new Promise<'ended'>((r) => one.on('exit', () => r('ended')))
    const [apiEnded, otherEnded] = [ended(api), ended(other)]
    const stop = (name: string, pid: number, writtenAt: number) => {
      writeFileSync(file, JSON.stringify({ startedAt: new Date(writtenAt).toISOString(), database: 'staging', children: [{ name, pid }] }))
      utimesSync(file, writtenAt / 1000, writtenAt / 1000)
      const lines: string[] = []
      expect(stopRunning(file, (line) => lines.push(line))).toBe(true)
      expect(existsSync(file)).toBe(false)
      return lines
    }
    try {
      expect(stop('api', api.pid!, Date.now())).toEqual(['stopped api'])
      expect(await apiEnded).toBe('ended')
      expect(stop('web', other.pid!, Date.now() - 3_600_000)).toEqual(['web had ended already'])
      expect(await Promise.race([otherEnded, Bun.sleep(500).then(() => 'runs')])).toBe('runs')
      // a number that nobody has is what it was
      expect(stop('api', api.pid!, Date.now())).toEqual(['stopped api'])
    } finally {
      for (const one of [api, other]) one.kill('SIGKILL')
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('arguments', () => {
  test('a start by default; --detach and --local-db go with a start only; one command at most', () => {
    expect(parseLocalDevArgs([])).toEqual({ command: 'start', detach: false, localDb: false, workspaces: false })
    expect(parseLocalDevArgs(['--shared-fly', '--detach'])).toMatchObject({ command: 'start', sharedFly: true, localDb: false, workspaces: false })
    for (const other of ['--local-db', '--workspaces', 'stop']) expect(() => parseLocalDevArgs(['--shared-fly', other])).toThrow('--shared-fly')
    expect(parseLocalDevArgs(['--local-db', '--detach'])).toEqual({ command: 'start', detach: true, localDb: true, workspaces: false })
    expect(parseLocalDevArgs(['start', '--detach'])).toEqual({ command: 'start', detach: true, localDb: false, workspaces: false })
    for (const command of ['stop', 'status', 'tokens', 'seed', 'probe', 'help'] as const) expect(parseLocalDevArgs([command]).command).toBe(command)
    expect(parseLocalDevArgs(['-h']).command).toBe('help')
    expect(() => parseLocalDevArgs(['stop', '--detach'])).toThrow('--detach goes with a start')
    expect(() => parseLocalDevArgs(['seed', '--local-db'])).toThrow('--local-db goes with a start')
    expect(() => parseLocalDevArgs(['stop', 'status'])).toThrow('unknown argument "status"')
    expect(() => parseLocalDevArgs(['--reset'])).toThrow('unknown argument "--reset"')
  })

  test("--workspaces goes with a start and always with a database of this machine, never with staging's", () => {
    // On staging's database a platform-api that makes runners would remove the ones staging made (reconciler.ts)
    expect(parseLocalDevArgs(['--workspaces'])).toEqual({ command: 'start', detach: false, localDb: true, workspaces: true })
    expect(parseLocalDevArgs(['--workspaces', '--local-db', '--detach'])).toEqual({ command: 'start', detach: true, localDb: true, workspaces: true })
    expect(() => parseLocalDevArgs(['stop', '--workspaces'])).toThrow('--workspaces goes with a start')
    expect(LOCAL_DEV_USAGE).toContain('--workspaces')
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

describe('--local-db: pgvector', () => {
  test('passes on the migration runner\'s note that this PostgreSQL lacks it, and says nothing when it has it', () => {
    const note = 'note: search by meaning stays off and Knowledge is searched by words: the server has no pgvector; install it'
    expect(vectorNote(`applied 0001_base.sql in 12 ms\nnothing to apply\n${note}\n`)).toBe(note)
    expect(vectorNote('applied 0001_base.sql in 12 ms\nnote: migration 0999_x is applied but not in this release (a newer release ran it)\n')).toBeNull()
    expect(vectorNote('')).toBeNull()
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
      port: 5432,
      relay: null,
    })
    expect(stagingSettings(`${good}\nDATABASE_RELAY_URL=https://relay.example.dev`).relay).toBe('https://relay.example.dev')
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
      [good.replace('b:pw2@db.example.dev:5432', 'b:pw2@db.example.dev:5433'), 'the two URLs name different hosts'],
      [`${good}\nDATABASE_RELAY_URL=http://relay.example.dev`, 'DATABASE_RELAY_URL must be https://<host> and nothing more'],
      [`${good}\nDATABASE_RELAY_URL=https://pw1@relay.example.dev`, 'DATABASE_RELAY_URL must be https://<host> and nothing more'],
      [`${good}\nDATABASE_RELAY_URL=https://relay.example.dev/v1/pg`, 'DATABASE_RELAY_URL must be https://<host> and nothing more'],
      [`${good}\nDATABASE_RELAY_URL=pw1 pw1`, 'DATABASE_RELAY_URL is not a URL'],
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

  test('the committed relay is the one deployed, and that one passes streams to the database\'s public port and nowhere else', () => {
    const staging = stagingSettings(readFileSync(join(ROOT, 'infra', 'dev', 'staging-db.env'), 'utf8'))
    const fly = readFileSync(join(ROOT, 'infra', 'fly', 'staging', 'db-relay', 'fly.toml'), 'utf8')
    const app = /^app = "([a-z0-9-]+)"$/m.exec(fly)?.[1]
    expect(staging.relay).toBe(`https://${app}.fly.dev`)
    expect(fly).toContain(`RELAY_TARGET_HOST = "${staging.host}"`)
    expect(fly).toContain(`RELAY_TARGET_PORT = "${staging.port}"`)
    // The address is the deployment's, never a request's
    const server = readFileSync(join(ROOT, 'infra', 'fly', 'staging', 'db-relay', 'server.ts'), 'utf8')
    expect(server).toContain('net.connect({ host: options.target.host, port: options.target.port })')
    expect(server.match(/net\.connect\(/g)?.length).toBe(1)
  })
})

describe("the tunnel to staging's database", () => {
  const staging = { host: 'db.example.dev', port: 5432, relay: 'https://relay.example.dev' }

  test('a connection string pointed at the tunnel keeps its login and database and drops sslmode: the tunnel runs the TLS', () => {
    expect(throughTunnel('postgres://some_user:p%40ss%2Fword@db.example.dev:5432/nexgile?sslmode=verify-full', 4102)).toBe('postgres://some_user:p%40ss%2Fword@127.0.0.1:4102/nexgile')
    expect(throughTunnel('postgres://u:p@db.example.dev/nexgile?sslmode=verify-full&application_name=x', 4102)).toBe('postgres://u:p@127.0.0.1:4102/nexgile?application_name=x')
  })

  test('its command carries the database\'s name, the CA and the relay, and no login', () => {
    expect(tunnelCommand('bun', 'serve', staging, '/repo/ca.crt', { port: DB_TUNNEL_PORT, route: 'auto' })).toEqual([
      'bun',
      '--no-env-file',
      'scripts/local-dev-tunnel.ts',
      'serve',
      '--port',
      '4102',
      '--route',
      'auto',
      '--db-host',
      'db.example.dev',
      '--db-port',
      '5432',
      '--ca',
      '/repo/ca.crt',
      '--relay',
      'https://relay.example.dev',
    ])
    expect(tunnelCommand('bun', 'probe', { ...staging, relay: null }, '/repo/ca.crt')).toEqual(['bun', '--no-env-file', 'scripts/local-dev-tunnel.ts', 'probe', '--db-host', 'db.example.dev', '--db-port', '5432', '--ca', '/repo/ca.crt'])
    expect(existsSync(join(ROOT, 'scripts', 'local-dev-tunnel.ts'))).toBe(true)
  })

  test('no route reaches the database: start and probe name the relay host to allow and the local database', () => {
    expect(noRouteAdvice('https://relay.example.dev')).toEqual([
      'A machine that sends HTTPS out through a proxy needs this host allowed: relay.example.dev (a Claude Code web session: the environment\'s network access, "Allowed domains").',
      '`bun run local:dev probe` shows this again; --local-db uses a PostgreSQL of this machine instead.',
    ])
    expect(noRouteAdvice('https://relay.example.dev', false)[1]).toBe('`bun run local:dev --local-db` uses a PostgreSQL of this machine instead.')
    expect(noRouteAdvice(null, false)[0]).toBe('No relay is configured (DATABASE_RELAY_URL of infra/dev/staging-db.env).')
  })

  test('what the tunnel printed: each attempt, then ready or failed; other lines are skipped', () => {
    const log = [
      'warn: something Bun printed',
      '{"ts":"t","event":"attempt","route":"connect","ok":false,"why":"the proxy 10.0.0.1:3128 refused a tunnel to db.example.dev:5432: 403","ms":12}',
      '{"ts":"t","event":"attempt","route":"relay","ok":true,"ms":340}',
      '{"ts":"t","event":"ready","route":"relay","port":4102}',
      '{"ts":"t","event":"attempt","route":"teleport","ok":true,"ms":1}',
      '{not json',
    ].join('\n')
    expect(readTunnelLog(log)).toEqual({
      attempts: [
        { route: 'connect', ok: false, why: 'the proxy 10.0.0.1:3128 refused a tunnel to db.example.dev:5432: 403', ms: 12 },
        { route: 'relay', ok: true, why: undefined, ms: 340 },
      ],
      ready: { route: 'relay', port: 4102 },
      failed: null,
    })
    expect(readTunnelLog('{"event":"attempt","route":"relay","ok":false,"why":"x","ms":1}\n{"event":"failed","why":"no route reaches the database from this machine"}')).toMatchObject({ ready: null, failed: 'no route reaches the database from this machine' })
    expect(readTunnelLog('')).toEqual({ attempts: [], ready: null, failed: null })
  })

  test('a forced route is one the tunnel knows', () => {
    expect(forcedRoute(undefined)).toBeNull()
    expect(forcedRoute('')).toBeNull()
    for (const route of ['auto', 'direct', 'connect', 'relay', 'relay-poll'] as const) expect(forcedRoute(route)).toBe(route)
    expect(() => forcedRoute('vpn')).toThrow('NEXGILE_DEV_DB_ROUTE must be auto or one of direct, connect, relay, relay-poll')
  })

  test('with a proxy in the environment the loopback is kept out of it, and nothing changes without one', () => {
    expect(loopbackNoProxy({})).toBeNull()
    expect(loopbackNoProxy({ NO_PROXY: 'example.com' })).toBeNull()
    expect(loopbackNoProxy({ HTTPS_PROXY: 'http://10.0.0.1:3128' })).toBe('127.0.0.1,localhost,::1')
    expect(loopbackNoProxy({ http_proxy: 'http://10.0.0.1:3128', no_proxy: 'localhost, .internal' })).toBe('localhost,.internal,127.0.0.1,::1')
    expect(loopbackNoProxy({ HTTPS_PROXY: 'http://10.0.0.1:3128', NO_PROXY: '127.0.0.1,localhost,::1,example.com' })).toBeNull()
    expect(loopbackNoProxy({ HTTPS_PROXY: 'http://10.0.0.1:3128', NO_PROXY: '*' })).toBeNull()
  })
})

describe('what platform-api gets', () => {
  const staging = { DATABASE_URL: 'postgres://a:x@h:5432/nexgile?sslmode=verify-full', DATABASE_SYSTEM_URL: 'postgres://b:y@h:5432/nexgile?sslmode=verify-full', PLATFORM_MASTER_KEY: 'staging-key', host: 'h', port: 5432, relay: null }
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
    // Through the tunnel the tunnel checks the certificate: the API gets no CA of its own and keeps the machine's
    const { NODE_EXTRA_CA_CERTS: itsCa, ...withoutCa } = stagingApiEnv(stack, staging, paths)
    expect(itsCa).toBe(stagingCa(ROOT))
    expect(stagingApiEnv(stack, staging, paths, true)).toStrictEqual(withoutCa)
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

  test("Runtimes for trials are made with a database of the machine only, never on staging's rows", () => {
    const trials = { STUDIO_TRIALS_PROVIDER: 'made-up', STUDIO_TRIALS_DATABASE: stack.DATABASE_URL }
    expect(localApiEnv({ ...stack, ...trials }, paths)).toMatchObject(trials)
    expect(stagingApiEnv({ ...stack, ...trials }, staging, paths)).toEqual(stagingApiEnv(stack, staging, paths))
  })

  test("apps get preview addresses with a database of the machine only: staging's are at staging's own (SHW-1)", () => {
    const previews = { PLATFORM_PREVIEWS_ADDRESS: 'http://previews.localhost:4100', BUN_CONFIG_MAX_HTTP_REQUESTS: '16384' }
    expect(localApiEnv({ ...stack, ...previews }, paths)).toMatchObject(previews)
    expect(stagingApiEnv({ ...stack, ...previews }, staging, paths).PLATFORM_PREVIEWS_ADDRESS).toBeUndefined()
  })

  test('Hosted Runtimes for real work too, with the settings that the example has', () => {
    const example = Object.fromEntries(readFileSync(join(ROOT, 'infra', '.env.example'), 'utf8').split('\n').filter((line) => line.startsWith('STUDIO_HOSTED_')).map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]))
    expect(example).toMatchObject({ STUDIO_HOSTED_REAL: 'all', STUDIO_HOSTED_HERE_PROVIDER: 'made-up' })
    expect(localApiEnv({ ...stack, ...example }, paths)).toMatchObject(example)
    expect(stagingApiEnv({ ...stack, ...example }, staging, paths)).toEqual(stagingApiEnv(stack, staging, paths))
  })

  test('uses the private SMTP URL file only with the shared staging database', () => {
    const smtpStack = { ...stack, NEXGILE_DEV_SMTP_URL_FILE: join('private', 'smtp-url.txt') }
    const stagingEnv = stagingApiEnv(smtpStack, staging, paths)
    expect(stagingEnv).toMatchObject({
      DATABASE_URL: staging.DATABASE_URL,
      PLATFORM_ROLE: 'api',
      PLATFORM_EMAIL_PROVIDER: 'smtp',
      PLATFORM_EMAIL_FROM: 'notifications@nxgyle.ai',
      PLATFORM_SMTP_URL_FILE: join(ROOT, 'private', 'smtp-url.txt'),
    })
    expect(stagingEnv).not.toHaveProperty('PLATFORM_SMTP_URL')
    const localEnv = localApiEnv(smtpStack, paths)
    expect(localEnv.PLATFORM_EMAIL_PROVIDER).toBe('log')
    expect(localEnv).not.toHaveProperty('PLATFORM_SMTP_URL_FILE')
  })

  test('the application that signs in to the mailbox without a password comes along with the URL, and never without it', () => {
    const application = { NEXGILE_DEV_SMTP_MICROSOFT_TENANT: 'acme.example', NEXGILE_DEV_SMTP_MICROSOFT_CLIENT_ID: 'mail-app', NEXGILE_DEV_SMTP_MICROSOFT_CLIENT_SECRET_FILE: join('private', 'mail-secret') }
    const names = (env: Record<string, string>) => Object.fromEntries(Object.entries(env).filter(([name]) => name.startsWith('PLATFORM_SMTP_MICROSOFT_')))
    expect(names(stagingApiEnv({ ...stack, ...application, NEXGILE_DEV_SMTP_URL_FILE: join('private', 'smtp-url.txt') }, staging, paths))).toEqual({
      PLATFORM_SMTP_MICROSOFT_TENANT: 'acme.example', PLATFORM_SMTP_MICROSOFT_CLIENT_ID: 'mail-app', PLATFORM_SMTP_MICROSOFT_CLIENT_SECRET_FILE: join(ROOT, 'private', 'mail-secret'),
    })
    expect(names(stagingApiEnv({ ...stack, ...application, PLATFORM_SMTP_MICROSOFT_TENANT: 'of-the-stack' }, staging, paths))).toEqual({})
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
    // absolute: the entry moves into apps/platform-api, and Bun's restart starts the command again from there
    const root = join(tmpdir(), 'nexgile-checkout')
    expect(apiWatchCommand('bun', root)).toEqual([
      'bun',
      `--config=${join(root, 'infra/dev/local-api.bunfig.toml')}`,
      '--no-env-file',
      `--env-file=${join(root, 'apps/platform-api/.env')}`,
      `--env-file=${join(root, 'apps/platform-api/.env.local')}`,
      '--watch',
      join(root, 'apps/platform-api/scripts/local-watch.ts'),
    ])
    for (const arg of apiWatchCommand('bun', root).slice(1)) if (!arg.startsWith('--no-') && arg !== '--watch') expect(isAbsolute(arg.replace(/^--[a-z-]+=/, ''))).toBe(true)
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
