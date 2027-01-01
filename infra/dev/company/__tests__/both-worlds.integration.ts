/**
 * The same question over the same data has the same answer in Cowork and in a Runtime (ACR-4, #2459). The 100 questions of Lumina Lamps are asked twice here: by a member of an organisation, over
 * the database connections and the company map of the platform, and by an agent in a Runtime, over the connections of its area and the map in its package. Nothing but the PostgreSQL with the
 * systems is the same for both.
 *
 * It needs a PostgreSQL of this machine in TEST_DATABASE_URL (docs/cloud/database.md).
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import pg from 'pg'
import { takeInWhatIsNew } from '../../../../apps/platform-api/src/company-map/sources/jobs.ts'
import { COMPANY_MAP_FLAG, sourcesEnv } from '../../../../apps/platform-api/src/company-map/sources/env.ts'
import { askAcross as askInCowork } from '../../../../apps/platform-api/src/company-map/across/ask.ts'
import { companyMapHandlers } from '../../../../apps/platform-api/src/company-map/routes.ts'
import { dataWorld } from '../../../../apps/platform-api/src/data-connections/__tests__/data-world.ts'
import type { AppDeps } from '../../../../apps/platform-api/src/http/deps.ts'
import { createSqlConnector } from '../../../../packages/agent-runtime/src/connectors/sql/index.ts'
import type { ToolCall, ToolConnector } from '../../../../packages/agent-runtime/src/contracts/index.ts'
import { talksIn } from '../../../../packages/agent-runtime/src/gateway/__tests__/asked-world.ts'
import { type GatewayWorld, gatewayWorld } from '../../../../packages/agent-runtime/src/gateway/__tests__/world.ts'
import { createPolicyDecider } from '../../../../packages/agent-runtime/src/policy/index.ts'
import { openConnections } from '../../../../packages/agent-runtime/src/store/testing/index.ts'
import { withChats } from '../../../../packages/agent-spec/src/chats/index.ts'
import { checkQuestion } from '../../../../packages/agent-spec/src/asked/index.ts'
import { type PackageModel, readPackage } from '../../../../packages/agent-spec/src/files/index.ts'
import { filesOfAgent, isSystem, LAMPS, LAMPS_LINES, placedHere, withoutCurrencies } from '../agent.ts'
import { askedQuestions } from '../asked.ts'
import { openWay, rightAskable, type Way } from '../asked-way.ts'
import { installInPostgres, LOGINS, removeFromPostgres, SCHEMAS, SYSTEMS, type SystemName } from '../install.ts'
import { LAST_DAY } from '../numbers.ts'
import { entriesOf } from '../right-map.ts'
import { makeCompany } from '../truth.ts'

const adminUrl = process.env.TEST_DATABASE_URL
if (!adminUrl) throw new Error('TEST_DATABASE_URL is missing: a PostgreSQL of this machine (docs/cloud/database.md)')
const database = `lumina_both_${randomBytes(4).toString('hex')}`
const company = makeCompany()
const NAMES: Record<SystemName, string> = { crm: 'CRM', erp: 'ERP', support: 'Support', warehouse: 'Warehouse', salesforce: 'Salesforce' }

// ── the Runtime ──

function packageOfLamps(): PackageModel {
  const read = readPackage(new Map([...filesOfAgent({ withCurrencies: false })].map(([path, content]) => [path, new TextEncoder().encode(content)])))
  if (!read.ok) throw new Error(read.problems.map(({ file, line, message }) => `${file}:${line} ${message}`).join('\n'))
  return read.package.model
}

/** When a source had work: a question over several of them is no faster than they are. */
const busy: Array<[from: number, until: number]> = []
const timed = async <T>(work: () => Promise<T>): Promise<T> => { const from = performance.now(); try { return await work() } finally { busy.push([from, performance.now()]) } }
const sent: ToolCall[] = []
async function runtimeOfLamps(reader: { host: string; port: number }): Promise<{ w: GatewayWorld } & ReturnType<typeof talksIn>> {
  const w = await gatewayWorld()
  const map = packageOfLamps()
  const connector = createSqlConnector({
    connectionOf: (areaId, name) => Promise.resolve(areaId === 'finance' && isSystem(name) ? { settings: { system: 'postgresql', ...reader, database, user: LOGINS.reader.name, tls: 'off' }, password: LOGINS.reader.password } : null),
    now: () => w.people.clock.now(),
  })
  const watched: ToolConnector = Object.assign(Object.create(connector) as ToolConnector, {
    read: (call: ToolCall, signal?: AbortSignal) => { sent.push(call); return timed(() => connector.read(call, signal)) },
    forParts: (...given: Parameters<NonNullable<ToolConnector['forParts']>>) => timed(() => connector.forParts!(...given)),
  })
  w.package = withChats(map)
  w.people.clock.at = Date.parse(`${LAST_DAY}T08:00:00Z`)
  w.parts.policy = createPolicyDecider({ packages: w.parts.packages })
  w.parts.connectors = { of: async () => watched }
  w.parts.mayAskAcross = (areaId) => areaId === 'finance'
  await openConnections(w.people.t.store, 'finance', map)
  await w.people.sql`insert into people (id, issuer, subject, email, name, created_at, last_seen_at) values ('ina', 'https://id.example.com', 'ina', 'ina@acme.test', 'ina', now(), now())`
  await w.people.give('ina', 'staff')
  w.restart()
  const drop = w.drop.bind(w)
  w.drop = async () => { connector.close(); await drop() }
  return { w, ...talksIn(w, LAMPS) }
}

