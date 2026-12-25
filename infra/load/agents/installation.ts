/**
 * The Runtime as the load scenarios A1 to A3 meet it (SHP-5): the real program, one or several, each in a process of its own, on a new
 * database of a PostgreSQL on this machine, with a signed release and people who have roles. Nothing in it is a double.
 *
 * `AGENTS_LOAD_DATABASE_URL`, or else `TEST_DATABASE_URL`, is the login of an administrator of that PostgreSQL. One on another machine is
 * refused before anything is sent.
 */
import { SQL } from 'bun'
import { mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { testKey, testRelease } from '@nexgile/agent-runtime/releases/testing'
import { addAccessKey, addSignIn, FolderObjects, giveRole, openStore, putPerson, sha256, type Store } from '@nexgile/agent-runtime/store'
import { openConnections } from '@nexgile/agent-runtime/store/testing'
import { readPackage } from '@nexgile/agent-spec/files'
import { KEY_START } from '../../../apps/agent-runtime/src/http/caller.ts'
import { cookieName, newSessionToken } from '../../../apps/agent-runtime/src/sign-in/session.ts'
import type { Behaviour, Books } from './company.ts'

const REPO = resolve(import.meta.dir, '..', '..', '..')
const PACKAGE = join(import.meta.dir, 'package')
export const AREA = 'finance'
const DAY = 86_400_000

export const loadFiles = (): Map<string, Uint8Array> =>
  new Map(readdirSync(PACKAGE, { recursive: true, encoding: 'utf8' }).filter((path) => statSync(join(PACKAGE, path)).isFile()).map((path) => [path.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(PACKAGE, path)))]))

/** The login of an administrator of a PostgreSQL on this machine. The message names the host and never the rest of the address. */
export function ownDatabase(env: Record<string, string | undefined> = process.env): string {
  const given = env.AGENTS_LOAD_DATABASE_URL || env.TEST_DATABASE_URL
  if (!given) throw new Error('Set AGENTS_LOAD_DATABASE_URL or TEST_DATABASE_URL to an administrator\'s login of a PostgreSQL on this machine.')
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
}

export interface Program {
  address: string
  pid: number
  logFile: string
}

