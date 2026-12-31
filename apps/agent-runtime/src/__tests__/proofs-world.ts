/** An installation with a database, indexes, models and services that look at texts, for "Check everything" of each (RDY-4): what a page asks, and what stands over there afterwards. */
import type { ProofKind } from '@nexgile/agent-runtime/proof'
import { CONTEXT_TO_PROVE, MADE_UP_KEY, modelThatDoesAllWell, startContentVendors, startVendors } from '@nexgile/agent-runtime/testing'
import { SQL } from 'bun'
import { startQdrant } from '../../../../infra/dev/fake-indexes/index.ts'
import type { Program, ProgramOptions } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { type OwnProcess, startProcess } from './own-process.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'
import { until } from './test-runs.ts'

const KEY = 'Key-MARKER-of-the-store'

/** A database with nothing in it, and a login that may only read. The script of a page names the same schema each time, so each test has one of its own. */
interface OwnDatabase {
  settings: { user: string }
  password: string
  /** Has the administrator of the server run something. */
  run(statement: string): Promise<unknown>
  close(): Promise<void>
}
async function openDatabase(): Promise<OwnDatabase> {
  const url = new URL(process.env.TEST_DATABASE_URL!)
  const server = new SQL(url.href, { max: 1 })
  const own = crypto.randomUUID().slice(0, 8)
  const [user, database, password] = [`nexgile_check_reader_${own}`, `nexgile_proof_${own}`, `Px9!${crypto.randomUUID()}`]
  await server.unsafe(`create database ${database}`)
  url.pathname = `/${database}`
  const admin = new SQL(url.href, { max: 1 })
  await admin.unsafe(`create role ${user} login password '${password}'`)
  return {
    settings: { system: 'postgresql', host: url.hostname, port: Number(url.port || 5432), database, tls: 'off', user, time_zone: 'Europe/Berlin' } as { user: string }, password,
    run: (statement) => admin.unsafe(statement),
    async close() {
      await admin.end()
      await server.unsafe(`drop database ${database} with (force)`)
      await server.unsafe(`drop role ${user}`)
      await server.end()
    },
  }
}
/** What a check may ask for. */
export interface Given {
  makes?: boolean
  costs?: boolean
  schema?: string | null
}
type More = { by?: TestCaller; area?: string; program?: Program }

export class ProofsWorld {
  t!: TestInstallation
  program!: Program
  ada!: TestCaller
  database!: OwnDatabase
  store!: Awaited<ReturnType<typeof startQdrant>>
  vendors!: Awaited<ReturnType<typeof startVendors>>
  services!: Awaited<ReturnType<typeof startContentVendors>>
  private text = ''

  /** `finance` is there for tests, `sales` for real work. Both have the same connections: `shop`, a database, and three indexes. `handbooks` and `notes` are the Runtime's own to make, `notes` for real work, and `library` is one of the company, which it only reads. */
  static async open(options: ProgramOptions = {}): Promise<ProofsWorld> {
    const world = new ProofsWorld()
    ;[world.database, world.store, world.vendors, world.services] = await Promise.all([openDatabase(), startQdrant({ key: KEY }), startVendors(), startContentVendors()])
    world.vendors.otherwise = modelThatDoesAllWell
    const its = JSON.stringify(world.database.settings)
    const index = (more: object, isForTests: boolean): string => JSON.stringify({ kind: 'index', settings: { store: 'qdrant', url: world.store.url, tls: 'off', sign_in: 'key', ...more }, secret: { env: 'STORE_KEY' }, ...(isForTests && { test: true }) })
    const lines = (isForTests: boolean): string => `    connections:
      shop: { kind: sql, settings: ${its}, secret: { env: SHOP_PASSWORD } }
      handbooks: ${index({ base: 'handbook', use: 'write' }, isForTests)}
      notes: ${index({ base: 'notes', use: 'write' }, false)}
      library: ${index({ base: 'library', use: 'read', index: 'none-there', fields: { text: 'content' }, open_to_all: { reason: 'Everybody reads the library.' } }, false)}\n`
    const model = `{ connection: cloud, model: good-model, sees: true, contextTokens: ${CONTEXT_TO_PROVE}, maxOutputTokens: 1000, prices: { input: "3.00", output: "15.00" } }`
    world.t = await createInstallation((text) => (world.text = `${withFeatures('connections', 'knowledge', 'outside_index', 'models')(text)
      .replace(/^( {2}finance:\n)/m, `$1    forTests: true\n${lines(true)}`)
      .replace(/^( {2}sales:\n)/m, `$1${lines(false)}`)}checks:
  safety: { kind: azure-content-safety, name: Content Safety, url: "${world.services.address}", access: { key: { env: SAFETY_KEY } }, seconds: 5 }
models:
  connections:
    cloud: { kind: anthropic, address: '${world.vendors.address}', key: { env: MODEL_KEY } }
    meanings: { kind: openai-compatible, address: "${world.vendors.address}/v1", key: { env: MODEL_KEY } }
  areas:
    finance: { main: ${model}, embedding: { connection: meanings, model: text-embedding-3-small, dimensions: 256 } }
    sales: { main: ${model} }
`))
    Object.assign(world.t.env, world.env)
    world.program = await world.start(options)
    world.ada = await addPerson(world.program, 'Ada', { finance: ['administrator'], sales: ['administrator'] })
    return world
  }
  private get env(): Record<string, string> {
    return { STORE_KEY: KEY, SHOP_PASSWORD: this.database.password, MODEL_KEY: 'made-up-key-of-a-model', SAFETY_KEY: MADE_UP_KEY }
  }
  /** Another program of the same installation. */
  start(options: ProgramOptions = {}): Promise<Program> {
    return this.t.start({ checksWith: this.services.fetch, ...options, env: { ...this.t.env, ...this.env } })
  }
  /** The same as a process of its own, which a test can kill. */
  ownProcess(): Promise<OwnProcess> {
    return startProcess({ env: { ...this.t.env, ...this.env }, folder: this.t.folder }, this.text)
  }
  async drop(): Promise<void> {
    await this.t?.drop()
    await this.database?.close()
    await Promise.all([this.store?.close(), this.vendors?.close(), this.services?.close()])
  }

