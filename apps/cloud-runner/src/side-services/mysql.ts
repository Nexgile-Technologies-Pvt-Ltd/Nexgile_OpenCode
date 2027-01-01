/** MySQL beside a workspace (MCH-6): one server for all databases. The commands sign in as `app`, which may do everything in it; `root` is the runner's own. */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { MAIN_DATABASE } from '@nexgile/shared/protocol'
import { ProgramError, runProgram, ServerProgram } from './program.ts'
import { noSpace, OWN_IDLE_S, quotedName, type Engine, type EngineOptions } from './engine.ts'

const ADMIN = 'root'
const SOCKET = 'mysql.sock'
const INIT_LIMIT_MS = 120_000
const START_LIMIT_MS = 120_000
const COPY_LIMIT_MS = 30 * 60_000
/** For little memory, and a disk that grows little. `SET PERSIST` has the last word: it is read after the command line. */
const SETTINGS = [
  '--skip-networking', '--mysqlx=OFF', '--performance-schema=OFF', '--innodb-buffer-pool-size=5M', '--innodb-log-buffer-size=1M', '--innodb-redo-log-capacity=16M',
  '--innodb-buffer-pool-load-at-startup=OFF', '--innodb-buffer-pool-dump-at-shutdown=OFF', '--innodb-purge-threads=1', '--innodb-read-io-threads=1', '--innodb-write-io-threads=1',
  '--innodb-page-cleaners=1', '--innodb-doublewrite-files=2', '--innodb-doublewrite-pages=4', '--innodb-use-native-aio=OFF', '--key-buffer-size=1M', '--table-open-cache=200', '--table-definition-cache=400', '--max-connections=100', '--thread-cache-size=2',
  '--disable-log-bin', '--temptable-max-ram=2M', '--tmp-table-size=1M',
  // Older client libraries know no other way to sign in, and the newer one wants TLS or a key first
  '--mysql-native-password=ON', '--tls-version=', '--auto-generate-certs=OFF',
]

/** What its start freed goes back to the system: 30 of 135 MB. */
const ENV = { MALLOC_ARENA_MAX: '1', MALLOC_TRIM_THRESHOLD_: '65536', MALLOC_MMAP_THRESHOLD_: '65536', MALLOC_TOP_PAD_: '0' }

type Sql = InstanceType<typeof Bun.SQL>

const named = (name: string): string => `\`${quotedName(name).slice(1, -1)}\``
const codeOf = (error: unknown): number => Number((error as { errno?: unknown })?.errno)
const isRefusal = (error: unknown): boolean => (error as { code?: unknown })?.code === 'ERR_MYSQL_SERVER_ERROR'

export class MySql implements Engine {
  private server: ServerProgram | null = null
  private sql: Sql | null = null
  private readonly programs: string

  constructor(private readonly o: EngineOptions) {
    this.programs = join(o.home, 'mysql/bin')
  }

  get isRunning(): boolean {
    return this.server !== null
  }

  async create(): Promise<void> {
    mkdirSync(this.o.data, { recursive: true, mode: 0o700 })
    const { code, output } = await runProgram(this.o.launch, {
      command: join(this.programs, 'mysqld'), args: ['--no-defaults', '--initialize-insecure', `--datadir=${this.o.data}`, ...SETTINGS], env: ENV, writable: [this.o.data],
    }, { limitMs: INIT_LIMIT_MS })
    if (code !== 0) throw new ProgramError(whyIn(output))
    await this.start()
    await this.emptyMain()
  }

  async emptyMain(): Promise<void> {
    await this.drop(MAIN_DATABASE)
    await this.ask(`create database ${named(MAIN_DATABASE)}`)
  }

  async start(): Promise<void> {
    if (this.server) return
    mkdirSync(this.o.run, { recursive: true, mode: 0o755 })
    // Read by the server itself before anybody can sign in: the passwords are those of this workspace, whatever somebody did to them
    const init = join(this.o.own, 'mysql-init.sql')
    writeFileSync(init, [
      `alter user '${ADMIN}'@'localhost' identified with caching_sha2_password by '${this.o.adminPassword}';`,
      `create user if not exists 'app'@'localhost' identified with mysql_native_password by '${this.o.password}';`,
      `alter user 'app'@'localhost' identified with mysql_native_password by '${this.o.password}' account unlock;`,
      `grant all on *.* to 'app'@'localhost' with grant option;`,
    ].join('\n'), { mode: 0o600 })
    const server = await ServerProgram.start(this.o.launch, {
      command: join(this.programs, 'mysqld'),
      args: ['--no-defaults', `--datadir=${this.o.data}`, `--socket=${join(this.o.run, SOCKET)}`, `--init-file=${init}`, ...SETTINGS],
      env: ENV,
      writable: [this.o.data, this.o.run], readable: [init],
      socket: join(this.o.run, SOCKET),
      answers: async () => {
        this.sql ??= this.connect()
        try {
          await this.sql.unsafe('select 1')
          return true
        } catch {
          this.forgetConnection()
          return false
        }
      },
      stopSignal: 'TERM', limitMs: START_LIMIT_MS, onLine: this.o.say,
    })
    this.server = server
    server.onCrash((why) => {
      if (this.server !== server) return
      this.server = null
      this.forgetConnection()
      this.o.crashed(whyIn(why))
    })
  }