function withLogin(url: string, user: string, password: string, database: string): string {
  const changed = new URL(url)
  changed.username = user
  changed.password = password
  changed.pathname = `/${database}`
  return changed.toString()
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

export class Installation {
  readonly programs: Program[] = []
  private readonly children: Bun.Subprocess[] = []
  private readonly after: Array<() => Promise<unknown> | unknown> = []
  private headers!: { program: Record<string, string>; lead: Record<string, string>; operator: Record<string, string> }
  private next = 0

  private constructor(
    readonly folder: string,
    readonly owner: SQL,
    readonly store: Store,
    readonly companyUrl: string,
    readonly databaseName: string,
    readonly eventSecret: string,
    private readonly startOne: () => Promise<void>,
  ) {}

  static async open(options: InstallationOptions = {}): Promise<Installation> {
    const { programs = 1, company = {}, files = loadFiles(), event, connections = 10, processors = [], log = () => {} } = options
    const admin = ownDatabase()
    const folder = mkdtempSync(join(tmpdir(), 'agents-load-'))
    const undo: Array<() => Promise<unknown> | unknown> = [() => rmSync(folder, { recursive: true, force: true })]
    try {
      const name = `nexgile_load_${crypto.randomUUID().slice(0, 8)}`
      const [password, server] = [crypto.randomUUID(), new SQL(admin, { max: 1 })]
      undo.unshift(() => server.close())
      await server.unsafe(`create role ${name} login password '${password}'`)
      undo.unshift(() => server.unsafe(`drop role if exists ${name}`))
      await server.unsafe(`create database ${name}`)
      undo.unshift(() => server.unsafe(`drop database if exists ${name} with (force)`))
      const adminUrl = new URL(admin)
      const ownerUrl = withLogin(admin, adminUrl.username, adminUrl.password, name)

      const around = Bun.spawn(['bun', '--no-env-file', join(import.meta.dir, 'company.ts'), JSON.stringify(company)], { stdin: 'pipe', stdout: 'pipe', stderr: 'inherit', env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '' } })
      undo.unshift(() => (around.kill(), around.exited))
      const first = await around.stdout.getReader().read()
      const { url: companyUrl } = JSON.parse(new TextDecoder().decode(first.value)) as { url: string }

      const key = await testKey('Load')
      writeFileSync(join(folder, 'release-key.pem'), key.trust.public_key)
      mkdirSync(join(folder, 'objects'))
      const env = {
        PATH: process.env.PATH ?? '',
        HOME: process.env.HOME ?? '',
        TMPDIR: process.env.TMPDIR ?? tmpdir(),
        LOAD_DATABASE: withLogin(admin, name, password, name),
        LOAD_DATABASE_OWNER: ownerUrl,
        LOAD_KEY: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64'),
        LOAD_SYSTEM: crypto.randomUUID(),
        LOAD_EVENTS: crypto.randomUUID(),
      }

      const made: { of?: Installation } = {}
      let address = ''
      const startOne = async (): Promise<void> => {
        const installation = made.of!
        const at = installation.programs.length
        const port = await freePort()
        address ||= `http://127.0.0.1:${port}`
        const file = join(folder, `runtime-${at + 1}.yaml`)
        writeFileSync(file, settingsOf({ address, port, companyUrl, connections, event }))
        const logFile = join(folder, `runtime-${at + 1}.log`)
        const out = openSync(logFile, 'w')
        const pin = processors[at] === undefined || process.platform !== 'linux' ? [] : ['taskset', '-c', processors[at]]
        const child = Bun.spawn([...pin, 'bun', '--no-env-file', join(REPO, 'apps/agent-runtime/src/main.ts'), 'run', '--settings', file], { cwd: folder, stdin: 'ignore', stdout: out, stderr: out, env })
        installation.children.push(child)
        await until(`the program ${at + 1} (${logFile})`, async () => {
          if (child.exitCode !== null) throw new Error(`The program ended with ${child.exitCode}: ${readFileSync(logFile, 'utf8').split('\n').slice(-4).join(' ')}`)
          return fetch(`http://127.0.0.1:${port}/health/ready`).then(({ ok }) => ok, () => false)
        })
        installation.programs.push({ address: `http://127.0.0.1:${port}`, pid: child.pid, logFile })
        log(`program ${at + 1} answers on port ${port}${pin.length ? `, on processor ${processors[at]}` : ''}`)
      }

      const owner = new SQL(ownerUrl, { max: 3 })
      undo.unshift(() => owner.close())
      // the tables are made by the first program, so the store is opened after it
      const opening = { store: null as Store | null }
      const lazy = new Proxy({} as Store, { get: (_, of) => Reflect.get(opening.store!, of) as unknown })
      const installation = (made.of = new Installation(folder, owner, lazy, companyUrl, name, env.LOAD_EVENTS, startOne))
      installation.after.push(...undo)
      await startOne()
      opening.store = await openStore({ url: ownerUrl, objects: new FolderObjects(join(folder, 'objects')), allowOwner: true, connections: 2 } as Parameters<typeof openStore>[0])
      installation.after.unshift(() => opening.store!.close())
      await installation.people(address)
      await installation.release(await testRelease(key, { files }), files)
      while (installation.programs.length < programs) await startOne()
      return installation
    } catch (err) {
      for (const one of undo) await one()
      throw err
    }
  }

  /** One more program on the same database. */
  async addProgram(): Promise<void> {
    await this.startOne()
  }

  /** Ends one program at once, as a machine does that loses its power. The others go on. */
  async kill(at: number): Promise<void> {
    const [gone] = this.programs.splice(at, 1)
    const child = this.children.find(({ pid }) => pid === gone!.pid)!
    child.kill('SIGKILL')
    await child.exited
  }

  private async people(address: string): Promise<void> {
    const { store } = this
    const at = new Date()
    const person = async (id: string, roles: string[]): Promise<Record<string, string>> => {
      const token = newSessionToken()
      await store.asAdministrator(async (tx) => {
        await putPerson(tx, { id, issuer: 'https://id.example.com', subject: id, email: `${id}@acme.test`, name: id, at })
        await addSignIn(tx, { id: `sign-in-${id}`, personId: id, tokenHash: sha256(token), groups: [], refreshToken: null, at, endsAt: new Date(at.getTime() + 30 * DAY) })
      })
      await store.inArea(AREA, async (tx) => {
        for (const role of roles) await giveRole(tx, { personId: id, role, by: 'load', at })
      })
      return { cookie: `${cookieName({ secure: false, origin: address })}=${token}`, origin: address }
    }
    const [operator, lead] = [await person('otto', ['operator', 'administrator']), await person('lea', ['finance-lead'])]
    const key = `${KEY_START}${newSessionToken()}`
    await store.inArea(AREA, (tx) => addAccessKey(tx, { id: 'load', name: 'load', hash: sha256(key), start: key.slice(0, 10), role: 'operator', by: 'otto', at, endsAt: new Date(at.getTime() + 30 * DAY) }))
    this.headers = { operator, lead, program: { authorization: `Bearer ${key}` } }
  }

  private async release(archive: Uint8Array, files: ReadonlyMap<string, Uint8Array>): Promise<void> {
    const installed = await this.call('operator', 'POST', '/releases', archive)
    if (installed.status !== 201) throw new Error(`The release was not installed: ${JSON.stringify(installed.body)}`)
    const read = readPackage(files)
    if (!read.ok) throw new Error('The package of the load test has mistakes.')
    await openConnections(this.store, AREA, read.package.model)
    const active = await this.call('operator', 'POST', `/releases/${(installed.body as { release: { id: string } }).release.id}/activate`, { reason: 'The load test.' })
    if (active.status !== 200) throw new Error(`The release was not activated: ${JSON.stringify(active.body)}`)
  }

  /** A request to the area, to the programs in turn. */
  async call(who: 'program' | 'lead' | 'operator', method: string, path: string, body?: unknown): Promise<{ status: number; body: unknown }> {
    const { address } = this.programs[this.next++ % this.programs.length]!
    const isFile = body instanceof Uint8Array
    const response = await fetch(`${address}/api/v1/areas/${AREA}${path}`, {
      method,
      headers: { ...this.headers[who], ...(body === undefined ? {} : { 'content-type': isFile ? 'application/gzip' : 'application/json' }) },
      ...(body === undefined ? {} : { body: isFile ? (body as Uint8Array<ArrayBuffer>) : JSON.stringify(body) }),
      signal: AbortSignal.timeout(60_000),
    })
    return { status: response.status, body: await response.json().catch(() => null) }
  }

  books = async (): Promise<Books> => (await fetch(`${this.companyUrl}/_books`)).json() as Promise<Books>

  async set(behaviour: Partial<Behaviour>): Promise<void> {
    await fetch(`${this.companyUrl}/_set`, { method: 'POST', body: JSON.stringify(behaviour) })
  }

  /** Ends everything, and takes the database and the folder away. */
  async close(): Promise<void> {
    for (const child of this.children) child.kill('SIGTERM')
    await Promise.all(this.children.map((child) => Promise.race([child.exited, Bun.sleep(40_000).then(() => child.kill('SIGKILL'))])))
    for (const one of this.after) await one()
  }
}

