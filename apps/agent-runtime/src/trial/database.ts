/**
 * The database of a trial. On a machine of its own the PostgreSQL that comes with the image, on the machine's volume, which listens on this machine alone. For
 * development and tests, a database of its own on a server that is there already.
 *
 * It gets the two logins of docs/agents/install.md: one that owns the tables, and one for the program, which cannot change them.
 */
import { SQL } from 'bun'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const PORT = 5432
const ANSWERS_MS = 60_000
const NAME = /^[a-z][a-z0-9_]{0,50}$/
const PASSWORD = /^[A-Za-z0-9_-]{20,100}$/

export interface Passwords {
  admin: string
  owner: string
  program: string
}
export interface TrialDatabase {
  /** For the program, and for whoever changes the tables. */
  url: string
  ownerUrl: string
}

/** The two logins and the database; what is there already stays as it is. */
export async function prepareDatabase(adminUrl: string, name: string, { owner, program }: Passwords): Promise<TrialDatabase> {
  if (!NAME.test(name) || !PASSWORD.test(owner) || !PASSWORD.test(program)) throw new Error('A name or a password of the database cannot be used')
  const logins = { owner: `${name}_owner`, program: `${name}_program` }
  const sql = new SQL(adminUrl, { max: 1 })
  try {
    for (const [login, password] of [[logins.owner, owner], [logins.program, program]]) {
      const [there] = await sql`select 1 from pg_roles where rolname = ${login}`
      await sql.unsafe(`${there ? 'alter' : 'create'} role ${login} login password '${password}'`)
    }
    // as docs/agents/install.md says it: the owner of the tables makes no roles
    await sql.unsafe(`do $$ begin create role nexgile_agents nologin; exception when duplicate_object then null; end $$; grant nexgile_agents to ${logins.owner} with admin option; grant nexgile_agents to ${logins.program}`).simple()
    const [there] = await sql`select 1 from pg_database where datname = ${name}`
    if (!there) await sql.unsafe(`create database ${name} owner ${logins.owner}`)
  } finally {
    await sql.close()
  }
  const as = (login: string, password: string): string => {
    const url = new URL(adminUrl)
    Object.assign(url, { username: login, password, pathname: `/${name}` })
    return url.toString()
  }
  return { url: as(logins.program, program), ownerUrl: as(logins.owner, owner) }
}

/** Takes away what `prepareDatabase` made. */
export async function dropDatabase(adminUrl: string, name: string): Promise<void> {
  if (!NAME.test(name)) throw new Error('A name of the database cannot be used')
  const sql = new SQL(adminUrl, { max: 1 })
  try {
    await sql.unsafe(`drop database if exists ${name} with (force)`)
    for (const login of [`${name}_owner`, `${name}_program`]) await sql.unsafe(`drop role if exists ${login}`)
  } finally {
    await sql.close()
  }
}

/** Each line that begins with a code of PostgreSQL and one of the words for what ends something. */
async function heardBy(said: ReadableStream<Uint8Array>, onTrouble: (code: string, says: string) => void): Promise<void> {
  const text = new TextDecoder()
  let rest = ''
  for await (const piece of said) {
    const lines = `${rest}${text.decode(piece, { stream: true })}`.split('\n')
    // a line without an end is not kept for ever
    rest = lines.pop()!.slice(0, 1_000)
    for (const line of lines) {
      const [, code, says] = /^([0-9A-Z]{5}) (FATAL|PANIC):/.exec(line) ?? []
      if (code && says) onTrouble(code, says)
    }
  }
}

export interface Server {
  adminUrl: string
  /** Settles when it ends. */
  exited: Promise<number>
  /** It writes what it has, and ends. */
  stop(): Promise<void>
}

export interface ServerOf {
  folder: string
  bin: string
  password: string
  port?: number
  admin?: string
  tuning?: Readonly<Record<string, string | number>>
  onTrouble?: (code: string, says: string) => void
  /** The folder in `folder` where its files are. */
  cluster?: string
  /** So long it may take until it answers: after a machine was cut off it first reads its log again. */
  answersMs?: number
  /** Whoever starts it does not want it any more. */
  signal?: AbortSignal
}

const LAST_ENDS_MS = 30_000