  path = (kind: ProofKind, name: string, area = 'finance') => `/api/v1/areas/${area}/checks-of-everything/${kind}/${name}`
  ask = (method: string, kind: ProofKind, name: string, more = '', body?: unknown, { by = this.ada, area = 'finance', program = this.program }: More = {}): Promise<{ status: number; body: any }> => call(program, by, method, `${this.path(kind, name, area)}${more}`, body)
  async begin(kind: ProofKind, name: string, { id = crypto.randomUUID(), place, ...given }: Given & { id?: string; place?: string | null } = {}, more: More = {}): Promise<{ id: string; status: number; body: any }> {
    const typed = place === undefined && given.makes ? (await this.look(kind, name, more)).can.place : (place ?? null)
    return { id, ...(await this.ask('POST', kind, name, '', { id, given, place: typed }, more)) }
  }
  async look(kind: ProofKind, name: string, more: More = {}): Promise<any> {
    return (await this.ask('GET', kind, name, '', undefined, more)).body
  }
  /** Until nothing is done any more. */
  async over(kind: ProofKind, name: string, withinMs = 90_000, more: More = {}): Promise<any> {
    let last: any
    await until(`the check of ${name} is over`, async () => ((last = (await this.look(kind, name, more)).last), last !== null && !['open', 'leaving'].includes(last.state)), withinMs)
    return last
  }
  async whole(kind: ProofKind, name: string, given: Given = {}, more: More = {}): Promise<any> {
    const { status, body } = await this.begin(kind, name, given, more)
    if (status !== 200) throw new Error(`${status} ${JSON.stringify(body)}`)
    return this.over(kind, name, 90_000, more)
  }

  /** What an administrator of the database does with the script of the page. */
  async tables(isThere = true): Promise<string> {
    const { script } = (await this.look('database', 'shop')).can
    for (const statement of isThere ? script.make : script.drop) await this.database.run(statement)
    return script.schema
  }
  /** The names of what is in the store of the indexes. */
  async there(): Promise<string[]> {
    const said = (await (await fetch(`${this.store.url}/collections`, { headers: { 'api-key': KEY } })).json()) as { result: { collections: Array<{ name: string }> } }
    return said.result.collections.map(({ name }) => name)
  }
  /** All that the program has kept, and all that it has written down. */
  async kept(): Promise<string> {
    const tables = (await this.t.owner`select tablename as name from pg_tables where schemaname = 'public'`) as Array<{ name: string }>
    const rows = await Promise.all(tables.map(({ name }) => this.t.owner.unsafe(`select * from "${name}"`)))
    return JSON.stringify([rows, this.t.lines])
  }
}
/** The steps that are not simply there and right, and why. */
export const openOnes = ({ now }: { now: { results: Array<{ step: string; about: string | null; state: string; why: string | null; because: string | null }> } }): Record<string, string> =>
  Object.fromEntries(now.results.filter(({ state }) => state !== 'works').map(({ step, about, state, why, because }) => [about === null ? step : `${step} ${about}`, why ?? `${state} ${because ?? ''}`.trim()]))
