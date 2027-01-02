/**
 * WIS-4 (#2366): databases in the network of a company, asked through the real program of the relay (`apps/relay`) and the made-up company network
 * (`infra/dev/company-network.ts`): a PostgreSQL that the relay signs in to, the same one with an account that the platform has, and a warehouse of the web.
 *
 * Nothing of it can be reached from here: this installation allows no private address.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { createServer, connect as plain, type Server, type Socket } from 'node:net'
import { join } from 'node:path'
import pg from 'pg'
import type { DataConnection, DataConnectionBody, DataConnectionPatch, DataQuestion, DataRows, NetworkSystem } from '@nexgile/platform-client'
import { authorityIn, certificateFor } from '../../../../../infra/dev/authority.ts'
import { DATABASE, LOGIN } from '../../../../../infra/dev/company-network/database.ts'
import { type CompanyNetwork, NAMES, startCompanyNetwork } from '../../../../../infra/dev/company-network.ts'
import { openDatabricksShop, startWarehouse } from '../../../../../packages/agent-runtime/src/connectors/sql/__tests__/warehouses-world.ts'
import { codeOf, create } from '../../relay/__tests__/relay-world.ts'
import { RelayProgram } from '../../relay/systems/__tests__/relay-program.ts'
import { A, app, B, call as callWithKey, closeSystemsWorld, first, flip, list, ok, openSystemsWorld, P, until, w } from '../../relay/systems/__tests__/systems-world.ts'
import { check, CHECK_JOB } from '../check.ts'
import { DATA_FLAG, dataEnv } from '../env.ts'
import { bodyOf } from './systems-tests.ts'

const relay = new RelayProgram()
let network: CompanyNetwork
let password: string
/** The same database at another port, for which the relay's file has no account; and one more, to which the file goes over later. */
const ways: Server[] = []
/** What went through the first of them, as it was sent. */
let passed = ''
let systems: Array<{ ref: string; address: string }>
let warehouse: { name: string; ports: number[]; body: DataConnectionBody; asked: () => number; close(): Promise<void> }
const env = () => dataEnv(app.deps)
let count = 0

const write = (more: Array<{ ref: string; address: string }> = systems) => relay.write({ server: first.publicUrl, hosts: more.map(({ address }) => new URL(address).host), systems: more })
const portOf = (server: Server) => (server.address() as { port: number }).port
async function another(isWatched = false): Promise<Server> {
  const open = new Set<Socket>()
  const server = createServer((from) => {
    const to = plain(network.database!.port, '127.0.0.1')
    for (const one of [from, to]) open.add(one.on('error', () => undefined).on('close', () => open.delete(one)))
    if (isWatched) from.on('data', (part: Buffer) => (passed += part.toString('latin1')))
    from.pipe(to).pipe(from)
  })
  server.on('close', () => { for (const one of open) one.destroy() })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  ways.push(server)
  return server
}

