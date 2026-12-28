/**
 * The database of one folder: in a container of Docker, or on a PostgreSQL that somebody has. Either way `dev` makes a database of its own
 * there, with a login of its own for the Runtime, and touches nothing else.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import type { Client } from 'pg'
import type { Surroundings } from '../command.ts'
import { CommandError, EXIT, wrongUse } from '../exit.ts'
import { withPlainMode } from '../../map/database.ts'
import { whyNoAnswer } from '../../why-no-answer.ts'
import { startChild, type Child } from './child.ts'
import { lastWords, type Docker } from './docker.ts'
import type { Place } from './place.ts'

export const POSTGRES_IMAGE = 'postgres:16-alpine'
export const DATABASE_VARIABLE = 'NEXGILE_DEV_DATABASE'
const LOG = 'database.log'
const LEAST_VERSION = 160_000
/** The first start of a container makes the files of the database. */
const START_MS = 60_000
/** PostgreSQL writes what is in its memory. */
const STOP_MS = 15_000

export interface Database {
  /** The addresses for the Runtime. Secrets. */
  ownerUrl: string
  programUrl: string
  /** Where it is, for people. */
  says: string
  /** Settles when it is gone although nobody stopped it. */
  gone: Promise<string>
  stop(): Promise<void>
}

const problem = (code: string, message: string): CommandError => new CommandError(EXIT.problem, code, message)
const nameOf = (place: Place): string => `nexgile_dev_${place.keys.id}`
export const containerOf = (place: Place, what: 'boxes' | 'check' | 'database' | 'runtime'): string => `nexgile-dev-${place.keys.id}-${what}`

/** The address of the server that the person has, or null: then it is Docker. */
export function serverOf(variable: string | undefined, { env }: Surroundings): string | null {
  // the address itself would stay in the history of the shell, with its password
  if (variable !== undefined && !/^[a-z_]\w*$/i.test(variable)) throw wrongUse(`--database takes the name of a variable, such as --database ${DATABASE_VARIABLE}. The address itself would stay in the history of the shell, with its password.`)
  const from = variable ?? DATABASE_VARIABLE
  const url = env[from]
  if (!url) {
    if (variable === undefined) return null
    throw wrongUse(`The variable ${from} is empty or not set. It has the address of a PostgreSQL 16, such as postgres://name:password@127.0.0.1:5432/postgres.`)
  }
  if (!URL.canParse(url) || !/^postgres(?:ql)?:$/.test(new URL(url).protocol)) throw wrongUse(`The variable ${from} is no address of a PostgreSQL. Write it as postgres://name:password@127.0.0.1:5432/postgres.`)
  return url
}

/** The code of PostgreSQL, or of the system. */
const codeOf = (err: unknown): string => (err as { code?: string }).code ?? 'no code'
const isAway = (err: unknown): boolean => /^(?:E[A-Z_]+|57P03|no code)$/.test(codeOf(err))

async function open(url: string): Promise<Client> {
  const { Client: Made } = await import('pg')
  const client = new Made({ connectionString: withPlainMode(url), connectionTimeoutMillis: 5_000, application_name: 'nexgile-agents dev' })
  // a connection that breaks later would end the program
  client.on('error', () => {})
  await client.connect()
  return client
}

/** What the server says in the way of `dev`, with what to do about it. */
function refused(err: unknown, where: string): CommandError {
  if (err instanceof CommandError) return err
  const code = codeOf(err)
  if (isAway(err)) return problem('no_database', `Cannot reach the database at ${where}: ${whyNoAnswer(code)} (${code}).`)
  const { message } = err as Error
  if (/^53100$/.test(code)) return problem('disk_full', `The disk of the database at ${where} is full. Make room and start again.`)
  return problem('no_database', `The database at ${where} refuses this: ${message} (${code}).`)
}

/** Makes the database and the login of this folder, if they are not there. */
async function prepare(server: string, place: Place): Promise<Pick<Database, 'ownerUrl' | 'programUrl'>> {
  const { host } = new URL(server)
  const name = nameOf(place)
  const client = await open(server).catch((err: unknown) => Promise.reject(refused(err, host)))
  try {
    const { rows } = await client.query<{ version: number; me: string; may: boolean }>("select current_setting('server_version_num')::int as version, current_user as me, rolsuper or (rolcreatedb and rolcreaterole) as may from pg_roles where rolname = current_user")
    const { version, me, may } = rows[0]!
    if (version < LEAST_VERSION) throw problem('old_database', `The database at ${host} is a PostgreSQL ${Math.floor(version / 10_000)}. The Runtime needs version 16 or later.`)
    if (!may) throw problem('no_rights', `The login "${me}" at ${host} may not make a database of its own for this folder. As an administrator there: alter role "${me}" createdb createrole;`)
    const quoted = client.escapeIdentifier(name)
    const password = client.escapeLiteral(place.keys.database)
    const { rowCount: hasLogin } = await client.query('select from pg_roles where rolname = $1', [name])
    await client.query(`${hasLogin ? 'alter' : 'create'} role ${quoted} login password ${password}`)
    const { rowCount: hasDatabase } = await client.query('select from pg_database where datname = $1', [name])
    if (!hasDatabase) await client.query(`create database ${quoted}`)
  } catch (err) {
    throw refused(err, host)
  } finally {
    await client.end().catch(() => {})
  }
  const at = (change: (url: URL) => void): string => {
    const url = new URL(server)
    url.pathname = `/${name}`
    change(url)
    return url.href
  }
  return { ownerUrl: at(() => {}), programUrl: at((url) => ((url.username = name), (url.password = place.keys.database))) }
}

