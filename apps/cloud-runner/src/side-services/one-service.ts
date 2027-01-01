/**
 * One database beside the workspace (MCH-6): when its server runs, which databases it has, what filled it. Everything that changes its files happens one
 * after the other, and `about.json` beside them says how far it came, so a runner that is killed at any place begins the same step again:
 *
 * - `made: false`: the files are not whole yet. They go, and it is made from the beginning.
 * - `filling`: the script had not come to its end. The main database is emptied, and the script runs again.
 * - a thread that is `copying`: its database goes, and is copied again.
 * - another `version` than the one that was chosen: the data goes over to the newer server again; the older files are there until it is through.
 *
 * The files may also come from another workspace (`workspaceId`): from the one of a thread that has this machine, or from an environment that was built ahead. They were copied
 * while the server stood still or had ended. Then its roles get the passwords of this one, and the databases of threads that are not here go.
 */
import { existsSync, mkdirSync, promises, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { MAIN_DATABASE, SIDE_SERVICE_LIMITS, SIDE_SERVICE_NAMES, SIDE_SERVICE_VERSIONS, type SideServiceChoice, type SideServiceFilled, type SideServiceKind, type SideServiceState, type SideServiceStatus } from '@nexgile/shared/protocol'
import type { CommandLauncher } from '@nexgile/shared/sandbox/command-launcher'
import { logEvent } from '../log.ts'
import type { Engine, EngineOptions } from './engine.ts'
import type { ServicesFiles } from './folder.ts'
import { MySql } from './mysql.ts'
import { Postgres } from './postgres.ts'
import { Redis } from './redis.ts'

const FILL_LIMIT_MS = 30 * 60_000
const FAILED_AGAIN_MS = 1_000
/** So many starts after a crash are the runner's own idea; the next connection starts it anyway. */
const CRASHES_MAX = 3
const CRASHES_IN_MS = 60_000
const SIZE_MS = 5_000

/** What is known of the files, beside them. */
interface About {
  version: string
  made: boolean
  filling?: boolean
  /** The workspace whose passwords its roles have. */
  workspaceId: string
  filled?: SideServiceFilled
  threads: Record<string, 'copying' | 'ready'>
  /** Those of `threads` that came with the files of another workspace, and go at the next start. */
  strangers?: string[]
}

export interface Passwords {
  app: string
  admin: string
}

export interface OneServiceOptions {
  kind: SideServiceKind
  launch: CommandLauncher
  home: string
  files: ServicesFiles
  /** `<services' folder>/data/<kind>` */
  data: string
  workspaceId: string
  passwords: Passwords
  /** The folder of the workspace's checkouts. */
  workspaceRoot: string
  /** Runs a script as any command of the workspace, in its checkout; throws with its last words. */
  runScript(path: string, folder: string, signal: AbortSignal, say: (line: string) => void): Promise<void>
  changed(): void
  /** A line for its log, as it comes. */
  printed?(line: string): void
  now(): number
  timeScale: number
  /** For the tests. */
  engine?(kind: SideServiceKind, options: EngineOptions): Engine
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error)).slice(0, 600)

const makeEngine = (kind: SideServiceKind, options: EngineOptions): Engine => (kind === 'postgres' ? new Postgres(options) : kind === 'mysql' ? new MySql(options) : new Redis(options))

export class OneService {
  private engine: Engine | null = null
  /** The version whose files `engine` has. */
  private engineOf = ''
  private about: About | null
  private busy: 'starting' | 'filling' | null = null
  /** Turns that wait or run, after which it runs. */
  private coming = 0
  private failure: string | null = null
  private failedAt = 0
  private queue: Promise<unknown> = Promise.resolve()
  private readonly leases = new Map<string, number>()
  private readonly resting = new Map<string, ReturnType<typeof setTimeout>>()
  private lines: string[] = []
  private isScriptRunning = false
  private crashes: number[] = []
  private work = new AbortController()
  private size = { bytes: 0, at: -SIZE_MS, isAsked: false }
  private isClosed = false

  constructor(private readonly o: OneServiceOptions, public choice: SideServiceChoice) {
    this.about = this.readAbout()
  }

  // What the card shows

