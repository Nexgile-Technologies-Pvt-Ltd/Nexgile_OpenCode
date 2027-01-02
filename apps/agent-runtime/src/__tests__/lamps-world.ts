/**
 * Lumina Lamps, the made-up company (`infra/dev/company`), with an agent that asks all five of its systems (ACR-4): each system has a connection, a login and a schema of its own in one PostgreSQL. Its
 * model is made up and follows a script (`helpdesk.ts`).
 */
import { randomBytes } from 'node:crypto'
import { SQL } from 'bun'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import { filesOfAgent, LAMPS } from '../../../../infra/dev/company/agent.ts'
import { installInPostgres, removeFromPostgres, SCHEMAS, SYSTEMS, type SystemName } from '../../../../infra/dev/company/install.ts'
import { LAST_DAY } from '../../../../infra/dev/company/numbers.ts'
import { type Company, makeCompany, type Size } from '../../../../infra/dev/company/truth.ts'
import type { Program } from '../program.ts'
import { addPerson } from './callers.ts'
import { figuresClock } from './figures-world.ts'
import { type Heard, HelpdeskWorld, type Says, Talker } from './helpdesk.ts'
import { installedRelease } from './installed-release.ts'
import { withFeatures } from './test-program.ts'

/** On the last day of the company, when its map counts too. */
export const lampsClock = (): Clock => figuresClock(`${LAST_DAY}T09:00:00Z`)

const OPEN = "exists (select 1 from claim_letter q where q.client_id = c.id and q.closed_at is null)"
/** What somebody asks, and how one who knows the map writes it. The first one whose words stand in the message counts. */
export const LAMPS_QUERIES: ReadonlyArray<readonly [RegExp, string, sentence: string]> = [
  [/open claim/i, `select c.region, count(distinct o.order_no) as orders from "order" o join customer c on c.customer_no = o.customer_no where o.state <> 'X' and ${OPEN} group by 1 order by 2 desc`, 'Most of these orders come from the **North** [source 1].'],
  [/parcel/i, 'select c.country, count(*) as parcels from parcel s join customer c on c.customer_no = s.customer_key group by 1 order by 2 desc', 'Most parcels go to Germany [source 1].'],
  [/how many customers/i, 'select count(*) as customers from account', 'This many [source 1].'],
]
/** `Get it wrong first` in a message: the first query names something that no map has. */
export function lampsSay({ asked, answers, isSummary }: Heard): Says {
  if (isSummary) return '- The person has asked about orders (message 1)'
  const said = asked.at(-1) ?? ''
  const exactly = /^Ask exactly: (.+)$/m.exec(said)?.[1]
  const [, query, sentence] = exactly === undefined ? (LAMPS_QUERIES.find(([words]) => words.test(said)) ?? []) : [null, exactly, 'This is what the systems say [source 1].']
  if (query === undefined) return 'I cannot answer this from these tables.'
  const queries = [...(/Get it wrong first/.test(said) ? ['select sum(secret_margin) from "order"'] : []), query]
  if (answers.length < queries.length) return { tool: LAMPS.read, input: { query: queries[answers.length]! } }
  return / lines?\b.*Each has:|No line\./.test(answers.at(-1)!) ? sentence! : 'There is no answer to this now.'
}

export class LampsWorld {
  /** Its model, and what it has heard. */
  readonly desk = new HelpdeskWorld()
  readonly company: Company
  /** What nobody may read anywhere. */
  readonly passwords = Object.fromEntries(SYSTEMS.map((system) => [system, `pw-${randomBytes(9).toString('hex')}`])) as Record<SystemName, string>
  /** Of whoever owns the systems. */
  readonly admin: SQL
  private readonly end = randomBytes(4).toString('hex')
  private readonly database = `lumina_lamps_${this.end}`
  private readonly url: URL
  private readonly secrets: string
  private made: Promise<void> | undefined

  /** Its systems are made by `install`, and everything that stands in settings is known before. `seed`: another company. `secrets`: the beginning of the names of its passwords. */
  constructor({ size = 'small', seed, secrets = 'LAMPS' }: { size?: Size; seed?: number; secrets?: string } = {}) {
    const adminUrl = process.env.TEST_DATABASE_URL
    if (!adminUrl) throw new Error('TEST_DATABASE_URL is missing: a PostgreSQL of this machine (docs/cloud/database.md)')
    this.company = makeCompany({ size, ...(seed !== undefined && { seed }) })
    this.secrets = secrets
    this.url = Object.assign(new URL(adminUrl), { pathname: `/${this.database}` })
    this.admin = new SQL(this.url.href, { max: 4 })
    this.desk.script = lampsSay
  }
  static async open(...options: ConstructorParameters<typeof LampsWorld>): Promise<LampsWorld> {
    const world = new LampsWorld(...options)
    await world.install()
    return world
  }

  install(): Promise<void> {
    return (this.made ??= this.make())
  }
  private async make(): Promise<void> {
    await installInPostgres({ adminUrl: process.env.TEST_DATABASE_URL!, database: this.database, company: this.company })
    for (const system of SYSTEMS) {
      const [login, schema] = [this.login(system), `"${SCHEMAS[system]}"`]
      // the rules of two systems about rows are for the logins of the company, and this one sees all of its system
      await this.admin.unsafe(`create role ${login} login bypassrls password '${this.passwords[system]}'; grant usage on schema ${schema} to ${login}; grant select on all tables in schema ${schema} to ${login}`)
    }
    await this.admin.unsafe('analyze')
  }

