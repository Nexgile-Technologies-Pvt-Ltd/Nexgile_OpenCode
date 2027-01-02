/**
 * The Runtime as the load scenarios A1 to A3 meet it (SHP-5): the real program, one or several, each in a process of its own, on a new
 * database of a PostgreSQL on this machine, with a signed release and people who have roles. Nothing in it is a double.
 *
 * The test of an upgrade (`infra/agent-runtime/__tests__`) uses it too, with the programs of two versions from their images.
 *
 * `AGENTS_LOAD_DATABASE_URL`, or else `TEST_DATABASE_URL`, is the login of an administrator of that PostgreSQL. One on another machine is
 * refused before anything is sent.
 */
import { SQL } from 'bun'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { rulesFile } from '@nexgile/agent-runtime/organization-rules/testing'
import { testKey, type TestKey, testRelease } from '@nexgile/agent-runtime/releases/testing'
import type { OrganizationRules } from '@nexgile/agent-spec/content-rules'
import { sha256 } from '@nexgile/agent-runtime/store'
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { TestReportFile } from '@nexgile/agent-spec/test-report'
import { KEY_START } from '../../../apps/agent-runtime/src/http/caller.ts'
import { cookieName, newSessionToken } from '../../../apps/agent-runtime/src/sign-in/session.ts'
import { movesDatabaseClock } from '../../../apps/agent-runtime/src/__tests__/moved-database-clock.ts'
import type { Behaviour, Books } from './company.ts'

const REPO = resolve(import.meta.dir, '..', '..', '..')
const PACKAGE = join(import.meta.dir, 'package')
const MOVED_CLOCK = join(REPO, 'apps/agent-runtime/src/__tests__/moved-clock.ts')
export const AREA = 'finance'
const DAY = 86_400_000

export const loadFiles = (): Map<string, Uint8Array> =>
  new Map(readdirSync(PACKAGE, { recursive: true, encoding: 'utf8' }).filter((path) => statSync(join(PACKAGE, path)).isFile()).map((path) => [path.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(PACKAGE, path)))]))

/** The login of an administrator of a PostgreSQL on this machine. The message names the host and never the rest of the address. */
export function ownDatabase(env: Record<string, string | undefined> = process.env): string {
  const given = env.AGENTS_LOAD_DATABASE_URL || env.TEST_DATABASE_URL
  if (!given) throw new Error('Set AGENTS_LOAD_DATABASE_URL or TEST_DATABASE_URL to an administrator\'s login of a PostgreSQL on this machine.')
  return onThisMachine(given)
}

/** The second server, to which A6 moves the database. */
export function secondDatabase(env: Record<string, string | undefined> = process.env): string {
  if (!env.AGENTS_LOAD_SECOND_DATABASE_URL) throw new Error('Set AGENTS_LOAD_SECOND_DATABASE_URL to an administrator\'s login of a second PostgreSQL on this machine, a smaller one.')
  return onThisMachine(env.AGENTS_LOAD_SECOND_DATABASE_URL)
}

function onThisMachine(given: string): string {
  const url = new URL(given)
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) throw new Error(`A load test runs on a PostgreSQL of this machine and not on ${url.hostname}.`)
  if (['host', 'hostaddr', 'port', 'service', 'servicefile'].some((name) => url.searchParams.has(name))) throw new Error('The address of the database names another server in its parameters.')
  return given
}

export interface InstallationOptions {
  programs?: number
  company?: Partial<Behaviour>
  /** The files of its package. Without them, those of the folder `package`. */
  files?: Map<string, Uint8Array>
  /** A start that takes signed events, such as `orders.returns.from-shop`. The sender signs with `eventSecret`. */
  event?: string
  /** The settings `database.connections` of each program. */
  connections?: number
  /** Which processors each program may use, for `taskset`: `['0', '1']`. Only on Linux. */
  processors?: readonly string[]
  log?: (line: string) => void
  /** Another world than the company of the scenarios: these connections, as the settings write them, this model, and what they need in the environment. */
  around?: { connections: string; modelUrl: string; modelKey?: string; env: Record<string, string> }
  /** The file that runs a program, in place of `main.ts run`. It gets `--settings <file>` too. */
  main?: string
  /** What each program says in its settings beyond the usual ones, and what they need in the environment. */
  settings?: (settings: string, program: Pick<Program, 'grpcPort'>) => string
  env?: Record<string, string>
  /** What an administrator allows before the release is there. */
  allows?: (installation: Installation) => Promise<void>
  /** `host:port` at which the programs find the database, when something stands between. */
  databaseAt?: string
  /** The address of a Vault, where the secret of the finance system lies: the field `key` of `secret/data/finance/ledger`. Its token is `t-root`. */
  vault?: string
  /** How often a new program that ends in its start is started again, as Kubernetes does it. Without it, that is a mistake at once. */
  startsAgain?: number
  /** The login of an administrator, in place of the one in the environment. */
  database?: string
  /** What the first programs run from. Without it, the sources of this folder. */
  from?: Version
  /** Emails go into the folder `mail`, as files. Without it, nobody gets one. */
  mails?: boolean
  /** The clock of the programs can be put forward: see `forward`. Not for a program from an image. */
  movesClock?: boolean
}