beforeAll(async () => {
  await openSystemsWorld('data-relayed')
  // the relay is a real program with a clock of its own
  Object.defineProperty(w.clock, 'now', { get: () => Date.now(), set: () => undefined })
  network = await startCompanyNetwork({ folder: relay.folder })
  if (!network.database) throw new Error('This test needs the programs of PostgreSQL 16 or later.')
  password = (await Bun.file(join(relay.folder, 'orders-db.password')).text()).trim()
  const admin = new pg.Client({ connectionString: network.database.admin })
  await admin.connect()
  await admin.query(`create table people (id int primary key, name text, email text); insert into people select n, 'Person ' || n, 'hidden-' || n || '@acme.test' from generate_series(1, 5000) n; grant select on people to ${LOGIN}`)
  await admin.end()

  // a warehouse of the web in the company's network, with a certificate of their authority
  const fake = await startWarehouse.databricks()
  const shop = await openDatabricksShop(fake)
  await shop.makeSchema('sales')
  await shop.run(`create table ${shop.t('sales.orders')} (id ${shop.types.int}, total ${shop.types.amount})`)
  await shop.run(`insert into ${shop.t('sales.orders')} values (1, 1.50), (2, 2.50)`)
  await shop.grant('sales.orders')
  let asked = 0
  const name = 'dbc.acme.internal'
  // the relay's file names it twice, at two ports: as a line, and as a web server that it looks into
  const fronts = [0, 1].map(() => Bun.serve({
    hostname: '127.0.0.1', port: 0, tls: certificateFor(authorityIn(join(relay.folder, 'authority'), 'The made-up company'), [name], ['127.0.0.1']),
    async fetch(request) {
      asked++
      const { pathname, search } = new URL(request.url)
      const answer = await fetch(`${fake.url}${pathname}${search}`, { method: request.method, headers: request.headers, body: request.method === 'GET' ? null : await request.arrayBuffer(), redirect: 'manual' })
      return new Response(await answer.arrayBuffer(), { status: answer.status, headers: answer.headers })
    },
  }))
  const { settings: { host: _host, port: _port, tls: _tls, ...settings }, ...body } = bodyOf(shop.connections.warehouse!, 'lake')
  warehouse = { name, ports: fronts.map(({ port }) => port!), body: { ...body, settings }, asked: () => asked, close: async () => { for (const front of fronts) await front.stop(true); await shop.close(); await fake.close() } }

  const raw = await another(true)
  systems = [
    ...(network.relay.systems as typeof systems),
    { ref: 'orders-raw', name: 'Orders with an account', address: `tcp://127.0.0.1:${portOf(raw)}`, names: [NAMES.database] } as never,
    { ref: 'lake', name: 'Lake', address: `tcp://127.0.0.1:${warehouse.ports[0]}`, names: [name] } as never,
    { ref: 'lake-web', name: 'Lake as a web server', address: `https://127.0.0.1:${warehouse.ports[1]}`, names: [name] } as never,
  ]
  write()
  const { id } = await create('berlin-1')
  await relay.pair(await codeOf(id))
  await relay.start()
  await until(async () => (await list()).total === systems.length, 20_000)
}, 120_000)
afterAll(async () => {
  await relay.close()
  await network?.stop()
  await warehouse?.close()
  for (const server of ways) server.close()
  await closeSystemsWorld()
}, 60_000)
beforeEach(async () => {
  await flip(DATA_FLAG, true)
  await flip('cloud.private_network', true)
})

/** The world sends a key with each POST that ends as this one does, and a route that takes a password takes none. */
const call: typeof callWithKey = (method, path, body, who = P.admin, orgId = A) => (path === '/data-connections' ? app.call(who, method, `/api/v1/orgs/${orgId}${path}`, body) : callWithKey(method, path, body, who, orgId))
const system = async (name: string): Promise<NetworkSystem> => (await list('?limit=100')).items.find((one: NetworkSystem) => one.name === name)
const at = (id = '') => `/data-connections${id && `/${id}`}`
const get = async (id: string, who = P.admin): Promise<DataConnection> => ok(await call('GET', at(id), undefined, who)).connection
/** The checks that are ordered. */
async function work(): Promise<void> {
  const jobs = (await w.t.admin`update jobs set status = 'done', finished_at = now() where kind = ${CHECK_JOB} and status = 'queued' returning payload`) as Array<{ payload: { connectionId: string; checkId: string } }>
  for (const { payload } of jobs) await check(env(), A, payload.connectionId, payload.checkId, new AbortController().signal)
}
const change = async (id: string, patch: Omit<DataConnectionPatch, 'expectedVersion'>, status = 200): Promise<any> => ok(await call('PATCH', at(id), { expectedVersion: (await get(id)).version, ...patch }), status)
const ask = async (id: string, statement: string, who = P.editor): Promise<DataQuestion & { answer: DataRows | null }> => {
  const { question, answer } = ok(await call('POST', `${at(id)}/questions`, { title: 'A question', statement }, who))
  return { ...question, answer }
}
const signedInByRelay = async (over: Partial<DataConnectionBody> = {}): Promise<DataConnectionBody> => ({
  name: `orders ${++count}`, system: 'postgresql', way: 'password', settings: { database: DATABASE }, secret: {}, relaySystemId: (await system('Orders database')).id, ...over,
})
const withAccount = async (over: Partial<DataConnectionBody> = {}): Promise<DataConnectionBody> => ({
  name: `raw ${++count}`, system: 'postgresql', way: 'password', settings: { database: DATABASE, user: LOGIN, ca: network.certificate }, secret: { password }, relaySystemId: (await system('Orders with an account')).id, ...over,
})
/** Made, checked, and with what may be seen. */
async function connected(body: DataConnectionBody, schema = 'public'): Promise<DataConnection> {
  const { connection } = ok(await call('POST', at(), body), 201)
  await work()
  return (await change(connection.id, { seen: { schemas: [schema], tables: [] } })).connection
}
const audits = async (id: string) => ((await w.t.admin`select action, details from audit_events where target_id = ${id} order by occurred_at, id`) as Array<{ action: string; details: Record<string, unknown> }>).map((row) => ({ ...row }))

