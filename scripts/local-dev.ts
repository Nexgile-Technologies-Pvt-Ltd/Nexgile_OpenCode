/**
 * `bun run local:dev`: the API and the web app on this machine without Docker (CLAUDE.md; docs/cloud/local-stack.md,
 * "Without Docker"). It needs Bun and nothing else. It runs:
 *
 *   dev-oidc          the development sign-in (a page that lists the seeded people, no password)
 *   platform-api      in watch mode, with mail written to files and objects kept in a folder
 *   the web app       Vite's dev server and the frames origin
 *
 * The database is staging's own, over the internet (`infra/dev/staging-db.env`; Aryan's decision of 2026-12-18,
 * docs/cloud/fly.md "The database's public address"): what a local API changes, it changes on staging. So this
 * command never runs a migration there, and the local API runs without the background jobs (`PLATFORM_ROLE=api`),
 * which stay with staging's own service. With `--local-db` the database is a PostgreSQL of this machine instead (the
 * one that answers at DATABASE_URL of `infra/.env.local`, or a cluster of its own in `infra/.data/local-pg`): that is
 * the mode for work on a migration, and the only one that migrates and seeds by itself.
 *
 * What it leaves out is what needs a container or a fake that `cloud:dev` runs: workspaces, GitHub, the AI model,
 * S3 and Mailpit.
 *
 *   bun run local:dev [--local-db] [--detach]   start everything; wait for Ctrl+C, or with --detach exit once ready
 *   bun run local:dev stop                      stop what a start left running
 *   bun run local:dev status                    what answers now
 *   bun run local:dev tokens                    the seeded people and their fixed API tokens
 *   bun run local:dev seed                      write the seeded people and their tokens to staging's database again
 */
import { SQL } from 'bun'
import { spawnSync } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { delimiter, join } from 'node:path'
import { GLOBEX_DEV, GLOBEX_ROLES } from '../infra/dev/seed/isolation-fixtures.ts'
import { ACME_DEV, ACME_ROLES, readUsers, seedOrgsAndMembers, seedPeople } from '../infra/dev/seed/orgs-and-members.ts'
import { ACCEPTED_DOCUMENTS, currentLegalVersion } from '../packages/platform-client/src/legal.ts'
import { loadStackEnv, parseEnvFile } from './cloud-dev/env.ts'
import { stackPaths, type StackPaths } from './cloud-dev/paths.ts'
import { port } from './cloud-dev/ports.ts'
import { platformApiWithheld } from './cloud-dev/services.ts'

export const LOCAL_DEV_USAGE = `Usage:
  bun run local:dev [--local-db] [--detach]   start the development sign-in, platform-api and the web app
  bun run local:dev stop                      stop what a start left running
  bun run local:dev status                    what answers now
  bun run local:dev tokens                    the seeded people and their fixed API tokens
  bun run local:dev seed                      write the seeded people and their tokens to staging's database again

The database is staging's (infra/dev/staging-db.env). With --local-db it is a PostgreSQL of this machine.`

export const MIN_POSTGRES_MAJOR = 16
/** A local API's share of staging's connections: the two developers' logins may hold 40 each, for every machine. */
export const STAGING_POOL_MAX = 5

export type LocalDevCommand = 'start' | 'stop' | 'status' | 'tokens' | 'seed' | 'help'
const COMMANDS: readonly LocalDevCommand[] = ['start', 'stop', 'status', 'tokens', 'seed', 'help']

export interface LocalDevArgs {
  command: LocalDevCommand
  detach: boolean
  localDb: boolean
}

export function parseLocalDevArgs(argv: readonly string[]): LocalDevArgs {
  let command: LocalDevCommand | null = null
  let detach = false
  let localDb = false
  for (const arg of argv) {
    if (arg === '--detach') detach = true
    else if (arg === '--local-db') localDb = true
    else if (arg === '--help' || arg === '-h') command = 'help'
    else if ((COMMANDS as readonly string[]).includes(arg) && command === null) command = arg as LocalDevCommand
    else throw new Error(`unknown argument "${arg.slice(0, 40)}"`)
  }
  command ??= 'start'
  if (detach && command !== 'start') throw new Error('--detach goes with a start')
  if (localDb && command !== 'start') throw new Error('--local-db goes with a start (a start with --local-db seeds its own database)')
  return { command, detach, localDb }
}

