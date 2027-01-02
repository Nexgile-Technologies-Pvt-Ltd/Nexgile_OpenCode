/**
 * `bun run local:dev`: the API and the web app on this machine without Docker (CLAUDE.md; docs/cloud/local-stack.md,
 * "Without Docker"). It needs Bun and nothing else. It runs:
 *
 *   dev-oidc          the development sign-in (a page that lists the seeded people, no password)
 *   platform-api      in watch mode, with objects kept in a folder and mail written to files by default
 *   the web app       Vite's dev server and the frames origin
 *   fake-documents    a made-up Microsoft, Confluences and Jiras (`infra/dev/fake-documents.ts`),
 *   fake-azure-devops a made-up Azure DevOps (`infra/dev/fake-azure-devops.ts`), and
 *   fake-bitbucket    a made-up Bitbucket Cloud (`infra/dev/fake-bitbucket.ts`), and
 *   fake-open-git     made-up repositories that everybody can read (`infra/dev/fake-open-git.ts`), and
 *   fake-apps         made-up chat programs (`infra/dev/fake-apps.ts`), and
 *   fake-clouds       made-up clouds to sign in to (`infra/dev/fake-clouds.ts`), all six only with `--local-db`:
 *                     what comes from them never gets into staging's database
 *
 * The database is staging's own, over the internet (`infra/dev/staging-db.env`; Aryan's decision of 2026-12-18,
 * docs/cloud/fly.md "The database's public address"): what a local API changes, it changes on staging. So this
 * command never runs a migration there, and the local API runs without the background jobs (`PLATFORM_ROLE=api`),
 * which stay with staging's own service. With `--local-db` the database is a PostgreSQL of this machine instead (the
 * one that answers at DATABASE_URL of `infra/.env.local`, or a cluster of its own in `infra/.data/local-pg`): that is
 * the mode for work on a migration, and the only one that migrates and seeds by itself.
 *
 * Where the database's port (5432) is closed, as in a Claude Code web session, whose container sends HTTPS out
 * through a proxy and nothing else, this command reaches the same database through the relay on port 443 instead
 * (`scripts/local-dev-tunnel.ts`; docs/cloud/fly.md, "The relay on port 443"): it starts a tunnel on 127.0.0.1 and
 * gives platform-api that address. The server's certificate is checked on every route. With a proxy in the
 * environment it also keeps 127.0.0.1 out of the proxy's reach (NO_PROXY), for itself and for what it starts.
 *
 * What it leaves out is what needs a container or another fake that `cloud:dev` runs: GitHub, the AI model, S3 and
 * Mailpit; and workspaces, unless `--workspaces` is given. That option runs them as Fly Machines in the developers'
 * own two apps on Fly.io, apart from staging's (docs/cloud/local-stack.md, "Workspaces on Fly.io";
 * `scripts/local-dev-workspaces.ts`): platform-api gets the `fly-machines` provider with this machine's own scope and
 * CA, and reaches its runners, as they reach it, through the developers' relay over HTTPS. It goes with a database
 * of this machine (it implies `--local-db`), because the service that makes runners also removes the ones its
 * database does not know: on staging's database that would be staging's own.
 *
 *   bun run local:dev [--local-db] [--workspaces] [--detach]   start everything; wait for Ctrl+C, or with --detach exit once ready
 *   bun run local:dev stop                      stop what a start left running
 *   bun run local:dev status                    what answers now
 *   bun run local:dev tokens                    the seeded people and their fixed API tokens
 *   bun run local:dev seed                      write the seeded people and their tokens to staging's database again
 *   bun run local:dev probe                     which way this machine reaches staging's database, and why not the others
 */
