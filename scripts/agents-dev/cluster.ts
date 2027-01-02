/**
 * The PostgreSQL cluster of `bun run agents:dev` (AFD-5, #1357), in `infra/.data/agents-pg`. It listens on 127.0.0.1
 * only, has no socket file and no password (it holds made-up data, and only this machine reaches it), and it is not the
 * cluster of `local:dev --local-db`.
 *
 * PostgreSQL refuses to run as root. A Claude Code web session and many containers run as root, so there the cluster
 * belongs to the user `postgres`, and its programs are started as that user.
 */
import { SQL } from 'bun'
import { spawnSync } from 'node:child_process'
import { appendFileSync, chownSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, readlinkSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { exe } from '../cloud-dev/local-postgres.ts'
import { alive } from './processes.ts'

/** The user of the databases. It may do everything in this cluster. */
export const CLUSTER_USER = 'nexgile'

export interface ClusterOwner {
  name: string
  uid: number
  gid: number
}

export interface Cluster {
  binDir: string
  dir: string
  port: number
  logFile: string
  /** The system user that the programs run as, when this process is root. */
  owner: ClusterOwner | null
}

/** The line of a user in the text of `/etc/passwd`, or null. */
export function ownerFromPasswd(passwd: string, name = 'postgres'): ClusterOwner | null {
  for (const line of passwd.split('\n')) {
    const [user, , uid, gid] = line.split(':')
    if (user === name && /^\d+$/.test(uid ?? '') && /^\d+$/.test(gid ?? '')) return { name, uid: Number(uid), gid: Number(gid) }
  }
  return null
}

export const ROOT_WITHOUT_POSTGRES = 'PostgreSQL does not run as root, and this machine has no user `postgres` to run it as. Make one (Linux: `useradd --system --create-home postgres`) and start again, or run this command as a user who is not root.'

/** Who the cluster's programs run as: null for this user, the user `postgres` when this process is root. `uid` is null on Windows, which has no such numbers. */
export function clusterOwner(uid: number | null = process.getuid?.() ?? null, passwd: () => string = () => readFileSync('/etc/passwd', 'utf8'), idOf: (flag: '-u' | '-g') => string | null = idOfPostgres): ClusterOwner | null {
  if (uid !== 0) return null
  let owner: ClusterOwner | null = null
  try {
    owner = ownerFromPasswd(passwd())
  } catch {
    owner = null
  }
  if (!owner) {
    // Not every system keeps its users in /etc/passwd
    const user = idOf('-u')
    const group = idOf('-g')
    if (user !== null && group !== null) owner = { name: 'postgres', uid: Number(user), gid: Number(group) }
  }
  if (!owner) throw new Error(ROOT_WITHOUT_POSTGRES)
  return owner
}

function idOfPostgres(flag: '-u' | '-g'): string | null {
  const r = spawnSync('id', [flag, 'postgres'], { encoding: 'utf8' })
  const text = (r.stdout ?? '').trim()
  return r.status === 0 && /^\d+$/.test(text) ? text : null
}

/** The environment of PostgreSQL's programs: this one without the variables that would send them to another server or folder. */
export function postgresEnv(env: Readonly<Record<string, string | undefined>>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(env)) if (value !== undefined && !/^PG[A-Z]+$/.test(key)) out[key] = value
  return out
}

function run(cluster: Cluster, program: string, args: string[], stdio: 'pipe' | number = 'pipe'): { code: number; out: string } {
  const r = spawnSync(join(cluster.binDir, exe(program)), args, {
    cwd: dirname(cluster.dir),
    env: postgresEnv(process.env),
    encoding: 'utf8',
    windowsHide: true,
    stdio: typeof stdio === 'number' ? ['ignore', stdio, stdio] : stdio,
    ...(cluster.owner ? { uid: cluster.owner.uid, gid: cluster.owner.gid } : {}),
  })
  return { code: r.status ?? 1, out: `${r.stdout ?? ''}${r.stderr ?? ''}${r.error ? r.error.message : ''}`.trim() }
}

const lastLines = (text: string, n = 3) => text.split('\n').filter(Boolean).slice(-n).join(' ')