/** A program from an image, with no more rights than the guide for administrators gives it. Only on Linux: it uses the network of the machine. */
export interface Version {
  image: string
  /** The folder with the migrations of this version. */
  migrations: string
  /** From before a team was compared with one agent alone. */
  knowsNoTeams?: true
}

/** The program that starts the runs, and three people: two of the finance team, and the one who runs the area. */
export type Who = 'program' | 'lead' | 'second' | 'operator'

export interface Program {
  address: string
  pid: number
  logFile: string
  /** From its last start until it was ready. */
  startedInSeconds: number
  /** Of the gRPC interface, where the settings open it. */
  grpcPort: number
}

function withLogin(url: string, user: string, password: string, database: string): string {
  const changed = new URL(url)
  changed.username = user
  changed.password = password
  changed.pathname = `/${database}`
  return changed.toString()
}

/** Runs `pg_dump` or `pg_restore`. The password goes in the environment, because everybody on a machine can read the arguments. */
function toolEnv(url: string): Record<string, string> {
  const { hostname, port, username, password, pathname } = new URL(url)
  return { PATH: process.env.PATH ?? '', PGHOST: hostname.replace(/^\[|\]$/g, ''), PGPORT: port || '5432', PGUSER: decodeURIComponent(username), PGPASSWORD: decodeURIComponent(password), PGDATABASE: pathname.slice(1) }
}
type CopyTool = 'pg_dump' | 'pg_restore'
function copyTool(tool: CopyTool, url: string, args: string[]): void {
  const { status, stderr, error } = spawnSync(tool, args, { env: toolEnv(url), encoding: 'utf8' })
  if (status !== 0) throw new Error(`${tool} failed: ${error?.message ?? stderr.slice(0, 500)}`)
}
/** The same, while this process goes on. */
async function copyToolMeanwhile(tool: CopyTool, url: string, args: string[]): Promise<void> {
  const child = Bun.spawn([tool, ...args], { env: toolEnv(url), stdin: 'ignore', stdout: 'ignore', stderr: 'pipe' })
  const said = await new Response(child.stderr).text()
  if ((await child.exited) !== 0) throw new Error(`${tool} failed: ${said.slice(0, 500)}`)
}

async function freePort(): Promise<number> {
  const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response() })
  const { port } = server
  await server.stop(true)
  return port!
}

/** Looks again and again until there is an answer. */
export async function until<T>(what: string, look: () => Promise<T | null | false>, atMostMs = 60_000): Promise<T> {
  const end = performance.now() + atMostMs
  for (;;) {
    const found = await look()
    if (found !== null && found !== false) return found
    if (performance.now() > end) throw new Error(`Waited in vain for ${what}`)
    await Bun.sleep(100)
  }
}

/** What a program said of its end: the line of its own log, else the last lines. */
const lastWords = (log: string): string => log.split('\n').findLast((line) => line.includes('"start_failed"')) ?? log.split('\n').slice(-4).join(' ')

interface Place {
  folder: string
  settings: string
  port: number
  processors: string | undefined
  env: Record<string, string>
  from: Version | null
  child: Bun.Subprocess | null
}

/** A database of its own on a server of this machine, with a login of its own. */
class OwnDatabase {
  /** Of the programs. */
  private login: string

  private constructor(
    readonly name: string,
    private readonly server: SQL,
    /** For the programs, and for the one who makes the tables. */
    readonly urls: { program: string; owner: string },
  ) {
    this.login = name
  }

  static async make(admin: string, name: string, password: string): Promise<OwnDatabase> {
    const { username, password: adminPassword } = new URL(admin)
    const made = new OwnDatabase(name, new SQL(admin, { max: 1 }), { program: withLogin(admin, name, password, name), owner: withLogin(admin, username, adminPassword, name) })
    try {
      await made.server.unsafe(`create role ${name} login password '${password}'`)
      await made.server.unsafe(`create database ${name}`)
      return made
    } catch (err) {
      await made.remove()
      throw err
    }
  }

  /** The server takes the login of the programs no more, or again, and ends their connections: as after its password was changed. `but`: those with this name stay. */
  async letIn(yes: boolean, but = ''): Promise<void> {
    await this.server.unsafe(`alter role ${this.login} ${yes ? 'login' : 'nologin'}`)
    await this.server.unsafe(`select pg_terminate_backend(pid) from pg_stat_activity where usename = '${this.login}' and application_name is distinct from nullif('${but}', '')`)
  }

  /** A second login beside the first one. Answers how to take the first one away. */
  async anotherLogin(password: string): Promise<() => Promise<void>> {
    const before = this.login
    this.login = `${this.name}_2`
    await this.server.unsafe(`create role ${this.login} login password '${password}'`)
    const url = new URL(this.urls.program)
    this.urls.program = Object.assign(url, { username: this.login, password }).toString()
    return async () => void (await this.server.unsafe(`drop role ${before}`))
  }

