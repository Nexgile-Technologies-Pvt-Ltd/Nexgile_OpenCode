/** The gateway before the trading company of the package `figures`, whose tables lie in a real PostgreSQL (DAT-5). Its own policies decide. */
import { randomBytes } from 'node:crypto'
import { createTestDatabase } from '@nexgile/db/src/testing.ts'
import { SQL } from 'bun'
import type { ActionResult, JsonObject, RunEvent, RunScope } from '../../contracts/index.ts'
import { chatWorkflowId, withChats } from '@nexgile/agent-spec/chats'
import { createSqlConnector, type SqlConnection, type SqlConnector } from '../../connectors/sql/index.ts'
import { createPolicyDecider } from '../../policy/index.ts'
import { addConversation, addTurn, getRun } from '../../store/index.ts'
import { openConnections } from '../../store/testing/index.ts'
import { FIGURE_TABLES, FIGURES_TODAY, figureMap, figureRows, figureStatements, type FigureRows, type FigureTable } from '../../testing/figures.ts'
import { FIRST, inThreeSystems, SYSTEM_OF } from '../../testing/figures-across.ts'
import { type GatewayWorld, gatewayWorld } from './world.ts'

/** Who sees what: Olivia everything, Mia the orders in Germany, Eddie those in Austria and his own ones, Kim only complaints, and Nora has no role. */
export const ROLES: Record<string, string[]> = { olivia: ['finance-lead'], mia: ['sales-de'], eddie: ['sales-at', 'sales-person'], kim: ['care'], nora: [] }

/** People talk with an agent that asks tables. */
export interface Talks {
  /** Each question here is a message to the agent, so whoever wrote it is the person of the run. */
  newRun(person?: string): Promise<RunScope>
  /** A model asks in the name of a person. */
  ask(person: string | null, query: string, more?: { scope?: RunScope; requestKey?: string }): Promise<{ result: ActionResult; scope: RunScope }>
  /** The lines of the answer, or what was said instead. */
  linesOf(person: string | null, query: string): Promise<Array<Array<string | null>> | string>
  typesOf(scope: RunScope): Promise<string[]>
  asked(scope: RunScope): Promise<Array<Extract<RunEvent, { type: 'database.asked' }>>>
  together(scope: RunScope): Promise<Array<Extract<RunEvent, { type: 'database.put_together' }>>>
}

export interface AskedWorld extends GatewayWorld, Omit<Talks, 'newRun'> {
  rows: FigureRows
  connector: SqlConnector
  connections: Record<string, SqlConnection>
  /** The database of the company, with every right. */
  shop: SQL
  /** Of the customers and their invoices. With one system: the same as `shop`. */
  crm: SQL
  place(table: FigureTable): string
}

/** `package`, `agent` and `read`: the names of those that are asked. */
export function talksIn(w: GatewayWorld, { package: pkg, agent, read }: { package: string; agent: string; read: string }): Talks {
  const { sql, clock, t: { store } } = w.people
  const newRun = w.newRun.bind(w)
  let count = 0
  const talks: Talks = {
    async newRun(person = 'olivia') {
      const scope = await newRun(person, 'workflow')
      const { runId } = scope
      await sql`update runs set workflow = ${chatWorkflowId(agent)} where id = ${runId}`
      const run = (await store.inArea('finance', (tx) => getRun(tx, runId)))!
      await store.inArea('finance', async (tx) => {
        const [id, at] = [`talk-${runId}`, clock.now()]
        await addConversation(tx, { id, personId: person, package: pkg, agent, caseId: run.caseId, firstRunId: runId, releaseId: run.releaseId, title: null, beginKey: null, keepMs: 30 * 86_400_000, at })
        await addTurn(tx, { conversationId: id, number: 1, runId, key: 'said', body: 'b', said: new Uint8Array([1]), at, isNewer: false })
      })
      return scope
    },
    async ask(person, query, { scope, requestKey } = {}) {
      const at = scope ?? (await talks.newRun(person ?? 'olivia'))
      const input: JsonObject = { query }
      return { result: await w.gateway.act({ scope: at, requestKey: requestKey ?? `ask/${++count}`, tool: { kind: 'read', id: read }, input, agentId: agent, forPerson: person, observationIds: [] }), scope: at }
    },
    async linesOf(person, query) {
      const { result } = await talks.ask(person, query)
      const { kind, code = kind, message, output } = result as { kind: string; code?: string; message?: string; output?: { rows: Array<Array<string | null>> } }
      return output?.rows ?? (message === undefined ? kind : `${code}: ${message}`)
    },
    typesOf: async (scope) => (await w.events(scope.runId)).map(({ type }) => type),
    asked: async (scope) => (await w.events(scope.runId)).filter((event) => event.type === 'database.asked'),
    together: async (scope) => (await w.events(scope.runId)).filter((event) => event.type === 'database.put_together'),
  }
  return talks
}