export interface LocalDatabase {
  /** The URL platform-api and the migrations use. */
  url: string
  /** The same server's `postgres` database, to create the other one. */
  adminUrl: string
  user: string
  password: string
  port: number
  database: string
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1'])

/** `--local-db`: reads DATABASE_URL of infra/.env.local; refuses one that is not on this machine. */
export function localDatabase(databaseUrl: string | undefined): LocalDatabase {
  if (!databaseUrl) throw new Error('DATABASE_URL is not set in infra/.env.local')
  let url: URL
  try {
    url = new URL(databaseUrl)
  } catch {
    throw new Error('DATABASE_URL is not a URL')
  }
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') throw new Error('DATABASE_URL must be a postgres:// URL')
  if (!LOOPBACK_HOSTS.has(url.hostname)) throw new Error(`DATABASE_URL names the host ${url.hostname}: --local-db works on a database of this machine only (127.0.0.1)`)
  const database = decodeURIComponent(url.pathname.replace(/^\//, ''))
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(database)) throw new Error('DATABASE_URL must name a database in lower-case letters, digits and _')
  const admin = new URL(url.href)
  admin.pathname = '/postgres'
  return { url: url.href, adminUrl: admin.href, user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), port: Number(url.port || 5432), database }
}

export interface StagingSettings {
  DATABASE_URL: string
  DATABASE_SYSTEM_URL: string
  PLATFORM_MASTER_KEY: string
  /** The database's host, for messages. */
  host: string
}

/**
 * Reads `infra/dev/staging-db.env`. Each URL must check the server's certificate (`sslmode=verify-full`): the
 * connection crosses the internet. A problem names the variable, never its value.
 */
export function stagingSettings(text: string): StagingSettings {
  const values = new Map(parseEnvFile(text).map(e => [e.key, e.value]))
  const need = (name: string): string => {
    const value = values.get(name)
    if (!value) throw new Error(`infra/dev/staging-db.env: ${name} is missing`)
    return value
  }
  let host = ''
  for (const name of ['DATABASE_URL', 'DATABASE_SYSTEM_URL']) {
    let url: URL
    try {
      url = new URL(need(name))
    } catch (e) {
      if (e instanceof Error && e.message.startsWith('infra/dev/')) throw e
      throw new Error(`infra/dev/staging-db.env: ${name} is not a URL`)
    }
    if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') throw new Error(`infra/dev/staging-db.env: ${name} must be a postgres:// URL`)
    if (url.searchParams.get('sslmode') !== 'verify-full') throw new Error(`infra/dev/staging-db.env: ${name} must carry sslmode=verify-full`)
    if (host && url.hostname !== host) throw new Error('infra/dev/staging-db.env: the two URLs name different hosts')
    host = url.hostname
  }
  return { DATABASE_URL: need('DATABASE_URL'), DATABASE_SYSTEM_URL: need('DATABASE_SYSTEM_URL'), PLATFORM_MASTER_KEY: need('PLATFORM_MASTER_KEY'), host }
}

/** The certificate authority of staging's database server (its public half, in the repository). */
export const stagingCa = (repoRoot: string) => join(repoRoot, 'infra', 'fly', 'staging', 'db', 'ca.crt')

/**
 * What platform-api gets in either mode: the stack's environment without what only a container serves. Mail goes to
 * files, objects to a folder, and there is no GitHub, no runner provider and no telemetry collector.
 */
export function localApiEnv(stack: Readonly<Record<string, string>>, paths: Pick<StackPaths, 'repoRoot' | 'dataDir'>): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(stack)) {
    if (key.startsWith('OBJECT_STORAGE_') || key.startsWith('GITHUB_') || key.startsWith('GITLAB_') || key.startsWith('RUNNER_') || key.startsWith('OTEL_')) continue
    if (key === 'PLATFORM_SMTP_URL') continue
    env[key] = value
  }
  env.NEXGILE_ENV = 'development'
  env.PLATFORM_EMAIL_PROVIDER = 'log'
  env.PLATFORM_EMAIL_DIR = join(paths.dataDir, 'local-mail')
  env.OBJECT_STORAGE_DRIVER = 'fs'
  env.OBJECT_STORAGE_FS_DIR = join(paths.dataDir, 'local-objects')
  // No runner is started from here: there is no Docker, and with staging's database staging's own service runs them
  env.RUNNER_PROVIDER = 'none'
  for (const key of platformApiWithheld(paths.repoRoot, env)) delete env[key]
  return env
}