/** The major version of the PostgreSQL that made the cluster in `dir`, or null when there is none. */
export function madeBy(dir: string): number | null {
  try {
    const major = Number(readFileSync(join(dir, 'PG_VERSION'), 'utf8').trim())
    return Number.isInteger(major) ? major : null
  } catch {
    return null
  }
}

/** True when the owner of the cluster can write in `dir`. As root nothing is refused, so the question is asked as the owner. */
function ownerCanWrite(owner: ClusterOwner, dir: string): boolean {
  const r = spawnSync('/bin/sh', ['-c', 'test -w "$0" && test -x "$0"', dir], { uid: owner.uid, gid: owner.gid })
  return r.status === 0
}

/**
 * Makes the cluster. `folderSetting` is the variable that names another folder, for the message. With the locale `C` only
 * the letters without marks have a capital: the tests of the cloud product need `C.UTF-8` (`bun run test:day`).
 */
export function makeCluster(cluster: Cluster, folderSetting: string, locale = 'C'): void {
  mkdirSync(cluster.dir, { recursive: true })
  if (cluster.owner) {
    chownSync(cluster.dir, cluster.owner.uid, cluster.owner.gid)
    if (!ownerCanWrite(cluster.owner, cluster.dir)) {
      throw new Error(`PostgreSQL does not run as root, and the user ${cluster.owner.name} cannot reach the folder ${cluster.dir}. Name a folder that it can reach: ${folderSetting}=/var/tmp/nexgile-agents-pg`)
    }
  }
  const made = run(cluster, 'initdb', ['-D', cluster.dir, '-U', CLUSTER_USER, '--auth=trust', '-E', 'UTF8', `--locale=${locale}`])
  if (made.code !== 0) throw new Error(`initdb failed: ${lastLines(made.out)}`)
  appendFileSync(join(cluster.dir, 'postgresql.conf'), "\n# Written by `bun run agents:dev`: this machine only, and no socket file\nlisten_addresses = '127.0.0.1'\nunix_socket_directories = ''\nlog_min_duration_statement = 0\nlog_connections = on\nlog_disconnections = on\nlog_lock_waits = on\nlog_line_prefix = '%m [%p] %d '\n")
}

/** The number of the server's process in the cluster's lock file, or null when there is no lock file. */
export function lockPid(dir: string): number | null {
  try {
    const pid = Number(readFileSync(join(dir, 'postmaster.pid'), 'utf8').split('\n')[0]?.trim())
    return Number.isInteger(pid) && pid > 0 ? pid : null
  } catch {
    return null
  }
}

export interface LockProbe {
  alive(pid: number): boolean
  /** The name of the program that runs as this process, or null when the system does not say. */
  program(pid: number): string | null
  /** The folder that the process works in, or null when the system does not say. */
  folder(pid: number): string | null
}

const REAL_LOCK_PROBE: LockProbe = {
  alive,
  program(pid) {
    try {
      if (process.platform === 'linux') return readFileSync(`/proc/${pid}/comm`, 'utf8').trim()
      if (process.platform === 'win32') return null
      const r = spawnSync('ps', ['-o', 'comm=', '-p', String(pid)], { encoding: 'utf8' })
      return r.status === 0 && r.stdout.trim() !== '' ? basename(r.stdout.trim()) : null
    } catch {
      return null
    }
  },
  folder(pid) {
    try {
      return process.platform === 'linux' ? readlinkSync(`/proc/${pid}/cwd`) : null
    } catch {
      return null
    }
  },
}

/**
 * Whose the lock file of a cluster is. A server that was not stopped in order (the machine was switched off) leaves its
 * lock file, with the number of its process. PostgreSQL then refuses to start while any process of the same user has
 * that number, and after a restart of the machine another program often has it.
 *
 * `stale`: the number names no process, or a program that is not PostgreSQL, or a PostgreSQL of another folder.
 * `held`: a PostgreSQL of this folder runs, or the system does not say enough to rule that out.
 */