describe('a PostgreSQL that the relay signs in to', () => {
  test('is connected without an account, is proven to be only read, and is asked', async () => {
    const made = await connected(await signedInByRelay())
    expect(made.proof!.steps.filter(({ state }) => state !== 'yes')).toEqual([])
    expect(made).toMatchObject({ state: 'ready', account: null, secretSetAt: null, settings: { host: NAMES.database, port: network.database!.port, database: DATABASE, sign_in: 'password' }, relay: { name: 'Orders database', isChanged: false, isGone: false, kind: 'postgres', signsIn: true } })
    expect(made.settings).not.toHaveProperty('user')
    const { answer, ...question } = await ask(made.id, 'select thing, price from orders order by id')
    expect(question.message).toBeNull()
    expect(answer!.rows).toEqual([['chair', '49'], ['table', '199'], ['lamp', '25']])
    // nobody else sees where it is
    expect(await get(made.id, P.editor)).toMatchObject({ relay: null, settings: null, state: 'ready' })
    expect((await audits(made.id))[0]).toMatchObject({ action: 'data.connection_created', details: { relay: true } })
    const [row] = await w.t.admin`select secret_encrypted from data_connections where id = ${made.id}`
    expect(row!.secret_encrypted).toBeNull()
  }, 30_000)

  test('a long answer comes whole, nine questions of three people at once are answered, and hidden columns stay hidden', async () => {
    const made = await connected(await signedInByRelay())
    await change(made.id, { limits: { seconds: 60, rows: 10_000, bytes: 1e10, personDayBytes: 1e11, asksWithoutEstimate: false }, hidden: [{ schema: null, table: null, column: 'email', shown: 'nothing' }] })
    const { answer } = await ask(made.id, 'select id, name from people order by id')
    expect(answer!.rows.length).toBe(5000)
    expect(answer!.rows.every(([id, name], at) => Number(id) === at + 1 && name === `Person ${at + 1}`)).toBe(true)
    expect(await ask(made.id, 'select email from people')).toMatchObject({ state: 'refused', reason: 'hidden_column' })
    const people = [P.owner, P.admin, P.editor]
    const all = await Promise.all(Array.from({ length: 9 }, (_, n) => ask(made.id, `select count(*) as n from people where id <= ${n}`, people[n % 3])))
    expect(all.map(({ answer: rows, message }) => rows?.rows[0]?.[0] ?? message)).toEqual(['0', '1', '2', '3', '4', '5', '6', '7', '8'])
  }, 60_000)

  test('takes no account, no address and no other way to sign in, and a database that is not there is said', async () => {
    const wrong = async (over: Partial<DataConnectionBody>) => {
      const answer = await call('POST', at(), await signedInByRelay(over))
      return { status: answer.status, at: answer.body.error?.details?.map(({ path }: { path: string }) => path) }
    }
    expect(await wrong({ secret: { password: 'typed' } })).toEqual({ status: 400, at: ['body.secret'] })
    expect(await wrong({ settings: { database: DATABASE, user: 'postgres' } })).toEqual({ status: 400, at: ['body.settings.user'] })
    expect(await wrong({ settings: { database: DATABASE, port: 22 } })).toEqual({ status: 400, at: ['body.settings.port'] })
    expect(await wrong({ settings: { database: DATABASE, host: 'localhost' } })).toEqual({ status: 400, at: ['body.settings.host'] })
    expect(await wrong({ settings: { database: DATABASE, tls: 'off' } })).toEqual({ status: 400, at: ['body.settings.tls'] })
    expect(await wrong({ way: 'certificate' })).toEqual({ status: 400, at: ['body.way'] })
    expect(await wrong({ system: 'sqlserver' })).toEqual({ status: 400, at: ['body.relaySystemId'] })
    expect(await wrong({ relaySystemId: (await system('Wiki')).id })).toEqual({ status: 400, at: ['body.relaySystemId'] })
    expect(await wrong({ relaySystemId: crypto.randomUUID() })).toEqual({ status: 400, at: ['body.relaySystemId'] })
    const { connection } = ok(await call('POST', at(), await signedInByRelay({ settings: { database: 'nowhere' } })), 201)
    await work()
    const { state, proof } = await get(connection.id)
    expect(state).toBe('failing')
    expect(proof!.steps.find((step) => step.state === 'no')!.message.length).toBeGreaterThan(20)
  }, 30_000)

  test('a question that is stopped ends in the database too', async () => {
    const made = await connected(await signedInByRelay())
    await change(made.id, { limits: { seconds: 60, rows: 10, bytes: 1e14, personDayBytes: 1e14, asksWithoutEstimate: true } })
    const admin = new pg.Client({ connectionString: network.database!.admin })
    await admin.connect()
    try {
      const running = async () => Number((await admin.query(`select count(*) as n from pg_stat_activity where state = 'active' and (query ilike '%cross join%' or query ilike 'fetch % from nexgile_read') and usename = '${LOGIN}'`)).rows[0].n)
      const id = Bun.randomUUIDv7()
      const stop = new AbortController()
      const asked = import('../ask.ts').then(({ ask: run }) => run(env(), { orgId: A, connectionId: made.id, questionId: id, userId: P.editor.userId!, manages: false, workspaceId: null, sessionId: null, title: 'Long', statement: 'select count(*) as n from people a cross join people b cross join people c' }, stop.signal))
      asked.catch(() => undefined)
      await until(async () => (await running()) > 0, 15_000)
      stop.abort()
      await until(async () => (await running()) === 0, 8_000)
    } finally {
      await admin.end()
    }
  }, 30_000)
})