/**
 * The same against staging's database: its two developers' logins and its master key, the server's certificate
 * checked, few connections, and the `api` role only, so no job, no reconciler pass and no email of staging's queue
 * ever runs on a developer's machine.
 */
export function stagingApiEnv(stack: Readonly<Record<string, string>>, staging: StagingSettings, paths: Pick<StackPaths, 'repoRoot' | 'dataDir'>): Record<string, string> {
  return {
    ...localApiEnv(stack, paths),
    DATABASE_URL: staging.DATABASE_URL,
    DATABASE_SYSTEM_URL: staging.DATABASE_SYSTEM_URL,
    DATABASE_POOL_MAX: String(STAGING_POOL_MAX),
    PLATFORM_MASTER_KEY: staging.PLATFORM_MASTER_KEY,
    PLATFORM_ROLE: 'api',
    NODE_EXTRA_CA_CERTS: stagingCa(paths.repoRoot),
  }
}

/** Bun's settings for platform-api under this command, from the repository's root: empty, so the root's preload stays out. */
export const LOCAL_API_BUNFIG = 'infra/dev/local-api.bunfig.toml'
/** platform-api's entry under this command, from the repository's root: it moves into apps/platform-api, then loads the service. */
export const LOCAL_API_ENTRY = 'apps/platform-api/scripts/local-watch.ts'

/**
 * platform-api in watch mode, to be started in the repository's root. Bun watches only files below the folder it
 * starts in: started in apps/platform-api it did not restart the service for a saved file of packages/* (2026-12-18:
 * 261 "is not in the project directory and will not be watched" lines, and no restart). In the root Bun would read
 * the root's bunfig.toml, whose preload must not run in this service, and the root's .env files, which are the
 * desktop app's: so it gets settings of its own and only the .env files of apps/platform-api, as before (a missing
 * one is skipped; what this command sets wins over them).
 */
export function apiWatchCommand(bun: string): string[] {
  return [
    bun,
    `--config=${LOCAL_API_BUNFIG}`,
    '--no-env-file',
    '--env-file=apps/platform-api/.env',
    '--env-file=apps/platform-api/.env.local',
    '--watch',
    LOCAL_API_ENTRY,
  ]
}

/** The lines of `migrate.ts status` that matter here: what this checkout has and the database does not, and the reverse. */
export function readMigrationStatus(output: string): { pending: string[]; changed: string[] } {
  const pending: string[] = []
  const changed: string[] = []
  for (const line of output.split(/\r?\n/)) {
    const p = /^pending (\S+)/.exec(line)
    if (p) pending.push(p[1] as string)
    const c = /^applied (\S+) \(file changed since\)/.exec(line)
    if (c) changed.push(c[1] as string)
  }
  return { pending, changed }
}

/** The major version of a `postgres --version` or `pg_ctl --version` line, or null. */
export function postgresMajor(versionLine: string): number | null {
  const m = /\(PostgreSQL\)\s+(\d+)/.exec(versionLine)
  return m ? Number(m[1]) : null
}

/** Where PostgreSQL's programs usually are, newest first, after the folders of PATH. */
export function postgresBinCandidates(platform: NodeJS.Platform, pathVar: string, list: (dir: string) => string[] = safeList, sep: string = delimiter): string[] {
  const out = pathVar.split(sep).filter(Boolean)
  const versioned = (root: string, bin: (name: string) => string, pick: (name: string) => number | null) => {
    const found = list(root)
      .map(name => ({ name, major: pick(name) }))
      .filter((e): e is { name: string; major: number } => e.major !== null)
    for (const e of found.sort((a, b) => b.major - a.major)) out.push(bin(e.name))
  }
  const digits = (name: string) => (/^\d+$/.test(name) ? Number(name) : null)
  if (platform === 'win32') {
    versioned('C:\\Program Files\\PostgreSQL', name => `C:\\Program Files\\PostgreSQL\\${name}\\bin`, digits)
  } else if (platform === 'darwin') {
    const brew = (name: string) => {
      const m = /^postgresql@(\d+)$/.exec(name)
      return m ? Number(m[1]) : null
    }
    versioned('/opt/homebrew/opt', name => `/opt/homebrew/opt/${name}/bin`, brew)
    versioned('/usr/local/opt', name => `/usr/local/opt/${name}/bin`, brew)
    out.push('/Applications/Postgres.app/Contents/Versions/latest/bin')
  } else {
    versioned('/usr/lib/postgresql', name => `/usr/lib/postgresql/${name}/bin`, digits)
    versioned('/usr/pgsql', name => `/usr/pgsql/${name}/bin`, digits)
  }
  return [...new Set(out)]
}