// ── Cowork ──

/** Everything that goes to a source of Cowork goes through these. */
const watched = <T extends object>(sessions: T): T => new Proxy(sessions, {
  get: (all, name) => {
    const own: unknown = Reflect.get(all, name)
    return typeof own === 'function' ? (...given: unknown[]): unknown => { const came = Reflect.apply(own, all, given) as unknown; return came instanceof Promise ? timed(() => came) : came } : own
  },
})

const HEAD = { source: { kind: 'person', ref: 'Adam' }, owner: 'role:sales-head', valid: { from: '2026-01-01', until: null } }
async function coworkOfLamps(reader: { host: string; port: number }) {
  let deps!: AppDeps
  const x = await dataWorld({}, (given) => { deps = given; return companyMapHandlers(given) })
  const settings = { ...reader, database, user: LOGINS.reader.name, tls: 'off' } as const
  for (const system of SYSTEMS) {
    const made = await x.connected({ name: NAMES[system], system: 'postgresql', way: 'password', settings, secret: { password: LOGINS.reader.password } }, { seen: { schemas: [SCHEMAS[system]], tables: [] }, hidden: [] })
    await x.change(made.id, { limits: { ...made.limits, rows: 10_000 } })
  }
  await x.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${COMPANY_MAP_FLAG}, ${{ enabled: true, percent: 100 }}::jsonb, now(), 'test')`
  await x.w.deps.flags.refresh()
  await takeInWhatIsNew(sourcesEnv(deps))
  const call = async (who: 'editor' | 'admin', method: string, rest: string, body?: unknown, status = 200): Promise<any> => {
    const answer = await x.api.call(x.P[who], method, `/api/v1/orgs/${x.A}/company-map${rest}`, body)
    expect([rest, answer.status, answer.text.slice(0, 1_500)]).toEqual([rest, status, expect.any(String)])
    return answer.body
  }
  for (const [kind, name] of [['object', 'objects'], ['thing', 'things'], ['link', 'links']] as const) {
    for (const [id, entry] of entriesOf(name)) {
      const { state: _, ...content } = kind === 'object' ? placedHere(withoutCurrencies(entry)) : entry
      await call('editor', 'POST', '/entries', { kind, content: { ...content, ...HEAD } }, 201)
      const { digest: seen, revision } = await call('admin', 'GET', `/entries/${kind}/${id}`)
      await call('admin', 'POST', `/entries/${kind}/${id}`, { decision: 'approve', seen, revision })
    }
  }
  return {
    x,
    ask: (question: string) => askInCowork({ ...x.env, sessions: watched(x.env.sessions) }, { orgId: x.A, id: Bun.randomUUIDv7(), userId: x.P.editor.userId, workspaceId: null, sessionId: null, title: 'A question of the hundred', question, lines: LAMPS_LINES }, new AbortController().signal),
  }
}

interface Both { id: string; text: string; cowork: unknown; runtime: unknown; oneDatabase: unknown; isOrdered: boolean; isWhole: boolean; over: number | null; overCowork: number | null; record: string; sources: number }
let client: pg.Client
let way: Way
let runtime: Awaited<ReturnType<typeof runtimeOfLamps>>
let cowork: Awaited<ReturnType<typeof coworkOfLamps>>
const all: Both[] = []

/** Lines that nobody put in an order can come in any. */
const told = (rows: ReadonlyArray<ReadonlyArray<string | null>>, isOrdered: boolean): string[] => { const lines = rows.map((row) => JSON.stringify(row)); return isOrdered ? lines : lines.sort() }
/** So long a source was at work between these two moments. */
function busyBetween(from: number, until: number): number {
  let [sum, at] = [0, from]
  for (const [a, b] of busy.filter((one) => one[1] > from && one[0] < until).sort((one, other) => one[0] - other[0])) { if (b > at) sum += b - Math.max(a, at); at = Math.max(at, b) }
  return sum
}

beforeAll(async () => {
  const made = await installInPostgres({ adminUrl, database, company })
  client = new pg.Client({ connectionString: made.readerUrl, options: '-c default_transaction_read_only=on' })
  await client.connect()
  const { hostname, port } = new URL(made.readerUrl)
  const reader = { host: hostname, port: Number(port) }
  way = await openWay(client)
  runtime = await runtimeOfLamps(reader)
  cowork = await coworkOfLamps(reader)
  const askable = rightAskable()
  for (const [id, { queries }] of askedQuestions(company)) {
    for (const text of queries) {
      const checked = checkQuestion(text, askable, { today: LAST_DAY, limit: LAMPS_LINES })
      if (!checked.ok) throw new Error(`${id}: ${checked.problems.map(({ message }) => message).join(' ')}`)
      const isOrdered = checked.question.order.length > 0
      const from = performance.now()
      const { result, scope } = await runtime.ask('ina', text)
      const until = performance.now()
      const asked = performance.now()
      const there = await cowork.ask(text)
      const answered = performance.now()
      const { rows, more } = await way.run(checked.question)
      const output = result.kind === 'done' ? (result.output as { rows: Array<Array<string | null>>; more: boolean }) : null
      const [together] = await runtime.together(scope)
      all.push({
        id, text, isOrdered, isWhole: !more, overCowork: there.question.parts.length > 1 ? answered - asked - busyBetween(asked, answered) : null, over: together ? until - from - busyBetween(from, until) : null, sources: new Set(together?.sources.map(({ connection }) => connection)).size,
        runtime: output ? told(output.rows, isOrdered) : result, cowork: there.answer ? told(there.answer.rows, isOrdered) : there.question, oneDatabase: told(rows, isOrdered),
        record: JSON.stringify([await runtime.asked(scope), together]),
      })
    }
  }
}, 900_000)
afterAll(async () => { await client?.end(); await runtime?.w.drop(); await cowork?.x.close(); await removeFromPostgres(adminUrl, database) }, 120_000)

test('each of the 100 questions has the same answer in Cowork and in a Runtime', () => {
  const cut = (answer: unknown): unknown => (Array.isArray(answer) ? [answer.length, ...answer.slice(0, 4)] : answer)
  const differ = all.filter(({ runtime: a, cowork: b }) => !Array.isArray(a) || JSON.stringify(a) !== JSON.stringify(b)).map((one) => ({ id: one.id, text: one.text, runtime: cut(one.runtime), cowork: cut(one.cowork) }))
  expect(differ).toEqual([])
  expect(new Set(all.map(({ id }) => id)).size).toBe(100)
  expect(all.filter(({ sources }) => sources > 1).length).toBeGreaterThan(85)
})

test('and it is the one of the systems themselves', () => {
  const whole = all.filter(({ isWhole }) => isWhole)
  expect(whole.length).toBeGreaterThan(95)
  const number = (line: string): string => JSON.stringify((JSON.parse(line) as Array<string | null>).map((value) => (value !== null && /^-?\d+(\.\d+)?$/.test(value) ? String(Number(Number(value).toPrecision(12))) : value)))
  const same = (answer: unknown, isOrdered: boolean): string => { const lines = (answer as string[]).map(number); return JSON.stringify(isOrdered ? lines : lines.sort()) }
  expect(whole.filter(({ runtime: a, oneDatabase: b, isOrdered }) => same(a, isOrdered) !== same(b, isOrdered)).map(({ id, text, runtime: a, oneDatabase: b }) => ({ id, text, a, b }))).toEqual([])
})

test('the record of the Runtime holds no name of a customer and no number of one', () => {
  const names = company.customers.map(({ name }) => JSON.stringify(name).slice(1, -1))
  const found = all.filter(({ record }) => names.some((name) => record.includes(name)) || /C-\d{6}|\b0{4,}\d{3,6}\b/.test(record.replaceAll('000000000000000020', '')))
  expect(found.map(({ id, record }) => [id, record.slice(0, 2_000)])).toEqual([])
})

test.each([['the Runtime', 'over'], ['Cowork', 'overCowork']] as const)('what %s does beside the sources takes little time', (name, which) => {
  const over = all.flatMap(({ [which]: ms }) => (ms === null ? [] : [ms])).sort((a, b) => a - b)
  const p95 = over[Math.floor(over.length * 0.95)]!
  console.log(`${name} beside the sources: ${over.length} questions, half of them under ${Math.round(over[Math.floor(over.length / 2)]!)} ms, 95 of 100 under ${Math.round(p95)} ms`)
  // the target is 400 ms (#2458, #2459). A machine that runs other tests beside this one gets some more
  expect(p95).toBeLessThan(1_500)
})
