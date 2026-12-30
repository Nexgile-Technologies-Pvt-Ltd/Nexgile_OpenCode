/**
 * A Runtime that one scenario has for itself, because it kills it, takes its database away or brings an older one back. It is the real program,
 * as prepare.ts starts it for the others, with a database, a folder and an address of its own, and with one program or several behind that
 * address. Everything of it is gone when the scenario is over.
 */
import { SQL } from 'bun'
import { closeSync, copyFileSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { connect, createServer, type Server, type Socket } from 'node:net'
import { join } from 'node:path'
import { agentsPorts, CONNECTION_SECRETS, RELEASE_KEY_FILE, RUNTIME_KEY_FILE, RUNTIME_LOGIN, signInClient } from '../../scripts/agents-dev.ts'
import { CLUSTER_USER, clusterUrl, connectOnly, ensureDatabases } from '../../scripts/agents-dev/cluster.ts'
import { listenSomewhere } from './line.ts'
import { areaPath, eventsOf, releaseTo, runToEnd, Visitor, type RunPage } from './runtime.ts'
import { must, same, short } from './scenario.ts'
import { ROOT, type TextFile } from './studio.ts'

const DATA = join(ROOT, 'infra/.data')
const MAIN = join(ROOT, 'apps/agent-runtime/src/main.ts')
const ports = agentsPorts(process.env, null)
const HOST = '127.0.0.1'

export async function freePort(): Promise<number> {
  const server = createServer(), port = await listenSomewhere(server)
  await new Promise((resolve) => server.close(resolve))
  return port
}

/** What stands before several programs in a company: a new connection goes to one that answers. A connection to one that dies is cut. */
export class Front {
  readonly #open = new Set<Socket>()
  /** Programs that get no new connection, because they are being replaced. */
  readonly out = new Set<number>()
  #turn = 0
  private constructor(readonly server: Server, readonly port: number) {}
  static async before(targets: readonly number[]): Promise<Front> {
    const made: { front?: Front } = {}
    const server = createServer((socket) => made.front!.#enter(socket, targets))
    return (made.front = new Front(server, await listenSomewhere(server)))
  }
  #enter(socket: Socket, targets: readonly number[], left = targets.length): void {
    this.#open.add(socket)
    socket.on('error', () => {}).on('close', () => this.#open.delete(socket))
    const next = (tries: number): void => {
      if (tries === 0) return void socket.destroy()
      const port = targets[this.#turn++ % targets.length]!
      if (this.out.has(port)) return next(tries - 1)
      const other = connect(port, HOST), failed = () => next(tries - 1)
      other.once('error', failed).once('connect', () => {
        other.off('error', failed).on('error', () => {})
        other.on('close', () => socket.destroy())
        socket.on('close', () => other.destroy())
        socket.pipe(other).pipe(socket)
      })
    }
    next(left)
  }
  async close(): Promise<void> {
    for (const socket of this.#open) socket.destroy()
    await new Promise((resolve) => this.server.close(resolve))
  }
}

export interface OwnOptions {
  /** How many programs work on the one database. */
  programs?: number
  /** The ports at which the Runtime finds these, when it is not where they really are: that of a line to them (line.ts). */
  database?: number
  finance?: number
  model?: number
  /** Without it the Runtime knows of no Studio. */
  studio?: number
  /** The area is for real work and not for tests, so a release needs a report. */
  isReal?: boolean
  /** More lines for the settings file, or other ones. */
  settings?: (text: string) => string
}

export class OwnRuntime {
  readonly #programs: Array<{ port: number; running: Bun.Subprocess | null }> = []
  readonly #visitors = new Map<string, Promise<Visitor>>()
  readonly log: string
  private constructor(readonly name: string, readonly folder: string, readonly options: OwnOptions, readonly front: Front) {
    this.log = join(folder, 'runtime.log')
  }

  get url(): string {
    return `http://${HOST}:${this.front.port}`
  }

  static async make(options: OwnOptions = {}): Promise<OwnRuntime> {
    const parent = join(DATA, 'scenarios/own')
    mkdirSync(parent, { recursive: true })
    const folder = mkdtempSync(join(parent, 'r-'))
    const name = `scenario_own_${folder.slice(-6).toLowerCase()}_${process.pid}`
    const targets = await Promise.all(Array.from({ length: options.programs ?? 1 }, freePort))
    const made = new OwnRuntime(name, folder, options, await Front.before(targets))
    made.#programs.push(...targets.map((port) => ({ port, running: null })))
    await ensureDatabases(ports.postgres, [name])
    await connectOnly(ports.postgres, name, [RUNTIME_LOGIN])
    for (const { port } of made.#programs) writeFileSync(made.#settings(port), (options.settings ?? String)(made.#text(port)))
    return made
  }

  readonly #settings = (port: number): string => join(this.folder, `runtime-${port}.yaml`)
  #client() {
    const client = signInClient(readFileSync(join(DATA, 'logs/agents-signin.log'), 'utf8'))
    must(client, 'agents:dev does not run: its sign-in named no client')
    return client
  }

  #text(port: number): string {
    const { finance = ports.business, model = ports.model, studio } = this.options
    const model1 = (name: string) => `{ connection: main, model: ${name}, prices: { input: "0", output: "0" } }`
    return `address: ${this.url}
listen: ${HOST}:${port}
database: { url: { env: OWN_DATABASE_URL }, ownerUrl: { env: OWN_OWNER_URL } }
objects: { folder: ./objects }
encryptionKeys: [{ id: dev-1, key: { file: ${join(DATA, RUNTIME_KEY_FILE)} } }]
signIn: { issuer: http://${HOST}:${ports.signIn}, clientId: ${this.#client().id}, clientSecret: { env: OWN_CLIENT_SECRET } }
mail: { folder: ./mail }
network: { noProxy: [${HOST}, localhost] }
${studio ? `studio: { address: http://${HOST}:${studio}, orders: [releases] }\n` : ''}releases:
  keys:
    - { name: This machine, publicKey: { file: ${join(DATA, RELEASE_KEY_FILE)}.pub } }
models:
  exchangeRates: { EUR: "1.10" }
  connections:
    main: { kind: openai-compatible, address: http://${HOST}:${model}/v1, key: none }
  areas:
    work: { main: ${model1('scripted')}, reserve: ${model1('scripted-reserve')} }
areas:
  work:
    name: Work
    timeZone: Europe/Berlin
    forTests: ${!this.options.isReal}
    roles: { administrator: { people: [owner@acme.test] }, operator: { people: [owner@acme.test, admin@acme.test] }, approver: { people: [owner@acme.test] }, finance-lead: { people: [owner@acme.test] }, finance-head: { people: [admin@acme.test] } }
    connections: { ledgerly: { kind: http, settings: { url: http://${HOST}:${finance}/ledgerly, sign_in: { header: X-Api-Key } }, secret: { env: AGENTS_LEDGERLY_KEY } } }
`
  }

  #env(): Record<string, string | undefined> {
    const at = this.options.database ?? ports.postgres
    return { ...process.env, ...CONNECTION_SECRETS, OWN_CLIENT_SECRET: this.#client().secret, OWN_DATABASE_URL: clusterUrl(at, this.name, RUNTIME_LOGIN), OWN_OWNER_URL: clusterUrl(at, this.name) }
  }

  /** Starts a program and comes back when it answers. Gives the milliseconds that it took. */
  async start(which = 0): Promise<number> {
    const program = this.#programs[which]!, started = performance.now()
    must(!program.running, 'this program works already')
    const log = openSync(this.log, 'a')
    program.running = Bun.spawn({ cmd: [process.execPath, '--no-env-file', MAIN, 'run', '--settings', this.#settings(program.port)], cwd: ROOT, env: this.#env(), stdin: 'ignore', stdout: log, stderr: log })
    closeSync(log)
    while (!(await this.ready(which))) {
      must(program.running.exitCode === null, `the program ended with ${program.running.exitCode}: ${this.lastLines()}`)
      must(performance.now() - started < 90_000, `the program was not ready after 90 seconds: ${this.lastLines()}`)
      await Bun.sleep(100)
    }
    return performance.now() - started
  }
  readonly ready = (which = 0): Promise<boolean> => fetch(`http://${HOST}:${this.#programs[which]!.port}/health/ready`, { signal: AbortSignal.timeout(5_000) }).then(({ ok }) => ok, () => false)
  /** What the program says of each of its parts: `ok`, `full` or `down`. */
  readonly parts = async (which = 0): Promise<Record<string, string>> => {
    const answer = await fetch(`http://${HOST}:${this.#programs[which]!.port}/health/ready`, { signal: AbortSignal.timeout(5_000) })
    return ((await answer.json()) as { parts: Record<string, string> }).parts
  }
  readonly works = (which = 0): boolean => this.#programs[which]!.running?.exitCode === null
  readonly pid = (which = 0): number => this.#programs[which]!.running!.pid
  /** Why a program ended stands between the lines of its log, and the other program writes there too. */
  #newest(): string {
    const lines = readFileSync(this.log, 'utf8').trim().split('\n').slice(-60), said = lines.filter((line) => line.trim() !== '' && !line.startsWith('{"time":') && !line.startsWith('Bun v'))
    return (said.length > 0 ? said : lines).slice(-6).join(' | ')
  }
  readonly lastLines = (most = 600): string => short(this.#newest(), most)

  /** What a power cut does to a program: it is gone in the middle of whatever it does. */
  async kill(which = 0): Promise<void> {
    const { running } = this.#programs[which]!
    running?.kill('SIGKILL')
    await running?.exited
    this.#programs[which]!.running = null
  }
  /** What an update does to it: it is told to stop, and may bring to an end what it does. */
  async stop(which = 0): Promise<{ code: number; ms: number }> {
    const { running } = this.#programs[which]!, started = performance.now()
    must(running, 'this program does not work')
    running.kill('SIGTERM')
    const code = await running.exited
    this.#programs[which]!.running = null
    return { code, ms: performance.now() - started }
  }

  /** Replaces a program as a cluster does: it gets no new connection, is told to stop, and another one comes in its place. */
  async replace(which: number): Promise<void> {
    const { port } = this.#programs[which]!
    this.front.out.add(port)
    await Bun.sleep(1_000)
    same((await this.stop(which)).code, 0, 'the code at the end of a program that is replaced')
    await this.start(which)
    this.front.out.delete(port)
  }

  /** A command of the program, such as `recovery status`, with what it wrote. */
  async command(...args: string[]): Promise<{ code: number; text: string }> {
    const run = Bun.spawn({ cmd: [process.execPath, '--no-env-file', MAIN, ...args, '--settings', this.#settings(this.#programs[0]!.port)], cwd: ROOT, env: this.#env(), stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' })
    const [out, err] = await Promise.all([new Response(run.stdout).text(), new Response(run.stderr).text()])
    return { code: await run.exited, text: `${out}${err}` }
  }

  readonly settingsText = (): string => readFileSync(this.#settings(this.#programs[0]!.port), 'utf8')
  /** What must never be written down anywhere: the key of the finance system, the login of the database and the secret of the sign-in. */
  readonly secrets = (): string[] => [CONNECTION_SECRETS.AGENTS_LEDGERLY_KEY, this.#env().OWN_DATABASE_URL!, this.#client().secret]
  /** Starts the program with other settings, as somebody does who has made a mistake in them. */
  async tryStart(text: string): Promise<{ code: number; text: string; ms: number }> {
    const file = join(this.folder, `tried-${crypto.randomUUID()}.yaml`), started = performance.now()
    writeFileSync(file, text)
    const run = Bun.spawn({ cmd: [process.execPath, '--no-env-file', MAIN, 'run', '--settings', file], cwd: ROOT, env: this.#env(), stdin: 'ignore', stdout: 'pipe', stderr: 'pipe', timeout: 20_000, killSignal: 'SIGKILL' })
    const [out, err] = await Promise.all([new Response(run.stdout).text(), new Response(run.stderr).text()])
    return { code: await run.exited, text: `${out}${err}`, ms: performance.now() - started }
  }

  visitor(email = 'owner@acme.test'): Promise<Visitor> {
    if (!this.#visitors.has(email)) this.#visitors.set(email, new Visitor(email, this.url).signIn())
    return this.#visitors.get(email)!
  }
  /** After a restore everybody has to sign in again. */
  readonly forgetVisitors = (): void => this.#visitors.clear()
  readonly install = (files: readonly TextFile[], report?: Uint8Array): Promise<string> => releaseTo('work', files, this.visitor(), report)
  readonly run = async (id: string): Promise<RunPage> => (await this.visitor()).take<RunPage>(areaPath('work', `/runs/${id}`))
  readonly toEnd = (id: string, limitMs?: number): Promise<RunPage> => runToEnd('work', id, limitMs, this.visitor())
  readonly events = (id: string) => eventsOf('work', id, this.visitor())
  /**
   * Begins a run as a program of a company does that has to be sure: when nobody answers, it asks once more. The case has the same key, so
   * that is no second run.
   */
  async begin(workflow: string, input: Record<string, unknown>, limitMs = 120_000): Promise<string> {
    // not the one who says yes in the scenarios: nobody decides about what they began
    const by = await this.visitor('admin@acme.test')
    for (const end = Date.now() + limitMs; ;) {
      const said = await by.ask<{ runId: string }>(areaPath('work', `/workflows/${workflow}/runs`), { method: 'POST', body: { input } }).catch(() => null)
      if (said && said.status < 300) return said.body.runId
      must(said === null || said.status >= 500 || said.status === 429, `starting ${workflow} answered ${said?.status} ${short(said?.text)}`)
      must(Date.now() < end, `${workflow} could not be started in ${limitMs / 1000} seconds: ${said ? `${said.status} ${short(said.text)}` : 'nobody answered'}`)
      await Bun.sleep(250)
    }
  }

  sql<T = any>(text: string): Promise<T[]> {
    const client = new SQL({ url: clusterUrl(ports.postgres, this.name), max: 1 })
    return (client.unsafe(text) as Promise<T[]>).finally(() => client.end())
  }

  readonly #tool = async (file: string, to: 'save' | 'load'): Promise<void> => {
    const place = ['--host', HOST, '--port', String(ports.postgres), '--username', CLUSTER_USER, '--dbname', this.name]
    const run = Bun.spawn({ cmd: to === 'save' ? ['pg_dump', '--format', 'custom', '--compress', '0', ...place] : ['pg_restore', '--exit-on-error', ...place], env: { PATH: process.env.PATH }, stdin: to === 'load' ? Bun.file(file) : 'ignore', stdout: to === 'save' ? Bun.file(file) : 'ignore', stderr: 'pipe' })
    const said = await new Response(run.stderr).text()
    must((await run.exited) === 0, `the copy of the database: ${short(said)}`)
  }
  /** A copy of the whole database, as a company keeps one, and the way back to it. It is not packed, so what is in it can be searched. */
  async backup(): Promise<string> {
    const file = join(this.folder, `copy-${Date.now()}.dump`)
    await this.#tool(file, 'save')
    return file
  }
  async restore(file: string): Promise<void> {
    await this.#drop()
    await ensureDatabases(ports.postgres, [this.name])
    await connectOnly(ports.postgres, this.name, [RUNTIME_LOGIN])
    await this.#tool(file, 'load')
  }
  async #drop(): Promise<void> {
    const client = new SQL({ url: clusterUrl(ports.postgres, 'postgres'), max: 1 })
    await client.unsafe(`DROP DATABASE IF EXISTS "${this.name}" WITH (FORCE)`).finally(() => client.end())
  }

  async close(): Promise<void> {
    await Promise.all(this.#programs.map((_, which) => this.kill(which)))
    await this.front.close()
    await this.#drop()
    rmSync(this.folder, { recursive: true, force: true })
  }
}

/** Each program takes up to 21 connections, and the PostgreSQL of agents:dev gives 100, of which its own Runtime and that of prepare.ts have their part. */
const PROGRAMS_AT_ONCE = 3
let programs = 0
const waiting: Array<() => void> = []

/** Gives a scenario a Runtime of its own, and takes it away again. When the scenario fails, its log stays. */
export async function withOwn<T>(options: OwnOptions, work: (own: OwnRuntime) => Promise<T>): Promise<T> {
  const count = options.programs ?? 1
  while (programs + count > PROGRAMS_AT_ONCE) await new Promise<void>((resolve) => waiting.push(resolve))
  programs += count
  try {
    return await alone(options, work)
  } finally {
    programs -= count
    for (const next of waiting.splice(0)) next()
  }
}
async function alone<T>(options: OwnOptions, work: (own: OwnRuntime) => Promise<T>): Promise<T> {
  const own = await OwnRuntime.make(options)
  let ok = false
  try {
    const answer = await work(own)
    ok = true
    return answer
  } finally {
    if (!ok) copyFileSync(own.log, join(DATA, `logs/scenarios-own-runtime-${own.name}.log`))
    await own.close()
  }
}
