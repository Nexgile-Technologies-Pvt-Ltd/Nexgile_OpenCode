/**
 * The example "figures", an agent that is asked about tables (DAT-5), with the rows of the made-up company in a PostgreSQL of their own, and a login that can
 * only read. Its model is made up and follows a script (`helpdesk.ts`).
 */
import { SQL } from 'bun'
import { systemClock } from '@nexgile/agent-runtime/clock'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import { exampleFiles } from '@nexgile/agent-runtime/releases/testing'
import { FIGURES_TODAY, type FigureRows, figureRows, figureStatements } from '@nexgile/agent-runtime/testing'
import { createTestDatabase, type TestDatabase } from '@nexgile/db/src/testing.ts'
import type { Program } from '../program.ts'
import { addPerson } from './callers.ts'
import { HelpdeskWorld, type Says, Talker } from './helpdesk.ts'
import { installedRelease } from './installed-release.ts'
import { withFeatures } from './test-program.ts'

export const FIGURES = { package: 'figures', agent: 'figures' }
const SECRET = 'FIGURES_WAREHOUSE'

/** Goes on like that of the machine, on a day on which the entries of the example hold: the last order is of the day before. */
export const figuresClock = (at = `${FIGURES_TODAY}T09:00:00Z`): Clock => {
  const ahead = Date.parse(at) - Date.now()
  return {
    now: () => new Date(Date.now() + ahead),
    waitUntil: (time, signal) => systemClock.waitUntil(new Date(time.getTime() - ahead), signal),
  }
}

/** What the model says to a question: the query, and with its answer in hand a sentence. */
export const asks = (query: string, says = 'Here it is [source 1].') => ({ answers }: { answers: string[] }): Says => (answers.length === 0 ? { tool: 'ask-figures', input: { query } } : says)

/** The company with its model, whatever keeps its rows. */
export abstract class Figures {
  /** Its model, and what it has heard. */
  readonly desk = new HelpdeskWorld()
  constructor(/** What nobody may read anywhere. */ readonly password: string, readonly rows: FigureRows) {}

  /** The server that keeps them, and what a connection of an area says beside it. */
  abstract get address(): { host: string; port: number }
  protected abstract get place(): { system: string; database: string; user: string }
  protected abstract drop(): Promise<void>

  get env(): Record<string, string> {
    return { [SECRET]: this.password }
  }
  get connection(): string {
    const [{ system, database, user }, { host, port }] = [this.place, this.address]
    return `warehouse: { kind: sql, settings: { system: ${system}, host: "${host}", port: ${port}, database: ${database}, user: ${user}, tls: "off" }, secret: { env: ${SECRET} } }`
  }

  /** The settings of an area with these tables and the made-up model, and with the parts switched on. */
  settings = (text: string): string => {
    const model = '{ connection: own, model: made-up, prices: { input: "3.00", output: "15.00" } }'
    return this.settingsWith(text, `models:\n  exchangeRates: { EUR: "1.10" }\n  connections:\n    own: { kind: openai-compatible, address: "${this.desk.origin}/v1", key: none }\n  areas:\n    finance: { main: ${model} }\n`)
  }
  /** `models`: that part of the settings, with other models. */
  settingsWith(text: string, models: string): string {
    return `${withFeatures('chat', 'connections', 'questions')(text).replace('    roles:\n      administrator: { people: [owner@acme.test] }\n', `    connections:\n      ${this.connection}\n$&`)
    }${models}network: { noProxy: [127.0.0.1] }\n`
  }

  async stop(): Promise<void> {
    await this.desk.stop()
    await this.drop()
  }
}

export class FiguresWorld extends Figures {
  private constructor(readonly database: TestDatabase, readonly admin: SQL, readonly reader: string, password: string, rows: FigureRows) { super(password, rows) }

  static async open({ orders = 300 } = {}): Promise<FiguresWorld> {
    const database = await createTestDatabase({ migrate: false, report: false })
    const admin = new SQL(database.url, { max: 4 })
    const reader = `figures_reader_${crypto.randomUUID().slice(0, 8)}`
    const password = crypto.randomUUID()
    const rows = figureRows(orders)
    await admin.unsafe(`create role ${reader} login password '${password}'; create schema trade; create schema care; grant usage on schema trade, care to ${reader}`)
    const quoted = (name: string): string => `"${name}"`
    for (const statement of figureStatements('postgresql', rows, (table) => (table === 'complaint' ? 'care.complaints' : `trade.${table.replace('-', '_')}s`), quoted)) await admin.unsafe(statement)
    await admin.unsafe(`grant select on all tables in schema trade, care to ${reader}; analyze`)
    return new FiguresWorld(database, admin, reader, password, rows)
  }

  get address(): { host: string; port: number } {
    const { hostname, port } = new URL(this.database.url)
    return { host: hostname.replace(/^\[|\]$/g, ''), port: Number(port || 5432) }
  }
  protected get place(): { system: string; database: string; user: string } {
    return { system: 'postgresql', database: new URL(this.database.url).pathname.slice(1), user: this.reader }
  }
  protected async drop(): Promise<void> {
    await this.admin.unsafe(`drop owned by ${this.reader}; drop role ${this.reader}`)
    await this.admin.close()
    await this.database.drop()
  }
}

/** A release has to have a test. Nobody runs this one here. */
const TEST = `id: knows-the-turnover
title: Somebody asks for the turnover
agent: figures
person: { account: mia, roles: [role:finance-lead] }
input: {}
expect: { state: done }
`

/** Installs and activates it. `from`: the first day on which its entries hold. `edit`: its files, for tables that lie elsewhere. */
export async function figuresIn(program: Program, { areaId = 'finance', from = '2027-01-01', change = {}, edit = (_, text) => text }: { areaId?: string; from?: string; edit?: (path: string, text: string) => string; change?: NonNullable<Parameters<typeof installedRelease>[1]> } = {}): Promise<string> {
  const { releases, identities, clock } = program.runtime
  const files = new Map([...exampleFiles('figures')].map(([path, bytes]) => [path, new TextEncoder().encode(edit(path, new TextDecoder().decode(bytes)).replace('from: 2027-01-01', `from: ${from}`))] as const))
  const releaseId = await installedRelease(program, { files, tested: { madeAt: new Date(clock.now().getTime() - 3_600_000) }, ...change, add: { 'tests/knows-the-turnover.yaml': TEST, ...change.add } }, areaId)
  const result = await releases.activate({ areaId, releaseId, actor: { kind: 'person', id: 'test' }, reason: 'For a test' })
  if (result.kind === 'refused') throw new Error(result.message)
  const now = clock.now().getTime()
  const sponsor = await addPerson(program, 'Sponsor', { [areaId]: ['builder'] }, { endsAt: new Date(now + 30 * 86_400_000) })
  const given = await identities.put(areaId, { kind: 'agent', package: FIGURES.package, id: FIGURES.agent, sponsor: sponsor.id, until: new Date(now + 30 * 86_400_000).toISOString().slice(0, 10), connections: { warehouse: 'warehouse' } }, { kind: 'person', id: 'test' })
  if (given.kind === 'refused') throw new Error(given.message)
  return releaseId
}

/** Somebody who asks. The rows of a sales person are those with their address. */
export async function asker(program: () => Program, name: string, roles: string[], { area = 'finance', email }: { area?: string; email?: string } = {}): Promise<Talker> {
  const endsAt = new Date(program().runtime.clock.now().getTime() + 30 * 86_400_000)
  return new Talker(program, await addPerson(program(), name, { [area]: roles }, { endsAt, ...(email && { email }) }), area, FIGURES)
}
