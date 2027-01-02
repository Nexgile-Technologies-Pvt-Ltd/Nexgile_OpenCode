/**
 * The example "customer-papers" (USE-11, #2475), an agent that reads contracts and asks the CRM and the ERP about the customers in them: 100 papers in a knowledge base, and the customers and invoices
 * in two databases of their own, each with a login that can only read. Its model is made up and follows a script (`helpdesk.ts`), unless the settings name another.
 */
import { randomBytes } from 'node:crypto'
import { SQL } from 'bun'
import type { Asker, GivenDocument } from '@nexgile/agent-runtime/knowledge-bases'
import { exampleFiles } from '@nexgile/agent-runtime/releases/testing'
import { PAPERS_TODAY, papersOfCompany, type PaperQuestion } from '@nexgile/agent-runtime/testing'
import type { Program } from '../program.ts'
import { addPerson, type TestCaller } from './callers.ts'
import { figuresClock } from './figures-world.ts'
import { type Heard, HelpdeskWorld, type Says, Talker } from './helpdesk.ts'
import { installedRelease } from './installed-release.ts'
import { withFeatures } from './test-program.ts'
import { until } from './test-runs.ts'

export const PAPERS = { package: 'customer-papers', agent: 'papers' }
export const PAPERS_BASE = 'contracts'
/** On a day on which the entries of the example hold. */
export const papersClock = () => figuresClock(`${PAPERS_TODAY}T09:00:00Z`)

const TABLES = {
  crm: 'create table accounts (account_no text primary key, account_name text not null, street text, town text, country text, credit_limit numeric(14, 2))',
  erp: 'create table invoices (invoice_no integer primary key, customer_no integer not null, country text, net_amount numeric(14, 2), state text, due date)',
} as const
type SystemName = keyof typeof TABLES
const SYSTEMS = ['crm', 'erp'] as const
interface System { url: URL; database: string; /** Of whoever owns it. */ admin: SQL; /** It can only read. */ login: string; password: string }
/** The server itself, where databases are made and dropped. */
async function onServer(does: (server: SQL) => Promise<unknown>): Promise<void> {
  const server = new SQL(process.env.TEST_DATABASE_URL!, { max: 1 })
  try { await does(server) } finally { await server.close() }
}

/** One `about` of a part, as the model reads it. */
export interface SaidAbout { title: string; key: string | null; name: string | null; in: string; place: string; is_asked: boolean; may_be?: Array<{ key: string | null; name: string | null }> }
export interface SaidPart { title: string; place: string; address: string; text: string; about: SaidAbout[] }

/** The document names this one, and no other fits. */
export const isSure = ({ may_be: some }: SaidAbout): boolean => some === undefined
/** What a read answered, out of what the model was told about it. Null: it gave nothing. */
export function jsonIn<T>(answer: string): T | null {
  const [, , data] = /<data-(\w+) source="read [^"]*">\n([\s\S]*?)\n<\/data-\1>/.exec(answer) ?? []
  return data === undefined ? null : (JSON.parse(data) as T)
}

export class PapersWorld {
  /** Its model, and what it has heard. */
  readonly desk = new HelpdeskWorld()
  readonly papers = papersOfCompany()
  readonly systems: Record<SystemName, System>
  private readonly end = randomBytes(4).toString('hex')
  private made: Promise<void> | undefined

  /** Its two databases are made by `install`, and everything that stands in settings is known before. */
  constructor() {
    const adminUrl = process.env.TEST_DATABASE_URL
    if (!adminUrl) throw new Error('TEST_DATABASE_URL is missing: a PostgreSQL of this machine (docs/cloud/database.md)')
    const made = SYSTEMS.map((name): [SystemName, System] => {
      const database = `papers_${name}_${this.end}`
      const url = Object.assign(new URL(adminUrl), { pathname: `/${database}` })
      return [name, { url, database, admin: new SQL(url.href, { max: 4 }), login: `${database}_login`, password: crypto.randomUUID() }]
    })
    this.systems = Object.fromEntries(made) as Record<SystemName, System>
  }
  static async open(): Promise<PapersWorld> {
    const world = new PapersWorld()
    await world.install()
    return world
  }

  install(): Promise<void> {
    return (this.made ??= this.make())
  }
  private async make(): Promise<void> {
    const rows = { crm: ['accounts', this.papers.customers], erp: ['invoices', this.papers.invoices] } as const
    await onServer(async (server) => { for (const { database } of Object.values(this.systems)) await server.unsafe(`create database ${database}`) })
    await Promise.all(SYSTEMS.map(async (name) => {
      const { admin, login, password } = this.systems[name]
      const [table, all] = rows[name]
      await admin.unsafe(`create role ${login} login password '${password}'; ${TABLES[name]}; grant select on all tables in schema public to ${login}`)
      for (let at = 0; at < all.length; at += 300) await admin`insert into ${admin(table)} ${admin(all.slice(at, at + 300) as unknown as Array<Record<string, unknown>>)}`
      await admin.unsafe('analyze')
    }))
  }