function safeList(dir: string): string[] {
  try {
    return readdirSync(dir)
  } catch {
    return []
  }
}

const exe = (name: string) => (process.platform === 'win32' ? `${name}.exe` : name)
/** The Bun that runs this script: a `bun` found on PATH may be a shim that starts another shell around the service. */
const BUN = process.execPath

/** The first folder that holds `pg_ctl` and `initdb` of PostgreSQL 16 or later, or a sentence saying what is missing. */
export function findPostgresBin(candidates: readonly string[]): { dir: string; major: number } | { problem: string } {
  let tooOld: number | null = null
  for (const dir of candidates) {
    if (!existsSync(join(dir, exe('pg_ctl'))) || !existsSync(join(dir, exe('initdb')))) continue
    const r = spawnSync(join(dir, exe('pg_ctl')), ['--version'], { encoding: 'utf8', windowsHide: true })
    const major = r.status === 0 ? postgresMajor(r.stdout) : null
    if (major === null) continue
    if (major >= MIN_POSTGRES_MAJOR) return { dir, major }
    tooOld = Math.max(tooOld ?? 0, major)
  }
  return {
    problem: tooOld
      ? `PostgreSQL ${tooOld} is installed; ${MIN_POSTGRES_MAJOR} or later is needed`
      : `PostgreSQL is not installed (no pg_ctl on PATH or in the usual folders): install PostgreSQL ${MIN_POSTGRES_MAJOR} or later, or start one that answers at DATABASE_URL, or leave --local-db out`,
  }
}

/** A connection of this script's own. For staging the server's certificate is checked against the repository's CA. */
function connect(url: string, ca: string | null): SQL {
  return new SQL(url, { max: 1, connectionTimeout: 15, ...(ca ? { tls: { ca: readFileSync(ca, 'utf8'), rejectUnauthorized: true } } : {}) })
}

async function answers(url: string, ca: string | null): Promise<{ ok: true } | { ok: false; why: string }> {
  const sql = connect(url, ca)
  try {
    await sql`select 1`
    return { ok: true }
  } catch (e) {
    const err = e as { code?: string; message?: string }
    return { ok: false, why: err.code ?? (err.message ?? 'no answer').slice(0, 80) }
  } finally {
    await sql.close().catch(() => {})
  }
}

function run(cmd: string, args: string[], opts: { cwd?: string; env?: Record<string, string> } = {}): { code: number; out: string } {
  const r = spawnSync(cmd, args, { cwd: opts.cwd, env: opts.env ? { ...process.env, ...opts.env } : process.env, encoding: 'utf8', windowsHide: true })
  return { code: r.status ?? 1, out: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim() }
}

/** `--local-db`: starts (and on the first run makes) the cluster in infra/.data/local-pg. */
function startOwnCluster(db: LocalDatabase, clusterDir: string, logFile: string, log: (line: string) => void): { binDir: string } {
  const found = findPostgresBin(postgresBinCandidates(process.platform, process.env.PATH ?? ''))
  if ('problem' in found) throw new Error(found.problem)
  if (!existsSync(join(clusterDir, 'PG_VERSION'))) {
    mkdirSync(clusterDir, { recursive: true })
    const pwFile = join(clusterDir, '..', 'local-pg.pw')
    // The development password of infra/.env.example (local only); the file exists for the length of initdb
    writeFileSync(pwFile, `${db.password}\n`, { mode: 0o600 })
    try {
      const made = run(join(found.dir, exe('initdb')), ['-D', clusterDir, '-U', db.user, `--pwfile=${pwFile}`, '--auth=scram-sha-256', '-E', 'UTF8', '--locale=C'])
      if (made.code !== 0) throw new Error(`initdb failed: ${made.out.split('\n').slice(-3).join(' ')}`)
    } finally {
      rmSync(pwFile, { force: true })
    }
    log(`made a PostgreSQL ${found.major} cluster in ${clusterDir}`)
  }
  // No pipes here: the server would inherit them and keep them open, and this call would never return (seen on Windows)
  const started = spawnSync(join(found.dir, exe('pg_ctl')), ['-D', clusterDir, '-l', logFile, '-o', `-p ${db.port} -c listen_addresses=127.0.0.1`, '-w', 'start'], { stdio: 'ignore', windowsHide: true })
  if (started.status !== 0) throw new Error(`pg_ctl start failed (exit ${started.status ?? 'none'}; see ${logFile})`)
  log(`started PostgreSQL ${found.major} on 127.0.0.1:${db.port}`)
  return { binDir: found.dir }
}