  get isRunning(): boolean {
    return this.engine?.isRunning ?? false
  }

  get status(): SideServiceStatus {
    if (!this.choice.isOn) return 'off'
    if (this.busy) return this.busy
    if (this.coming > 0) return 'starting'
    if (this.failure !== null) return 'failed'
    return this.engine?.isRunning ? 'ready' : 'asleep'
  }

  state(): Omit<SideServiceState, 'names' | 'sharesPort'> {
    this.measure()
    const { status } = this
    return {
      ...this.choice, kind: this.o.kind, status, bytes: this.size.bytes, threads: Object.keys(this.about?.threads ?? {}).length,
      ...(status === 'failed' && this.failure ? { reason: this.failure } : {}), ...(this.about?.filled ? { filled: this.about.filled } : {}),
    }
  }

  log(): string[] {
    return [...this.lines]
  }

  /** It has files, also when it is off. */
  get hasData(): boolean {
    return this.about !== null
  }

  // What changes it

  /** What was chosen. Resolves when it is so. `isNew`: somebody did it now, and wants to see it run; at the start of the runner it waits for the first connection. */
  choose(choice: SideServiceChoice, isNew = false): Promise<void> {
    const wasOn = this.choice.isOn
    this.choice = choice
    this.failure = null
    if (!choice.isOn) this.work.abort()
    const isWhole = () => !!this.about?.made && this.about.version === this.choice.version
    // A file that was chosen later, for a database in which nobody made anything
    const wantsFile = () => isNew && this.choice.fill !== '' && this.about!.filled?.path !== this.choice.fill
    const isComing = choice.isOn && (!isWhole() || wantsFile() || (isNew && !wasOn))
    return this.inTurn(async () => {
      if (!this.choice.isOn) return this.engine?.stop()
      if (!isWhole()) return this.up()
      if (isNew && !wasOn) await this.up()
      if (!wantsFile()) return
      await this.up()
      if (await this.engine!.isEmpty()) await this.fillIn()
    }, isComing)
  }

  /** Everything goes, of every thread too; then it is made and filled as at the beginning, if it is on. */
  empty(): Promise<void> {
    this.work.abort()
    this.failure = null
    return this.inTurn(async () => {
      await this.away()
      if (this.choice.isOn) await this.up()
    }, this.choice.isOn)
  }

  /** Where a command connects that works with this database. The server runs, and has it. */
  async socketFor(database: string): Promise<string> {
    // The script that fills it is an ordinary command, and everybody else waits for its end
    if (this.isScriptRunning && database === MAIN_DATABASE && this.engine?.isRunning) return this.engine.socketOf(database)
    if (this.failure !== null && this.o.now() - this.failedAt < FAILED_AGAIN_MS) throw new Error(this.failure)
    const engine = this.engine
    if (this.busy === null && engine?.isRunning && this.isReady(database)) {
      await engine.start(database)
      return engine.socketOf(database)
    }
    return this.inTurn(async () => {
      if (!this.choice.isOn) throw new Error(`${SIDE_SERVICE_NAMES[this.o.kind]} is turned off.`)
      await this.up()
      await this.haveDatabase(database)
      return this.engine!.socketOf(database)
    })
  }

  private isReady(database: string): boolean {
    return !!this.about?.made && this.about.version === this.choice.version && (database === MAIN_DATABASE || this.about.threads[database] === 'ready')
  }

  /** Somebody uses this database until the answer is called. A server that nobody uses for a while ends. */
  lease(database: string): () => void {
    this.leases.set(database, (this.leases.get(database) ?? 0) + 1)
    this.stay(database)
    let isOver = false
    return () => {
      if (isOver) return
      isOver = true
      const left = this.leases.get(database)! - 1
      if (left > 0) return void this.leases.set(database, left)
      this.leases.delete(database)
      this.rest(database)
    }
  }

  private stay(database: string): void {
    clearTimeout(this.resting.get(database))
    this.resting.delete(database)
  }