describe('one that the platform signs in to', () => {
  test('is encrypted from end to end: the relay sees neither the password nor a row', async () => {
    passed = ''
    const made = await connected(await withAccount())
    expect(made).toMatchObject({ state: 'ready', account: LOGIN, relay: { kind: 'tcp', signsIn: false } })
    expect((await ask(made.id, "select thing from orders where thing = 'chair'")).answer!.rows).toEqual([['chair']])
    expect(passed.length).toBeGreaterThan(1_000)
    for (const word of [password, LOGIN, 'chair', 'select']) expect({ word, isSeen: passed.includes(word) }).toEqual({ word, isSeen: false })
    expect(relay.said).not.toContain(password)
  }, 30_000)

  test('a certificate that nobody trusts, and a wrong password, are said', async () => {
    const { ca: _ca, ...settings } = (await withAccount()).settings
    const failing = async (over: Partial<DataConnectionBody>) => {
      const { connection } = ok(await call('POST', at(), await withAccount(over)), 201)
      await work()
      const { state, proof } = await get(connection.id)
      const { name, code, message } = proof!.steps.find((step) => step.state === 'no')!
      return { state, name, code, message }
    }
    expect(await failing({ settings })).toMatchObject({ state: 'failing', name: 'certificate' })
    const refused = await failing({ secret: { password: 'another-password' } })
    expect(refused).toMatchObject({ state: 'failing', name: 'sign_in', code: 'no_login' })
    expect(JSON.stringify(refused)).not.toContain('another-password')
  }, 30_000)
})