  /** Each start does it. */
  setPasswords(): Promise<void> {
    return this.stop()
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
    return join(this.o.run, SOCKET)
  }

  async has(database: string): Promise<boolean> {
    return (await this.ask(`select 1 from information_schema.schemata where schema_name = '${database}'`)).length > 0
  }

  async copyMain(database: string, signal?: AbortSignal): Promise<void> {
    const hasMain = await this.has(MAIN_DATABASE)
    await this.ask(`create database ${named(database)}`)
    if (!hasMain) return
    const [main] = await this.ask(`select default_character_set_name as letters, default_collation_name as sorting from information_schema.schemata where schema_name = '${MAIN_DATABASE}'`) as Array<{ letters: string; sorting: string }>
    await this.ask(`alter database ${named(database)} character set ${main!.letters} collate ${main!.sorting}`)
    if (await this.isEmpty()) return
    const line = `"$BIN/mysqldump" --no-defaults -S "$SOCKET" -u ${ADMIN} --single-transaction --routines --triggers --events --no-tablespaces --set-gtid-purged=OFF ${MAIN_DATABASE} | "$BIN/mysql" --no-defaults -S "$SOCKET" -u ${ADMIN} ${database}`
    try {
      const { code, output } = await runProgram(this.o.launch, {
        command: '/bin/bash', args: ['-c', `set -eo pipefail; ${line}`], env: { BIN: this.programs, SOCKET: this.socketOf(), MYSQL_PWD: this.o.adminPassword }, readable: [this.o.run],
      }, { limitMs: COPY_LIMIT_MS, ...(signal ? { signal } : {}), onLine: this.o.say })
      if (code !== 0) throw new ProgramError(whyIn(output))
    } catch (error) {
      await this.drop(database).catch(() => undefined)
      throw error
    }
  }

  async drop(database: string): Promise<void> {
    await this.ask(`drop database if exists ${named(database)}`)
  }

  async isEmpty(): Promise<boolean> {
    if (!await this.has(MAIN_DATABASE)) return false
    const rows = await this.ask(`(select 1 from information_schema.tables where table_schema = '${MAIN_DATABASE}' limit 1) union all (select 1 from information_schema.routines where routine_schema = '${MAIN_DATABASE}' limit 1)`)
    return rows.length === 0
  }

  async fill(file: string, folder: string, signal: AbortSignal): Promise<void> {
    const { code, output, timedOut } = await runProgram(this.o.launch, {
      command: '/bin/bash', args: ['-c', `exec "$BIN/mysql" --no-defaults -S "$SOCKET" -u app ${MAIN_DATABASE} < "$FILE"`],
      env: { BIN: this.programs, SOCKET: this.socketOf(), FILE: file, MYSQL_PWD: this.o.password }, readable: [this.o.run, folder], cwd: folder,
    }, { limitMs: COPY_LIMIT_MS, signal, onLine: this.o.say })
    if (code === 0) return
    // ERROR 1146 (42S02) at line 300: Table 'app.orders' doesn't exist
    const found = /^ERROR \d+ \(\w+\) at line (\d+)(?: in file: '([^']*)')?: (.*)$/m.exec(output)
    if (!found) throw new ProgramError(timedOut ? 'It took longer than 30 minutes.' : whyIn(output))
    const [, line, inner, what] = found
    throw new ProgramError(`${inner ? `${inner.split('/').at(-1)}, line` : 'Line'} ${line}: ${noSpace(what!) ?? what}`)
  }

  private connect(): Sql {
    return new Bun.SQL({ adapter: 'mysql', path: join(this.o.run, SOCKET), username: ADMIN, password: this.o.adminPassword, database: 'mysql', max: 1, idleTimeout: OWN_IDLE_S, connectionTimeout: 10 } as never)
  }

  private forgetConnection(): void {
    void this.sql?.close({ timeout: 0 }).catch(() => undefined)
    this.sql = null
  }

  /** Somebody may end the runner's connection, as they may do everything: a new one is made once. */
  private async ask(text: string): Promise<unknown[]> {
    for (let again = false; ; again = true) {
      if (!this.server) throw new ProgramError('MySQL does not run.')
      this.sql ??= this.connect()
      try {
        return await this.sql.unsafe(text) as unknown[]
      } catch (error) {
        // 1053, 1927, 3169: the server or the connection was ended
        if (isRefusal(error) && ![1053, 1927, 3169].includes(codeOf(error))) throw error
        this.forgetConnection()
        if (again) throw error
      }
    }
  }
}

function whyIn(output: string): string {
  const full = noSpace(output)
  if (full) return full
  const lines = output.split('\n').map(line => line.trim()).filter(Boolean)
  const said = lines.findLast(line => /\[ERROR\]|^ERROR /.test(line)) ?? lines.at(-1) ?? 'It ended without a word.'
  return said.replace(/^.*\[ERROR\]\s*(?:\[[^\]]*\]\s*)*/, '').slice(0, 400)
}