function portFree(p: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createServer()
    server.once('error', () => resolve(false))
    server.listen(p, '127.0.0.1', () => server.close(() => resolve(true)))
  })
}

async function waitFor(url: string, timeoutMs: number): Promise<boolean> {
  const until = Date.now() + timeoutMs
  for (;;) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(3000) })
      await r.body?.cancel()
      if (r.status === 200) return true
    } catch {
      /* not up yet */
    }
    if (Date.now() >= until) return false
    await Bun.sleep(500)
  }
}

interface Running {
  startedAt: string
  database: 'staging' | 'local'
  /** The cluster this command started, to stop with it; absent when it did not start one. */
  postgres?: { binDir: string; clusterDir: string }
  children: Array<{ name: string; pid: number }>
}

function killTree(pid: number): void {
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true })
    return
  }
  try {
    process.kill(-pid, 'SIGTERM')
  } catch {
    try {
      process.kill(pid, 'SIGTERM')
    } catch {
      /* gone */
    }
  }
}

function stopRunning(stateFile: string, log: (line: string) => void): boolean {
  if (!existsSync(stateFile)) return false
  const state = JSON.parse(readFileSync(stateFile, 'utf8')) as Running
  for (const child of [...state.children].reverse()) {
    killTree(child.pid)
    log(`stopped ${child.name}`)
  }
  if (state.postgres) {
    const r = run(join(state.postgres.binDir, exe('pg_ctl')), ['-D', state.postgres.clusterDir, '-m', 'fast', '-w', 'stop'])
    log(r.code === 0 ? 'stopped PostgreSQL' : `pg_ctl stop: ${r.out.split('\n').slice(-1)[0] ?? ''}`)
  }
  rmSync(stateFile, { force: true })
  return true
}

interface Endpoints {
  api: number
  apiInternal: number
  web: number
  frames: number
  oidc: number
}

function endpoints(env: Record<string, string>): Endpoints {
  return {
    api: port(env, 'NEXGILE_DEV_PLATFORM_PORT'),
    apiInternal: port(env, 'NEXGILE_DEV_PLATFORM_INTERNAL_PORT'),
    web: port(env, 'NEXGILE_DEV_WEB_PORT'),
    frames: port(env, 'NEXGILE_DEV_FRAMES_PORT'),
    oidc: port(env, 'NEXGILE_DEV_OIDC_PORT'),
  }
}

const local = (p: number, path = '') => `http://127.0.0.1:${p}${path}`

/** The seeded people with the role each has in their organisation, as the two seeds write them. */
export function localPeople(users: ReadonlyArray<{ email: string; name: string }>): Array<{ email: string; name: string; role: string; org: string }> {
  return [...seedPeople(users, ACME_ROLES).map(p => ({ ...p, org: ACME_DEV.slug })), ...seedPeople(users, GLOBEX_ROLES).map(p => ({ ...p, org: GLOBEX_DEV.slug }))]
}

/** `<address> <token>` lines of apps/platform-api/scripts/dev-tokens.ts. */
function tokenLines(paths: StackPaths, args: string[], env?: Record<string, string>): Map<string, string> {
  const r = spawnSync(BUN, ['scripts/dev-tokens.ts', ...args], { cwd: join(paths.repoRoot, 'apps', 'platform-api'), env: env ? { ...process.env, ...env } : process.env, encoding: 'utf8', windowsHide: true })
  if (r.status !== 0) throw new Error(`dev-tokens.ts ${args[0]} failed: ${(r.stderr ?? '').trim().split('\n').slice(-2).join(' ').slice(0, 300)}`)
  return new Map(
    (r.stdout ?? '')
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const [email, token] = line.trim().split(' ')
        return [email as string, token as string]
      }),
  )
}