describe('a warehouse of the web', () => {
  test.each(['Lake', 'Lake as a web server'])('is asked over HTTPS (%s)', async (name) => {
    const before = warehouse.asked()
    const behind = await system(name)
    const settings = behind.kind === 'https' ? warehouse.body.settings : { ...warehouse.body.settings, ca: network.certificate }
    const made = await connected({ ...warehouse.body, name: `lake ${++count}`, settings, relaySystemId: behind.id }, 'sales')
    expect(made.proof!.steps.filter(({ state }) => state === 'no')).toEqual([])
    expect(made.settings).toMatchObject({ host: warehouse.name, port: behind.port })
    const { answer, message } = await ask(made.id, 'select id, total from sales.orders order by id')
    expect(answer?.rows.map((row) => row.map(Number)) ?? message).toEqual([[1, 1.5], [2, 2.5]])
    expect(warehouse.asked()).toBeGreaterThan(before + 2)
  }, 60_000)
})

describe('who may, and what closes it', () => {
  test('whoever chooses a system opens it, so the right for the network is needed beside the one for the databases; another organisation has none of it', async () => {
    expect((await call('POST', at(), await signedInByRelay(), P.editor)).status).toBe(403)
    const role = Bun.randomUUIDv7()
    await w.t.admin`insert into org_roles (org_id, id, name, rights, known) values (${A}, ${role}, 'Data team', '{data.ask,data.manage}', '{data.ask,data.manage}')`
    await w.t.admin`insert into org_role_grants (org_id, id, role_id, user_id) values (${A}, ${Bun.randomUUIDv7()}, ${role}, ${P.viewer.userId})`
    await flip('cloud.own_roles', true)
    try {
      expect((await call('POST', at(), await signedInByRelay(), P.viewer)).status).toBe(403)
      const { relaySystemId: _system, ...direct } = await withAccount()
      expect((await call('POST', at(), { ...direct, settings: { ...direct.settings, host: 'db.acme.test' } }, P.viewer)).status).toBe(201)
    } finally {
      await flip('cloud.own_roles', false)
    }
    const other = await call('POST', at(), await signedInByRelay(), P.outsider, B)
    expect([400, 403]).toContain(other.status)
    expect(await w.t.admin`select 1 from data_connections where org_id = ${B}`).toHaveLength(0)
  })

  test('the page of the network says which databases use a system, and how much; the log of the relay says it too', async () => {
    const made = await connected(await signedInByRelay({ name: 'orders for the chats' }))
    await ask(made.id, 'select count(*) as n from people')
    env().sessions.forget(A, made.id)
    const behind = await system('Orders database')
    expect(behind.databases).toContainEqual({ id: made.id, name: 'orders for the chats' })
    expect(behind.access.openFor).toBe('nobody')
    const uses = async () => ok(await call('GET', `/network/systems/${behind.id}/uses?limit=100`)).items.find((use: { database: { id: string } | null }) => use.database?.id === made.id)
    await until(async () => (await uses())?.bytesDown > 0)
    expect(await uses()).toMatchObject({ workspace: null, database: { name: 'orders for the chats' }, person: null, refused: 0 })
    await until(() => relay.said.includes('Nexgile, for the database \\"orders for the chats\\"'))
    // an export of the organisation has it as well
    expect((await w.t.admin`select workspace_id, data_connection_id from relay_system_uses where data_connection_id = ${made.id}`).map((row: object) => ({ ...row }))).toEqual([{ workspace_id: null, data_connection_id: made.id }])
  }, 30_000)

  test('a system that got another address is closed until somebody chooses it again, with the password; one that is not in the file any more comes back by itself', async () => {
    const [signed, own] = [await connected(await signedInByRelay()), await connected(await withAccount())]
    expect((await ask(own.id, 'select count(*) as n from orders')).state).toBe('ok')
    const moved = await another()
    const others = systems.map((one) => (one.ref === 'orders-raw' ? { ...one, address: `tcp://127.0.0.1:${portOf(moved)}` } : one)).filter(({ ref }) => ref !== 'orders-db')
    await relay.stop('SIGTERM')
    write(others)
    await relay.start()
    await until(async () => (await get(own.id)).relay!.isChanged && (await get(signed.id)).relay!.isGone, 20_000)
    expect(await get(own.id)).toMatchObject({ state: 'failing', relay: { isChanged: true, isGone: false } })
    for (const { id } of [own, signed]) {
      const asked = await ask(id, 'select count(*) as n from orders')
      expect(asked).toMatchObject({ state: 'failed', reason: 'not_reachable', answer: null })
      expect(asked.message).toContain('Whoever looks after the databases can choose it again')
    }
    // the password does not go along to another machine
    const place = { way: 'password' as const, settings: { database: DATABASE, user: LOGIN, ca: network.certificate }, relaySystemId: own.relay!.systemId }
    expect((await change(own.id, { place }, 400)).error.details[0].path).toBe('body.place.secret')
    await change(own.id, { place: { ...place, secret: { password } } })
    await work()
    expect((await ask(own.id, 'select count(*) as n from orders')).answer?.rows).toEqual([['3']])

    await relay.stop('SIGTERM')
    write()
    await relay.start()
    await until(async () => !(await get(signed.id)).relay!.isGone, 20_000)
    expect((await ask(signed.id, 'select count(*) as n from orders')).answer?.rows).toEqual([['3']])
    // it is another one once more
    expect((await get(own.id)).relay).toMatchObject({ isChanged: true })
  }, 90_000)

  test('the relay is away, and is there again', async () => {
    const made = await connected(await signedInByRelay())
    await relay.stop('SIGKILL')
    const asked = await ask(made.id, 'select count(*) as n from orders')
    expect(asked).toMatchObject({ state: 'failed', answer: null })
    expect(['not_reachable', 'connection_lost']).toContain(asked.reason!)
    const again = await ask(made.id, 'select count(*) as n from orders')
    expect(again.message).toMatch(/relay "berlin-1"/)
    await relay.start()
    await until(async () => (await ask(made.id, 'select count(*) as n from orders')).state === 'ok', 20_000)
  }, 60_000)

  test('the switch of the network, a pause and a deletion end what is open', async () => {
    const made = await connected(await signedInByRelay())
    await ask(made.id, 'select count(*) as n from orders')
    const open = async () => Number((await w.t.admin`select count(*)::int as n from relay_tunnels where data_connection_id = ${made.id}`)[0]!.n)
    expect(await open()).toBeGreaterThan(0)
    const body = await signedInByRelay()
    await flip('cloud.private_network', false)
    await until(async () => (await open()) === 0)
    expect((await ask(made.id, 'select count(*) as n from orders')).message).toContain('turned off')
    expect((await call('POST', at(), body)).status).toBe(403)
    await flip('cloud.private_network', true)
    expect((await ask(made.id, 'select count(*) as n from orders')).state).toBe('ok')
    await change(made.id, { isPaused: true })
    await until(async () => (await open()) === 0)
    expect(await get(made.id)).toMatchObject({ state: 'paused' })
    await change(made.id, { isPaused: false })
    await work()
    expect((await ask(made.id, 'select count(*) as n from orders')).state).toBe('ok')
    ok(await call('DELETE', at(made.id)))
    await until(async () => (await open()) === 0)
    expect((await system('Orders database')).databases.map(({ id }) => id)).not.toContain(made.id)
  }, 60_000)

  test('it goes over to an address in the open network, and back: each time the password is asked for again', async () => {
    const own = await connected(await withAccount())
    const direct = { way: 'password' as const, settings: { host: NAMES.database, port: own.settings!.port as number, database: DATABASE, user: LOGIN, ca: network.certificate }, relaySystemId: null }
    expect((await change(own.id, { place: direct }, 400)).error.details[0].path).toBe('body.place.secret')
    const { connection } = await change(own.id, { place: { ...direct, secret: { password } } })
    expect(connection.relay).toBeNull()
    await work()
    // nobody here can reach it by itself
    expect(await get(own.id)).toMatchObject({ state: 'failing' })
    const [signed] = [(await change(own.id, { place: { way: 'password', settings: { database: DATABASE }, relaySystemId: (await system('Orders database')).id } })).connection as DataConnection]
    expect(signed).toMatchObject({ account: null, secretSetAt: null })
  }, 30_000)
})