import { SQL } from 'bun'
import { spawnSync } from 'node:child_process'
import { appendFileSync, chownSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { dirname, join, resolve } from 'node:path'
import { PROXY_VARIABLES, ROUTE_LABEL, TUNNEL_ROUTES, type Attempt, type TunnelRoute } from './local-dev-tunnel.ts'
import {
  outboundProxyOf,
  platformHostOf,
  relayInfo,
  runnerImageOf,
  stopMachinesOf,
  workspacesApiEnv,
  workspacesScope,
  workspacesSettings,
  writeWorkspacesFiles,
  WORKSPACES_ENV_FILE,
  WORKSPACES_PROXY_PORT,
  WORKSPACES_PROXY_PORT_VARIABLE,
  type WorkspacesSettings,
} from './local-dev-workspaces.ts'
import { GLOBEX_DEV, GLOBEX_ROLES } from '../infra/dev/seed/isolation-fixtures.ts'
import { ACME_DEV, ACME_ROLES, readUsers, seedOrgsAndMembers, seedPeople } from '../infra/dev/seed/orgs-and-members.ts'
import { ACCEPTED_DOCUMENTS, currentLegalVersion } from '../packages/platform-client/src/legal.ts'
import { type ClusterOwner, clusterOwner } from './agents-dev/cluster.ts'
import { loadStackEnv, parseEnvFile, portOf } from './cloud-dev/env.ts'
import { exe, locatePostgres, MIN_POSTGRES_MAJOR, postgresBinCandidates } from './cloud-dev/local-postgres.ts'
import { loopbackNoProxy } from './cloud-dev/loopback.ts'
import { stackPaths, type StackPaths } from './cloud-dev/paths.ts'
import { port } from './cloud-dev/ports.ts'
import { isRecycled } from './cloud-dev/recycled.ts'
import { platformApiWithheld } from './cloud-dev/services.ts'

// Shared with `bun run agents:dev` (scripts/agents-dev.ts), and still offered from here
export { MIN_POSTGRES_MAJOR, postgresBinCandidates, postgresMajor } from './cloud-dev/local-postgres.ts'
export { loopbackNoProxy } from './cloud-dev/loopback.ts'

export const LOCAL_DEV_USAGE = `Usage:
  bun run local:dev [--local-db] [--workspaces] [--detach]
                                              start the development sign-in, platform-api and the web app
  bun run local:dev stop                      stop what a start left running
  bun run local:dev status                    what answers now
  bun run local:dev tokens                    the seeded people and their fixed API tokens
  bun run local:dev seed                      write the seeded people and their tokens to staging's database again
  bun run local:dev probe                     which way this machine reaches staging's database

The database is staging's (infra/dev/staging-db.env). With --local-db it is a PostgreSQL of this machine.
With --workspaces (which implies --local-db) workspaces run on Fly.io, in the developers' apps (infra/dev/fly-workspaces.env).
With --shared-fly, personal Cowork uses staging's database, worker and gateway. Starting a workspace uses paid resources.
Set NEXGILE_DEV_SMTP_URL_FILE to use SMTP with staging's database. Otherwise mail is written to files.
Where port 5432 is closed (a Claude Code web session), staging's database is reached through its relay on port 443.`

/** A local API's share of staging's connections: the two developers' logins may hold 40 each, for every machine. */
export const STAGING_POOL_MAX = 5

export type LocalDevCommand = 'start' | 'stop' | 'status' | 'tokens' | 'seed' | 'probe' | 'help'
const COMMANDS: readonly LocalDevCommand[] = ['start', 'stop', 'status', 'tokens', 'seed', 'probe', 'help']

/** The tunnel's port on 127.0.0.1, used only where the database's own port is closed. */
export const DB_TUNNEL_PORT_VARIABLE = 'NEXGILE_DEV_DB_TUNNEL_PORT'
export const DB_TUNNEL_PORT = 4102
/** Forces one route to staging's database (`direct`, `connect`, `relay`, `relay-poll`) or `auto`, which skips the direct one. */
export const DB_ROUTE_VARIABLE = 'NEXGILE_DEV_DB_ROUTE'

export interface LocalDevArgs {
  command: LocalDevCommand
  detach: boolean
  localDb: boolean
  /** `--workspaces`: workspaces as Fly Machines of the developers' apps; implies `localDb`. */
  workspaces: boolean
  sharedFly?: true
}

export function parseLocalDevArgs(argv: readonly string[]): LocalDevArgs {
  let command: LocalDevCommand | null = null
  let detach = false
  let localDb = false
  let workspaces = false
  let sharedFly = false
  for (const arg of argv) {
    if (arg === '--detach') detach = true
    else if (arg === '--local-db') localDb = true
    else if (arg === '--workspaces') workspaces = true
    else if (arg === '--shared-fly') sharedFly = true
    else if (arg === '--help' || arg === '-h') command = 'help'
    else if ((COMMANDS as readonly string[]).includes(arg) && command === null) command = arg as LocalDevCommand
    else throw new Error(`unknown argument "${arg.slice(0, 40)}"`)
  }
  command ??= 'start'
  if (detach && command !== 'start') throw new Error('--detach goes with a start')
  if (localDb && command !== 'start') throw new Error('--local-db goes with a start (a start with --local-db seeds its own database)')
  if (workspaces && command !== 'start') throw new Error('--workspaces goes with a start')
  if (sharedFly && (command !== 'start' || localDb || workspaces)) throw new Error('--shared-fly requires a start with the shared database')
  // Only the isolated developer stack ever runs its own reconciler.
  return { command, detach, localDb: localDb || workspaces, workspaces, ...(sharedFly ? { sharedFly: true as const } : {}) }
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
  /** The database's host and port: for messages, and for the tunnel. */
  host: string
  port: number
  /** The relay on port 443 (`DATABASE_RELAY_URL`), for a machine whose network closes the database's port. */
  relay: string | null
}

/**
 * Reads `infra/dev/staging-db.env`. Each URL must check the server's certificate (`sslmode=verify-full`): the
 * connection crosses the internet. `DATABASE_RELAY_URL` is optional and must be an https:// URL. A problem names the
 * variable, never its value.
 */
export function stagingSettings(text: string): StagingSettings {
  const values = new Map(parseEnvFile(text).map(e => [e.key, e.value]))
  const need = (name: string): string => {
    const value = values.get(name)
    if (!value) throw new Error(`infra/dev/staging-db.env: ${name} is missing`)
    return value
  }
  let host = ''
  let port = 5432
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
    if (host && (url.hostname !== host || Number(url.port || 5432) !== port)) throw new Error('infra/dev/staging-db.env: the two URLs name different hosts')
    host = url.hostname
    port = Number(url.port || 5432)
  }
  let relay: string | null = null
  const relayValue = values.get('DATABASE_RELAY_URL')
  if (relayValue) {
    let url: URL
    try {
      url = new URL(relayValue)
    } catch {
      throw new Error('infra/dev/staging-db.env: DATABASE_RELAY_URL is not a URL')
    }
    if (url.protocol !== 'https:' || url.username || url.pathname !== '/' || url.search) throw new Error('infra/dev/staging-db.env: DATABASE_RELAY_URL must be https://<host> and nothing more')
    relay = url.origin
  }
  return { DATABASE_URL: need('DATABASE_URL'), DATABASE_SYSTEM_URL: need('DATABASE_SYSTEM_URL'), PLATFORM_MASTER_KEY: need('PLATFORM_MASTER_KEY'), host, port, relay }
}

/** A connection string of staging's database, pointed at the tunnel on this machine: the tunnel runs the TLS. */
export function throughTunnel(databaseUrl: string, port: number): string {
  const url = new URL(databaseUrl)
  url.hostname = '127.0.0.1'
  url.port = String(port)
  url.searchParams.delete('sslmode')
  return url.href
}

/** `NEXGILE_DEV_DB_ROUTE`: null when it is not set. */
export function forcedRoute(value: string | undefined): TunnelRoute | 'auto' | null {
  if (!value) return null
  if (value === 'auto' || (TUNNEL_ROUTES as readonly string[]).includes(value)) return value as TunnelRoute | 'auto'
  throw new Error(`${DB_ROUTE_VARIABLE} must be auto or one of ${TUNNEL_ROUTES.join(', ')}`)
}

/** The command of the tunnel (scripts/local-dev-tunnel.ts), from the repository's root. It carries no login. */
export function tunnelCommand(bun: string, command: 'serve' | 'probe', staging: Pick<StagingSettings, 'host' | 'port' | 'relay'>, caFile: string, serve: { port: number; route: TunnelRoute | 'auto' } | null = null): string[] {
  return [
    bun,
    '--no-env-file',
    'scripts/local-dev-tunnel.ts',
    command,
    ...(serve ? ['--port', String(serve.port), '--route', serve.route] : []),
    '--db-host',
    staging.host,
    '--db-port',
    String(staging.port),
    '--ca',
    caFile,
    ...(staging.relay ? ['--relay', staging.relay] : []),
  ]
}