/** Where a machine is only a program, as on a developer's computer, its PostgreSQL goes on when somebody kills it, and the next one cannot begin. In a container both end at once, and the number in the file is then the one
 * of any program: only one that was started with this very folder is ended. */
async function endLast(data: string): Promise<void> {
  const pid = Number((await readFile(join(data, 'postmaster.pid'), 'utf8').catch(() => '')).split('\n')[0])
  const isLast = async (): Promise<boolean> => (await readFile(`/proc/${pid}/cmdline`, 'utf8').catch(() => '')).split('\0').includes(data)
  if (!(pid > 1) || !(await isLast())) return
  process.kill(pid, 'SIGINT')
  for (const until = performance.now() + LAST_ENDS_MS; performance.now() < until && (await isLast()); ) await Bun.sleep(50)
}

/** Starts the PostgreSQL of this machine in `folder`, and makes its cluster the first time. `bin`: where its programs are. `tuning`: what it takes of a larger machine. `onTrouble`: hears of what ends it or refuses to
 * let somebody in, by its code alone. What PostgreSQL says about it can hold values of a table, so it is written nowhere then. */
export async function startServer({ folder, bin, password, port = PORT, admin = 'trial_admin', tuning = {}, onTrouble, cluster = 'pg', answersMs = ANSWERS_MS, signal }: ServerOf): Promise<Server> {
  const data = join(folder, cluster)
  const quiet = { stdin: 'ignore', stdout: 'ignore', stderr: onTrouble ? 'ignore' : 'inherit', env: { PATH: process.env.PATH ?? '', LANG: 'C.UTF-8', TZ: 'UTC' } } as const
  if (!existsSync(data)) {
    // half a cluster of a start that was cut off is not used
    const made = join(folder, 'pg.new')
    const secret = join(folder, 'pg.password')
    await rm(made, { recursive: true, force: true })
    await mkdir(folder, { recursive: true })
    await writeFile(secret, password, { mode: 0o600 })
    const failed = await Bun.spawn([join(bin, 'initdb'), '-D', made, '-U', admin, '--encoding=UTF8', '--locale=C.UTF-8', '--auth=scram-sha-256', `--pwfile=${secret}`, '--data-checksums'], quiet).exited
    await rm(secret, { force: true })
    if (failed) throw new Error(`initdb ended with ${failed}`)
    await rename(made, data)
  }
  await endLast(data)
  // only one machine ever has this volume, so a file of the last one says nothing about a program here
  await rm(join(data, 'postmaster.pid'), { force: true })
  // a statement that fails is not written to the log: one of them sets a password
  const settings = { listen_addresses: '127.0.0.1', port, unix_socket_directories: '', max_connections: 60, shared_buffers: '128MB', logging_collector: 'off', log_min_error_statement: 'panic', log_checkpoints: 'off', ...(onTrouble && { log_line_prefix: '%e ', log_min_messages: 'fatal' }), ...tuning }
  const server = Bun.spawn([join(bin, 'postgres'), '-D', data, ...Object.entries(settings).flatMap(([name, value]) => ['-c', `${name}=${value}`])], { ...quiet, stderr: onTrouble ? 'pipe' : 'inherit' })
  if (onTrouble && server.stderr) void heardBy(server.stderr, onTrouble)
  const adminUrl = `postgres://${admin}:${password}@127.0.0.1:${port}/postgres`
  const until = performance.now() + answersMs
  for (;;) {
    // a database that is damaged can end itself with a signal, and then there is no code
    const ended = server.exitCode ?? server.signalCode
    if (ended !== null) throw new Error(`PostgreSQL ended with ${ended} while it started`)
    if (signal?.aborted) {
      server.kill('SIGINT')
      await server.exited
      throw new Error('PostgreSQL was stopped while it started')
    }
    const sql = new SQL(adminUrl, { max: 1, connectionTimeout: 2 })
    try {
      await sql`select 1`
      break
    } catch (err) {
      if (performance.now() > until) {
        server.kill('SIGINT')
        throw new Error('PostgreSQL does not answer', { cause: err })
      }
      await Bun.sleep(100)
    } finally {
      await sql.close().catch(() => {})
    }
  }
  return {
    adminUrl,
    exited: server.exited,
    async stop() {
      // SIGINT: it does not wait for whoever is still connected
      server.kill('SIGINT')
      await server.exited
    },
  }
}