  /** It gets another name, and an empty one takes its place, with the same login. Answers its address for its owner. */
  async goAside(): Promise<string> {
    const aside = `${this.name}_before`
    await this.server.unsafe(`select pg_terminate_backend(pid) from pg_stat_activity where datname = '${this.name}'`)
    await this.server.unsafe(`alter database ${this.name} rename to ${aside}`)
    await this.server.unsafe(`create database ${this.name}`)
    return Object.assign(new URL(this.urls.owner), { pathname: `/${aside}` }).toString()
  }

  async remove(): Promise<void> {
    await this.server.unsafe(`drop database if exists ${this.name}_before with (force)`)
    await this.server.unsafe(`drop database if exists ${this.name} with (force)`)
    for (const login of [this.name, `${this.name}_2`]) await this.server.unsafe(`drop role if exists ${login}`)
    await this.server.close()
  }
}

export class Installation {
  readonly programs: Program[] = []
  readonly folder = mkdtempSync(join(tmpdir(), 'agents-load-'))
  readonly databaseName = `nexgile_load_${crypto.randomUUID().slice(0, 8)}`
  /** The owner of the tables looks into them directly: it measures, and nothing in the programs goes through it. */
  owner!: SQL
  companyUrl!: string
  private readonly password = crypto.randomUUID()
  private readonly places = new Map<Program, Place>()
  private readonly after: Array<() => Promise<unknown> | unknown> = [() => rmSync(this.folder, { recursive: true, force: true })]
  private readonly secrets = { LOAD_KEY: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64'), LOAD_SYSTEM: crypto.randomUUID(), LOAD_EVENTS: crypto.randomUUID(), LOAD_VAULT: 't-root' }
  /** The sign-ins and access keys that somebody got here, with the name of each. */
  private readonly handedOut = new Map<string, string>()
  /** The last one is in use. There is a second one only while the database moves. */
  private readonly databases: OwnDatabase[] = []
  private address = ''
  private readonly headers: Record<Who, Record<string, string>> = { operator: {}, lead: {}, second: {}, program: {} }
  private next = 0
  private key!: TestKey
  /** By how many milliseconds the clock of the programs is ahead. */
  private ahead = 0
  private databaseClock!: Awaited<ReturnType<typeof movesDatabaseClock>>

  /** What a new program and a command run from, where nothing else is said. Null: the sources of this folder. */
  private from: Version | null

  private constructor(private readonly options: InstallationOptions) {
    this.from = options.from ?? null
  }

  /** From now on, new programs are of this version, and commands too. Null: of the sources of this folder. */
  runsFrom(version: Version | null): void {
    this.from = version
  }

  /** Every key, password and sign-in of this installation by a name. None of them may stand anywhere as it is. */
  get hidden(): ReadonlyMap<string, string> {
    const given = { ...this.secrets, ...this.options.env, 'the password of the database': this.password }
    // the token of the made-up Vault is a word, and no secret
    return new Map([...Object.entries(given).filter(([name]) => name !== 'LOAD_VAULT'), ...[...this.handedOut].map(([secret, name]) => [name, secret] as const)])
  }

  /** All rows of the database as text. `ended` fails when it could not be read to its end. */
  textOfDatabase(): { text: ReadableStream<Uint8Array>; ended: Promise<void> } {
    const child = Bun.spawn(['pg_dump', '--data-only', '--no-owner'], { env: toolEnv(this.database.urls.owner), stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' })
    const said = new Response(child.stderr).text()
    const ended = child.exited.then(async (code) => {
      if (code !== 0) throw new Error(`pg_dump failed: ${(await said).slice(0, 500)}`)
    })
    ended.catch(() => {})
    return { text: child.stdout, ended }
  }

  get eventSecret(): string {
    return this.secrets.LOAD_EVENTS
  }

  /** The time as the programs have it. */
  now = (): number => Date.now() + this.ahead

  /** Puts the clock of all programs and of the database forward. What waits for a minute or longer waits by it. */
  async forward(days: number): Promise<void> {
    if (!this.options.movesClock) throw new Error('Open the installation with `movesClock`.')
    this.ahead += days * DAY
    // the programs take the time of the database for what they decide together
    await this.databaseClock.setAhead(this.ahead)
    writeFileSync(this.clockFile, String(this.ahead))
    // they look four times a second. What one of them begins before that would last for all of these days
    await Bun.sleep(1_000)
  }

  /** The clock of the machine on which the programs run is wrong by so many hours, and that of the database and of everybody else is right. 0: it is right again. */
  async wrongClock(hours: number): Promise<void> {
    if (!this.options.movesClock) throw new Error('Open the installation with `movesClock`.')
    writeFileSync(this.clockFile, `${this.ahead + hours * 3_600_000} ${this.ahead}`)
    await Bun.sleep(1_000)
  }

  private get clockFile(): string {
    return join(this.folder, 'clock')
  }

  private get database(): OwnDatabase {
    return this.databases.at(-1)!
  }

  static async open(options: InstallationOptions = {}): Promise<Installation> {
    const admin = options.database ? onThisMachine(options.database) : ownDatabase()
    const installation = new Installation(options)
    try {
      await installation.begin(admin)
      return installation
    } catch (err) {
      await installation.close()
      throw err
    }
  }

  private async begin(admin: string): Promise<void> {
    this.after.unshift(async () => {
      for (const one of this.databases) await one.remove()
    })
    this.databases.push(await OwnDatabase.make(admin, this.databaseName, this.password))

    if (!this.options.around) await this.startCompany()

    writeFileSync(this.clockFile, '0')
    this.key = await testKey('Load')
    writeFileSync(join(this.folder, 'release-key.pem'), this.key.trust.public_key)
    mkdirSync(join(this.folder, 'objects'))
    this.after.unshift(() => this.owner?.close())
    this.connect()
    if (this.options.movesClock) this.databaseClock = await movesDatabaseClock(this.owner, this.databaseName)
    // the first program makes the tables
    await this.addProgram()
    await this.people()
    await this.options.allows?.(this)
    await this.release(this.options.files ?? loadFiles())
    while (this.programs.length < (this.options.programs ?? 1)) await this.addProgram()
  }

  private async startCompany(): Promise<void> {
    const company = Bun.spawn(['bun', '--no-env-file', join(import.meta.dir, 'company.ts'), JSON.stringify(this.options.company ?? {})], { stdin: 'pipe', stdout: 'pipe', stderr: 'inherit', env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '' } })
    this.after.unshift(() => (company.kill(), company.exited))
    const first = await company.stdout.getReader().read()
    this.companyUrl = (JSON.parse(new TextDecoder().decode(first.value)) as { url: string }).url
  }

  /** What the server of the database says to the login of the programs. */
  letIn = (yes: boolean, but?: string): Promise<void> => this.database.letIn(yes, but)

  /** The programs get another login at their next start. Answers how to take the one of before away. */
  anotherLogin = (): Promise<() => Promise<void>> => this.database.anotherLogin(crypto.randomUUID())

  private connect(): void {
    this.owner = new SQL(this.database.urls.owner, { max: 3 })
  }

  /** One more program on the same database. `env` and `from`: for this one alone. */
  async addProgram(env: Record<string, string> = {}, from: Version | null = this.from): Promise<Program> {
    const { folder, options, places } = this
    const [number, port, grpcPort] = [places.size + 1, await freePort(), await freePort()]
    this.address ||= `http://127.0.0.1:${port}`
    const place: Place = { folder, settings: join(folder, `runtime-${number}.yaml`), port, processors: options.processors?.[number - 1], env, from, child: null }
    writeFileSync(place.settings, (options.settings ?? String)(settingsOf({ address: this.address, port, systems: options.around ?? { connections: companyConnections(this.companyUrl, options.vault !== undefined), modelUrl: `${this.companyUrl}/model/v1` }, connections: options.connections ?? 10, event: options.event, vault: options.vault, mails: options.mails }), { grpcPort }))
    const program: Program = { address: `http://127.0.0.1:${port}`, pid: 0, logFile: join(folder, `runtime-${number}.log`), startedInSeconds: 0, grpcPort }
    places.set(program, place)
    await this.startUntilItStays(program)
    this.programs.push(program)
    options.log?.(`program ${number} answers on port ${port}${place.processors ? `, on the processors ${place.processors}` : ''}`)
    return program
  }

  private async startUntilItStays(program: Program): Promise<void> {
    for (let again = 0; ; again++) {
      try {
        return await this.start(program)
      } catch (err) {
        if (again === (this.options.startsAgain ?? 0)) throw err
        this.options.log?.(`${(err as Error).message.trim()} It is started again.`)
        await Bun.sleep(1000)
      }
    }
  }

  private environment(place: Place): Record<string, string> {
    const { around, databaseAt } = this.options
    const { urls } = this.database
    return { ...this.options.env, PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', TMPDIR: process.env.TMPDIR ?? tmpdir(), LOAD_DATABASE: at(urls.program, databaseAt), LOAD_DATABASE_OWNER: at(urls.owner, databaseAt), ...(this.options.movesClock && { MOVED_CLOCK: this.clockFile }), ...this.secrets, ...around?.env, ...place.env }
  }

  private async start(program: Program): Promise<void> {
    const place = this.places.get(program)!
    const { main } = this.options
    const pin = place.processors === undefined || process.platform !== 'linux' ? [] : ['taskset', '-c', place.processors]
    const out = openSync(program.logFile, 'a')
    const env = this.environment(place)
    const from = performance.now()
    const command = place.from ? inContainer(place, env, 'run') : [...pin, 'bun', '--no-env-file', ...(env.MOVED_CLOCK ? ['--preload', MOVED_CLOCK] : []), ...(main ? [main] : [join(REPO, 'apps/agent-runtime/src/main.ts'), 'run'])]
    const child = (place.child = Bun.spawn([...command, '--settings', place.settings], { cwd: place.folder, stdin: 'ignore', stdout: out, stderr: out, env }))
    program.pid = child.pid
    await until(`the program (${program.logFile})`, async () => {
      if (child.exitCode !== null) throw new Error(`The program ended with ${child.exitCode}: ${lastWords(readFileSync(program.logFile, 'utf8'))}`)
      return fetch(`${program.address}/health/ready`).then(({ ok }) => ok, () => false)
    }, 5 * 60_000)
    program.startedInSeconds = (performance.now() - from) / 1000
  }

  private async stop(program: Program, signal: 'SIGTERM' | 'SIGKILL'): Promise<void> {
    const place = this.places.get(program)!
    const { child } = place
    if (!child) return
    // the client of Docker gives a SIGTERM on, and dies of a SIGKILL alone
    const kill = () => (place.from ? spawnSync('docker', ['kill', nameOf(place)]) : child.kill('SIGKILL'))
    if (signal === 'SIGKILL') kill()
    else child.kill(signal)
    const late = setTimeout(kill, 40_000)
    await child.exited
    clearTimeout(late)
  }

  /** One more program, on a machine whose clock is wrong by so many minutes. Not for a program from an image. */
  async addProgramWithWrongClock(minutes: number): Promise<void> {
    const file = join(this.folder, `clock-${this.places.size + 1}`)
    writeFileSync(file, `${minutes * 60_000} 0`)
    await this.addProgram({ MOVED_CLOCK: file }, null)
  }

  /** Ends one program at once, as a machine does that loses its power. The others go on. */
  async kill(at: number): Promise<void> {
    await this.stop(this.programs.splice(at, 1)[0]!, 'SIGKILL')
  }

  /** Stops one program in good order, for good. The others go on. */
  async leave(at: number): Promise<void> {
    await this.stop(this.programs.splice(at, 1)[0]!, 'SIGTERM')
  }

  /** Stops one program in good order and starts it again. Answers how many seconds it took from the start until it was ready. */
  async restart(at: number): Promise<number> {
    const program = this.programs[at]!
    await this.stop(program, 'SIGTERM')
    await this.start(program)
    return program.startedInSeconds
  }

  /** Changes the settings of every program and starts one after the other again, so that one always answers. */
  async changeSettings(change: (settings: string) => string): Promise<void> {
    for (const [at, program] of this.programs.entries()) {
      const { settings } = this.places.get(program)!
      const before = readFileSync(settings, 'utf8')
      if (change(before) === before) throw new Error('This changes nothing in the settings.')
      writeFileSync(settings, change(before))
      await this.restart(at)
    }
  }

  /**
   * Moves the database to another server, as the guide says it: all programs stop, a copy is made and read back there, and they start again
   * with the new address. The old database is taken away. Answers the seconds without a program.
   */
  async moveTo(admin: string): Promise<number> {
    const from = performance.now()
    await this.stopAll()
    const old = this.database
    await this.readBack(admin, this.backUp())
    await old.remove()
    this.databases.shift()
    for (const program of this.programs) await this.start(program)
    this.connect()
    return (performance.now() - from) / 1000
  }

  /** Makes a copy of the database and answers its file. The programs go on. */
  backUp(): string {
    const file = join(this.folder, `copy-${crypto.randomUUID()}.dump`)
    copyTool('pg_dump', this.database.urls.owner, ['--format=custom', '--no-owner', `--file=${file}`])
    return file
  }

  /** The same, while this process goes on. */
  async backUpMeanwhile(): Promise<string> {
    const file = join(this.folder, `copy-${crypto.randomUUID()}.dump`)
    await copyToolMeanwhile('pg_dump', this.database.urls.owner, ['--format=custom', '--no-owner', `--file=${file}`])
    return file
  }

  /** Waits until the programs have left a mark after this moment. Only then they notice a copy that was made before it. */
  async nextMark(): Promise<void> {
    const beat = async () => Number((await this.owner<Array<{ beat: string }>>`select beat::text as beat from installation`)[0]?.beat ?? 0)
    const before = await beat()
    await until('the next mark', async () => (await beat()) > before)
  }

  /** Takes the database back to a copy, on the same server. `look` runs before the programs start. */
  async bringBack(file: string, look: () => void = () => {}): Promise<void> {
    await this.stopAll()
    await this.databases.pop()!.remove()
    await this.readBack(this.options.database ?? ownDatabase(), file)
    look()
    for (const program of this.programs) await this.start(program)
    this.connect()
    // after a restore nobody is signed in any more
    await this.signInAgain()
  }

  /**
   * Takes the database back to a copy, on a server that has room for both: the one of before stays beside it under another name. `look` gets its address, before
   * the programs start. Answers the seconds without a program.
   */
  async bringBackBeside(file: string, look: (before: string) => Promise<void>): Promise<number> {
    const from = performance.now()
    await this.stopAll()
    const before = await this.database.goAside()
    const { owner } = this.database.urls
    await copyToolMeanwhile('pg_restore', owner, ['--no-owner', '--exit-on-error', '--jobs=4', `--dbname=${this.databaseName}`, file])
    rmSync(file)
    await look(before)
    for (const program of this.programs) await this.start(program)
    this.connect()
    await this.signInAgain()
    return (performance.now() - from) / 1000
  }

  private async stopAll(): Promise<void> {
    await Promise.all(this.programs.map((program) => this.stop(program, 'SIGTERM')))
    await this.owner.close()
  }

  private async readBack(admin: string, file: string): Promise<void> {
    const next = await OwnDatabase.make(admin, this.databaseName, this.password)
    this.databases.push(next)
    const server = new SQL(next.urls.owner, { max: 1 })
    // the role without a login, to which the rights in the copy belong
    await server.unsafe(`do $$ begin create role nexgile_agents nologin; exception when duplicate_object then null; end $$`).finally(() => server.close())
    copyTool('pg_restore', next.urls.owner, ['--no-owner', '--exit-on-error', `--dbname=${this.databaseName}`, file])
    rmSync(file)
  }

  /** The object store goes, as a disk does that several machines share, and comes back when the answer is called. */
  objectsGo(): () => void {
    const [place, elsewhere] = [join(this.folder, 'objects'), join(this.folder, 'objects-elsewhere')]
    renameSync(place, elsewhere)
    // nobody makes a new folder in the place of a file
    writeFileSync(place, '')
    return () => {
      rmSync(place)
      renameSync(elsewhere, place)
    }
  }

  /** Runs one command of the program with the settings of the installation, such as `record check`. `input`: what stands on its standard input. */
  command(args: string[], from: Version | null = this.from, input = ''): { status: number | null; said: string } {
    const { line: [first, ...rest], options } = this.commandLine(args, from)
    const { status, stdout, stderr } = spawnSync(first!, rest, { ...options, encoding: 'utf8', input })
    return { status, said: stdout + stderr }
  }

  /** The same, for a command that asks something of this process, such as a made-up Studio. */
  async commandMeanwhile(args: string[], from: Version | null = this.from, more: Record<string, string> = {}): Promise<{ status: number; said: string; out: string }> {
    const { line, options } = this.commandLine(args, from, more)
    const child = Bun.spawn(line, { ...options, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' })
    const [out, err] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()])
    return { status: await child.exited, said: out + err, out }
  }

  private commandLine(args: string[], from: Version | null, more: Record<string, string> = {}): { line: string[]; options: { cwd: string; env: Record<string, string> } } {
    const place = [...this.places.values()].at(-1)!
    const env = { ...this.environment(place), ...more }
    const line = from ? inContainer({ ...place, port: 0, from }, env, ...args) : ['bun', '--no-env-file', join(REPO, 'apps/agent-runtime/src/main.ts'), ...args]
    return { line: [...line, '--settings', place.settings], options: { cwd: place.folder, env } }
  }

  /** Three people with their roles, and a key for the program that starts the runs. Only with columns that every version has had: see `from`. */
  private async people(): Promise<void> {
    const { owner } = this
    const at = new Date(this.now())
    for (const id of ['otto', 'lea', 'mia']) await owner`insert into people (id, issuer, subject, email, name, created_at) values (${id}, 'https://sign-in.example.com', ${id}, ${`${id}@acme.test`}, ${id}, ${at})`
    for (const [personId, role] of [['otto', 'operator'], ['otto', 'administrator'], ['lea', 'finance-lead'], ['mia', 'finance-lead']] as const)
      await owner`insert into area_roles (area_id, person_id, role, source, given_by, given_at) values (${AREA}, ${personId}, ${role}, 'hand', 'load', ${at})`
    this.useKey(await this.keyFor(AREA))
    await this.signInAgain()
  }

  /** A key for the program that starts the runs of an area. */
  async keyFor(area: string, id = 'load'): Promise<string> {
    const [at, key] = [new Date(this.now()), `${KEY_START}${newSessionToken()}`]
    await this.owner`
      insert into access_keys (area_id, id, name, key_hash, key_start, role, created_by, created_at, ends_at)
      values (${area}, ${id}, ${id}, ${sha256(key)}, ${key.slice(0, 10)}, 'operator', 'otto', ${at}, ${new Date(at.getTime() + 30 * DAY)})`
    return key
  }

  /** The people sign in, or once more after some weeks: a sign-in ends after 30 days. */
  async signInAgain(): Promise<void> {
    Object.assign(this.headers, { operator: await this.signIn('otto'), lead: await this.signIn('lea'), second: await this.signIn('mia') })
  }

  /** The program that starts the runs has another access key from now on. */
  useKey(key: string): void {
    this.handedOut.set(key, 'an access key')
    this.headers.program = { authorization: `Bearer ${key}` }
  }

  /** More people of the area with one role, all of them signed in: what their browsers send. */
  async crowd(count: number, role: string): Promise<Array<Record<string, string>>> {
    const crowd: Array<Record<string, string>> = []
    for (let number = 1; number <= count; number++) crowd.push(await this.personOf(`${role}-${number}`, AREA, [role]))
    return crowd
  }

  /** Somebody new with these roles, signed in: what their browser sends. */
  async personOf(id: string, area: string, roles: readonly string[]): Promise<Record<string, string>> {
    const at = new Date(this.now())
    await this.owner`insert into people (id, issuer, subject, email, name, created_at) values (${id}, 'https://sign-in.example.com', ${id}, ${`${id}@acme.test`}, ${id}, ${at})`
    for (const role of roles) await this.owner`insert into area_roles (area_id, person_id, role, source, given_by, given_at) values (${area}, ${id}, ${role}, 'hand', 'load', ${at})`
    return this.signIn(id)
  }

  /** What the browser of this person sends from now on. */
  async signIn(personId: string): Promise<Record<string, string>> {
    const [token, at] = [newSessionToken(), new Date(this.now())]
    this.handedOut.set(token, `a sign-in of ${personId}`)
    await this.owner`
      insert into sign_ins (id, person_id, token_hash, started_at, checked_at, last_seen_at, ends_at)
      values (${`sign-in-${crypto.randomUUID()}`}, ${personId}, ${sha256(token)}, ${at}, ${at}, ${at}, ${new Date(at.getTime() + 30 * DAY)})`
    return { cookie: `${cookieName({ secure: false, origin: this.address })}=${token}`, origin: this.address }
  }

  /** The next releases are signed with a new key, whose public half this gives. */
  async anotherReleaseKey(name: string): Promise<string> {
    this.key = await testKey(name)
    return this.key.trust.public_key
  }

  /** A version of the rules of the whole organisation, signed as Studio signs it. */
  rules = (number: number, rules: OrganizationRules): Promise<Uint8Array> => rulesFile(this.key.signer, number, rules)

  /** Signs these files, installs them, gives everything in them its access, and activates them: the operator does it. */
  async release(files: ReadonlyMap<string, Uint8Array>, version = '1.0.0', area = AREA): Promise<void> {
    const report = this.options.from?.knowsNoTeams && withoutLaterRules
    const archive = await testRelease(this.key, { files, version, ...(report && { report }), ...(this.ahead > 0 && { signedAt: new Date(this.now()), tested: { madeAt: new Date(this.now()) } }) })
    const installed = await this.call('operator', 'POST', '/releases', archive, area)
    if (installed.status !== 201) throw new Error(`The release was not installed: ${JSON.stringify(installed.body)}`)
    const read = readPackage(files)
    if (!read.ok) throw new Error('The package of the load test has mistakes.')
    await this.giveAccess(read.package.model, area)
    const active = await this.call('operator', 'POST', `/releases/${(installed.body as { release: { id: string } }).release.id}/activate`, { reason: 'The load test.' }, area)
    if (active.status !== 200) throw new Error(`The release was not activated: ${JSON.stringify(active.body)}`)
  }

  /** Each agent and each workflow may use every connection that its package names. The program writes it: an older one has other columns. */
  private async giveAccess({ manifest, agents, workflows, connections }: AgentPackage, area: string): Promise<void> {
    const until = new Date(this.now() + 300 * DAY).toISOString().slice(0, 10)
    // a knowledge base says itself which packages may search in it
    const names = Object.fromEntries(Object.entries(connections?.connections ?? {}).filter(([, { kind }]) => kind !== 'knowledge').map(([name]) => [name, name]))
    for (const who of [...Object.keys(agents).map((id) => `agent/${manifest.name}/${id}`), ...Object.keys(workflows).map((id) => `workflow/${manifest.name}/${id}`)]) {
      const { status, body } = await this.call('operator', 'PUT', `/identities/${who}`, { sponsor: 'otto', until, connections: names }, area)
      if (status !== 200) throw new Error(`${who} got no access: ${status} ${JSON.stringify(body)}`)
    }
  }

  /** What the browser of a person sends, or the program that starts the runs. */
  headersOf = (who: Who): Readonly<Record<string, string>> => this.headers[who]

  /** A request to the area, to the programs in turn. */
  async call(who: Who, method: string, path: string, body?: unknown, area = AREA): Promise<{ status: number; body: unknown }> {
    const { address } = this.programs[this.next++ % this.programs.length]!
    const isFile = body instanceof Uint8Array
    const response = await fetch(`${address}/api/v1/areas/${area}${path}`, {
      method,
      headers: { ...this.headers[who], ...(body === undefined ? {} : { 'content-type': !isFile ? 'application/json' : path === '/releases' ? 'application/gzip' : 'application/octet-stream' }) },
      ...(body === undefined ? {} : { body: isFile ? (body as Uint8Array<ArrayBuffer>) : JSON.stringify(body) }),
      signal: AbortSignal.timeout(60_000),
    })
    return { status: response.status, body: await response.json().catch(() => null) }
  }

  books = async (): Promise<Books> => (await fetch(`${this.companyUrl}/_books`)).json() as Promise<Books>

  /** Each booking of the finance system: the key that came with the call, and the invoice. */
  bookings = async (): Promise<Array<[key: string, invoiceId: string]>> => (await fetch(`${this.companyUrl}/_keys`)).json() as Promise<Array<[string, string]>>

  async set(behaviour: Partial<Behaviour>): Promise<void> {
    await fetch(`${this.companyUrl}/_set`, { method: 'POST', body: JSON.stringify(behaviour) })
  }

  /** A folder with the logs of the programs that stays when the rest is taken away. */
  keepLogs(): string {
    const kept = mkdtempSync(join(tmpdir(), 'agents-load-logs-'))
    for (const name of readdirSync(this.folder)) if (name.endsWith('.log')) copyFileSync(join(this.folder, name), join(kept, name))
    return kept
  }

  /** Ends everything, and takes the database and the folder away. */
  async close(): Promise<void> {
    await Promise.all([...this.places.keys()].map((program) => this.stop(program, 'SIGTERM')))
    for (const one of this.after.splice(0)) await one()
  }
}

const nameOf = ({ folder, port }: Place): string => `${basename(folder).toLowerCase()}-${port}`

/** The command that runs the program of a version in a container. Docker reads the values from `env`, so that no secret is in the arguments. */
function inContainer(place: Place, env: Record<string, string>, ...args: string[]): string[] {
  const own = Object.keys(env).filter((name) => !['PATH', 'HOME', 'TMPDIR'].includes(name))
  return [
    'docker', 'run', '--rm', ...(place.port === 0 ? [] : ['--name', nameOf(place)]), '--network', 'host', '--user', `${process.getuid!()}:${process.getgid!()}`, '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
    '--volume', `${place.folder}:${place.folder}`, '--env', `NEXGILE_AGENTS_LISTEN=127.0.0.1:${place.port}`, ...own.flatMap((name) => ['--env', name]), place.from!.image, ...args,
  ]
}

/** An older version refuses a report with a rule that it does not know: the first ones of upgrades.json are from before a team was compared with one agent alone. */
const withoutLaterRules = ({ one_agent: _, ...report }: TestReportFile): string =>
  JSON.stringify({ ...report, parts: report.parts.map((part) => ({ ...part, decision: { ...part.decision, rules: part.decision.rules.filter(({ rule }) => rule !== 'better_than_one_agent') } })) })

/** `url` with another host and port. */
function at(url: string, address: string | undefined): string {
  if (address === undefined) return url
  const changed = new URL(url)
  changed.host = address
  return changed.toString()
}

const companyConnections = (url: string, isInVault: boolean): string => `      ledger: { kind: http, settings: { url: "${url}/ledger", sign_in: bearer }, secret: { ${isInVault ? 'vault: secret/data/finance/ledger#key' : 'env: LOAD_SYSTEM'} } }
      archive: { kind: http, settings: { url: "${url}/archive", sign_in: bearer }, secret: { env: LOAD_SYSTEM } }
`

function settingsOf({ address, port, systems, connections, event, vault, mails = false }: { address: string; port: number; systems: { connections: string; modelUrl: string; modelKey?: string }; connections: number; event?: string; vault?: string; mails?: boolean }): string {
  return `address: ${address}
listen: 127.0.0.1:${port}
database:
  url: { env: LOAD_DATABASE }
  ownerUrl: { env: LOAD_DATABASE_OWNER }
  connections: ${connections}
objects: { folder: ./objects }
${mails ? 'mail: { folder: ./mail }\n' : ''}encryptionKeys:
  - { id: load, key: { env: LOAD_KEY } }
signIn:
  # nobody signs in through it: the sessions of the load test stand in the database
  issuer: https://sign-in.example.com
  clientId: agents
network: { noProxy: [127.0.0.1, localhost] }
${vault === undefined ? '' : `secrets: { vault: { address: "${vault}", access: { token: { env: LOAD_VAULT } } } }\n`}models:
  exchangeRates: { EUR: "1.10" }
  connections:
    fixed: { kind: openai-compatible, address: ${systems.modelUrl}, key: ${systems.modelKey ?? 'none'} }
  areas:
    ${AREA}:
      main: { connection: fixed, model: made-up, prices: { input: "0.10", output: "0.40" } }
releases:
  keys:
    - { name: Load, publicKey: { file: ./release-key.pem } }
areas:
  ${AREA}:
    name: Finance
    timeZone: Europe/Berlin
    connections:
${systems.connections}${event === undefined ? '' : `    events:\n      ${event}: { secret: { env: LOAD_EVENTS } }\n`}    roles:
      administrator: { people: [otto@acme.test] }
`
}