export interface TunnelReport {
  attempts: Attempt[]
  ready: { route: TunnelRoute; port: number } | null
  /** Why it gave up, when it did. */
  failed: string | null
}

/** What the tunnel printed so far: its JSON lines (other lines are skipped). */
export function readTunnelLog(text: string): TunnelReport {
  const report: TunnelReport = { attempts: [], ready: null, failed: null }
  for (const line of text.split('\n')) {
    if (!line.startsWith('{')) continue
    let event: Record<string, unknown>
    try {
      event = JSON.parse(line) as Record<string, unknown>
    } catch {
      continue
    }
    const route = event.route as TunnelRoute
    if (event.event === 'attempt' && (TUNNEL_ROUTES as readonly string[]).includes(route)) report.attempts.push({ route, ok: event.ok === true, why: typeof event.why === 'string' ? event.why : undefined, ms: Number(event.ms) || 0 })
    else if (event.event === 'ready' && (TUNNEL_ROUTES as readonly string[]).includes(route)) report.ready = { route, port: Number(event.port) }
    else if (event.event === 'failed') report.failed = typeof event.why === 'string' ? event.why : 'the tunnel gave up'
  }
  return report
}

/** The certificate authority of staging's database server (its public half, in the repository). */
/**
 * What to do when no way reaches staging's database: the relay's host to allow where HTTPS goes out through a proxy
 * (a Claude Code web session), and the database of this machine. `start` and `probe` print the same advice.
 */
export function noRouteAdvice(relay: string | null, probeAgain = true): string[] {
  const relayHost = relay ? new URL(relay).hostname : null
  return [
    relayHost ? `A machine that sends HTTPS out through a proxy needs this host allowed: ${relayHost} (a Claude Code web session: the environment's network access, "Allowed domains").` : 'No relay is configured (DATABASE_RELAY_URL of infra/dev/staging-db.env).',
    probeAgain ? '`bun run local:dev probe` shows this again; --local-db uses a PostgreSQL of this machine instead.' : '`bun run local:dev --local-db` uses a PostgreSQL of this machine instead.',
  ]
}

export const stagingCa = (repoRoot: string) => join(repoRoot, 'infra', 'fly', 'staging', 'db', 'ca.crt')

/**
 * What platform-api gets in either mode: the stack's environment without what only a container serves. Mail goes to
 * files, objects to a folder, and there is no GitHub, no runner provider and no telemetry collector.
 */