function settingsOf({ address, port, companyUrl, connections, event }: { address: string; port: number; companyUrl: string; connections: number; event?: string }): string {
  return `address: ${address}
listen: 127.0.0.1:${port}
database:
  url: { env: LOAD_DATABASE }
  ownerUrl: { env: LOAD_DATABASE_OWNER }
  connections: ${connections}
objects: { folder: ./objects }
encryptionKeys:
  - { id: load, key: { env: LOAD_KEY } }
signIn:
  # nobody signs in through it: the sessions of the load test stand in the database
  issuer: https://sign-in.example.com
  clientId: agents
network: { noProxy: [127.0.0.1, localhost] }
models:
  exchangeRates: { EUR: "1.10" }
  connections:
    fixed: { kind: openai-compatible, address: ${companyUrl}/model/v1, key: none }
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
      ledger: { kind: http, settings: { url: "${companyUrl}/ledger", sign_in: bearer }, secret: { env: LOAD_SYSTEM } }
      archive: { kind: http, settings: { url: "${companyUrl}/archive", sign_in: bearer }, secret: { env: LOAD_SYSTEM } }
${event === undefined ? '' : `    events:\n      ${event}: { secret: { env: LOAD_EVENTS } }\n`}    roles:
      administrator: { people: [otto@acme.test] }
`
}