function printPeople(paths: StackPaths, tokens: Map<string, string>, out: (line: string) => void): void {
  out('Seeded people (role, organisation, fixed API token):')
  for (const p of localPeople(readUsers(paths.repoRoot))) out(`  ${p.email.padEnd(20)} ${p.role.padEnd(7)} ${p.org.padEnd(11)} ${tokens.get(p.email) ?? '-'}`)
}

/**
 * Writes the development people, their two organisations and each person's fixed token (idempotent). The people
 * are no real persons, so the seed also records that each accepted the current legal documents: a personal API
 * token is refused until its person has (`legal_not_accepted`), and only a signed-in person can accept through the
 * API. A new version of a document needs the seed again.
 */
async function seed(paths: StackPaths, url: string, ca: string | null, apiEnv: Record<string, string>, log: (line: string) => void): Promise<Map<string, string>> {
  const users = readUsers(paths.repoRoot)
  const sql = connect(url, ca)
  try {
    await seedOrgsAndMembers(sql, seedPeople(users, ACME_ROLES), log, ACME_DEV)
    await seedOrgsAndMembers(sql, seedPeople(users, GLOBEX_ROLES), log, GLOBEX_DEV)
    for (const person of localPeople(users)) {
      for (const document of ACCEPTED_DOCUMENTS) {
        await sql`
          insert into legal_acceptances (user_id, document, version)
          select id, ${document}, ${currentLegalVersion(document).version} from users where primary_email = ${person.email} and deleted_at is null
          on conflict (user_id, document, version) do nothing`
      }
    }
  } finally {
    await sql.close().catch(() => {})
  }
  const tokens = new Map([...tokenLines(paths, ['ensure', '--org', ACME_DEV.slug], apiEnv), ...tokenLines(paths, ['ensure', '--org', GLOBEX_DEV.slug], apiEnv)])
  log(`seeded ${users.length} people in ${ACME_DEV.slug} and ${GLOBEX_DEV.slug}, each with a fixed API token`)
  return tokens
}

function readStaging(paths: StackPaths): StagingSettings {
  const file = join(paths.repoRoot, 'infra', 'dev', 'staging-db.env')
  if (!existsSync(file)) throw new Error('infra/dev/staging-db.env is missing: use --local-db for a PostgreSQL of this machine')
  return stagingSettings(readFileSync(file, 'utf8'))
}