export function localApiEnv(stack: Readonly<Record<string, string>>, paths: Pick<StackPaths, 'repoRoot' | 'dataDir'>): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(stack)) {
    if (key.startsWith('OBJECT_STORAGE_') || key.startsWith('GITHUB_') || key.startsWith('GITLAB_') || key.startsWith('RUNNER_') || key.startsWith('OTEL_')) continue
    if (key.startsWith('PLATFORM_SMTP_')) continue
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
 * ever runs on a developer's machine. Through the tunnel (`tunnelled`, with the two URLs pointed at it) the tunnel
 * checks the certificate, so the API gets no CA of its own and keeps the machine's.
 */
export function stagingApiEnv(stack: Readonly<Record<string, string>>, staging: StagingSettings, paths: Pick<StackPaths, 'repoRoot' | 'dataDir'>, tunnelled = false): Record<string, string> {
  const env = localApiEnv(stack, paths)
  const smtpUrlFile = stack.NEXGILE_DEV_SMTP_URL_FILE
  if (smtpUrlFile) {
    env.PLATFORM_EMAIL_PROVIDER = 'smtp'
    env.PLATFORM_SMTP_URL_FILE = resolve(paths.repoRoot, smtpUrlFile)
    env.PLATFORM_EMAIL_FROM = 'notifications@nxgyle.ai'
    // the application that signs in to the mailbox, where its server takes no password
    for (const name of ['TENANT', 'CLIENT_ID', 'CLIENT_SECRET_FILE']) {
      const value = stack[`NEXGILE_DEV_SMTP_MICROSOFT_${name}`]
      if (value) env[`PLATFORM_SMTP_MICROSOFT_${name}`] = name === 'CLIENT_SECRET_FILE' ? resolve(paths.repoRoot, value) : value
    }
  }
  // The made-up document systems, Azure DevOps, Bitbucket, open Git hosts, chat programs, clouds and the made-up database of weaknesses run with a database of the machine only: what is entered here goes to
  // the real ones
  delete env.KNOWLEDGE_CONNECTIONS_FAKE_URL
  delete env.AZURE_DEVOPS_FAKE_URL
  delete env.BITBUCKET_FAKE_URL
  delete env.OPEN_GIT_FAKE_URL
  delete env.CHAT_PROGRAMS_FAKE_URL
  delete env.CLOUDS_FAKE_URL
  delete env.SOURCES_FAKE_URL
  delete env.ADVISORIES_URL
  delete env.PLATFORM_DIRECT_MODEL_FAKE_URL
  // A trial or a hosted Runtime asked for on staging's rows is made where staging makes them, never on this machine
  for (const key of Object.keys(env)) if (key.startsWith('STUDIO_TRIALS_') || key.startsWith('STUDIO_HOSTED_')) delete env[key]
  // Staging's previews are at staging's own addresses, and its runners are out of reach from here
  delete env.PLATFORM_PREVIEWS_ADDRESS
  delete env.NEXGILE_WEB_PUBLIC_PREVIEWS_ADDRESS
  return {
    ...env,
    DATABASE_URL: staging.DATABASE_URL,
    DATABASE_SYSTEM_URL: staging.DATABASE_SYSTEM_URL,
    DATABASE_POOL_MAX: String(STAGING_POOL_MAX),
    PLATFORM_MASTER_KEY: staging.PLATFORM_MASTER_KEY,
    PLATFORM_ROLE: 'api',
    ...(tunnelled ? {} : { NODE_EXTRA_CA_CERTS: stagingCa(paths.repoRoot) }),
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
 *
 * Every path is absolute (`repoRoot` joined): the entry moves the process into apps/platform-api, and Bun's restart
 * after a saved file starts the command again from there, where a relative `--config` names no file and the service
 * did not come back (2026-12-21, Linux: `ENOENT: …/apps/platform-api/infra/dev/local-api.bunfig.toml`).
 */
export function apiWatchCommand(bun: string, repoRoot: string): string[] {
  return [
    bun,
    `--config=${join(repoRoot, LOCAL_API_BUNFIG)}`,
    '--no-env-file',
    `--env-file=${join(repoRoot, 'apps/platform-api/.env')}`,
    `--env-file=${join(repoRoot, 'apps/platform-api/.env.local')}`,
    '--watch',
    join(repoRoot, LOCAL_API_ENTRY),
  ]
}

/** The migration runner's note that the server lacks pgvector (packages/db/src/vector.ts), or null when it has it. */
export function vectorNote(output: string): string | null {
  return output.split('\n').find(line => line.startsWith('note: search by meaning stays off')) ?? null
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

/** The Bun that runs this script: a `bun` found on PATH may be a shim that starts another shell around the service. */
const BUN = process.execPath

/** The first folder that holds `pg_ctl` and `initdb` of PostgreSQL 16 or later, or a sentence saying what is missing. */
export function findPostgresBin(candidates: readonly string[]): { dir: string; major: number } | { problem: string } {
  const found = locatePostgres(candidates)
  if ('dir' in found) return found
  return {
    problem: 'tooOld' in found
      ? `PostgreSQL ${found.tooOld} is installed; ${MIN_POSTGRES_MAJOR} or later is needed`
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

function run(cmd: string, args: string[], opts: { cwd?: string; env?: Record<string, string>; as?: ClusterOwner | null } = {}): { code: number; out: string } {
  const r = spawnSync(cmd, args, { cwd: opts.cwd, env: opts.env ? { ...process.env, ...opts.env } : process.env, encoding: 'utf8', windowsHide: true, ...(opts.as && { uid: opts.as.uid, gid: opts.as.gid }) })
  return { code: r.status ?? 1, out: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim() }
}

/** `--local-db`: starts (and on the first run makes) the cluster in infra/.data/local-pg. */
function startOwnCluster(db: LocalDatabase, clusterDir: string, logFile: string, log: (line: string) => void): { binDir: string } {
  const found = findPostgresBin(postgresBinCandidates(process.platform, process.env.PATH ?? ''))
  if ('problem' in found) throw new Error(found.problem)
  // PostgreSQL does not run as root, as which a Claude Code web session and many containers do: there it runs as the user postgres
  const owner = clusterOwner()
  const giveTo = (path: string) => { if (owner) chownSync(path, owner.uid, owner.gid) }
  if (!existsSync(join(clusterDir, 'PG_VERSION'))) {
    mkdirSync(clusterDir, { recursive: true })
    giveTo(clusterDir)
    const pwFile = join(clusterDir, '..', 'local-pg.pw')
    // The development password of infra/.env.example (local only); the file exists for the length of initdb
    writeFileSync(pwFile, `${db.password}\n`, { mode: 0o600 })
    giveTo(pwFile)
    try {
      const made = run(join(found.dir, exe('initdb')), ['-D', clusterDir, '-U', db.user, `--pwfile=${pwFile}`, '--auth=scram-sha-256', '-E', 'UTF8', '--locale=C'], { cwd: dirname(clusterDir), as: owner })
      if (made.code !== 0) throw new Error(`initdb failed: ${made.out.split('\n').slice(-3).join(' ')}`)
    } finally {
      rmSync(pwFile, { force: true })
    }
    log(`made a PostgreSQL ${found.major} cluster in ${clusterDir}${owner ? ` (as the user ${owner.name}: PostgreSQL does not run as root)` : ''}`)
  }
  if (owner) {
    appendFileSync(logFile, '')
    giveTo(logFile)
  }
  // No pipes here: the server would inherit them and keep them open, and this call would never return (seen on Windows)
  const started = spawnSync(join(found.dir, exe('pg_ctl')), ['-D', clusterDir, '-l', logFile, '-o', `-p ${db.port} -c listen_addresses=127.0.0.1${owner ? " -c unix_socket_directories=''" : ''}`, '-w', 'start'], { cwd: dirname(clusterDir), stdio: 'ignore', windowsHide: true, ...(owner && { uid: owner.uid, gid: owner.gid }) })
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

/** `stop` tells the programs to end and does not wait for them, so a start right behind it finds their ports taken for a moment. */
async function portFreeWithin(p: number, timeoutMs: number): Promise<boolean> {
  for (const until = Date.now() + timeoutMs; Date.now() < until; await Bun.sleep(200)) if (await portFree(p)) return true
  return portFree(p)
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
  /** The tunnel to staging's database, when its own port is closed from this machine. */
  tunnel?: { port: number; route: TunnelRoute }
  /** `--workspaces`: this machine's scope on Fly.io and the port of its proxy to its runners. */
  workspaces?: { scope: string; proxyPort: number }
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

export function stopRunning(stateFile: string, log: (line: string) => void): boolean {
  if (!existsSync(stateFile)) return false
  const state = JSON.parse(readFileSync(stateFile, 'utf8')) as Running
  const writtenAt = statSync(stateFile).mtimeMs
  for (const child of [...state.children].reverse()) {
    if (isRecycled(child.pid, writtenAt)) {
      log(`${child.name} had ended already`)
      continue
    }
    killTree(child.pid)
    log(`stopped ${child.name}`)
  }
  if (state.postgres) {
    const r = run(join(state.postgres.binDir, exe('pg_ctl')), ['-D', state.postgres.clusterDir, '-m', 'fast', '-w', 'stop'], { cwd: dirname(state.postgres.clusterDir), as: clusterOwner() })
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
  documents: number
  azureDevOps: number
  bitbucket: number
  openGit: number
  chats: number
  clouds: number
}

function endpoints(env: Record<string, string>): Endpoints {
  return {
    api: port(env, 'NEXGILE_DEV_PLATFORM_PORT'),
    apiInternal: port(env, 'NEXGILE_DEV_PLATFORM_INTERNAL_PORT'),
    web: port(env, 'NEXGILE_DEV_WEB_PORT'),
    frames: port(env, 'NEXGILE_DEV_FRAMES_PORT'),
    oidc: port(env, 'NEXGILE_DEV_OIDC_PORT'),
    documents: port(env, 'NEXGILE_DEV_DOCUMENTS_PORT'),
    azureDevOps: port(env, 'NEXGILE_DEV_AZURE_DEVOPS_PORT'),
    bitbucket: port(env, 'NEXGILE_DEV_BITBUCKET_PORT'),
    openGit: port(env, 'NEXGILE_DEV_OPEN_GIT_PORT'),
    chats: port(env, 'NEXGILE_DEV_CHATS_PORT'),
    clouds: port(env, 'NEXGILE_DEV_CLOUDS_PORT'),
  }
}

const local = (p: number, path = '') => `http://127.0.0.1:${p}${path}`

function readWorkspaces(paths: StackPaths): WorkspacesSettings {
  const file = join(paths.repoRoot, WORKSPACES_ENV_FILE)
  if (!existsSync(file)) throw new Error(`${WORKSPACES_ENV_FILE} is missing: --workspaces needs the developers' apps on Fly.io (docs/cloud/local-stack.md, "Workspaces on Fly.io")`)
  return workspacesSettings(readFileSync(file, 'utf8'))
}

/** Whether the proxy of `--workspaces` says that the relay holds this machine's control connection, within the time. */
async function relayConnected(proxyPort: number, timeoutMs: number): Promise<boolean> {
  const until = Date.now() + timeoutMs
  for (;;) {
    try {
      const res = await fetch(local(proxyPort, '/healthz'), { signal: AbortSignal.timeout(3_000) })
      if (((await res.json()) as { relay?: string }).relay === 'connected') return true
    } catch {
      /* not up yet */
    }
    if (Date.now() >= until) return false
    await Bun.sleep(500)
  }
}

/** `stop`: asks Fly.io to stop the Machines of this machine's scope, when a start with `--workspaces` ever made one. */
async function stopOwnMachines(paths: StackPaths, log: (line: string) => void): Promise<void> {
  const scopeFile = join(paths.dataDir, 'workspaces', 'scope')
  if (!existsSync(scopeFile) || !existsSync(join(paths.repoRoot, WORKSPACES_ENV_FILE))) return
  try {
    const settings = readWorkspaces(paths)
    const scope = readFileSync(scopeFile, 'utf8').trim()
    const result = await stopMachinesOf(scope, [{ app: settings.runnersApp, token: settings.runnersToken }, { app: settings.egressApp, token: settings.egressToken }], { outboundProxy: outboundProxyOf(process.env) })
    if (result.seen > 0) log(`Fly.io: ${result.stopped} of this machine's ${result.seen} Machines were running and are stopped (scope ${scope})`)
    for (const problem of result.problems) log(`Fly.io: ${problem}`)
  } catch (e) {
    log(`Fly.io: this machine's Machines were not stopped: ${e instanceof Error ? e.message : String(e)}`)
  }
}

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

async function tunnelReport(logFile: string, timeoutMs: number): Promise<TunnelReport> {
  const until = Date.now() + timeoutMs
  for (;;) {
    const report = readTunnelLog(existsSync(logFile) ? readFileSync(logFile, 'utf8') : '')
    if (report.ready || report.failed) return report
    if (Date.now() >= until) return { ...report, failed: `the tunnel did not report in ${Math.round(timeoutMs / 1000)} s (see ${logFile})` }
    await Bun.sleep(250)
  }
}

type Reached =
  | { ok: true; staging: StagingSettings; ca: string | null; tunnel: { port: number; route: TunnelRoute } | null; line: string }
  | { ok: false; message: string }

/**
 * Staging's database from this machine: at its own port, or, where that is closed, through a tunnel that
 * `spawnTunnel` starts (its output goes to `logFile`). With a tunnel, the settings returned point at it.
 */
async function reachStaging(paths: StackPaths, stack: Readonly<Record<string, string>>, staging: StagingSettings, logFile: string, spawnTunnel: (cmd: string[]) => void): Promise<Reached> {
  const caFile = stagingCa(paths.repoRoot)
  const at = `${staging.host}:${staging.port}`
  let forced: TunnelRoute | 'auto' | null
  let tunnelPort: number
  try {
    forced = forcedRoute(process.env[DB_ROUTE_VARIABLE])
    tunnelPort = portOf({ ...stack, ...(process.env[DB_TUNNEL_PORT_VARIABLE] ? { [DB_TUNNEL_PORT_VARIABLE]: process.env[DB_TUNNEL_PORT_VARIABLE] } : {}) }, DB_TUNNEL_PORT_VARIABLE, DB_TUNNEL_PORT)
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) }
  }
  let directWhy = `${DB_ROUTE_VARIABLE}=${forced}`
  if (forced === null || forced === 'direct') {
    const direct = await answers(staging.DATABASE_URL, caFile)
    if (direct.ok) return { ok: true, staging, ca: caFile, tunnel: null, line: `staging's database answers at ${at} (certificate checked)` }
    directWhy = direct.why
    if (forced === 'direct') return { ok: false, message: `staging's database did not answer at ${at} (${directWhy})` }
  }
  if (!(await portFree(tunnelPort))) return { ok: false, message: `port ${tunnelPort} (the tunnel to staging's database) is in use on 127.0.0.1: stop what listens there, or set ${DB_TUNNEL_PORT_VARIABLE}` }
  rmSync(logFile, { force: true })
  spawnTunnel(tunnelCommand(BUN, 'serve', staging, caFile, { port: tunnelPort, route: forced ?? 'auto' }))
  const report = await tunnelReport(logFile, 120_000)
  if (!report.ready) {
    const tried = report.attempts.map(a => `  ${ROUTE_LABEL[a.route]}: ${a.why ?? 'no answer'}`)
    return {
      ok: false,
      message: [
        `staging's database did not answer at ${at} (${directWhy}), and no other way reached it${tried.length > 0 ? ':' : ` (${report.failed})`}`,
        ...tried,
        ...noRouteAdvice(staging.relay),
      ].join('\n'),
    }
  }
  const tunnelled: StagingSettings = { ...staging, DATABASE_URL: throughTunnel(staging.DATABASE_URL, tunnelPort), DATABASE_SYSTEM_URL: throughTunnel(staging.DATABASE_SYSTEM_URL, tunnelPort) }
  const through = await answers(tunnelled.DATABASE_URL, null)
  if (!through.ok) return { ok: false, message: `the tunnel to staging's database is open (${ROUTE_LABEL[report.ready.route]}) but the database did not take the login (${through.why}); see ${logFile}` }
  return {
    ok: true,
    staging: tunnelled,
    ca: null,
    tunnel: { port: tunnelPort, route: report.ready.route },
    line: `staging's database answers through ${ROUTE_LABEL[report.ready.route]}: port ${staging.port} is closed from this machine (certificate checked)`,
  }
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
    // A runner goes on running on Fly.io, and costing, when the platform-api that made it is gone: stop this machine's first
    await stopOwnMachines(paths, io.out)
    if (!stopRunning(stateFile, io.out)) io.out('nothing to stop (no start of local:dev is recorded)')
    return 0
  }

  // Before the first request to 127.0.0.1, and inherited by everything started below
  const noProxy = loopbackNoProxy(process.env)
  if (noProxy !== null) {
    process.env.NO_PROXY = noProxy
    process.env.no_proxy = noProxy
  }

  const { env: stack, sync } = loadStackEnv(paths.envExample, paths.envLocal, paths.repoRoot)
  const ep = endpoints(stack)
  const tunnelLog = join(paths.logsDir, 'local-db-tunnel.log')
  if (parsed.command === 'status') {
    const recorded = existsSync(stateFile) ? (JSON.parse(readFileSync(stateFile, 'utf8')) as Running) : null
    const checks: Array<[string, string]> = [
      ['development sign-in', local(ep.oidc, '/.well-known/openid-configuration')],
      ['platform-api', local(ep.api, '/healthz')],
      ['web app', local(ep.web, '/')],
      ...(recorded?.database === 'local' ? [['document systems', local(ep.documents, '/healthz')], ['Azure DevOps', local(ep.azureDevOps, '/healthz')], ['Bitbucket', local(ep.bitbucket, '/healthz')], ['open Git hosts', local(ep.openGit, '/healthz')], ['chat programs', local(ep.chats, '/healthz')], ['clouds', local(ep.clouds, '/healthz')]] as Array<[string, string]> : []),
    ]
    let allUp = true
    for (const [name, url] of checks) {
      const up = await waitFor(url, 0)
      allUp &&= up
      io.out(`${up ? 'up  ' : 'down'}  ${name.padEnd(20)} ${url}`)
    }
    if (recorded?.workspaces) {
      let relay = 'no answer'
      try {
        const res = await fetch(local(recorded.workspaces.proxyPort, '/healthz'), { signal: AbortSignal.timeout(3_000) })
        relay = ((await res.json()) as { relay?: string }).relay ?? 'no answer'
      } catch {
        relay = 'no answer'
      }
      const up = relay === 'connected'
      allUp &&= up
      io.out(`${up ? 'up  ' : 'down'}  ${'workspaces on Fly.io'.padEnd(20)} scope ${recorded.workspaces.scope}, the relay: ${relay}`)
    }
    if (recorded?.tunnel) {
      const up = !(await portFree(recorded.tunnel.port))
      allUp &&= up
      io.out(`${up ? 'up  ' : 'down'}  ${'database tunnel'.padEnd(20)} 127.0.0.1:${recorded.tunnel.port}, ${ROUTE_LABEL[recorded.tunnel.route]}`)
    }
    return allUp ? 0 : 1
  }
  if (parsed.command === 'probe') {
    let staging: StagingSettings
    try {
      staging = readStaging(paths)
    } catch (e) {
      io.err(`local:dev: ${e instanceof Error ? e.message : String(e)}`)
      return 1
    }
    const proxies = PROXY_VARIABLES.filter(name => process.env[name])
    io.out(`Staging's database   ${staging.host}:${staging.port}`)
    io.out(`Relay                ${staging.relay ?? 'none configured'}`)
    io.out(`Proxy                ${proxies.length > 0 ? `set (${proxies.join(', ')})` : 'none'}${process.env.CLAUDE_CODE_REMOTE === 'true' ? '; a Claude Code web session' : ''}`)
    const probed = run(BUN, tunnelCommand(BUN, 'probe', staging, stagingCa(paths.repoRoot)).slice(1), { cwd: paths.repoRoot })
    const { attempts } = readTunnelLog(probed.out)
    for (const a of attempts) io.out(`${a.ok ? 'ok  ' : 'no  '}  ${ROUTE_LABEL[a.route]}${a.ok ? ` (${a.ms} ms)` : `: ${a.why ?? 'no answer'}`}`)
    const first = attempts.find(a => a.ok)
    if (!first) {
      io.out(attempts.length > 0 ? 'No route reaches staging\'s database from this machine.' : `The probe did not run: ${probed.out.split('\n').slice(-1)[0] ?? ''}`)
      for (const line of noRouteAdvice(staging.relay, false)) io.out(line)
      return 1
    }
    io.out(`\`bun run local:dev\` uses: ${ROUTE_LABEL[first.route]}`)
    return 0
  }
  if (sync.created) io.out(`wrote ${paths.envLocal} with generated development secrets`)

  if (parsed.command === 'seed') {
    // Where the database's port is closed: the tunnel of a running start, or one for this command alone
    const own: { pid: number | null } = { pid: null }
    try {
      let staging = readStaging(paths)
      let ca: string | null = stagingCa(paths.repoRoot)
      const recorded = existsSync(stateFile) ? (JSON.parse(readFileSync(stateFile, 'utf8')) as Running) : null
      if (recorded?.tunnel && !(await portFree(recorded.tunnel.port))) {
        staging = { ...staging, DATABASE_URL: throughTunnel(staging.DATABASE_URL, recorded.tunnel.port), DATABASE_SYSTEM_URL: throughTunnel(staging.DATABASE_SYSTEM_URL, recorded.tunnel.port) }
        ca = null
      } else {
        mkdirSync(paths.logsDir, { recursive: true })
        const seedLog = join(paths.logsDir, 'local-db-tunnel-seed.log')
        const reached = await reachStaging(paths, stack, staging, seedLog, (cmd) => {
          const fd = openSync(seedLog, 'w')
          const child = Bun.spawn({ cmd, cwd: paths.repoRoot, env: process.env, stdin: 'ignore', stdout: fd, stderr: fd, windowsHide: true })
          closeSync(fd)
          own.pid = child.pid
        })
        if (!reached.ok) throw new Error(reached.message)
        staging = reached.staging
        ca = reached.ca
        if (reached.tunnel) io.out(reached.line)
      }
      const tokens = await seed(paths, staging.DATABASE_SYSTEM_URL, ca, stagingApiEnv(stack, staging, paths, ca === null), io.out)
      printPeople(paths, tokens, io.out)
      return 0
    } catch (e) {
      io.err(`local:dev: ${e instanceof Error ? e.message : String(e)}`)
      return 1
    } finally {
      if (own.pid !== null) killTree(own.pid)
    }
  }

  // start
  const workspacesProxyPort = portOf({ ...stack, ...(process.env[WORKSPACES_PROXY_PORT_VARIABLE] ? { [WORKSPACES_PROXY_PORT_VARIABLE]: process.env[WORKSPACES_PROXY_PORT_VARIABLE] } : {}) }, WORKSPACES_PROXY_PORT_VARIABLE, WORKSPACES_PROXY_PORT)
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
    ...(parsed.localDb ? [['the made-up document systems', ep.documents] as const, ['the made-up Azure DevOps', ep.azureDevOps] as const, ['the made-up Bitbucket', ep.bitbucket] as const, ['the made-up open Git hosts', ep.openGit] as const, ['the made-up chat programs', ep.chats] as const, ['the made-up clouds', ep.clouds] as const] : []),
    ...(parsed.workspaces ? [['the proxy to the runners on Fly.io', workspacesProxyPort] as const] : []),
  ] as const) {
    if (!(await portFreeWithin(p, 5_000))) {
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

  const start = (name: string, cmd: string[], cwd: string, env: Record<string, string>): void => {
    const logFile = join(paths.logsDir, `local-${name}.log`)
    const fd = openSync(logFile, 'w')
    const child = Bun.spawn({ cmd, cwd, env: { ...process.env, ...env }, stdin: 'ignore', stdout: fd, stderr: fd, detached: true, windowsHide: true })
    closeSync(fd)
    child.unref()
    state.children.push({ name, pid: child.pid })
  }

  let apiEnv: Record<string, string>
  let tokens: Map<string, string>
  let databaseLine: string
  let workspacesLine: string | null = null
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
    // LNG-1.1: this server may lack pgvector; the migration runner then ends with a note of what to do
    const note = vectorNote(migrated.out)
    if (note) io.out(note)
    try {
      tokens = await seed(paths, db.url, null, apiEnv, io.out)
    } catch (e) {
      return fail(`the seed failed: ${e instanceof Error ? e.message : String(e)}`)
    }
    databaseLine = `PostgreSQL of this machine, 127.0.0.1:${db.port}/${db.database}`
    if (parsed.workspaces) {
      try {
        const settings = readWorkspaces(paths)
        const outbound = outboundProxyOf(process.env)
        const info = await relayInfo(settings.relayUrl, settings.relayToken, outbound)
        const dir = join(paths.dataDir, 'workspaces')
        const files = writeWorkspacesFiles(dir, settings, platformHostOf(workspacesScope(dir), info.platformSuffix))
        const image = runnerImageOf(readFileSync(join(paths.repoRoot, 'infra', 'fly', 'staging', 'api', 'fly.toml'), 'utf8'))
        state.workspaces = { scope: files.scope, proxyPort: workspacesProxyPort }
        start('workspaces', [BUN, 'scripts/local-dev-workspaces.ts', 'serve', '--relay', settings.relayUrl, '--token-file', files.relayTokenFile, '--scope', files.scope, '--internal-port', String(ep.apiInternal), '--port', String(workspacesProxyPort)], paths.repoRoot, {})
        if (!(await relayConnected(workspacesProxyPort, 45_000))) return fail(`the workspaces relay did not take this machine's connection (see ${join(paths.logsDir, 'local-workspaces.log')})`)
        apiEnv = { ...apiEnv, ...workspacesApiEnv({ settings, info, files, proxyPort: workspacesProxyPort, image }) }
        workspacesLine = `Fly.io, apps ${settings.runnersApp} and ${settings.egressApp} (${settings.region}), scope ${files.scope}; \`bun run local:dev stop\` stops this machine's Machines`
      } catch (e) {
        return fail(e instanceof Error ? e.message : String(e))
      }
    }
  } else {
    let staging: StagingSettings
    try {
      staging = readStaging(paths)
    } catch (e) {
      return fail(e instanceof Error ? e.message : String(e))
    }
    const host = staging.host
    const reached = await reachStaging(paths, stack, staging, tunnelLog, cmd => start('db-tunnel', cmd, paths.repoRoot, {}))
    if (!reached.ok) return fail(reached.message)
    io.out(reached.line)
    staging = reached.staging
    if (reached.tunnel) state.tunnel = reached.tunnel
    apiEnv = stagingApiEnv(stack, staging, paths, reached.tunnel !== null)
    // Read only: which migrations of this checkout staging does not have. Nothing here ever migrates staging.
    const status = run(BUN, ['packages/db/src/migrate.ts', 'status'], { cwd: paths.repoRoot, env: { ...apiEnv, DATABASE_URL: staging.DATABASE_SYSTEM_URL } })
    const { pending, changed } = readMigrationStatus(status.out)
    if (pending.length > 0 || changed.length > 0) {
      io.out(`WARNING: this checkout and staging's database differ: ${[...pending.map(f => `${f} is not applied there`), ...changed.map(f => `${f} was changed since it was applied`)].join('; ')}.`)
      io.out('         Routes that need them fail. Staging gets a migration when main is deployed; to work on one, use --local-db.')
    }
    tokens = tokenLines(paths, ['list'])
    databaseLine = `staging's, ${host}${reached.tunnel ? `, through ${ROUTE_LABEL[reached.tunnel.route]}` : ''} (what you change here, you change on staging)`
  }

  start('oidc', [BUN, 'apps/platform-api/scripts/dev-oidc.ts', '--port', String(ep.oidc), '--users', 'infra/dev/seed/users.json'], paths.repoRoot, {})
  if (!(await waitFor(local(ep.oidc, '/.well-known/openid-configuration'), 30_000))) return fail(`the development sign-in did not answer (see ${join(paths.logsDir, 'local-oidc.log')})`)
  if (parsed.localDb) {
    start('documents', [BUN, '--watch', 'infra/dev/fake-documents.ts', '--port', String(ep.documents)], paths.repoRoot, {})
    start('azure-devops', [BUN, '--watch', 'infra/dev/fake-azure-devops.ts', '--port', String(ep.azureDevOps)], paths.repoRoot, {})
    start('bitbucket', [BUN, '--watch', 'infra/dev/fake-bitbucket.ts', '--port', String(ep.bitbucket)], paths.repoRoot, {})
    start('open-git', [BUN, '--watch', 'infra/dev/fake-open-git.ts', '--port', String(ep.openGit)], paths.repoRoot, {})
    start('chats', [BUN, '--watch', 'infra/dev/fake-apps.ts', '--port', String(ep.chats)], paths.repoRoot, {})
    start('clouds', [BUN, '--watch', 'infra/dev/fake-clouds.ts', '--port', String(ep.clouds)], paths.repoRoot, {})
    if (!(await waitFor(local(ep.documents, '/healthz'), 30_000))) return fail(`the made-up document systems did not answer (see ${join(paths.logsDir, 'local-documents.log')})`)
    if (!(await waitFor(local(ep.azureDevOps, '/healthz'), 30_000))) return fail(`the made-up Azure DevOps did not answer (see ${join(paths.logsDir, 'local-azure-devops.log')})`)
    if (!(await waitFor(local(ep.bitbucket, '/healthz'), 30_000))) return fail(`the made-up Bitbucket did not answer (see ${join(paths.logsDir, 'local-bitbucket.log')})`)
    if (!(await waitFor(local(ep.openGit, '/healthz'), 30_000))) return fail(`the made-up open Git hosts did not answer (see ${join(paths.logsDir, 'local-open-git.log')})`)
    if (!(await waitFor(local(ep.chats, '/healthz'), 30_000))) return fail(`the made-up chat programs did not answer (see ${join(paths.logsDir, 'local-chats.log')})`)
    if (!(await waitFor(local(ep.clouds, '/healthz'), 30_000))) return fail(`the made-up clouds did not answer (see ${join(paths.logsDir, 'local-clouds.log')})`)
  }
  if (parsed.sharedFly) {
    const { env } = Bun.TOML.parse(await Bun.file(join(paths.repoRoot, 'infra/fly/staging/api/fly.toml')).text()) as { env: Record<string, string> }
    apiEnv.PLATFORM_MAX_RUNNING_RUNNERS = env.PLATFORM_MAX_RUNNING_RUNNERS!
    apiEnv.PLATFORM_HOST = '127.0.0.1'
    io.out('Cowork uses the shared Fly.io worker and gateway. Starting a workspace uses paid resources.')
  }
  // EVR-1: messages for the browsers of tests go to the made-up push service, beside the real ones
  if (parsed.localDb) apiEnv.PLATFORM_PUSH_TEST_ORIGIN = local(ep.documents)
  // WIS-4: a chat can ask a database of this machine. Never with staging's: what is written there is asked from staging's own servers
  if (parsed.localDb) apiEnv.PLATFORM_ALLOW_PRIVATE_DATA_HOSTS = [apiEnv.PLATFORM_ALLOW_PRIVATE_DATA_HOSTS, '127.0.0.1/32,::1/128'].filter(Boolean).join(',')
  apiEnv.NEXGILE_DEV_SHARED_FLY = parsed.sharedFly ? '1' : '0'
  start('api', apiWatchCommand(BUN, paths.repoRoot), paths.repoRoot, { ...apiEnv, PLATFORM_PORT: String(ep.api), PLATFORM_INTERNAL_PORT: String(ep.apiInternal) })
  if (!(await waitFor(local(ep.api, '/healthz'), 90_000))) return fail(`platform-api did not answer (see ${join(paths.logsDir, 'local-api.log')})`)
  start('web', [BUN, 'run', 'dev'], join(paths.repoRoot, 'apps', 'web'), {
    NEXGILE_WEB_PORT: String(ep.web),
    NEXGILE_WEB_HOST: '127.0.0.1',
    NEXGILE_FRAMES_PORT: String(ep.frames),
    NEXGILE_WEB_PLATFORM_URL: local(ep.api),
    NEXGILE_WEB_SHARED_FLY: parsed.sharedFly ? '1' : '0',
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
  if (parsed.localDb) {
    io.out(`Document systems     ${local(ep.documents, '/_dev')}   (made up: what to enter to connect them)`)
    io.out(`Azure DevOps         ${local(ep.azureDevOps, '/_dev')}   (made up: what to enter to connect it)`)
    io.out(`Bitbucket            ${local(ep.bitbucket, '/_dev')}   (made up: what to enter to connect it)`)
    io.out(`Open Git hosts       ${local(ep.openGit, '/_dev')}   (made up: addresses of skills)`)
    io.out(`Chat programs        ${local(ep.chats, '/_dev')}   (made up: a Slack to write in)`)
    io.out(`Clouds               ${local(ep.clouds, '/_dev')}   (made up: accounts to sign in to without a saved key)`)
  }
  io.out(`Database             ${databaseLine}`)
  if (workspacesLine) io.out(`Workspaces           ${workspacesLine}`)
  const mailLine = apiEnv.PLATFORM_EMAIL_PROVIDER === 'smtp'
    ? `SMTP from ${apiEnv.PLATFORM_EMAIL_FROM}`
    : `files in ${apiEnv.PLATFORM_EMAIL_DIR}`
  io.out(`Mail                 ${mailLine}`)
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