  private rest(database: string): void {
    this.stay(database)
    const timer = setTimeout(() => {
      this.resting.delete(database)
      void this.inTurn(async () => {
        if (this.leases.has(database) || !this.engine?.isRunning) return
        if (this.leases.size === 0 && this.resting.size === 0) await this.engine.stop()
        else await this.engine.stopOne?.(database)
      }).catch(() => undefined)
    }, SIDE_SERVICE_LIMITS.unusedMs * this.o.timeScale)
    timer.unref?.()
    this.resting.set(database, timer)
  }

  /** The databases of threads that are gone. `named`: those of the threads that there are. */
  async sweep(named: ReadonlySet<string>): Promise<void> {
    const gone = () => Object.keys(this.about?.threads ?? {}).filter(name => !named.has(name) && !this.leases.has(name))
    // A server that sleeps is not started for it
    if (gone().length === 0 || !this.engine?.isRunning) return
    await this.inTurn(async () => {
      for (const name of gone()) {
        if (!this.engine?.isRunning) return
        await this.engine.drop(name)
        delete this.about!.threads[name]
        this.writeAbout()
      }
    })
  }

  /** The runner ends: everything is on the disk. */
  async close(): Promise<void> {
    this.isClosed = true
    this.work.abort()
    for (const database of [...this.resting.keys()]) this.stay(database)
    await this.queue.catch(() => undefined)
    await this.engine?.stop()
  }

  // How it is done

  /** `isComing`: whoever looks at it sees that it starts, from now on. */
  private inTurn<T>(run: () => Promise<T>, isComing = false): Promise<T> {
    if (isComing) this.coming++
    this.o.changed()
    const turn = this.queue.catch(() => undefined).then(async () => {
      if (this.isClosed) throw new Error('The workspace stops.')
      if (this.work.signal.aborted) this.work = new AbortController()
      try {
        return await run()
      } catch (error) {
        if (this.choice.isOn && !this.work.signal.aborted) this.fail(messageOf(error))
        throw error
      } finally {
        this.busy = null
        if (isComing) this.coming--
        this.size.at = -SIZE_MS
        this.o.changed()
      }
    })
    this.queue = turn
    turn.catch(() => undefined)
    return turn
  }

  private fail(why: string): void {
    this.failure = why
    this.failedAt = this.o.now()
    this.say(`Nexgile: ${why}`)
    logEvent('side_services.failed', { kind: this.o.kind, reason: why.slice(0, 300) }, 'error')
  }

  private doing(what: 'starting' | 'filling'): void {
    this.busy = what
    this.o.changed()
  }

  /** The server of the chosen version runs, with whole files. */
  private async up(): Promise<void> {
    for (const version of [this.choice.version, this.about?.version]) {
      if (version && !SIDE_SERVICE_VERSIONS[this.o.kind].all.includes(version)) throw new Error(`This runner has no ${SIDE_SERVICE_NAMES[this.o.kind]} ${version}. Its data stays for the one that has it.`)
    }
    if (this.about && !this.about.made) await this.away()
    if (!this.about) return this.make()
    if (this.about.version !== this.choice.version) return this.goOver()
    if (this.engine?.isRunning) return
    this.doing('starting')
    const at = performance.now()
    const engine = this.engineFor(this.about.version)
    await this.takeOver(engine)
    await engine.start()
    this.isUp(at)
    await this.dropStrangers()
    if (this.about.filling) {
      await engine.emptyMain()
      await this.fillIn()
    }
  }

  /** The files came from another workspace, which knows the passwords. */
  private async takeOver(engine: Engine): Promise<void> {
    const about = this.about!
    if (about.workspaceId === this.o.workspaceId) return
    await engine.setPasswords()
    about.strangers = Object.keys(about.threads)
    about.workspaceId = this.o.workspaceId
    this.writeAbout()
  }

  /** The databases of the other workspace's threads. */
  private async dropStrangers(): Promise<void> {
    const about = this.about!
    for (const name of about.strangers ?? []) {
      await this.engine!.drop(name)
      delete about.threads[name]
    }
    if (!about.strangers) return
    delete about.strangers
    this.writeAbout()
  }

  private isUp(since: number): void {
    this.failure = null
    if (!this.leases.has(MAIN_DATABASE)) this.rest(MAIN_DATABASE)
    const ms = Math.round(performance.now() - since)
    this.say(`Nexgile: ${SIDE_SERVICE_NAMES[this.o.kind]} ${this.about!.version} is ready after ${ms} ms.`)
    logEvent('side_services.started', { kind: this.o.kind, version: this.about!.version, ms })
  }