/** The database and the login of this folder. */
async function forgetIn(server: string, place: Place): Promise<void> {
  const { host } = new URL(server)
  const client = await open(server).catch((err: unknown) => Promise.reject(refused(err, host)))
  try {
    const name = client.escapeIdentifier(nameOf(place))
    await client.query(`drop database if exists ${name} with (force)`)
    await client.query(`drop role if exists ${name}`)
  } catch (err) {
    throw refused(err, host)
  } finally {
    await client.end().catch(() => {})
  }
}

/** The same wherever it is. `server`: null for a container of Docker. */
export async function deleteDatabase(place: Place, server: string | null, docker: Docker | null): Promise<void> {
  if (server !== null) return forgetIn(server, place)
  const name = containerOf(place, 'database')
  await docker!.remove(name)
  await docker!.forget(name)
}

export async function useServer(server: string, place: Place): Promise<Database> {
  return { ...(await prepare(server, place)), says: `PostgreSQL at ${new URL(server).host}, database ${nameOf(place)}`, gone: new Promise(() => {}), stop: async () => {} }
}

/** Ends when nobody holds its input any more, also when `dev` was killed. What runs beside it in a shell has an empty input unless it is given one. */
const WHILE_SOMEBODY_LISTENS = 'exec 3<&0; docker-entrypoint.sh postgres & server=$!; (cat <&3 >/dev/null; kill -INT $server) & wait $server'

export async function useDocker(docker: Docker, place: Place, env: Surroundings['env'], pause: (ms: number) => Promise<void>, signal: AbortSignal): Promise<Database> {
  await docker.need(POSTGRES_IMAGE)
  const name = containerOf(place, 'database')
  await docker.remove(name)
  const log = place.path(LOG)
  writeFileSync(log, '')
  // the name of the variable alone: arguments are seen by everybody on this machine
  const child = startChild('docker', ['run', '--interactive', '--rm', '--name', name, ...docker.labels, '--volume', `${name}:/var/lib/postgresql/data`, '--publish', '127.0.0.1::5432', '--env', 'POSTGRES_PASSWORD', POSTGRES_IMAGE, 'sh', '-c', WHILE_SOMEBODY_LISTENS], { env: { ...env, POSTGRES_PASSWORD: place.keys.database }, log })
  let isStopped = false
  const stop = async () => {
    isStopped = true
    await child.stop(STOP_MS)
    // the client of Docker can end before the container
    await docker.remove(name)
  }
  try {
    const port = await portOf(docker, name, child, place, pause, signal)
    const server = `postgres://postgres:${encodeURIComponent(place.keys.database)}@127.0.0.1:${port}/postgres`
    const end = performance.now() + START_MS
    for (;;) {
      try {
        const addresses = await prepare(server, place)
        return { ...addresses, says: `Docker, ${POSTGRES_IMAGE}, container ${name}`, gone: child.ended.then((exit) => (isStopped ? new Promise<string>(() => {}) : whyEnded(place, exit))), stop }
      } catch (err) {
        if (child.hasEnded()) throw problem('no_database', whyEnded(place, await child.ended))
        if (signal.aborted || !(err instanceof CommandError && err.code === 'no_database') || performance.now() > end) throw err
        await pause(200)
      }
    }
  } catch (err) {
    await stop()
    throw err
  }
}

/** Docker takes a free port. */
async function portOf(docker: Docker, name: string, child: Child, place: Place, pause: (ms: number) => Promise<void>, signal: AbortSignal): Promise<string> {
  const end = performance.now() + START_MS
  for (;;) {
    const { exit, out } = await docker.ask(['port', name, '5432/tcp'])
    const port = /127\.0\.0\.1:(\d+)/.exec(out)?.[1]
    if (exit === 0 && port !== undefined) return port
    if (child.hasEnded()) throw problem('no_database', whyEnded(place, await child.ended))
    if (signal.aborted || performance.now() > end) throw problem('no_database', `The container ${name} does not start. Its log is ${place.show(LOG)}.`)
    await pause(100)
  }
}

function whyEnded(place: Place, exit: number | null): string {
  const text = readFileSync(place.path(LOG), 'utf8')
  if (/No space left on device/i.test(text)) return 'The container of the database ended, because the disk is full. Make room ("docker system df" shows what Docker keeps) and start again.'
  if (/database files are incompatible/i.test(text)) return 'The data of this folder were made by another version of PostgreSQL. "nexgile-agents dev --forget" deletes them.'
  return `The container of the database ended by itself${exit === null ? '' : ` with ${exit}`}: ${lastWords(text)}. All of its log is in ${place.show(LOG)}.`
}