/** `isAcross`: the tables lie in three systems, and a question may go to all of them (`testing/figures-across.ts`). */
export async function askedWorld(orders = 1_200, { isAcross = false }: { isAcross?: boolean } = {}): Promise<AskedWorld> {
  const w = await gatewayWorld()
  const databases = [await createTestDatabase({ migrate: false, report: false }), ...(isAcross ? [await createTestDatabase({ migrate: false, report: false })] : [])]
  const shops = databases.map(({ url }) => new SQL(url, { max: 2 }))
  const [shop, crm = shop] = shops as [SQL, SQL?]
  const [reader, password] = [`asked_reader_${randomBytes(4).toString('hex')}`, `pw-${randomBytes(9).toString('hex')}`]
  const rows = figureRows(orders)
  const map = isAcross ? inThreeSystems(figureMap(), rows) : figureMap()
  const place = (table: FigureTable): string => map.objects[table]!.table!.split('.').map((part) => `"${part}"`).join('.')
  await shop.unsafe(`create role ${reader} login password '${password}'`)
  const connections: AskedWorld['connections'] = {}
  for (const [at, name] of (isAcross ? ['warehouse', 'crm'] : [FIRST]).entries()) {
    const tables = FIGURE_TABLES.filter((table) => !isAcross || SYSTEM_OF[table] === name)
    const schemas = [...new Set(tables.map((table) => place(table).split('.')[0]!))]
    for (const schema of schemas) await shops[at]!.unsafe(`create schema ${schema}`)
    for (const statement of figureStatements('postgresql', rows, place, (one) => `"${one}"`, tables)) await shops[at]!.unsafe(statement)
    // statistics that are there when the first question comes, and not a minute later
    await shops[at]!.unsafe(`grant usage on schema ${schemas} to ${reader}; grant select on all tables in schema ${schemas} to ${reader}; analyze`)
    const url = new URL(databases[at]!.url)
    connections[name] = { settings: { system: 'postgresql', host: url.hostname, port: Number(url.port), database: databases[at]!.name, user: reader, tls: 'off' }, password }
  }
  const connector = createSqlConnector({ connectionOf: (areaId, name) => Promise.resolve(areaId === 'finance' ? (connections[name] ?? null) : null), now: () => w.people.clock.now() })
  w.package = withChats(map)
  w.people.clock.at = Date.parse(`${FIGURES_TODAY}T08:00:00Z`)
  w.parts.policy = createPolicyDecider({ packages: w.parts.packages })
  w.parts.connectors = { of: async () => connector }
  if (isAcross) w.parts.mayAskAcross = (areaId) => areaId === 'finance'
  await openConnections(w.people.t.store, 'finance', map)
  const { sql } = w.people
  for (const [id, roles] of Object.entries(ROLES)) {
    await sql`insert into people (id, issuer, subject, email, name, created_at, last_seen_at) values (${id}, 'https://id.example.com', ${id}, ${`${id}@acme.test`}, ${id}, now(), now())`
    for (const role of roles) await w.people.give(id, role)
  }
  w.restart()
  // the world is a set of doors to it, so it is added to and not copied
  const world = Object.assign(w, { rows, connector, connections, shop, crm, place, ...talksIn(w, { package: 'figures', agent: 'figures', read: 'ask-figures' }) }) as AskedWorld
  const drop = w.drop.bind(w)
  world.drop = async () => {
    connector.close()
    for (const [at, one] of shops.entries()) {
      await one.unsafe(`drop owned by ${reader}`)
      await one.close()
      await databases[at]!.drop()
    }
    await drop()
    const server = new SQL(process.env.TEST_DATABASE_URL!, { max: 1 })
    await server.unsafe(`drop role if exists ${reader}`)
    await server.close()
  }
  return world
}