export async function runLocalDev(argv: readonly string[], io: { out(line: string): void; err(line: string): void } = { out: l => console.log(l), err: l => console.error(l) }): Promise<number> {
  let parsed: LocalDevArgs
  try {
    parsed = parseLocalDevArgs(argv)
  } catch (e) {
    io.err(`local:dev: ${e instanceof Error ? e.message : String(e)}\n${LOCAL_DEV_USAGE}`)
    return 2
  }
  if (parsed.command === 'help') {
    io.out(LOCAL_DEV_USAGE)
    return 0
  }
  const paths = stackPaths()
  const stateFile = join(paths.dataDir, 'local-dev.json')
  if (parsed.command === 'tokens') {
    printPeople(paths, tokenLines(paths, ['list']), io.out)
    return 0
  }
  if (parsed.command === 'stop') {
    if (!stopRunning(stateFile, io.out)) io.out('nothing to stop (no start of local:dev is recorded)')
    return 0
  }

  const { env: stack, sync } = loadStackEnv(paths.envExample, paths.envLocal, paths.repoRoot)
  const ep = endpoints(stack)
  if (parsed.command === 'status') {
    const checks: Array<[string, string]> = [
      ['development sign-in', local(ep.oidc, '/.well-known/openid-configuration')],
      ['platform-api', local(ep.api, '/healthz')],
      ['web app', local(ep.web, '/')],
    ]
    let allUp = true
    for (const [name, url] of checks) {
      const up = await waitFor(url, 0)
      allUp &&= up
      io.out(`${up ? 'up  ' : 'down'}  ${name.padEnd(20)} ${url}`)
    }
    return allUp ? 0 : 1
  }
  if (sync.created) io.out(`wrote ${paths.envLocal} with generated development secrets`)

  if (parsed.command === 'seed') {
    try {
      const staging = readStaging(paths)
      const tokens = await seed(paths, staging.DATABASE_SYSTEM_URL, stagingCa(paths.repoRoot), stagingApiEnv(stack, staging, paths), io.out)
      printPeople(paths, tokens, io.out)
      return 0
    } catch (e) {
      io.err(`local:dev: ${e instanceof Error ? e.message : String(e)}`)
      return 1
    }
  }

  // start
  if (existsSync(stateFile)) {
    io.err('local:dev: a start is recorded already: run `bun run local:dev stop` first')
    return 1
  }
  for (const [name, p] of [
    ['platform-api', ep.api],
    ['platform-api (internal)', ep.apiInternal],
    ['the web app', ep.web],
    ['the frames origin', ep.frames],
    ['the development sign-in', ep.oidc],
  ] as const) {
    if (!(await portFree(p))) {
      io.err(`local:dev: port ${p} (${name}) is in use on 127.0.0.1: stop what listens there (bun run local:dev stop, or bun run cloud:down)`)
      return 1
    }
  }
  mkdirSync(paths.logsDir, { recursive: true })
  const state: Running = { startedAt: new Date().toISOString(), database: parsed.localDb ? 'local' : 'staging', children: [] }
  const fail = (message: string): number => {
    io.err(`local:dev: ${message}`)
    writeFileSync(stateFile, JSON.stringify(state, null, 2))
    stopRunning(stateFile, io.err)
    return 1
  }

  let apiEnv: Record<string, string>
  let tokens: Map<string, string>
  let databaseLine: string
  if (parsed.localDb) {
    let db: LocalDatabase
    try {
      db = localDatabase(stack.DATABASE_URL)
      if ((await answers(db.adminUrl, null)).ok) {
        io.out(`PostgreSQL answers on 127.0.0.1:${db.port}`)
      } else {
        const clusterDir = join(paths.dataDir, 'local-pg')
        const { binDir } = startOwnCluster(db, clusterDir, join(paths.logsDir, 'local-postgres.log'), io.out)
        state.postgres = { binDir, clusterDir }
        const again = await answers(db.adminUrl, null)
        if (!again.ok) return fail(`PostgreSQL started but refuses ${db.user} on 127.0.0.1:${db.port} (${again.why})`)
      }
      const admin = connect(db.adminUrl, null)
      try {
        const [version] = await admin`select current_setting('server_version_num')::int / 10000 as major`
        if (Number(version.major) < MIN_POSTGRES_MAJOR) return fail(`the PostgreSQL on 127.0.0.1:${db.port} is version ${version.major}; ${MIN_POSTGRES_MAJOR} or later is needed`)
        const [there] = await admin`select 1 as one from pg_database where datname = ${db.database}`
        if (!there) {
          // The name passed localDatabase's pattern (lower-case letters, digits and _)
          await admin.unsafe(`create database "${db.database}"`)
          io.out(`created the database ${db.database}`)
        }
      } finally {
        await admin.close().catch(() => {})
      }
    } catch (e) {
      return fail(e instanceof Error ? e.message : String(e))
    }
    apiEnv = localApiEnv(stack, paths)
    const migrated = run(BUN, ['packages/db/src/migrate.ts', 'up'], { cwd: paths.repoRoot, env: apiEnv })
    if (migrated.code !== 0) return fail(`the migrations failed: ${migrated.out.split('\n').slice(-3).join(' ')}`)
    io.out('migrations applied')
    try {
      tokens = await seed(paths, db.url, null, apiEnv, io.out)
    } catch (e) {
      return fail(`the seed failed: ${e instanceof Error ? e.message : String(e)}`)
    }
    databaseLine = `PostgreSQL of this machine, 127.0.0.1:${db.port}/${db.database}`
  } else {
    let staging: StagingSettings
    try {
      staging = readStaging(paths)
    } catch (e) {
      return fail(e instanceof Error ? e.message : String(e))
    }
    const reached = await answers(staging.DATABASE_URL, stagingCa(paths.repoRoot))
    if (!reached.ok) return fail(`staging's database did not answer at ${staging.host}:5432 (${reached.why}): this machine needs the internet and outgoing port 5432; --local-db uses a PostgreSQL of this machine instead`)
    io.out(`staging's database answers at ${staging.host}:5432 (certificate checked)`)
    apiEnv = stagingApiEnv(stack, staging, paths)
    // Read only: which migrations of this checkout staging does not have. Nothing here ever migrates staging.
    const status = run(BUN, ['packages/db/src/migrate.ts', 'status'], { cwd: paths.repoRoot, env: { ...apiEnv, DATABASE_URL: staging.DATABASE_SYSTEM_URL } })
    const { pending, changed } = readMigrationStatus(status.out)
    if (pending.length > 0 || changed.length > 0) {
      io.out(`WARNING: this checkout and staging's database differ: ${[...pending.map(f => `${f} is not applied there`), ...changed.map(f => `${f} was changed since it was applied`)].join('; ')}.`)
      io.out('         Routes that need them fail. Staging gets a migration when main is deployed; to work on one, use --local-db.')
    }
    tokens = tokenLines(paths, ['list'])
    databaseLine = `staging's, ${staging.host} (what you change here, you change on staging)`
  }

  const start = (name: string, cmd: string[], cwd: string, env: Record<string, string>): void => {
    const logFile = join(paths.logsDir, `local-${name}.log`)
    const fd = openSync(logFile, 'w')
    const child = Bun.spawn({ cmd, cwd, env: { ...process.env, ...env }, stdin: 'ignore', stdout: fd, stderr: fd, detached: true, windowsHide: true })
    closeSync(fd)
    child.unref()
    state.children.push({ name, pid: child.pid })
  }
  start('oidc', [BUN, 'apps/platform-api/scripts/dev-oidc.ts', '--port', String(ep.oidc), '--users', 'infra/dev/seed/users.json'], paths.repoRoot, {})
  if (!(await waitFor(local(ep.oidc, '/.well-known/openid-configuration'), 30_000))) return fail(`the development sign-in did not answer (see ${join(paths.logsDir, 'local-oidc.log')})`)
  start('api', apiWatchCommand(BUN), paths.repoRoot, { ...apiEnv, PLATFORM_PORT: String(ep.api), PLATFORM_INTERNAL_PORT: String(ep.apiInternal) })
  if (!(await waitFor(local(ep.api, '/healthz'), 90_000))) return fail(`platform-api did not answer (see ${join(paths.logsDir, 'local-api.log')})`)
  start('web', [BUN, 'run', 'dev'], join(paths.repoRoot, 'apps', 'web'), {
    NEXGILE_WEB_PORT: String(ep.web),
    NEXGILE_WEB_HOST: '127.0.0.1',
    NEXGILE_FRAMES_PORT: String(ep.frames),
    NEXGILE_WEB_PLATFORM_URL: local(ep.api),
  })
  if (!(await waitFor(local(ep.web, '/'), 120_000))) return fail(`the web app did not answer (see ${join(paths.logsDir, 'local-web.log')})`)
  writeFileSync(stateFile, JSON.stringify(state, null, 2))

  // One call with a fixed token: says at once whether the seeded people are in this database.
  const firstToken = [...tokens.values()][0]
  let tokensWork = false
  try {
    const me = await fetch(local(ep.api, '/api/v1/orgs'), { headers: { authorization: `Bearer ${firstToken}` }, signal: AbortSignal.timeout(20_000) })
    await me.body?.cancel()
    tokensWork = me.status === 200
  } catch {
    tokensWork = false
  }

  io.out('')
  io.out(`Web app              http://localhost:${ep.web}   (sign in: "Continue with your Nexgile account", then pick a person)`)
  io.out(`platform-api         ${local(ep.api)}   (the web app proxies /api to it)`)
  io.out(`Development sign-in  ${local(ep.oidc)}`)
  io.out(`Database             ${databaseLine}`)
  io.out(`Mail                 files in ${apiEnv.PLATFORM_EMAIL_DIR}`)
  io.out(`Logs                 ${join(paths.logsDir, 'local-*.log')}`)
  io.out('')
  printPeople(paths, tokens, io.out)
  if (!tokensWork) io.out(`WARNING: the API refused the first fixed token: ${parsed.localDb ? 'see the API log' : 'run `bun run local:dev seed` once to write the people and their tokens to staging again'}.`)
  io.out('')
  if (parsed.detach) {
    io.out('Running in the background: `bun run local:dev stop` stops it.')
    return 0
  }
  io.out('Ctrl+C stops it.')
  // (the cast: platform-api's type settings, which also check this file's imports, know no signal names)
  const signals = process as unknown as { on(event: 'SIGINT' | 'SIGTERM', listener: () => void): void }
  await new Promise<void>((resolve) => {
    signals.on('SIGINT', () => resolve())
    signals.on('SIGTERM', () => resolve())
  })
  stopRunning(stateFile, io.out)
  return 0
}

if (import.meta.main) process.exit(await runLocalDev(process.argv.slice(2)))