  get env(): Record<string, string> {
    return Object.fromEntries(SYSTEMS.map((name) => [`PAPERS_${name.toUpperCase()}`, this.systems[name].password]))
  }
  get connections(): string {
    return SYSTEMS.map((name) => {
      const { url: { hostname, port }, database, login } = this.systems[name]
      return `      ${name}: { kind: sql, settings: { system: postgresql, host: "${hostname.replace(/^\[|\]$/g, '')}", port: ${port || '5432'}, database: ${database}, user: ${login}, tls: "off" }, secret: { env: PAPERS_${name.toUpperCase()} } }\n`
    }).join('')
  }
  /** What the settings say about models: the made-up one. */
  get models(): string {
    return `models:\n  exchangeRates: { EUR: "1.10" }\n  connections:\n    own: { kind: openai-compatible, address: "${this.desk.origin}/v1", key: none }\n  areas:\n    finance: { main: { connection: own, model: made-up, prices: { input: "3.00", output: "15.00" } } }\n`
  }
  /** The settings of the area `finance`, with these parts switched on. */
  settingsWith = (parts: Parameters<typeof withFeatures> = ['chat', 'connections', 'questions', 'knowledge', 'across'], models = this.models) => (text: string): string =>
    `${withFeatures(...parts)(text).replace('    roles:\n      administrator: { people: [owner@acme.test] }\n', `    connections:\n${this.connections}$&`)}${models}network: { noProxy: [127.0.0.1] }\n`

  async stop(): Promise<void> {
    await this.desk.stop()
    if (this.made === undefined) return
    await this.made
    for (const { admin, login } of Object.values(this.systems)) {
      await admin.unsafe(`drop owned by ${login}; drop role ${login}`).catch((err: unknown) => console.error(err))
      await admin.close()
    }
    await onServer(async (server) => { for (const { database } of Object.values(this.systems)) await server.unsafe(`drop database ${database} with (force)`) })
  }
}

/** A release has to have a test. Nobody runs this one here. */
const TEST = `id: knows-when-to-pay\ntitle: Somebody asks when a customer has to pay\nagent: ${PAPERS.agent}\nperson: { account: mia, roles: [role:finance-lead] }\ninput: {}\nexpect: { state: done }\n`

/** Installs and activates the package, with its rights. `edit`: its files. */
export async function papersIn(program: Program, { areaId = 'finance', edit = (_, text) => text, activate = true, models }: { areaId?: string; /** With which its tests ran, when it is another one than the made-up one. */ models?: Record<string, string>; edit?: (path: string, text: string) => string; /** An area without the part that it needs takes none. */ activate?: boolean } = {}): Promise<string> {
  const { releases, identities, clock } = program.runtime
  const now = clock.now().getTime()
  const files = new Map([...exampleFiles('customer-papers')].map(([path, bytes]) => [path, new TextEncoder().encode(edit(path, new TextDecoder().decode(bytes)))] as const))
  const releaseId = await installedRelease(program, { files, ...(models && { models }), tested: { madeAt: new Date(now - 3_600_000) }, add: { 'tests/knows-when-to-pay.yaml': TEST } }, areaId)
  if (!activate) return releaseId
  const activated = await releases.activate({ areaId, releaseId, actor: { kind: 'person', id: 'test' }, reason: 'For a test' })
  if (activated.kind === 'refused') throw new Error(activated.message)
  const sponsor = await addPerson(program, 'Sponsor', { [areaId]: ['builder'] }, { endsAt: new Date(now + 30 * 86_400_000) })
  const until = new Date(now + 30 * 86_400_000).toISOString().slice(0, 10)
  const given = await identities.put(areaId, { kind: 'agent', ...{ package: PAPERS.package, id: PAPERS.agent }, sponsor: sponsor.id, until, connections: { crm: 'crm', erp: 'erp' } }, { kind: 'person', id: 'test' })
  if (given.kind === 'refused') throw new Error(given.message)
  return releaseId
}

