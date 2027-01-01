/**
 * PostgreSQL beside a workspace (MCH-6): one server for all databases, in the version that somebody chose. The commands sign in as `app`, which
 * may do everything in it, as in the usual image of a container; `nexgile` is the runner's own.
 */
import { closeSync, mkdirSync, openSync, readSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { MAIN_DATABASE } from '@nexgile/shared/protocol'
import { inRealFolder, putFile } from '../real-folder.ts'
import { ProgramError, runProgram, ServerProgram, type ProgramRequest } from './program.ts'
import { noSpace, OWN_IDLE_S, quotedName, type Engine, type EngineOptions } from './engine.ts'

const ADMIN = 'nexgile'
const SOCKET = '.s.PGSQL.5432'
const OWN_SETTINGS = 'nexgile.conf'
const INIT_LIMIT_MS = 60_000
/** After a machine was lost, the server first goes through what it had written. */
const START_LIMIT_MS = 120_000
const COPY_LIMIT_MS = 30 * 60_000
/** For little memory, and a disk that grows little. What somebody sets with `ALTER SYSTEM` wins over it. */
const SETTINGS = `# Written by Nexgile at each start. ALTER SYSTEM SET has the last word.
shared_buffers = 16MB
max_connections = 100
wal_level = minimal
max_wal_senders = 0
max_logical_replication_workers = 0
min_wal_size = 32MB
max_wal_size = 256MB
log_line_prefix = '%t '
log_timezone = 'UTC'
`
/** Of the newest server alone: its helpers for reading would take 3 MB each. */
const FROM_18 = 'io_method = sync\n'

type Sql = InstanceType<typeof Bun.SQL>

const codeOf = (error: unknown): string => String((error as { errno?: unknown })?.errno ?? '')

/** What `pg_dump` 17 and newer write at the head of every dump, and a server before 17 does not know. It is 0 there as well. */
const NEW_SETTING = '^SET transaction_timeout = 0;\\r*$'
const HEAD_LINES = 200

function knowsAll(version: string, file: string): boolean {
  if (Number(version) >= 17) return true
  const head = Buffer.alloc(16_384)
  const open = openSync(file, 'r')
  try {
    return !new RegExp(NEW_SETTING, 'm').test(head.toString('latin1', 0, readSync(open, head)))
  } finally {
    closeSync(open)
  }
}

export class Postgres implements Engine {
  private server: ServerProgram | null = null
  private sql: Sql | null = null
  private readonly programs: string
  private readonly run: string

  constructor(private readonly o: EngineOptions) {
    this.programs = join(o.home, 'lib/postgresql', o.version, 'bin')
    this.run = o.run
  }

  get isRunning(): boolean {
    return this.server !== null
  }

  async create(): Promise<void> {
    await this.init()
    await this.start()
    await this.ask(`create role app login superuser password '${this.o.password}'`)
    await this.emptyMain()
  }

  async emptyMain(): Promise<void> {
    await this.drop(MAIN_DATABASE)
    await this.ask(`create database ${MAIN_DATABASE} owner app`)
  }

  /** A server with nothing in it but the runner's own role. */
  private async init(): Promise<void> {
    mkdirSync(this.o.data, { recursive: true, mode: 0o700 })
    // Not over its input: the pipe there is a socket, which nobody can open by a name
    const secret = join(this.o.own, 'postgres-init')
    writeFileSync(secret, `${this.o.adminPassword}\n`, { mode: 0o600 })
    const { code, output } = await this.once({
      command: join(this.programs, 'initdb'),
      args: ['-D', this.o.data, '-U', ADMIN, '--auth=scram-sha-256', `--pwfile=${secret}`, '-E', 'UTF8', '--locale=C.UTF-8', '--locale-provider=icu', '--icu-locale=en-US'],
      writable: [this.o.data], readable: [secret],
    }, INIT_LIMIT_MS).finally(() => rmSync(secret, { force: true }))
    if (code !== 0) throw new ProgramError(whyIn(output))
    writeFileSync(join(this.o.data, 'postgresql.conf'), `include '${OWN_SETTINGS}'\n`, { flag: 'a' })
  }

  async start(): Promise<void> {
    if (this.server) return
    mkdirSync(this.run, { recursive: true, mode: 0o755 })
    // A program that somebody started through the server writes in its folder too (`copy … to program`): a link there leads to no other file
    inRealFolder(this.o.data, [], folder => putFile(folder, OWN_SETTINGS, `${SETTINGS}${Number(this.o.version) >= 18 ? FROM_18 : ''}`))
    let isRefused = false
    const start = () => ServerProgram.start(this.o.launch, {
      command: join(this.programs, 'postgres'),
      args: ['-D', this.o.data, '-c', 'listen_addresses=', '-c', `unix_socket_directories=${this.run}`],
      writable: [this.o.data, this.run],
      socket: join(this.run, SOCKET),
      answers: async () => {
        this.sql ??= this.connect()
        try {
          await this.sql.unsafe('select 1')
          return true
        } catch (error) {
          this.forgetConnection()
          // Somebody changed the runner's own role, or these files began in another workspace
          if (['28P01', '28000'].includes(codeOf(error))) isRefused = true
          if (isRefused) throw new ProgramError('The password of the runner was changed.')
          return false
        }
      },
      stopSignal: 'INT', limitMs: START_LIMIT_MS, onLine: this.o.say,
    })
    let server: ServerProgram
    try {
      server = await start()
    } catch (error) {
      if (!isRefused) throw error
      await this.setPasswords()
      isRefused = false
      server = await start()
    }
    this.server = server
    server.onCrash((why) => {
      if (this.server !== server) return
      this.server = null
      this.forgetConnection()
      this.o.crashed(whyIn(why))
    })
  }

  /** Without a server that would ask for one. */
  async setPasswords(): Promise<void> {
    await this.stop()
    const lines = [
      `do 'begin if not exists (select from pg_roles where rolname = $r$${ADMIN}$r$) then create role ${ADMIN}; end if; if not exists (select from pg_roles where rolname = $r$app$r$) then create role app; end if; end'`,
      `alter role ${ADMIN} with login superuser password '${this.o.adminPassword}'`,
      `alter role app with login superuser password '${this.o.password}'`,
    ]
    const { code, output } = await this.once({ command: join(this.programs, 'postgres'), args: ['--single', '-D', this.o.data, 'postgres'], writable: [this.o.data] }, START_LIMIT_MS, `${lines.join('\n')}\n`)
    if (code !== 0) throw new ProgramError(whyIn(output))
  }

  async stop(limitMs?: number): Promise<void> {
    const { server } = this
    this.server = null
    this.forgetConnection()
    await server?.stop(limitMs)
  }

  async kill(): Promise<void> {
    const { server } = this
    this.server = null
    this.forgetConnection()
    await server?.kill()
  }

  socketOf(): string {
    return join(this.run, SOCKET)
  }

  async has(database: string): Promise<boolean> {
    return (await this.ask(`select from pg_database where datname = '${database}'`)).length > 0
  }

  /** As the main one is now. While somebody works in that one, PostgreSQL copies nothing by itself: then its contents are written over. */
  async copyMain(database: string, signal?: AbortSignal): Promise<void> {
    const hasMain = await this.has(MAIN_DATABASE)
    try {
      await this.ask(`create database ${quotedName(database)} owner app${hasMain ? ` template ${MAIN_DATABASE}` : ''}`)
      return
    } catch (error) {
      if (codeOf(error) !== '55006') throw error
    }
    await this.ask(`create database ${quotedName(database)} owner app`)
    try {
      await this.pipe(`"$BIN/pg_dump" -h "$RUN" -U ${ADMIN} -d ${MAIN_DATABASE} | "$BIN/psql" -h "$RUN" -U ${ADMIN} -d ${database} -X -q -v ON_ERROR_STOP=1`, { RUN: this.run, PGPASSWORD: this.o.adminPassword }, [this.run], signal)
    } catch (error) {
      await this.drop(database).catch(() => undefined)
      throw error
    }
  }

  async drop(database: string): Promise<void> {
    await this.ask(`drop database if exists ${quotedName(database)} with (force)`)
  }

  async isEmpty(): Promise<boolean> {
    if (!await this.has(MAIN_DATABASE)) return false
    const sql = this.connect(MAIN_DATABASE)
    try {
      const rows = await sql.unsafe(`select from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname not in ('pg_catalog', 'information_schema') and n.nspname !~ '^pg_' limit 1`)
      return rows.length === 0
    } finally {
      await sql.close({ timeout: 0 }).catch(() => undefined)
    }
  }

  async fill(file: string, folder: string, signal: AbortSignal): Promise<void> {
    const psql = [join(this.o.home, 'bin/psql'), '-h', this.run, '-U', 'app', '-d', MAIN_DATABASE, '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-f']
    const [command, ...args] = knowsAll(this.o.version, file) ? [...psql, file] : ['/bin/bash', '-c', `set -o pipefail; file=$1; shift; sed '1,${HEAD_LINES}s/${NEW_SETTING}//' "$file" | "$@" -`, 'fill', file, ...psql]
    const { code, output, timedOut } = await runProgram(this.o.launch, {
      command: command!, args, env: { PGPASSWORD: this.o.password }, readable: [this.run, folder], cwd: folder,
    }, { limitMs: COPY_LIMIT_MS, signal, onLine: this.o.say })
    if (code === 0) return
    // psql:/data/workspace/acme/shop-demo/db/seed.sql:300: ERROR:  relation "orders" does not exist
    const found = /^psql:(.*):(\d+): (?:ERROR|FATAL|error): +(.*)$/m.exec(output)
    if (!found) throw new ProgramError(timedOut ? 'It took longer than 30 minutes.' : whyIn(output))
    const [, where, line, what] = found
    throw new ProgramError(`${where === file || where === '<stdin>' ? 'Line' : `${where!.split('/').at(-1)}, line`} ${line}: ${noSpace(what!) ?? what}`)
  }

  /** Brings everything of an older or newer server along, with the roles and all databases. This one was not made yet. */
  async takeFrom(old: Engine, signal?: AbortSignal): Promise<void> {
    if (!(old instanceof Postgres)) throw new Error('not a PostgreSQL')
    await old.start()
    await this.init()
    await this.start()
    // The runner's own role is there already. What the newest program writes and an older server does not know is left out
    const left = [`/^CREATE ROLE ${ADMIN};$/d`, `/^ALTER ROLE ${ADMIN} WITH /d`, ...(Number(this.o.version) < 17 ? [`/${NEW_SETTING}/d`] : [])]
    await this.pipe(
      `"$BIN/pg_dumpall" -h "$OLD" -U ${ADMIN} --no-statistics | sed ${left.map(rule => `-e '${rule}'`).join(' ')} | "$BIN/psql" -h "$RUN" -U ${ADMIN} -d postgres -X -q -v ON_ERROR_STOP=1`,
      { OLD: old.run, RUN: this.run, PGPASSWORD: this.o.adminPassword }, [old.run, this.run], signal,
    )
  }

  private async pipe(line: string, env: Record<string, string>, readable: string[], signal?: AbortSignal): Promise<void> {
    const { code, output } = await runProgram(this.o.launch, { command: '/bin/bash', args: ['-c', `set -eo pipefail; ${line}`], env: { BIN: join(this.o.home, 'bin'), ...env }, readable }, { limitMs: COPY_LIMIT_MS, ...(signal ? { signal } : {}), onLine: this.o.say })
    if (code !== 0) throw new ProgramError(whyIn(output))
  }

  private once(request: ProgramRequest, limitMs: number, input = '') {
    return runProgram(this.o.launch, request, { limitMs, input })
  }

  private connect(database = 'postgres'): Sql {
    return new Bun.SQL({ adapter: 'postgres', path: join(this.run, SOCKET), username: ADMIN, password: this.o.adminPassword, database, max: 1, idleTimeout: OWN_IDLE_S, connectionTimeout: 10 })
  }

  private forgetConnection(): void {
    void this.sql?.close({ timeout: 0 }).catch(() => undefined)
    this.sql = null
  }

  /** Somebody may end the runner's connection, as they may do everything: a new one is made once. */
  private async ask(text: string): Promise<unknown[]> {
    for (let again = false; ; again = true) {
      if (!this.server) throw new ProgramError('PostgreSQL does not run.')
      this.sql ??= this.connect()
      try {
        return await this.sql.unsafe(text) as unknown[]
      } catch (error) {
        if (codeOf(error) !== '' && codeOf(error) !== 'undefined' && !codeOf(error).startsWith('57P')) throw error
        this.forgetConnection()
        if (again) throw error
      }
    }
  }
}

/** The sentence in what PostgreSQL or its programs printed. */
export function whyIn(output: string): string {
  const full = noSpace(output)
  if (full) return full
  const lines = output.split('\n').map(line => line.trim()).filter(Boolean)
  const said = lines.findLast(line => /\b(?:FATAL|PANIC|ERROR|error|fatal):/.test(line)) ?? lines.at(-1) ?? 'It ended without a word.'
  return said.replace(/^.*?\b(?:FATAL|PANIC|ERROR|error|fatal): */, '').slice(0, 400)
}