  private async make(): Promise<void> {
    this.doing('starting')
    const at = performance.now()
    const { version } = this.choice
    this.about = { version, made: false, workspaceId: this.o.workspaceId, threads: {} }
    this.writeAbout()
    rmSync(this.folderOf(version), { recursive: true, force: true })
    await this.engineFor(version).create()
    this.about.made = true
    this.about.filling = this.choice.fill !== ''
    this.writeAbout()
    this.isUp(at)
    if (this.choice.fill) await this.fillIn()
  }

  /** Runs the script. One that stops in the middle leaves the main database empty, and the line where it stopped. */
  private async fillIn(): Promise<void> {
    this.doing('filling')
    const path = this.choice.fill
    const started = performance.now()
    const about = this.about!
    if (!path) {
      about.filling = false
      return this.writeAbout()
    }
    about.filling = true
    this.writeAbout()
    let error: string | undefined
    try {
      const signal = AbortSignal.any([this.work.signal, AbortSignal.timeout(FILL_LIMIT_MS)])
      const { file, folder } = this.find(path)
      this.say(`Nexgile: ${path} fills it.`)
      if (path.endsWith('.sh')) {
        this.isScriptRunning = true
        await this.o.runScript(file, folder, signal, line => this.say(line)).finally(() => { this.isScriptRunning = false })
      } else await this.engine!.fill(file, folder, signal)
    } catch (thrown) {
      // Turned off or emptied meanwhile: whoever did it goes on, and begins with nothing
      this.work.signal.throwIfAborted()
      error = messageOf(thrown)
      this.say(`Nexgile: ${path} did not go through: ${error}`)
      await this.engine!.start()
      await this.engine!.emptyMain()
    }
    about.filled = { path, at: new Date(this.o.now()).toISOString(), ms: Math.round(performance.now() - started), ...(error === undefined ? {} : { error }) }
    about.filling = false
    this.writeAbout()
    logEvent('side_services.filled', { kind: this.o.kind, ms: about.filled.ms, result: error === undefined ? 'ok' : 'failed' })
  }

  /** The file below the workspace's folder, or the same path in one of its checkouts; and that checkout. */
  private find(path: string): { file: string; folder: string } {
    const root = realpathSync(this.o.workspaceRoot)
    const inside = (folder: string) => readdirSync(folder, { withFileTypes: true }).filter(one => one.isDirectory() && !one.name.startsWith('.')).map(one => join(folder, one.name))
    const checkouts = inside(root).flatMap(inside)
    for (const candidate of [join(root, path), ...checkouts.map(folder => join(folder, path))]) {
      if (!existsSync(candidate)) continue
      const file = realpathSync(candidate)
      if (!file.startsWith(root + sep) || !statSync(file).isFile()) break
      const [owner, repository, ...rest] = relative(root, file).split(sep)
      return { file, folder: rest.length > 0 ? join(root, owner!, repository!) : root }
    }
    throw new Error(`There is no file ${path} in the workspace.`)
  }

  /** The data goes over to a server of the version that was chosen. The older files stay until all of it is there. */
  private async goOver(): Promise<void> {
    const about = this.about!
    const from = about.version
    const to = this.choice.version
    const engine = this.engineFor(from)
    const next = (this.o.engine ?? makeEngine)(this.o.kind, this.optionsFor(to))
    if (!next.takeFrom) throw new Error(`${SIDE_SERVICE_NAMES[this.o.kind]} ${from} cannot become ${to}.`)
    this.doing('starting')
    const at = performance.now()
    await this.takeOver(engine)
    await engine.stop()
    rmSync(this.folderOf(to), { recursive: true, force: true })
    try {
      this.say(`Nexgile: the data goes from version ${from} to ${to}.`)
      await next.takeFrom(engine, this.work.signal)
    } catch (error) {
      await Promise.all([next.kill(), engine.stop()])
      rmSync(this.folderOf(to), { recursive: true, force: true })
      this.work.signal.throwIfAborted()
      // As before, with a server that runs
      this.choice = { ...this.choice, version: from }
      throw new Error(`The data stays in version ${from}, because it did not go over to ${to}: ${messageOf(error)}`)
    }
    await engine.stop()
    about.version = to
    this.writeAbout()
    this.engine = next
    this.engineOf = to
    rmSync(this.folderOf(from), { recursive: true, force: true })
    this.isUp(at)
    await this.dropStrangers()
  }