export function lockOf(dir: string, probe: LockProbe = REAL_LOCK_PROBE): 'none' | 'stale' | 'held' {
  const pid = lockPid(dir)
  if (pid === null) return 'none'
  if (!probe.alive(pid)) return 'stale'
  const program = probe.program(pid)
  if (program === null) return 'held'
  if (!/^(postgres|postmaster)(\.exe)?$/.test(program)) return 'stale'
  const folder = probe.folder(pid)
  return folder === null || samePath(folder, dir) ? 'held' : 'stale'
}

/** A process number that no system gives out. */
const NO_PROCESS = 2147483646

/**
 * Makes a stale lock file harmless without taking it away: the number in it becomes one that names no process. So
 * PostgreSQL still makes its own check for server processes that were left behind (the memory that the file names),
 * removes the file itself, and repairs the data from its log as after any stop that was not in order.
 */
export function releaseStaleLock(dir: string): void {
  const file = join(dir, 'postmaster.pid')
  const lines = readFileSync(file, 'utf8').split('\n')
  lines[0] = String(NO_PROCESS)
  writeFileSync(file, lines.join('\n'))
}

/**
 * PostgreSQL runs only as the owner of its data. The sentence to print when the cluster in `dir` belongs to another user
 * than the one its programs would run as (somebody ran the command once as root, or once as another user); null when all is well.
 */
export function otherOwner(dir: string, owner: ClusterOwner | null, me: number | null = process.getuid?.() ?? null, uidOf: (dir: string) => number = d => statSync(d).uid): string | null {
  const runsAs = owner ? owner.uid : me
  // Windows has no such numbers, and PostgreSQL has no such rule there
  if (runsAs === null) return null
  let has: number
  try {
    has = uidOf(dir)
  } catch {
    return null
  }
  if (has === runsAs) return null
  const who = owner ? `the user ${owner.name} (number ${runsAs}), because PostgreSQL does not run as root` : `you (user number ${runsAs})`
  return `the cluster in ${dir} belongs to the user with the number ${has}, and PostgreSQL runs only as the owner of its data: here it would run as ${who}. Run this command as the user that made the cluster, or let that user (or root) delete it with \`bun run agents:dev reset --yes\`; it holds only made-up data.`
}

/** What `pg_ctl start` said itself, beside the log of the server. Its name is one that `reset` deletes. */
export const PG_CTL_LOG = 'agents-pgctl.log'

export function startCluster(cluster: Cluster): void {
  mkdirSync(dirname(cluster.logFile), { recursive: true })
  if (cluster.owner) {
    // The folder of the logs can be root's: the file is given to the user that writes it
    appendFileSync(cluster.logFile, '')
    chownSync(cluster.logFile, cluster.owner.uid, cluster.owner.gid)
  }
  const before = existsSync(cluster.logFile) ? statSync(cluster.logFile).size : 0
  // The log of the server is not held open here: on Windows pg_ctl opens it through cmd.exe, which gets no file that
  // another program is writing, and the server would never start (seen on Windows Server 2025).
  // No pipes for a start either: the server would inherit them and keep them open, and this call would never return (seen
  // on Windows). What pg_ctl says itself goes to a file of its own.
  const wordsFile = join(dirname(cluster.logFile), PG_CTL_LOG)
  const words = openSync(wordsFile, 'w')
  let code: number
  try {
    code = run(cluster, 'pg_ctl', ['-D', cluster.dir, '-l', cluster.logFile, '-o', `-p ${cluster.port}`, '-w', '-t', '60', 'start'], words).code
  } finally {
    closeSync(words)
  }
  if (code === 0) return
  // Only what this start wrote: the lines of earlier runs would mislead. A server that did not even begin wrote none
  const said = lastLines(textFrom(cluster.logFile, before)) || lastLines(textFrom(wordsFile, 0))
  throw new Error(`PostgreSQL did not start (pg_ctl exit ${code})${said ? `: ${said}` : ''}. Its log is ${cluster.logFile}. If the cluster is broken, \`bun run agents:dev reset --yes\` deletes it; it holds only made-up data.`)
}

/** The text of a file after its first `bytes`; empty when there is no file. */
function textFrom(file: string, bytes: number): string {
  try {
    return readFileSync(file).subarray(bytes).toString('utf8')
  } catch {
    return ''
  }
}