  login(system: SystemName): string {
    return loginOf(system, this.end)
  }
  private secretOf(system: SystemName): string {
    return `${this.secrets}_${system.toUpperCase()}`
  }
  get env(): Record<string, string> {
    return Object.fromEntries(SYSTEMS.map((system) => [this.secretOf(system), this.passwords[system]]))
  }
  /** The connections of an area, for its settings. `more`: what each of them says besides. */
  connections(more = ''): string {
    const { hostname, port } = this.url
    return SYSTEMS.map((system) =>
      `      ${system}: { kind: sql, settings: { system: postgresql, host: "${hostname.replace(/^\[|\]$/g, '')}", port: ${port || '5432'}, database: ${this.database}, user: ${this.login(system)}, tls: "off" }${more}, secret: { env: ${this.secretOf(system)} } }\n`).join('')
  }
  /** What stands in the settings about the models: the made-up one, for these areas. */
  models(...areas: string[]): string {
    const own = '{ main: { connection: own, model: made-up, prices: { input: "3.00", output: "15.00" } } }'
    return `models:\n  exchangeRates: { EUR: "1.10" }\n  connections:\n    own: { kind: openai-compatible, address: "${this.desk.origin}/v1", key: none }\n  areas:\n${areas.map((area) => `    ${area}: ${own}\n`).join('')}`
  }
  /** The settings of the area `finance` with these systems. `parts`: what is switched on there. */
  settings = (text: string, parts: Parameters<typeof withFeatures> = ['chat', 'connections', 'questions', 'across']): string =>
    `${withFeatures(...parts)(text).replace('    roles:\n      administrator: { people: [owner@acme.test] }\n', `    connections:\n${this.connections()}$&`)}${this.models('finance')}network: { noProxy: [127.0.0.1] }\n`

  /** The same settings with a second company in the area `sales`. */
  settingsWith = (other: LampsWorld) => (text: string): string =>
    this.settings(text).replace(/^  sales:\n/m, `$&    connections:\n${other.connections()}`).replace(/^    finance: (\{ main: .*)\n/m, '$&    sales: $1\n')

  async stop(): Promise<void> {
    await this.desk.stop()
    const isMade = await this.made?.then(() => true, () => true)
    if (isMade) for (const system of SYSTEMS) await this.admin.unsafe(`drop owned by ${this.login(system)}; drop role ${this.login(system)}`).catch((err: unknown) => console.error(err))
    await this.admin.close()
    if (isMade) await removeFromPostgres(process.env.TEST_DATABASE_URL!, this.database)
  }
}
const loginOf = (system: SystemName, end: string): string => `lamps_${system}_${end}`

/** A release has to have a test. Nobody runs this one here. */
const TEST = `id: knows-the-orders\ntitle: Somebody asks for the orders\nagent: ${LAMPS.agent}\nperson: { account: mia, roles: [role:staff] }\ninput: {}\nexpect: { state: done }\n`
/** Without the matches, unless somebody wants them: then what somebody counts by hand over the numbers of the customers is the answer. */
export const lampsFiles = (options: Parameters<typeof filesOfAgent>[0] = {}): Map<string, Uint8Array> =>
  new Map([...filesOfAgent({ withMatches: false, ...options }), [`tests/knows-the-orders.yaml`, TEST] as const].map(([path, text]) => [path, new TextEncoder().encode(text)]))

/** Installs the release, and activates it when `isActive`. */
export async function lampsIn(program: Program, { areaId = 'finance', files = lampsFiles(), connections = SYSTEMS }: { areaId?: string; files?: Map<string, Uint8Array>; connections?: readonly string[] } = {}) {
  const { releases, identities, clock } = program.runtime
  const now = clock.now().getTime()
  const releaseId = await installedRelease(program, { files, tested: { madeAt: new Date(now - 3_600_000) } }, areaId)
  const activated = await releases.activate({ areaId, releaseId, actor: { kind: 'person', id: 'test' }, reason: 'For a test' })
  if (activated.kind === 'refused') return { releaseId, activated }
  const sponsor = await addPerson(program, 'Sponsor', { [areaId]: ['builder'] }, { endsAt: new Date(now + 30 * 86_400_000) })
  const until = new Date(now + 30 * 86_400_000).toISOString().slice(0, 10)
  const given = await identities.put(areaId, { kind: 'agent', package: LAMPS.package, id: LAMPS.agent, sponsor: sponsor.id, until, connections: Object.fromEntries(connections.map((name) => [name, name])) }, { kind: 'person', id: 'test' })
  if (given.kind === 'refused') throw new Error(given.message)
  return { releaseId, activated }
}
/** Somebody who asks. */
export async function lampsAsker(program: () => Program, name: string, roles: string[] = ['staff'], area = 'finance'): Promise<Talker> {
  const endsAt = new Date(program().runtime.clock.now().getTime() + 30 * 86_400_000)
  return new Talker(program, await addPerson(program(), name, { [area]: roles }, { endsAt }), area, { package: LAMPS.package, agent: LAMPS.agent })
}