  /** Each thread's own is made once, at its first connection. One that somebody dropped stays away: they may make it again as they like. */
  private async haveDatabase(database: string): Promise<void> {
    const about = this.about!
    const engine = this.engine!
    if (database !== MAIN_DATABASE && about.threads[database] !== 'ready') {
      if (about.threads[database] === 'copying') await engine.drop(database)
      about.threads[database] = 'copying'
      this.writeAbout()
      await engine.copyMain(database, this.work.signal)
      about.threads[database] = 'ready'
      this.writeAbout()
    }
    await engine.start(database)
  }

  private async away(): Promise<void> {
    await this.engine?.kill()
    this.engine = null
    this.engineOf = ''
    this.about = null
    rmSync(this.o.data, { recursive: true, force: true })
  }

  private folderOf(version: string): string {
    return join(this.o.data, version)
  }

  private optionsFor(version: string): EngineOptions {
    const { kind, launch, home, files, passwords } = this.o
    return {
      launch, home, version, data: this.folderOf(version), run: files.run(`${kind}-${version}`), own: files.own, password: passwords.app, adminPassword: passwords.admin,
      say: line => this.say(line), crashed: why => this.crashed(why),
    }
  }

  private engineFor(version: string): Engine {
    if (!this.engine || this.engineOf !== version) {
      this.engine = (this.o.engine ?? makeEngine)(this.o.kind, this.optionsFor(version))
      this.engineOf = version
    }
    return this.engine
  }

  private crashed(why: string): void {
    if (this.isClosed || this.busy) return
    this.fail(why)
    this.o.changed()
    const now = this.o.now()
    this.crashes = [...this.crashes.filter(at => now - at < CRASHES_IN_MS), now]
    if (this.crashes.length > CRASHES_MAX || !this.choice.isOn) return
    this.say('Nexgile: it starts again.')
    void this.inTurn(() => this.up()).catch(() => undefined)
  }

  private say(line: string): void {
    if (!line.trim()) return
    this.o.printed?.(line)
    this.lines.push(line.slice(0, 2_000))
    if (this.lines.length > SIDE_SERVICE_LIMITS.logLines) this.lines = this.lines.slice(-SIDE_SERVICE_LIMITS.logLines)
  }

  private measure(): void {
    const now = performance.now()
    if (this.size.isAsked || now - this.size.at < SIZE_MS) return
    this.size.isAsked = true
    void bytesIn(this.o.data).then((bytes) => {
      const isNews = bytes !== this.size.bytes
      this.size = { bytes, at: performance.now(), isAsked: false }
      if (isNews) this.o.changed()
    })
  }

  private get aboutFile(): string {
    return join(this.o.data, 'about.json')
  }

  private readAbout(): About | null {
    try {
      const read = JSON.parse(readFileSync(this.aboutFile, 'utf8')) as About
      return typeof read.version === 'string' && typeof read.threads === 'object' ? read : null
    } catch {
      return null
    }
  }

  private writeAbout(): void {
    mkdirSync(this.o.data, { recursive: true, mode: 0o700 })
    writeFileSync(`${this.aboutFile}.next`, JSON.stringify(this.about), { mode: 0o600 })
    renameSync(`${this.aboutFile}.next`, this.aboutFile)
  }
}

/** What a folder takes of the disk. Files come and go while it is counted. */
async function bytesIn(folder: string): Promise<number> {
  const entries = await promises.readdir(folder, { withFileTypes: true }).catch(() => [])
  let bytes = 0
  for (const entry of entries) {
    const path = join(folder, entry.name)
    if (entry.isDirectory()) bytes += await bytesIn(path)
    else bytes += ((await promises.stat(path).catch(() => null))?.blocks ?? 0) * 512
  }
  return bytes
}