export function stopCluster(cluster: Cluster): { ok: boolean; says: string } {
  const r = run(cluster, 'pg_ctl', ['-D', cluster.dir, '-m', 'fast', '-w', '-t', '60', 'stop'])
  return { ok: r.code === 0, says: lastLines(r.out, 1) }
}

export const clusterUrl = (port: number, database: string, user: string = CLUSTER_USER) => `postgres://${user}@127.0.0.1:${port}/${database}`

function samePath(a: string, b: string): boolean {
  const real = (path: string) => {
    try {
      return realpathSync(path)
    } catch {
      return path
    }
  }
  const [x, y] = [real(a), real(b)]
  return process.platform === 'win32' ? x.replaceAll('\\', '/').toLowerCase() === y.replaceAll('\\', '/').toLowerCase() : x === y
}

export type Listening =
  /** A PostgreSQL answers, and its data is in this folder. */
  | { kind: 'postgres'; dataDir: string; ours: boolean }
  /** Nothing that takes our user answers there. */
  | { kind: 'none' }

/** What answers on the cluster's port: our cluster, another PostgreSQL that lets us in, or nothing we can talk to. */
export async function listening(cluster: Pick<Cluster, 'dir' | 'port'>): Promise<Listening> {
  const sql = new SQL(clusterUrl(cluster.port, 'postgres'), { max: 1, connectionTimeout: 5 })
  try {
    const [row] = await sql`select current_setting('data_directory') as dir`
    const dataDir = String((row as { dir: string }).dir)
    return { kind: 'postgres', dataDir, ours: samePath(dataDir, cluster.dir) }
  } catch {
    return { kind: 'none' }
  } finally {
    await sql.close().catch(() => {})
  }
}

/** Makes the databases that are not there yet; the answer names the new ones. Names are lower-case letters, digits and _. */
export async function ensureDatabases(port: number, names: readonly string[]): Promise<string[]> {
  const sql = new SQL(clusterUrl(port, 'postgres'), { max: 1, connectionTimeout: 15 })
  const made: string[] = []
  try {
    for (const name of names) {
      if (!/^[a-z_][a-z0-9_]{0,62}$/.test(name)) throw new Error(`${name} is not a name for a database`)
      const [there] = await sql`select 1 as one from pg_database where datname = ${name}`
      if (there) continue
      await sql.unsafe(`create database "${name}"`)
      made.push(name)
    }
  } finally {
    await sql.close().catch(() => {})
  }
  return made
}

/** Makes a login without any right of its own, when it is not there yet; true when it was made. The cluster asks nobody for a password. */
export async function ensureLogin(port: number, name: string): Promise<boolean> {
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(name)) throw new Error(`${name} is not a name for a login`)
  const sql = new SQL(clusterUrl(port, 'postgres'), { max: 1, connectionTimeout: 15 })
  try {
    const [there] = await sql`select 1 as one from pg_roles where rolname = ${name}`
    if (there) return false
    await sql.unsafe(`create role "${name}" login`)
    return true
  } finally {
    await sql.close().catch(() => {})
  }
}

/**
 * Lets only these logins connect to a database (and the administrator of the cluster, who may do everything).
 * PostgreSQL lets every login connect to every database otherwise: the logins of the made-up database Stockly would
 * get into the Runtime's database. A second call changes nothing.
 */
export async function connectOnly(port: number, database: string, logins: readonly string[]): Promise<void> {
  for (const name of [database, ...logins]) if (!/^[a-z_][a-z0-9_]{0,62}$/.test(name)) throw new Error(`${name} is not a name for a database or a login`)
  const sql = new SQL(clusterUrl(port, 'postgres'), { max: 1, connectionTimeout: 15 })
  try {
    await sql.unsafe(`revoke connect on database "${database}" from public; grant connect on database "${database}" to ${logins.map(login => `"${login}"`).join(', ')}`)
  } finally {
    await sql.close().catch(() => {})
  }
}

export function clusterExists(dir: string): boolean {
  return existsSync(join(dir, 'PG_VERSION'))
}