const ADMINISTRATOR: Asker = { kind: 'person', id: 'test', roles: new Set(['administrator']) }
/** The base with these papers, as people would bring them. */
export async function papersBase(program: Program, papers: ReadonlyArray<Pick<GivenDocument, 'key' | 'title' | 'text' | 'readers'>>, { areaId = 'finance', id = PAPERS_BASE, isThere = false }: { areaId?: string; id?: string; isThere?: boolean } = {}): Promise<void> {
  const { bases } = program.runtime
  if (!isThere) await bases.make(areaId, ADMINISTRATOR, { id, title: 'Contracts', about: 'Contracts and notes about our customers.', owner: 'finance-lead', editors: [], searchers: ['sales-de', 'care'], agents: ['*'], needsApproval: false, forTests: false, keepDays: 365 })
  for (let at = 0; at < papers.length; at += 50) {
    const change = await bases.change(areaId, ADMINISTRATOR, id, { put: papers.slice(at, at + 50).map(({ key, title, text, readers }) => ({ key, title, text, ...(readers && { readers }) })) })
    const { endedAt } = await bases.whenRead(areaId, ADMINISTRATOR, id, change, 40_000)
    if (!endedAt) throw new Error('Nobody has read the papers.')
  }
}

/** What people have approved as facts of these papers: who pays within how many days. */
export const PAPERS_FACTS = {
  kinds: [{ id: 'customer', title: 'Customer', about: 'A company that buys from us.' }, { id: 'payment_term', title: 'Payment term', about: 'So many days to pay an invoice.' }],
  links: [{ id: 'pays_within', title: 'pays within', back: 'is agreed with', from: 'customer', to: 'payment_term', one: null, about: '' }],
}
/** A paper that says it, and the fact in it. */
export function termsOf(name: string, days: number, key = `terms-${days}.md`) {
  const text = `${name} pays within ${days} days.`
  return { paper: { key, title: `Terms of payment, ${days} days`, text }, fact: { document: key, from: { kind: 'customer', name }, link: 'pays_within', to: { kind: 'payment_term', name: `${days} days` }, words: text } }
}

export const asker = async (program: () => Program, name: string, roles: string[], areaId = 'finance'): Promise<Talker> => new Talker(program, await personOf(program(), name, roles, areaId), areaId, PAPERS)
const personOf = (program: Program, name: string, roles: string[], areaId: string): Promise<TestCaller> => addPerson(program, name, { [areaId]: roles }, { endsAt: new Date(program.runtime.clock.now().getTime() + 30 * 86_400_000) })

export const RECORDS = `/knowledge-bases/${PAPERS_BASE}/records`
/** Takes the customers of the map into the base, and waits until its papers are compared with them. */
export async function withCustomers(who: Talker): Promise<any> {
  const { status, body } = await who.ask('POST', RECORDS, { package: PAPERS.package, thing: 'customer' })
  if (status !== 201) throw new Error(`${status} ${JSON.stringify(body)}`)
  return compared(who)
}
export async function compared(who: Talker): Promise<any> {
  let seen: any
  await until('the papers are compared', async () => {
    seen = (await who.ask('GET', RECORDS)).body
    return seen.kinds.length > 0 && seen.kinds.every(({ isComparing, lookedAt }: any) => !isComparing && lookedAt !== null)
  }, 30_000)
  return seen
}

/** The model of the script: it knows how to answer each of the 20 questions, and takes every number out of what its tools said. */
export function papersSay(questions: readonly PaperQuestion[]) {
  return ({ asked, answers }: Heard): Says => {
    const one = questions.find(({ question }) => asked.at(-1)?.includes(question))
    if (!one) return 'I cannot say.'
    const search = (customer = one.search.customer): Says => ({ tool: 'find-papers', input: { question: one.search.question, ...(customer !== undefined && { customer }) } })
    const query = (no: string): Says => ({ tool: 'ask-customers', input: { query: one.query.replace('$no', no) } })
    const partIn = (answer: string): SaidPart | undefined => (jsonIn<SaidPart[]>(answer) ?? []).find(({ about, text }) => about.some(isSure) && (one.search.customer !== undefined || one.first === true || text.toLowerCase().includes(one.search.question)))
    const rowIn = (answer: string): Array<string | null> => JSON.parse(/^\[.*\]$/m.exec(answer)?.[0] ?? '[]') as Array<string | null>
    const say = (part: SaidPart, row: Array<string | null>): Says => {
      const customer = part.about.find(isSure)!
      return `The paper says: “${part.text.slice(0, 400)}” This stands in "${part.title}", ${part.place} [source 1]. ${customer.title} ${customer.key} (${customer.name}) in ${customer.in}: ${row.join(', ')} [source 2].`
    }
    if (answers.length === 0) return one.first ? { tool: 'ask-customers', input: { query: one.query } } : search()
    if (one.first) {
      const row = rowIn(answers[0]!)
      if (!row[0]) return 'The tables say nothing about it.'
      if (answers.length === 1) return search(row[0])
      const part = partIn(answers[1]!)
      return part ? say(part, row) : 'No paper names this customer.'
    }
    const part = partIn(answers[0]!)
    if (!part) return 'No paper names this customer.'
    if (answers.length === 1) return query(part.about.find(isSure)!.key!)
    return say(part, rowIn(answers[1]!))
  }
}
